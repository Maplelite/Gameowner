import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { MobsApi } from '@mmorpg/module-mobs';
import { ITEMS, MOBS } from '@mmorpg/module-opening';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The bow in a browser (owner, 8 November: "Im using a bow weapon and it only does melee
 * damage? Do I need arrows for a bow?"). A new player picks the Practice Bow on the creation
 * screen, starts with arrows and sees how many are left (by the skill bar on a PC, under the
 * attack button on a phone); shoots a snail 200 px away with the attack key and the arrow
 * count goes down; and with no arrows the attack says "No arrows." and shoots nothing.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const bodies = new Map<string, EntityId>();
let apis: { combat: CombatApi; world: WorldApi; mobs: MobsApi; inventory: InventoryApi };
const ids = new Map<string, number>();

const probe = defineModule({
  manifest: {
    id: 'bow-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { combat: '^0.1.0', mobs: '^0.1.0', 'core-world': '^0.1.0', inventory: '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(String(e.characterId), e.entity);
    });
  },
  start(c) {
    apis = {
      combat: c.modules.api<CombatApi>('combat')!,
      world: c.modules.api<WorldApi>('core-world')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** Signs up, makes a character that picks the Practice Bow, and plays it. */
async function archer(
  page: Page,
  email: string,
  name: string,
): Promise<{ id: number; entity: EntityId }> {
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.locator('#creation-preview').waitFor({ timeout: 60_000 });
  await page.getByLabel('Weapon', { exact: true }).selectOption({ label: 'Practice Bow' });
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 60_000 });
  const [me] = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  ids.set(name, me!.id);
  await expect.poll(() => bodies.get(String(me!.id)), { timeout: 20_000 }).toBeDefined();
  const entity = bodies.get(String(me!.id))!;
  await expect
    .poll(async () => (await apis.inventory.worn(me!.id)).weapon?.itemId, { timeout: 20_000 })
    .toBe(ITEMS.practiceBow);
  return { id: me!.id, entity };
}

/** The snails a test made; none outlives its test (`clearSnails`). */
const snails: EntityId[] = [];

/** A snail `dx` pixels to the right of the player. */
function snailAt(entity: EntityId, dx: number): EntityId {
  const space = apis.world.spaceOf(entity)!.id;
  const at = apis.world.position(entity)!;
  const snail = apis.mobs.spawn(space, MOBS.snail, { x: at.x + dx, y: at.y })!;
  snails.push(snail);
  return snail;
}

/**
 * Takes the test's snails off the map. Both tests stand at the island's spawn point: a snail
 * the last one left there is the nearest enemy, which the phone's Action button would shoot
 * (`target.engage`) instead of the snail the test put in front of it.
 */
function clearSnails(): void {
  for (const snail of snails.splice(0)) apis.mobs.despawn(snail);
}

/**
 * Reads the dialogue box through to its end with its own buttons, as a player does: Next while
 * it has one, then Close.
 */
async function readThrough(page: Page): Promise<void> {
  const box = page.locator('#dialogue');
  for (let i = 0; i < 10 && (await box.count()) > 0; i++) {
    const next = box.getByRole('button', { name: 'Next', exact: true });
    const button = (await next.count()) > 0 ? next : box.locator('#dialogue-close');
    // The server may close the box between the look and the tap.
    await button.tap({ timeout: 2000 }).catch(() => undefined);
    await page.waitForTimeout(200);
  }
}

describe('the bow', () => {
  it(
    'shoots a snail 200 px away from level 1 on a PC, the arrow count goes down and an empty quiver says so',
    { timeout: 240_000 },
    async () => {
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 800 } })
      ).newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const me = await archer(page, 'bow-pc@example.com', 'Pcbow');

      // A new bow character has arrows, and the bar beside the skills says how many.
      const ammo = page.locator('#hud-ammo');
      await ammo.waitFor({ timeout: 20_000 });
      await expect.poll(() => ammo.getAttribute('data-count'), { timeout: 10_000 }).toBe('300');
      await expect.poll(() => ammo.textContent(), { timeout: 10_000 }).toBe('Arrows: 300');

      // Face right (a tap of D), put a snail 200 px away and shoot it with the attack key.
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(120);
      await page.keyboard.up('KeyD');
      const snail = snailAt(me.entity, 200);
      const hp = apis.combat.health(snail)!.hp;
      await page.waitForTimeout(700);
      await page.keyboard.press('KeyJ');
      await expect.poll(() => apis.combat.health(snail)!.hp, { timeout: 10_000 }).toBeLessThan(hp);
      await expect.poll(() => ammo.getAttribute('data-count'), { timeout: 10_000 }).toBe('299');
      expect(await apis.inventory.count(me.id, ITEMS.woodenArrow)).toBe(299);

      // Out of arrows: the key does not turn into a melee swing; the screen says "No arrows."
      await apis.inventory.remove(me.id, ITEMS.woodenArrow, 299, { reason: 'test' });
      await expect.poll(() => ammo.getAttribute('data-count'), { timeout: 10_000 }).toBe('0');
      const near = snailAt(me.entity, 24);
      const hpNear = apis.combat.health(near)!.hp;
      await page.waitForTimeout(700);
      await page.keyboard.press('KeyJ');
      await page.getByText('No arrows.').waitFor({ timeout: 10_000 });
      await page.waitForTimeout(500);
      expect(apis.combat.health(near)!.hp).toBe(hpNear);
      expect(errors).toEqual([]);
      clearSnails();
      await page.context().close();
    },
  );

  it(
    'shows the arrows under the attack button on a phone, and the button shoots',
    { timeout: 240_000 },
    async () => {
      const page = await (
        await browser.newContext({
          viewport: { width: 844, height: 390 },
          isMobile: true,
          hasTouch: true,
        })
      ).newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const me = await archer(page, 'bow-phone@example.com', 'Phonebow');
      const ammo = page.locator('#touch-ammo');
      await ammo.waitFor({ timeout: 20_000 });
      await expect.poll(() => ammo.textContent(), { timeout: 10_000 }).toBe('Arrows: 300');
      // The ammo count sits under the button and clear of the skill ring and the screen edge.
      const button = (await page.locator('#touch-attack').boundingBox())!;
      const count = (await ammo.boundingBox())!;
      expect(count.y).toBeGreaterThanOrEqual(button.y + button.height / 2);
      expect(count.y + count.height).toBeLessThanOrEqual(390);

      // A new character wakes beside Kichi, so the Action button is the context button: it
      // talks to her (B5.9h: it talks, enters or opens what is in reach, and attacks
      // otherwise).
      const action = page.locator('#touch-attack');
      await page.locator('#touch-attack[data-context="1"]').waitFor({ timeout: 30_000 });
      // The island's welcome text shows and covers the bottom of the phone's screen, the
      // Action button with it (the touch controls are not needed while talking): read it
      // through. Kichi then walks up the path, out of reach, and the button attacks again.
      await page.locator('#dialogue').waitFor({ timeout: 30_000 });
      await expect
        .poll(
          async () => {
            await readThrough(page);
            if ((await page.locator('#dialogue').count()) > 0) return 'dialogue';
            return action.getAttribute('data-context');
          },
          { timeout: 30_000, interval: 500 },
        )
        .toBe('0');

      const snail = snailAt(me.entity, 120);
      const hp = apis.combat.health(snail)!.hp;
      // The phone learns of the new snail a moment after it appears: tap until a shot lands.
      await expect
        .poll(
          async () => {
            await action.tap();
            return apis.combat.health(snail)!.hp;
          },
          { timeout: 15_000, interval: 700 },
        )
        .toBeLessThan(hp);
      await expect
        .poll(async () => Number(await ammo.getAttribute('data-count')), { timeout: 10_000 })
        .toBeLessThan(300);

      // Out of arrows, the button is marked and the count swaps the button's pair (its fill on
      // its ink), as the PC bar marks it: the cue reads in light and dark.
      expect(await action.getAttribute('data-empty')).toBeNull();
      await apis.inventory.remove(
        me.id,
        ITEMS.woodenArrow,
        await apis.inventory.count(me.id, ITEMS.woodenArrow),
        { reason: 'test' },
      );
      await expect.poll(() => ammo.getAttribute('data-count'), { timeout: 10_000 }).toBe('0');
      await expect.poll(() => action.getAttribute('data-empty'), { timeout: 10_000 }).toBe('true');
      const look = (await page.evaluate(`(() => {
        const button = getComputedStyle(document.getElementById('touch-attack'));
        const count = getComputedStyle(document.querySelector('#touch-ammo span'));
        return [button.backgroundColor, button.color, count.backgroundColor, count.color];
      })()`)) as string[];
      expect(look[2]).toBe(look[1]);
      expect(look[3]).toBe(look[0]);
      expect(look[0]).not.toBe(look[1]);
      expect(errors).toEqual([]);
      clearSnails();
      await page.context().close();
    },
  );
});

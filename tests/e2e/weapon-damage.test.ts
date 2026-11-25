import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { MobsApi } from '@mmorpg/module-mobs';
import { ITEMS, MOBS } from '@mmorpg/module-opening';
import { hitBounds, toLevelEight } from '../../modules/opening/test/damage-bounds.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * A weapon's damage comes from the weapon, not the job (B5.1e; owner, 9 November: "99 attack
 * sword with max crit rate and I still do 1 damage?"). A new Beginner picks the Practice
 * Sword, hits a snail, and the number over it is more than 1; with the crit rate stat at
 * 100 the number carries its critical mark. On a computer screen and on a phone.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const bodies = new Map<string, EntityId>();
let apis: {
  combat: CombatApi;
  world: WorldApi;
  mobs: MobsApi;
  chars: CharactersApi;
  inventory: InventoryApi;
};
const ids = new Map<string, number>();

const probe = defineModule({
  manifest: {
    id: 'weapon-damage-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      inventory: '^0.1.0',
    },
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
      chars: c.modules.api<CharactersApi>('characters')!,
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

/** Signs up, makes a character that picks the Practice Sword, and plays it. */
async function swordsman(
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
  await page.getByLabel('Weapon', { exact: true }).selectOption({ label: 'Practice Sword' });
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
    .toBe(ITEMS.practiceSword);
  return { id: me!.id, entity };
}

/** The snails a test made and has not taken away yet (`clearSnails`). */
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
 * Takes the test's snails off the map. A hit shows the HP it took, so a snail an earlier hit
 * left at 1 HP shows 1 whatever the sword does; and both tests stand at the island's spawn
 * point, where the computer's wounded snails would wait for the phone's swing.
 */
function clearSnails(): void {
  for (const snail of snails.splice(0)) apis.mobs.despawn(snail);
}

interface Shown {
  text: string;
  style: string;
}

/** Records every number that appears over the game, from the moment it is called. */
async function recordNumbers(page: Page): Promise<void> {
  await page.evaluate(() => {
    // The page's own types, written out: this file is compiled without the DOM library.
    interface El {
      style: { display: string };
      dataset: Record<string, string | undefined>;
      textContent: string | null;
    }
    const g = globalThis as unknown as {
      document: { getElementById(id: string): { children: ArrayLike<El> } };
      MutationObserver: new (cb: () => void) => { observe(n: unknown, o: object): void };
      seenNumbers: { text: string; style: string }[];
    };
    const seen: { text: string; style: string }[] = [];
    g.seenNumbers = seen;
    const root = g.document.getElementById('numbers')!;
    new g.MutationObserver(() => {
      for (const el of Array.from(root.children)) {
        if (
          el.style.display !== 'block' ||
          el.dataset.counted === `${el.dataset.row}${el.textContent}`
        )
          continue;
        el.dataset.counted = `${el.dataset.row}${el.textContent}`;
        seen.push({ text: el.textContent ?? '', style: el.dataset.style ?? '' });
      }
    }).observe(root, { subtree: true, attributes: true, childList: true, characterData: true });
  });
}

/** The game's own welcome text covers the phone's bottom: read it through to its end. */
async function clearDialogue(page: Page): Promise<void> {
  for (let i = 0; i < 8 && (await page.locator('#dialogue').count()); i++) {
    await page.keyboard.press('Escape');
    const buttons = page.locator('#dialogue button');
    if (await buttons.count())
      await buttons
        .first()
        .click({ timeout: 2000 })
        .catch(() => undefined);
    await page.waitForTimeout(200);
  }
}

const seen = (page: Page): Promise<Shown[]> =>
  page.evaluate(() => (globalThis as unknown as { seenNumbers: Shown[] }).seenNumbers.slice());

/** Strikes until a number of the style shows (a miss or a late spawn just means one more try). */
async function strikeUntil(page: Page, hit: () => Promise<void>, style: string): Promise<Shown> {
  let found: Shown | undefined;
  await expect
    .poll(
      async () => {
        await hit();
        found = (await seen(page)).find((n) => n.style === style);
        return found !== undefined;
      },
      { timeout: 30_000, interval: 800 },
    )
    .toBe(true);
  return found!;
}

describe('the Practice Sword hits for its formula, not for 1 (B5.1e)', () => {
  for (const [label, context, press] of [
    ['a PC screen', { viewport: { width: 1280, height: 800 } }, 'key'],
    [
      'a touch phone',
      { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
      'tap',
    ],
  ] as const) {
    it(
      `shows a number above 1 for a Beginner's hit, and a critical with its mark, on ${label}`,
      { timeout: 240_000 },
      async () => {
        const page = await (await browser.newContext(context)).newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        const me = await swordsman(page, `sword-${press}@example.com`, `Sword${press}`);
        await expect.poll(() => apis.combat.weaponOf(me.entity).key).toBe('sword');
        // The job names no stat; the weapon type does.
        expect(apis.chars.stats.ifLoaded(me.id)?.jobId).toBe(0);
        // The owner's Beginner was level 8 with its points in the sword's stats: at level 1 the
        // formula itself gives about 1 (Might 4, Finesse 5, attack 7), so grow it first.
        await toLevelEight(apis.chars, me.id, 'sword');
        const bounds = hitBounds(apis.chars, me.id, 'sword', { level: 1, defense: 1 });
        expect(bounds.low).toBeGreaterThan(1);
        // The phone's first screen has welcome text over its bottom: read it through.
        await clearDialogue(page);
        await recordNumbers(page);

        // Face right (a tap of D).
        await page.keyboard.down('KeyD');
        await page.waitForTimeout(120);
        await page.keyboard.up('KeyD');
        // Each strike swings at one snail no hit has touched, so its number is the whole hit.
        const strike = async () => {
          clearSnails();
          const snail = snailAt(me.entity, 36);
          await page.waitForTimeout(900);
          await clearDialogue(page);
          // The attack key works on a phone too; its Action button is the touch tests' (it
          // talks to the NPC beside the spawn before it attacks, B5.9h).
          await page.keyboard.press('KeyJ');
          await page.waitForTimeout(300);
          return snail;
        };

        // Not a critical (the game's base crit chance is 0): the number is more than 1.
        const plain = await strikeUntil(page, async () => void (await strike()), 'normal');
        expect(Number(plain.text)).toBeGreaterThan(1);
        expect(Number(plain.text)).toBeGreaterThanOrEqual(bounds.low);
        expect(Number(plain.text)).toBeLessThanOrEqual(bounds.high);
        expect(plain.text).toMatch(/^\d+$/);

        // Crit rate at 100, as the owner's edited sword gave: the number carries its mark.
        apis.chars.stats.addModifier(me.id, {
          source: 'equip:e2e',
          stat: 'crit_rate',
          stage: 'flat',
          value: 100,
        });
        const crit = await strikeUntil(page, async () => void (await strike()), 'critical');
        expect(crit.text).toMatch(/^\d+!$/);
        expect(Number.parseInt(crit.text, 10)).toBeGreaterThan(1);
        expect(Number.parseInt(crit.text, 10)).toBeLessThanOrEqual(bounds.critical);
        expect(errors).toEqual([]);
        clearSnails();
        await page.context().close();
      },
    );
  }
});

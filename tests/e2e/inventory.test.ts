import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { startingKits, statDefs } from '@mmorpg/module-characters';
import { weaponTypes } from '@mmorpg/module-combat';
import { itemDefs } from '@mmorpg/module-items';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

const SWORD = 1;
const SHIELD = 2;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  // The seeds: the starter map, paperdoll's creation choices, the bag's tabs and slots.
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(statDefs, statDefs.schema.parse({ key: 'attack', kind: 'base' }), a);
  for (const w of [
    { key: 'bare_hands', hands: 0, damage_max: '5' },
    { key: 'sword', damage_max: 'a.stat(attack) + 10' },
  ]) {
    await c.saveDraft(weaponTypes, weaponTypes.schema.parse(w), a);
  }
  await c.saveDraft(
    itemDefs,
    itemDefs.schema.parse({
      id: SWORD,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      grade: 'rare',
      stats: [{ stat: 'attack', base: 17, variance: 5 }],
      look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
    }),
    a,
  );
  await c.saveDraft(
    itemDefs,
    itemDefs.schema.parse({
      id: SHIELD,
      kind: 'equipment',
      equip_type: 'shield',
      look: [{ layer: 'shield', part: 'lpc.{body}.shield_kite.kite_blue_blue' }],
    }),
    a,
  );
  // New characters start with a sword and a shield.
  const [kit] = await c.drafts(startingKits);
  await c.saveDraft(
    startingKits,
    {
      ...kit!.row,
      items: [
        { item: String(SWORD), quantity: 1 },
        { item: String(SHIELD), quantity: 1 },
      ],
    },
    a,
  );
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** Logs in, creates a character on the creation screen and plays it. */
async function join(email: string, name: string): Promise<Page> {
  await signUp(ts, email);
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 720 } })
  ).newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByLabel('Body', { exact: true }).selectOption({ label: 'Male' });
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

/**
 * The look of this page's own character: as the server sent it (`synced`, weapons
 * included), or as it is drawn now (weapons only show in a fight, owner
 * shields-when-not-attacking).
 */
const ownLook = (page: Page, synced = false) =>
  page.evaluate((synced) => {
    type Looks = Record<number, Record<string, { part: string } | undefined> | undefined>;
    const world = (
      globalThis as unknown as {
        mmorpgDebug: {
          world: { net?: { you: number }; drawnLooks(): Looks; syncedLooks(): Looks };
        };
      }
    ).mmorpgDebug.world;
    const looks = synced ? world.syncedLooks() : world.drawnLooks();
    return looks[world.net?.you ?? 0] ?? {};
  }, synced);

describe('the bag and equipment windows (B6.2)', () => {
  it(
    'opens with its keys, wears a sword by double-click, shows it on the character, drags gear',
    { timeout: 180_000 },
    async () => {
      const page = await join('ana@example.com', 'Ana');
      // The bag opens with I; the sword from the starting kit is in the first slot, its
      // frame in the rare grade's colour.
      await page
        .locator('canvas')
        .first()
        .click({ position: { x: 640, y: 500 } });
      await page.keyboard.press('KeyI');
      const bag = page.locator('#inventory-bag');
      await bag.waitFor();
      const sword = bag.locator(`[data-bag="equipment"][data-item="${SWORD}"]`);
      await sword.waitFor({ timeout: 15_000 });
      await expect
        .poll(
          () =>
            sword.evaluate(
              (e) => (e as unknown as { style: { borderColor: string } }).style.borderColor,
            ),
          { timeout: 20_000 },
        )
        .toBe('rgb(255, 210, 63)');
      // The equipment window opens with U, beside the bag; both stay open.
      await page.keyboard.press('KeyU');
      const gear = page.locator('#inventory-equipment');
      await gear.waitFor();
      await sword.dblclick();
      await gear.locator(`[data-worn="weapon"][data-item="${SWORD}"]`).waitFor();
      expect(await bag.locator(`[data-item="${SWORD}"]`).count()).toBe(0);
      // Worn: the character is drawn with it, on this screen as on everyone's.
      await expect
        .poll(async () => (await ownLook(page, true)).weapon_main?.part, { timeout: 20_000 })
        .toBe('lpc.male.weapon_sword_longsword.longsword');
      // Out of a fight the weapon is not drawn.
      expect((await ownLook(page)).weapon_main).toBeUndefined();

      // Drag the shield onto its slot, then drag the sword back into the bag's fourth slot.
      const shield = bag.locator(`[data-bag="equipment"][data-item="${SHIELD}"]`);
      await shield.dragTo(gear.locator('[data-worn="shield"]'));
      await gear.locator(`[data-worn="shield"][data-item="${SHIELD}"]`).waitFor();
      await expect
        .poll(async () => (await ownLook(page)).shield?.part, { timeout: 20_000 })
        .toBe('lpc.male.shield_kite.kite_blue_blue');
      await gear
        .locator('[data-worn="weapon"]')
        .dragTo(bag.locator('[data-bag="equipment"][data-slot="3"]'));
      await bag.locator(`[data-bag="equipment"][data-slot="3"][data-item="${SWORD}"]`).waitFor();
      await expect
        .poll(async () => (await ownLook(page, true)).weapon_main, { timeout: 20_000 })
        .toBeUndefined();

      // A window moves by its title bar and stays open where it was left.
      const before = (await bag.boundingBox())!;
      const title = bag.locator('strong').first();
      const at = (await title.boundingBox())!;
      await page.mouse.move(at.x + 10, at.y + 5);
      await page.mouse.down();
      await page.mouse.move(at.x - 300, at.y + 120, { steps: 5 });
      await page.mouse.up();
      const after = (await bag.boundingBox())!;
      expect(Math.round(after.x - before.x)).toBe(-310);
      expect(Math.round(after.y - before.y)).toBe(115);
      // Wear the sword again for the picture.
      await bag.locator(`[data-item="${SWORD}"]`).dblclick();
      await gear.locator(`[data-worn="weapon"][data-item="${SWORD}"]`).waitFor();
      await page.waitForTimeout(800);
      await writeFile(resolve(dir, 'inventory.png'), await page.screenshot());
      // I closes the bag again; the equipment window stays.
      await page
        .locator('canvas')
        .first()
        .click({ position: { x: 1200, y: 650 } });
      await page.keyboard.press('KeyI');
      await bag.waitFor({ state: 'detached' });
      expect(await gear.isVisible()).toBe(true);
      expect(errors).toEqual([]);
    },
  );
});

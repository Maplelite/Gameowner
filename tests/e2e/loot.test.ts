import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import { statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import { itemDefs } from '@mmorpg/module-items';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { lootTables } from '@mmorpg/module-loot';
import { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import type { WorldApi } from '@mmorpg/module-core-world';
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
const SLIME = 1;

/** Each character's body on its map. */
const bodies = new Map<number, EntityId>();
/** Reaches the modules the test plays with. */
let apis: {
  combat: CombatApi;
  mobs: MobsApi;
  world: WorldApi;
  inventory: InventoryApi;
  chars: CharactersApi;
};
const probe = defineModule({
  manifest: {
    id: 'loot-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      inventory: '^0.1.0',
      characters: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      combat: c.modules.api<CombatApi>('combat')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      world: c.modules.api<WorldApi>('core-world')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      chars: c.modules.api<CharactersApi>('characters')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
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
      name: 'item.sword',
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      stats: [{ stat: 'attack', base: 17, variance: 5 }],
      look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
    }),
    a,
  );
  // A slime that drops a sword and a pile of gold every time, and gives 50 EXP.
  await c.saveDraft(
    lootTables,
    lootTables.schema.parse({
      key: 'slime',
      entries: [{ item: SWORD, chance: 100 }],
      gold_chance: 100,
      gold_min: 25,
      gold_max: 25,
    }),
    a,
  );
  await c.saveDraft(
    mobDefs,
    mobDefs.schema.parse({
      id: SLIME,
      hp: 10,
      exp: 50,
      loot_table: 'slime',
      wander_radius: 0,
      touch_damage: 0,
    }),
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
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
): Promise<Page> {
  await signUp(ts, email);
  const page = await (await browser.newContext(options)).newPage();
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

type Shown = { id: number; item: number; x: number; y: number; marked: boolean; art: boolean };

/** What the page draws on the ground. */
const shown = (page: Page) =>
  page.evaluate(() =>
    (
      globalThis as unknown as {
        mmorpgDebug: { world: { ground: { shown(): Shown[] } } };
      }
    ).mmorpgDebug.world.ground.shown(),
  );

describe('items on the ground (B5.7)', () => {
  it(
    'shows a killed monster’s drops and gold, marked as the owner’s, picked up with the key',
    { timeout: 180_000 },
    async () => {
      const page = await join('ana@example.com', 'Ana');
      const characterId = (
        await ts.server.db.query<{ id: number }>("SELECT id FROM characters WHERE name = 'Ana'")
      )[0]!.id;
      const entity = bodies.get(characterId)!;
      const space = apis.world.spaceOf(entity)!.id;
      const at = apis.world.position(entity)!;
      // A slime right beside Ana; she kills it.
      const slime = apis.mobs.spawn(space, SLIME, { x: at.x, y: at.y + 12 })!;
      apis.combat.damage(slime, 1000, { source: entity });
      // Its sword and its gold land on the ground, drawn with their art, Ana's mark under them.
      await expect.poll(async () => (await shown(page)).length, { timeout: 15_000 }).toBe(2);
      await expect
        .poll(async () => (await shown(page)).every((s) => s.art && s.marked), { timeout: 15_000 })
        .toBe(true);
      expect((await shown(page)).map((s) => s.item).sort()).toEqual([0, SWORD]);
      // The HUD offers the nearest with the pick-up key's name.
      const hint = page.locator('#loot-pickup');
      await hint.waitFor({ timeout: 15_000 });
      expect(await hint.textContent()).toMatch(/^Pick up .+ \(Z\)$/);
      await page.waitForTimeout(500);
      await writeFile(resolve(dir, 'loot.png'), await page.screenshot());
      // A tap of Z picks up one: the other stays.
      await page
        .locator('canvas')
        .first()
        .click({ position: { x: 640, y: 600 } });
      await page.keyboard.press('KeyZ');
      await expect.poll(async () => (await shown(page)).length, { timeout: 15_000 }).toBe(1);
      await page.waitForTimeout(1000);
      expect(await shown(page)).toHaveLength(1);
      // Another slime: three on the ground now. Z held down takes one after another.
      const again = apis.mobs.spawn(space, SLIME, { x: at.x + 6, y: at.y + 12 })!;
      apis.combat.damage(again, 1000, { source: entity });
      await expect.poll(async () => (await shown(page)).length, { timeout: 15_000 }).toBe(3);
      await page.keyboard.down('KeyZ');
      await expect.poll(async () => (await shown(page)).length, { timeout: 15_000 }).toBe(0);
      await page.keyboard.up('KeyZ');
      // Both swords are in the bag, both piles of gold in the purse.
      expect(await apis.inventory.count(characterId, SWORD)).toBe(2);
      expect(await apis.chars.gold.balance(characterId)).toBe(50);
      expect((await apis.chars.progress.progress(characterId)).exp).toBeGreaterThan(0);
      await hint.waitFor({ state: 'detached' });
      // The swords show in the bag window.
      await page.keyboard.press('KeyI');
      const swords = page.locator(`#inventory-bag [data-bag="equipment"][data-item="${SWORD}"]`);
      await expect.poll(() => swords.count(), { timeout: 15_000 }).toBe(2);
      expect(errors).toEqual([]);
    },
  );

  it(
    'on a touch screen the size of an iPad, the round Pick up button takes it and no key hint shows',
    { timeout: 180_000 },
    async () => {
      // An iPad held sideways (owner, 8 November, on an iPad: "still shows that E button").
      const page = await join('ben@example.com', 'Ben', {
        viewport: { width: 1180, height: 820 },
        isMobile: true,
        hasTouch: true,
      });
      const characterId = (
        await ts.server.db.query<{ id: number }>("SELECT id FROM characters WHERE name = 'Ben'")
      )[0]!.id;
      const entity = bodies.get(characterId)!;
      const space = apis.world.spaceOf(entity)!.id;
      const at = apis.world.position(entity)!;
      const slime = apis.mobs.spawn(space, SLIME, { x: at.x, y: at.y + 12 })!;
      apis.combat.damage(slime, 1000, { source: entity });
      await expect.poll(async () => (await shown(page)).length, { timeout: 15_000 }).toBe(2);
      // The round Pick up button knows the drop is in reach, and no text button shows.
      await page.locator('#touch-pickup[data-near="1"]').waitFor({ timeout: 15_000 });
      await page.waitForTimeout(500);
      expect(await page.locator('#loot-pickup').count()).toBe(0);
      expect(await page.getByText(/\(Z\)/).count()).toBe(0);
      // Two taps take the sword and the gold.
      for (let tap = 0; tap < 2; tap++) {
        await page.locator('#touch-pickup').tap();
        await page.waitForTimeout(900);
      }
      await expect.poll(async () => (await shown(page)).length, { timeout: 15_000 }).toBe(0);
      expect(await apis.inventory.count(characterId, SWORD)).toBe(1);
      expect(await apis.chars.gold.balance(characterId)).toBe(25);
      expect(errors).toEqual([]);
    },
  );
});

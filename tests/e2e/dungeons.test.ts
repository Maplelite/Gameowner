import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, MapGrid, standardEvents, STARTER_SPAWN, type EntityId } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { chunkRows, mapChunks, maps, portals, type WorldApi } from '@mmorpg/module-core-world';
import { dungeonDefs, type DungeonsApi } from '@mmorpg/module-dungeons';
import { bossDefs, mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * B7.2 and B8.4 in the browser: a player walks through a dungeon door into a copy, the HUD
 * shows the dungeon and its clock, a three-phase boss fights with its HP bar and phase on
 * screen, and the clear pays the chest the HUD shows.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

/** The starter field is the town (map 1). The cave is map 90, door portal 90 in town. */
const TOWN = 1;
const CAVE = 90;
const DOOR = 90;
const BOSS = 90;
const ADD = 91;

const bodies = new Map<number, EntityId>();
let apis: { combat: CombatApi; mobs: MobsApi; world: WorldApi; dungeons: DungeonsApi };
const probe = defineModule({
  manifest: {
    id: 'dungeons-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      dungeons: '^0.1.0',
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
      dungeons: c.modules.api<DungeonsApi>('dungeons')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  // HP, so players fight.
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 100 }),
    a,
  );
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  // The cave: an instance map that returns to the town, with a door in the town.
  await c.saveDraft(
    maps,
    maps.schema.parse({
      id: CAVE,
      width: 30,
      height: 20,
      kind: 'instance',
      return_map: TOWN,
      spawn_x: 96,
      spawn_y: 96,
    }),
    a,
  );
  for (const row of chunkRows(CAVE, new MapGrid({ width: 30, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    portals,
    portals.schema.parse({
      id: DOOR,
      map: TOWN,
      x: STARTER_SPAWN.x,
      y: STARTER_SPAWN.y,
      radius: 64,
      target_map: CAVE,
      target_x: 96,
      target_y: 96,
    }),
    a,
  );
  // A three-phase boss and its adds; the dungeon is cleared when the boss dies.
  await c.saveDraft(
    mobDefs,
    mobDefs.schema.parse({
      id: ADD,
      name: 'e2e.add',
      hp: 20,
      wander_radius: 0,
      touch_damage: 0,
      leash: 0,
    }),
    a,
  );
  await c.saveDraft(
    mobDefs,
    mobDefs.schema.parse({
      id: BOSS,
      name: 'e2e.boss',
      level: 5,
      hp: 1000,
      boss: true,
      wander_radius: 0,
      touch_damage: 0,
      leash: 0,
    }),
    a,
  );
  await c.saveDraft(
    bossDefs,
    bossDefs.schema.parse({
      mob: BOSS,
      phases: [
        { hp_below: 100, shout: 'e2e.shout.one' },
        { hp_below: 60, shout: 'e2e.shout.two', adds: [{ mob: ADD, count: 2 }] },
        { hp_below: 25, shout: 'e2e.shout.three' },
      ],
      enrage: { after_ms: 300_000, shout: 'e2e.shout.enrage' },
    }),
    a,
  );
  await c.saveDraft(
    dungeonDefs,
    dungeonDefs.schema.parse({
      id: 1,
      name: 'e2e.cave',
      map: CAVE,
      boss: BOSS,
      time_limit_s: 600,
      grace_s: 30,
      linger_s: 60,
      exit_map: TOWN,
      rewards: { gold: 123 },
    }),
    a,
  );
  const result = await c.publish(a);
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('mobs', { bossBarMs: 100 });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function join(email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

const idOf = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

describe('a dungeon and its boss in the browser (B7.2, B8.4)', () => {
  it(
    'shows the dungeon clock in the copy, the boss bar with its phase and shout, and the chest at the clear',
    { timeout: 240_000 },
    async () => {
      const ann = await join('ann@example.com', 'Ann');
      const body = bodies.get(await idOf('Ann'))!;
      // Into the copy through the door (the player presses E there; the server does the same).
      const town = apis.world.spaceOf(body)!;
      const door = apis.world.field(TOWN);
      expect(town.id).toBe(door.id);
      apis.world.moveTo(body, door.id, { x: STARTER_SPAWN.x, y: STARTER_SPAWN.y });
      expect(await apis.world.usePortalRouted(body, DOOR)).toMatchObject({ ok: true, mapId: CAVE });
      const copy = apis.world.spaceOf(body)!.id;
      expect(copy).not.toBe(apis.world.field(CAVE).id);

      // The HUD names the dungeon and counts the clock down.
      const hud = ann.locator('#dungeon-hud');
      await hud.waitFor({ timeout: 30_000 });
      await expect.poll(() => hud.getAttribute('data-state'), { timeout: 10_000 }).toBe('running');
      await expect.poll(() => hud.locator('.dungeon-clock').textContent()).toMatch(/\d+:\d\d/);

      // The boss fight: the bar shows once the boss has a target, with its phase.
      const at = apis.world.position(body)!;
      const boss = apis.mobs.spawn(copy, BOSS, { x: at.x + 40, y: at.y })!;
      apis.combat.damage(boss, 10, { source: body });
      const bar = ann.locator('#boss-hud .boss-bar');
      await bar.waitFor({ timeout: 30_000 });
      await expect.poll(() => bar.getAttribute('data-phase'), { timeout: 10_000 }).toBe('1');
      const fill = ann.locator('#boss-hud .boss-bar-fill');
      const wide = await fill.evaluate((el) => el.getBoundingClientRect().width);
      // 45 percent: phase 2 (its shout and two adds), and the bar is shorter.
      apis.combat.damage(boss, 540, { source: body });
      await expect.poll(() => bar.getAttribute('data-phase'), { timeout: 10_000 }).toBe('2');
      await expect
        .poll(() => fill.evaluate((el) => el.getBoundingClientRect().width), { timeout: 10_000 })
        .toBeLessThan(wide * 0.7);
      await expect
        .poll(
          () =>
            apis.mobs
              .mobsIn(copy)
              .filter((e) => apis.mobs.mobOf(e)!.mob === ADD && apis.mobs.mobOf(e)!.deadAt === null)
              .length,
          { timeout: 10_000 },
        )
        .toBe(2);
      await expect
        .poll(() => ann.locator('.boss-line').count(), { timeout: 10_000 })
        .toBeGreaterThan(0);
      await ann.screenshot({ path: resolve(dir, 'dungeons-boss.png') });

      // The boss dies: the run is cleared, the bar closes, and the chest shows its gold.
      apis.combat.damage(boss, 100_000, { source: body });
      await expect.poll(() => hud.getAttribute('data-state'), { timeout: 15_000 }).toBe('cleared');
      await expect.poll(() => bar.count(), { timeout: 10_000 }).toBe(0);
      await expect
        .poll(() => hud.locator('.dungeon-chest').textContent(), { timeout: 15_000 })
        .toContain('123');
      expect(
        (
          await ts.server.db.query('SELECT 1 FROM dungeons_rewards WHERE character_id = $1', [
            await idOf('Ann'),
          ])
        ).length,
      ).toBe(1);
      expect(errors).toEqual([]);
    },
  );
});

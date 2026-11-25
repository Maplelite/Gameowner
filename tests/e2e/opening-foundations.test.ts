import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import {
  FIVE_STATS,
  ITEMS,
  JOBS,
  MAPS,
  OPENING_STARTER_SKILLS,
  SHORE_SPAWN,
  TIDEWICK_SPAWN,
} from '@mmorpg/module-opening';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The opening's first block (G1) in a browser: on an empty database the first start builds
 * the opening (GAME_WORLD=opening), and a new player signs up, makes a character, and plays:
 * a Beginner at Tidewick's spawn with the club in hand and the swing on key 1, rolled stats
 * and no class bar. It walks, and the swing (key 1) and the basic attack (J) fire.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
/** Each character's body on its map. */
const bodies = new Map<number, EntityId>();
let apis: { chars: CharactersApi; inventory: InventoryApi; world: WorldApi };

const probe = defineModule({
  manifest: {
    id: 'opening-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', inventory: '^0.1.0', 'core-world': '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      world: c.modules.api<WorldApi>('core-world')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  // As the deploy image starts (GAME_WORLD=opening, SEED_EMPTY=1).
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

describe('the opening in a browser (G1)', () => {
  it(
    'signs up in the opening world and plays as a Beginner at Tidewick',
    { timeout: 180_000 },
    async () => {
      const errors: string[] = [];
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 720 } })
      ).newPage();
      page.on('pageerror', (e) => errors.push(e.message));

      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      await page.getByLabel('Email').fill('drifter@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Drifter');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const row = page.locator('.character[data-name="Drifter"]');
      await row.waitFor();
      await row.getByRole('button', { name: 'Play' }).click();
      await page.locator('#world[data-character="Drifter"]').waitFor({ timeout: 60_000 });

      // In Tidewick, level 1, a Beginner.
      await page.locator(`#world[data-map="${MAPS.shore}"]`).waitFor({ timeout: 30_000 });
      const [me] = await ts.server.db.query<{ id: number; level: number }>(
        "SELECT id, level FROM characters WHERE name = 'Drifter'",
      );
      const id = me!.id;
      expect(Number(me!.level)).toBe(1);
      const state = await apis.chars.stats.state(id);
      expect(state.jobId).toBe(JOBS.beginner);
      // Rolled stats, each in range and adding up to the dice total.
      const stats = FIVE_STATS.map((k) => apis.chars.stats.value(id, k));
      expect(stats.every((v) => v >= 4 && v <= 9)).toBe(true);
      expect(stats.reduce((a, b) => a + b, 0)).toBe(25);

      // The club in hand, and the swing on key 1 of the skill bar.
      await expect
        .poll(async () => (await apis.inventory.worn(id)).weapon?.itemId)
        .toBe(ITEMS.driftwoodClub);
      for (const [i] of OPENING_STARTER_SKILLS.entries()) {
        await page
          .locator(`#skill-bar .hud-slot[data-slot="${i}"][data-kind="skill"]`)
          .waitFor({ timeout: 15_000 });
      }

      // It starts at the spawn and can walk: holding D moves it east.
      const at = () => apis.world.position(bodies.get(id)!)!;
      // Newcomers wake on the shore (owner, 20 November); the test goes on in the village.
      expect(Math.abs(at().x - SHORE_SPAWN.x)).toBeLessThan(40);
      apis.world.moveTo(bodies.get(id)!, apis.world.field(MAPS.tidewick).id, TIDEWICK_SPAWN);
      await page.locator(`#world[data-map="${MAPS.tidewick}"]`).waitFor({ timeout: 30_000 });
      await expect.poll(() => Math.abs(at().x - TIDEWICK_SPAWN.x) < 40).toBe(true);
      await page.keyboard.down('KeyD');
      await expect.poll(() => at().x, { timeout: 15_000 }).toBeGreaterThan(TIDEWICK_SPAWN.x + 64);
      await page.keyboard.up('KeyD');

      // The swing (key 1) and the basic attack (J) go off without an error.
      await page.keyboard.press('Digit1');
      await page.keyboard.press('KeyJ');
      await page.waitForTimeout(600);
      expect(errors).toEqual([]);
    },
  );
});

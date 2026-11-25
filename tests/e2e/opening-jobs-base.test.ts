import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { SkillsApi } from '@mmorpg/module-skills';
import type { StatusEffectsApi } from '@mmorpg/module-status-effects';
import { BASE_JOBS, BASE_SKILLS, EXP_TABLE, MAPS, TIDEWICK_SPAWN } from '@mmorpg/module-opening';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The five base jobs (J1) in a browser: a Beginner plays at Tidewick, reaches level 10, takes
 * the Tollbearer by the set-job command (the club is its weapon), learns Heftstrike and Shield
 * Thump with the points of the band, and fights a dummy with keys 1 and 2: the hits land, the
 * Heft stack builds on the buff row and the Thump stuns.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const bodies = new Map<number, EntityId>();
let apis: {
  chars: CharactersApi;
  world: WorldApi;
  combat: CombatApi;
  skills: SkillsApi;
  statuses: StatusEffectsApi;
};

const probe = defineModule({
  manifest: {
    id: 'jobs-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      'core-world': '^0.1.0',
      combat: '^0.1.0',
      skills: '^0.1.0',
      'status-effects': '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      world: c.modules.api<WorldApi>('core-world')!,
      combat: c.modules.api<CombatApi>('combat')!,
      skills: c.modules.api<SkillsApi>('skills')!,
      statuses: c.modules.api<StatusEffectsApi>('status-effects')!,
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

describe('a base job in a browser (J1)', () => {
  it(
    'a Beginner becomes a Tollbearer, learns two skills and fights with keys 1 and 2',
    { timeout: 240_000 },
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
      await page.getByLabel('Email').fill('toller@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Toller');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const row = page.locator('.character[data-name="Toller"]');
      await row.waitFor();
      await row.getByRole('button', { name: 'Play' }).click();
      await page.locator('#world[data-character="Toller"]').waitFor({ timeout: 60_000 });
      await page.locator(`#world[data-map="${MAPS.shore}"]`).waitFor({ timeout: 30_000 });

      const [me] = await ts.server.db.query<{ id: number }>(
        "SELECT id FROM characters WHERE name = 'Toller'",
      );
      const id = me!.id;
      await expect.poll(() => bodies.get(id)).toBeDefined();
      // Newcomers wake on the shore (owner, 20 November); the test goes on in Tidewick.
      apis.world.moveTo(bodies.get(id)!, apis.world.field(MAPS.tidewick).id, TIDEWICK_SPAWN);
      await page.locator(`#world[data-map="${MAPS.tidewick}"]`).waitFor({ timeout: 30_000 });
      const body = bodies.get(id)!;

      // Level 10, then the set-job command; the advance gives 3 points, ten more levels 30.
      await apis.chars.progress.setLevel(id, 10);
      await ts.server.executeCommand('classes.set-job', {
        job: BASE_JOBS.tollbearer,
        character: id,
      });
      await expect.poll(async () => (await apis.skills.points(id))[1]).toBe(3);
      await apis.chars.progress.give(
        id,
        EXP_TABLE.slice(9, 19).reduce((a, b) => a + b, 0),
      );
      expect((await apis.skills.points(id))[1]).toBe(33);
      for (let i = 0; i < 10; i++) await apis.skills.learn(id, BASE_SKILLS.heftstrike);
      for (let i = 0; i < 5; i++) await apis.skills.learn(id, BASE_SKILLS.shield_thump);
      await apis.skills.setHotbar(id, 0, { kind: 'skill', ref: BASE_SKILLS.heftstrike });
      await apis.skills.setHotbar(id, 1, { kind: 'skill', ref: BASE_SKILLS.shield_thump });
      await apis.skills.sendHotbar(id, body);
      await page
        .locator('#skill-bar .hud-slot[data-slot="1"][data-kind="skill"]')
        .waitFor({ timeout: 15_000 });

      // A dummy a little to the east of the player, who faces east after walking that way.
      const space = apis.world.spaceOf(body)!.id;
      const at = apis.world.position(body)!;
      await page.keyboard.down('KeyD');
      await page.waitForTimeout(200);
      await page.keyboard.up('KeyD');
      const here = apis.world.position(body) ?? at;
      const dummy = apis.world.spawn(space, { x: here.x + 40, y: here.y });
      apis.combat.add(dummy, { kind: 'monster', maxHp: 100_000, radius: 12, stats: {} });
      const hp = () => apis.combat.health(dummy)!.hp;

      await page.keyboard.press('Digit1');
      await expect.poll(hp, { timeout: 15_000 }).toBeLessThan(100_000);
      // The blow built Heft on the buff row.
      await expect
        .poll(() => apis.statuses.list(body).find((s) => s.key === 'heft')?.stacks ?? 0, {
          timeout: 15_000,
        })
        .toBeGreaterThanOrEqual(1);

      // Shield Thump stuns it.
      await page.waitForTimeout(700);
      await page.keyboard.press('Digit2');
      await expect.poll(() => apis.statuses.has(dummy, 'stunned'), { timeout: 15_000 }).toBe(true);
      expect(errors).toEqual([]);
    },
  );
});

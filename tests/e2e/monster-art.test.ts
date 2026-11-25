import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import { mobDefs, type MobsApi } from '@mmorpg/module-mobs';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { monsterArt } from '@mmorpg/shared';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Monster art on screen (O2, O3): monsters from the art registry are drawn as sheets and as a
 * paper doll. A monster whose sheet has no death frames fades out and sinks when it dies; one
 * whose sheet has a death strip plays it and does not sink.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

let fight: CombatApi;
let mobs: MobsApi;
let world: WorldApi;

/** Reaches the server's APIs, as a game's event scripts or GM commands would. */
const probe = defineModule({
  manifest: {
    id: 'monster-art-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
    },
  },
  start(ctx) {
    fight = ctx.modules.api<CombatApi>('combat')!;
    mobs = ctx.modules.api<MobsApi>('mobs')!;
    world = ctx.modules.api<WorldApi>('core-world')!;
  },
});

const HEN = 1;
const SLIME = 2;
const SMUGGLER = 3;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  expect(await ts.server.seed()).toEqual(expect.arrayContaining(['core-world', 'characters']));
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 5000 }),
    a,
  );
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '40',
      attack_ms: 400,
      range: 72,
      animation: 'slash',
    }),
    a,
  );
  // Three monsters with the art the registry names for them: a hen (a sheet with no death
  // frames), the Tide Slime (a sheet with a death strip) and a smuggler (a paper doll).
  const art: [number, string][] = [
    [HEN, monsterArt('Runaway Hen').sprite],
    [SLIME, monsterArt('Tide Slime').sprite],
    [SMUGGLER, monsterArt('Grotto Smuggler').sprite],
  ];
  for (const [id, sprite] of art) {
    await c.saveDraft(
      mobDefs,
      mobDefs.schema.parse({
        id,
        name: `mobs.name.m${id}`,
        level: 2,
        hp: 400,
        sprite,
        wander_radius: 0,
        touch_damage: 0,
        leash: 0,
      }),
      a,
    );
    await ts.server.strings.setTranslation(`mobs.name.m${id}`, 'en', `Monster ${id}`);
  }
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('combat', { knockback: 0, flinchMs: 0 });
  // A body lies long enough to see its death.
  await ts.server.settings.set('mobs', { corpseMs: 6000 });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function join(email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 960, height: 600 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${client.url}`);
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
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

type Debug = {
  mmorpgDebug: {
    world: {
      net?: { you?: number };
      drawnBodies(): Record<
        number,
        {
          kind: string;
          animation: string | undefined;
          opacity: number;
          sunk: number;
          fade: number;
        }
      >;
    };
  };
};

const bodies = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.drawnBodies());
const you = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.net!.you!);

const at = (e: EntityId) => world.position(e)!;
const spaceOf = (e: EntityId) => world.spaceOf(e)!.id;

describe('monster art on screen (O2, O3)', () => {
  it(
    'a monster without death frames fades out and sinks; one with a death strip plays it; a paper-doll monster is drawn',
    { timeout: 180_000 },
    async () => {
      const page = await join('art@example.com', 'Artemis');
      const me = await you(page);
      const start = at(me);
      const hen = mobs.spawn(spaceOf(me), HEN, { x: start.x + 60, y: start.y })!;
      const slime = mobs.spawn(spaceOf(me), SLIME, { x: start.x + 60, y: start.y + 60 })!;
      const smuggler = mobs.spawn(spaceOf(me), SMUGGLER, { x: start.x - 60, y: start.y })!;
      await expect
        .poll(
          async () => {
            const b = await bodies(page);
            return [b[hen]?.kind, b[slime]?.kind, b[smuggler]?.kind];
          },
          { timeout: 20_000 },
        )
        .toEqual(['sheet', 'sheet', 'doll']);
      // Alive: standing whole, not sunk.
      const alive = await bodies(page);
      expect(alive[hen]).toMatchObject({ sunk: 0, fade: 1 });
      expect(alive[slime]).toMatchObject({ sunk: 0, fade: 1 });

      fight.damage(hen, 10_000);
      fight.damage(slime, 10_000);
      await expect
        .poll(async () => (await bodies(page))[hen]?.animation, { timeout: 10_000 })
        .toBe('die');
      // The hen has no death frames: its last pose sinks into the ground and fades out.
      await expect
        .poll(async () => (await bodies(page))[hen]?.sunk ?? 0, { timeout: 5000 })
        .toBeGreaterThan(0);
      await expect
        .poll(async () => (await bodies(page))[hen]?.fade ?? 1, { timeout: 5000 })
        .toBe(0);
      // The slime plays its own death strip: it does not sink or fade in the layer.
      const dead = (await bodies(page))[slime];
      expect(dead?.animation).toBe('die');
      expect(dead).toMatchObject({ sunk: 0, fade: 1 });
      expect(errors).toEqual([]);
    },
  );
});

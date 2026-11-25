import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { QuestsApi } from '@mmorpg/module-quests';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Saves a screenshot of the phone HUD for the owner (B5.9d): 844 by 390 at device scale
 * factor 2, with a few chat lines, a target and a tracked quest. It only runs when
 * `HUD_SHOT` names the file to write, so the same scenario takes the "before" picture on an
 * older build and the "after" picture on this one:
 * `HUD_SHOT=docs/art/phone-hud-after.png pnpm vitest run tests/e2e/phone-hud-shot.test.ts`.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let ctx: ModuleContext;
const errors: string[] = [];
const bodies = new Map<number, EntityId>();
let apis: { combat: CombatApi; world: WorldApi; quests: QuestsApi };

interface Mobs {
  spawn(spaceId: string, mob: number, at: { x: number; y: number }): EntityId | undefined;
  despawn(entity: EntityId): void;
}

const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};
const SLASH = 1;
const POTION = 2;
const SLIME = 1;
const Q_SLIMES = 1;

const probe = defineModule({
  manifest: {
    id: 'phone-hud-shot-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      characters: '^0.1.0',
      skills: '^0.1.0',
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
      quests: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    ctx = c;
    apis = {
      combat: c.modules.api<CombatApi>('combat')!,
      world: c.modules.api<WorldApi>('core-world')!,
      quests: c.modules.api<QuestsApi>('quests')!,
    };
  },
});
const mobs = () => ctx.modules.api<Mobs>('mobs')!;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 25 }),
    a,
  );
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_mp', kind: 'base', default_value: 200 }),
    a,
  );
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', label: 'HP', max_stat: 'max_hp', color: '#e5484d' }),
    a,
  );
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({
      key: 'mp',
      label: 'MP',
      max_stat: 'max_mp',
      color: '#3e63dd',
      hud_slot: 1,
    }),
    a,
  );
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0, primary_stat: 'max_hp' }), a);
  const skill = c.typeOf('skills.skill')!.def;
  for (const [id, name] of [
    [SLASH, 'Slash'],
    [SLASH + 10, 'Bash'],
  ] as const) {
    await c.saveDraft(
      skill,
      skill.schema.parse({
        id,
        name,
        job: 0,
        sp_per_level: 0,
        cost: { mp: 1 },
        casting: { active_ms: [0], recovery_ms: 150 },
        targeting: { shape: 'arc', range: 60 },
      }) as never,
      a,
    );
  }
  await c.saveDraft(
    useDefs,
    useDefs.schema.parse({
      key: 'potion',
      effects: [{ type: 'combat.heal', params: { amount: 30 } }],
    }),
    a,
  );
  await c.saveDraft(
    itemDefs,
    itemDefs.schema.parse({
      id: POTION,
      name: 'Potion',
      kind: 'consumable',
      max_stack: 100,
      use: 'potion',
    }),
    a,
  );
  const mob = c.typeOf('mobs.mob')!.def;
  await c.saveDraft(
    mob,
    mob.schema.parse({
      id: SLIME,
      name: 'mob.slime.name',
      hp: 5000,
      wander_radius: 0,
      touch_damage: 0,
    }) as never,
    a,
  );
  const quest = c.typeOf('quests.quest')!.def;
  await c.saveDraft(
    quest,
    quest.schema.parse({
      id: Q_SLIMES,
      name: 'quest.slimes.name',
      summary: 'quest.slimes.summary',
      level: 1,
      heading: 'main',
      steps: [{ objectives: [{ kind: 'kill', mob: SLIME, count: 2 }] }],
    }) as never,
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

async function join(email: string, name: string, options: BrowserContextOptions): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()));
  const press = (l: Locator) => (options.hasTouch ? l.tap() : l.click());
  await page.goto(`${client.url}`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await press(page.getByRole('button', { name: 'New here? Create an account' }));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await press(page.getByLabel('I accept the terms of service and the privacy policy'));
  await press(page.getByRole('button', { name: 'Create account', exact: true }));
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await press(page.getByRole('button', { name: 'Create', exact: true }));
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

const out = process.env['HUD_SHOT'];

describe.skipIf(!out)('the phone HUD screenshot', () => {
  it('saves it', { timeout: 240_000 }, async () => {
    const page = await join('ana@example.com', 'Anika', PHONE);
    const player = await join('bo@example.com', 'Bowen', {
      viewport: { width: 1280, height: 720 },
    });
    const id = (
      await ts.server.db.query<{ id: number }>("SELECT id FROM characters WHERE name = 'Anika'")
    )[0]!.id;
    await page.locator('#touch').waitFor();
    for (const text of ['Welcome to Tidewick!', 'Anyone seen the old boot?', 'Over by the pier.']) {
      await player.keyboard.press('Enter');
      await player.locator('#chat-input').fill(text);
      await player.keyboard.press('Enter');
      await player.waitForTimeout(1100);
    }
    const me = bodies.get(id)!;
    const here = apis.world.position(me)!;
    mobs().spawn(apis.world.spaceOf(me)!.id, SLIME, { x: here.x + 24, y: here.y });
    await apis.quests.start(id, Q_SLIMES);
    await page.locator('#quest-tracker').waitFor({ timeout: 20_000 });
    await page.locator('#touch-attack').tap();
    // No target panel over the game (owner, 14 November): the slime's own name and HP bar show.
    await page.waitForTimeout(1500);
    await writeFile(resolve(root, out!), await page.screenshot());
    expect(errors).toEqual([]);
  });
});

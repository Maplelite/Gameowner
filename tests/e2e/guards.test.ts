import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { MobsApi } from '@mmorpg/module-mobs';
import type { MovementApi } from '@mmorpg/module-movement';
import type { NpcsApi } from '@mmorpg/module-npcs';
import type { QuestsApi } from '@mmorpg/module-quests';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B7.1b in the browser: a town guard stands drawn with its look and a name tag, fights a
 * monster that comes near, shows an HP bar over its head once it is hurt, lies dead and stands
 * up again; an escort a quest asks for appears beside the player, only they see it, wears an HP
 * bar when a monster hurts it, the quest arrow points at the goal, and bringing the escort to
 * the goal finishes the quest.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let start: { map: number; x: number; y: number };

const GUARD = 9101;
const WARD = 9102;
const WOLF = 9101;
const Q_ESCORT = 9101;
const LOOK = 'body=lpc.male.body@body.olive head=lpc.male.heads_human_male@body.olive';

const bodies = new Map<number, EntityId>();
let apis: {
  quests: QuestsApi;
  combat: CombatApi;
  mobs: MobsApi;
  world: WorldApi;
  movement: MovementApi;
  npcs: NpcsApi;
};
const probe = defineModule({
  manifest: {
    id: 'guards-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      quests: '^0.1.0',
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
      npcs: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      quests: c.modules.api<QuestsApi>('quests')!,
      combat: c.modules.api<CombatApi>('combat')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      world: c.modules.api<WorldApi>('core-world')!,
      movement: c.modules.api<MovementApi>('movement')!,
      npcs: c.modules.api<NpcsApi>('npcs')!,
    };
  },
});

/** A designer and publisher calling the editor's routes, as the editor's forms do. */
async function editor() {
  const cookie = await signUp(ts, 'dee@example.com');
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role });
  }
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBe(200);
    return JSON.parse(text) as Record<string, unknown>;
  };
}

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const call = await editor();
  const save = (type: string, key: string | number, row: Record<string, unknown>) =>
    call('PUT', `/content/${type}/${encodeURIComponent(String(key))}`, { row, revision: 0 });
  const kit = (await call('GET', '/content/characters.starting-kit/default')) as {
    row: { map_id: number; x: number; y: number };
  };
  start = { map: kit.row.map_id, x: kit.row.x, y: kit.row.y };
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('npc.guard.name', 'Captain Rook');
  await text('npc.ward.name', 'Old Tam');
  await text('quest.ward.name', 'Safe Passage');
  await text('quest.ward.summary', 'Walk Old Tam to the signpost.');
  await save('mobs.mob', WOLF, {
    id: WOLF,
    hp: 500,
    exp: 0,
    speed: 0,
    wander_radius: 0,
    touch_damage: 0,
    aggro: 'passive',
  });
  await save('npcs.npc', GUARD, {
    id: GUARD,
    name: 'npc.guard.name',
    sprite: LOOK,
    fight: { hp: 400, attack: 15, defense: 0, aggro_radius: 260, leash: 400, respawn_ms: 3000 },
  });
  await save('npcs.npc', WARD, {
    id: WARD,
    name: 'npc.ward.name',
    sprite: LOOK,
    escort: { mode: 'follow', speed: 160, follow_distance: 50, hp: 200, left_behind_ms: 20_000 },
  });
  await call('POST', '/leases', { resource: `map:${start.map}` });
  // The guard stands left of the start, away from it.
  await save('npcs.placement', 9101, {
    id: 9101,
    npc: GUARD,
    map: start.map,
    x: start.x - 140,
    y: start.y + 20,
    facing: 'right',
  });
  await save('quests.quest', Q_ESCORT, {
    id: Q_ESCORT,
    name: 'quest.ward.name',
    summary: 'quest.ward.summary',
    steps: [
      {
        objectives: [
          {
            kind: 'escort',
            npc: WARD,
            radius: 40,
            point: { map: start.map, x: start.x + 300, y: start.y },
          },
        ],
      },
    ],
  });
  expect(await call('POST', '/publish', { note: 'guards' })).toMatchObject({ ok: true });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function join(email: string, name: string): Promise<{ page: Page; id: number }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const press = (l: Locator) => l.click();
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
  const [saved] = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  return { page, id: saved!.id };
}

type Shown = {
  entity: number;
  npc: number;
  tag: string;
  hp: number;
  bar: boolean;
};
type Debug = {
  mmorpgDebug: {
    world: {
      npcs: { shown(): Shown[] };
      drawnBodies(): Record<number, { kind: string }>;
      questArrow: { shown(): { visible: boolean; angle: number } };
    };
  };
};
const shown = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.npcs.shown());
const arrow = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.questArrow.shown());
const tagOf = async (page: Page, npc: number) => (await shown(page)).find((s) => s.npc === npc);

const at = (e: number) => {
  const p = apis.world.position(e)!;
  return { x: p.x, y: p.y };
};

describe('guards and escorts in the browser (B7.1b)', () => {
  it(
    'draws a town guard with its name, fights a monster that comes near, shows its HP bar when hurt, and stands up again after it dies',
    { timeout: 240_000 },
    async () => {
      const { page } = await join('gus@example.com', 'Gus');
      await expect
        .poll(async () => (await tagOf(page, GUARD))?.tag, { timeout: 30_000 })
        .toBe('Captain Rook');
      const guard = (await tagOf(page, GUARD))!.entity;
      expect((await tagOf(page, GUARD))!.bar).toBe(false);
      await expect
        .poll(
          () =>
            page.evaluate(
              (e) => (globalThis as unknown as Debug).mmorpgDebug.world.drawnBodies()[e]?.kind,
              guard,
            ),
          { timeout: 20_000 },
        )
        .toBe('doll');

      // A monster comes within its sight: it goes for it.
      const space = apis.world.spaceOf(guard)!.id;
      const wolf = apis.mobs.spawn(space, WOLF, { x: at(guard).x + 90, y: at(guard).y })!;
      await expect.poll(() => apis.combat.health(wolf)!.hp, { timeout: 20_000 }).toBeLessThan(500);
      // Hurt (by the wolf's hits): its bar shows over its head, part full.
      apis.combat.damage(guard, 150, { source: wolf, kind: 'true' });
      await expect
        .poll(async () => (await tagOf(page, GUARD))?.bar, { timeout: 10_000 })
        .toBe(true);
      const hurt = (await tagOf(page, GUARD))!;
      expect(hurt.hp).toBeLessThan(1);
      expect(hurt.hp).toBeGreaterThan(0.3);
      await writeFile(resolve(dir, 'guard-hp.png'), await page.screenshot());
      apis.combat.damage(wolf, 9999, { source: guard });

      // It dies, lies there with no bar, and stands up whole at its post.
      apis.combat.damage(guard, 9999, { source: null, kind: 'true' });
      await expect
        .poll(async () => (await tagOf(page, GUARD))?.bar, { timeout: 10_000 })
        .toBe(false);
      await expect.poll(() => apis.combat.health(guard)!.dead, { timeout: 10_000 }).toBe(false);
      await expect
        .poll(async () => (await tagOf(page, GUARD))?.bar, { timeout: 10_000 })
        .toBe(false);
      expect(apis.combat.health(guard)!.hp).toBe(400);
    },
  );

  it(
    'brings an escort for a quest step: only the player sees it, the arrow points at the goal, a monster hurts it, and bringing it to the goal finishes the quest',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('tam@example.com', 'Tamsin');
      const body = () => bodies.get(id)!;
      // Away from the guard, so it has no wolf to fight.
      apis.movement.teleport(body(), start.x + 100, start.y + 200);
      await apis.quests.start(id, Q_ESCORT);
      await expect
        .poll(async () => (await tagOf(page, WARD))?.tag, { timeout: 30_000 })
        .toBe('Old Tam');
      // The arrow points at the goal.
      await expect.poll(async () => (await arrow(page)).visible, { timeout: 20_000 }).toBe(true);
      // Someone else on the map does not see it.
      const other = await join('lee@example.com', 'Leeta');
      apis.movement.teleport(bodies.get(other.id)!, start.x + 100, start.y + 230);
      await other.page.waitForTimeout(1500);
      expect((await shown(other.page)).some((s) => s.npc === WARD)).toBe(false);
      // A monster hurts it: its bar shows.
      const ward = apis.npcs.escorts.of(id)[0]!.entity;
      const space = apis.world.spaceOf(ward)!.id;
      const wolf = apis.mobs.spawn(space, WOLF, { x: at(ward).x + 400, y: at(ward).y })!;
      apis.combat.damage(ward, 80, { source: wolf, kind: 'true' });
      await expect.poll(async () => (await tagOf(page, WARD))?.bar, { timeout: 10_000 }).toBe(true);
      await writeFile(resolve(dir, 'escort-hp.png'), await page.screenshot());
      // The player walks to the goal; the escort follows and arrives; the quest is done.
      apis.movement.teleport(body(), start.x + 300, start.y);
      await expect
        .poll(() => apis.quests.inState(id, Q_ESCORT, 'complete'), { timeout: 30_000 })
        .toBe(true);
      await page.locator('#quest-toast[data-kind="completed"]').waitFor({ timeout: 10_000 });
      await expect
        .poll(async () => (await tagOf(page, WARD)) === undefined, { timeout: 15_000 })
        .toBe(true);
    },
  );
});

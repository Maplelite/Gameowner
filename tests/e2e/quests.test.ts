import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { MobsApi } from '@mmorpg/module-mobs';
import type { MovementApi } from '@mmorpg/module-movement';
import type { QuestsApi } from '@mmorpg/module-quests';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B7.1's done-when in the browser: a player takes a quest from an NPC through its Quests
 * button, sees it on the tracker with the arrow pointing at the NPC first, kills monsters for
 * it (the tracker counts), hands it in for its gold, EXP and item, and a second quest makes
 * the character a knight. On a phone the tracker and the log fit the screen.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let start: { map: number; x: number; y: number };

const POTION = 1;
const SLIME = 1;
const ELDER = 1;
const Q_SLIMES = 1;
const Q_KNIGHT = 2;
const NOVICE = 0;
const KNIGHT = 1;

const bodies = new Map<number, EntityId>();
let apis: {
  quests: QuestsApi;
  combat: CombatApi;
  mobs: MobsApi;
  world: WorldApi;
  movement: MovementApi;
  inventory: InventoryApi;
  chars: CharactersApi;
};
const probe = defineModule({
  manifest: {
    id: 'quests-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      quests: '^0.1.0',
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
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
      quests: c.modules.api<QuestsApi>('quests')!,
      combat: c.modules.api<CombatApi>('combat')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      world: c.modules.api<WorldApi>('core-world')!,
      movement: c.modules.api<MovementApi>('movement')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      chars: c.modules.api<CharactersApi>('characters')!,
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
  await text('npc.elder.name', 'Elder Mira');
  await text('npc.elder.greeting', 'The slimes are bothering the village.');
  await text('mob.slime.name', 'Slime');
  await text('item.potion.name', 'Red Potion');
  await text('quest.slimes.name', 'Slime Trouble');
  await text('quest.slimes.summary', 'Drive off two slimes.');
  await text('quest.knight.name', 'The Knight’s Oath');
  await text('quest.knight.summary', 'Swear the oath.');
  await save('classes.job', NOVICE, { id: NOVICE, tier: 0 });
  await save('classes.job', KNIGHT, { id: KNIGHT, tier: 1, parent: NOVICE });
  await save('items.item', POTION, {
    id: POTION,
    name: 'item.potion.name',
    kind: 'consumable',
    max_stack: 100,
    value: 20,
  });
  await save('mobs.mob', SLIME, {
    id: SLIME,
    name: 'mob.slime.name',
    hp: 10,
    exp: 0,
    wander_radius: 0,
    touch_damage: 0,
  });
  await save('npcs.npc', ELDER, {
    id: ELDER,
    name: 'npc.elder.name',
    greeting: 'npc.elder.greeting',
    sprite: 'body=lpc.male.body@body.olive head=lpc.male.heads_human_male@body.olive',
    roles: [{ role: 'quests', params: {} }],
  });
  await call('POST', '/leases', { resource: `map:${start.map}` });
  // The elder stands to the right of the start, far enough for the arrow to show.
  await save('npcs.placement', 1, {
    id: 1,
    npc: ELDER,
    map: start.map,
    x: start.x + 260,
    y: start.y,
    facing: 'left',
  });
  await save('quests.quest', Q_SLIMES, {
    id: Q_SLIMES,
    name: 'quest.slimes.name',
    summary: 'quest.slimes.summary',
    level: 1,
    heading: 'main',
    giver: ELDER,
    turn_in: ELDER,
    steps: [{ objectives: [{ kind: 'kill', mob: SLIME, count: 2 }] }],
    rewards: { exp: 30, gold: 120, items: [{ item: POTION, quantity: 3 }] },
  });
  await save('quests.quest', Q_KNIGHT, {
    id: Q_KNIGHT,
    name: 'quest.knight.name',
    summary: 'quest.knight.summary',
    giver: ELDER,
    turn_in: ELDER,
    prerequisites: { quests: [Q_SLIMES] },
    rewards: { effects: [{ type: 'classes.set-job', params: { job: KNIGHT } }] },
  });
  expect(await call('POST', '/publish', { note: 'quests' })).toMatchObject({ ok: true });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** A phone held sideways (owner, phone-orientation). */
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

/** Signs up, makes a character and plays; on a touch screen every button is tapped. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
): Promise<{ page: Page; id: number }> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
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
  const [saved] = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  return { page, id: saved!.id };
}

/** Puts the character next to the elder (the server moves it, as a walk would). */
function goToElder(id: number) {
  apis.movement.teleport(bodies.get(id)!, start.x + 230, start.y);
}

/** A slime beside the character, killed by it. */
function killSlime(id: number) {
  const entity = bodies.get(id)!;
  const at = apis.world.position(entity)!;
  const slime = apis.mobs.spawn(apis.world.spaceOf(entity)!.id, SLIME, {
    x: at.x,
    y: at.y + 12,
  })!;
  apis.combat.damage(slime, 1000, { source: entity });
}

type Debug = {
  mmorpgDebug: { world: { questArrow: { shown(): { visible: boolean; angle: number } } } };
};
const arrow = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.questArrow.shown());

describe('quests in the browser (B7.1)', () => {
  it(
    'takes a quest from an NPC, kills for it, hands it in for its rewards, and a quest makes the character a knight',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('ana@example.com', 'Ana');
      // A new character is pointed at the first quest giver, who is marked as having a quest.
      await expect.poll(async () => (await arrow(page)).visible, { timeout: 20_000 }).toBe(true);
      expect(Math.abs((await arrow(page)).angle)).toBeLessThan(50);
      await page.locator('#npc-tags .marker[data-marker="available"]').waitFor({ timeout: 20_000 });
      await writeFile(resolve(dir, 'quest-arrow.png'), await page.screenshot());
      // The arrow is under the interface layer, so a window covers it (owner, 8 November).
      const layers = (await page.evaluate(
        "[getComputedStyle(document.getElementById('quest-arrow')).zIndex, getComputedStyle(document.getElementById('ui')).zIndex]",
      )) as [string, string];
      const [arrowZ, uiZ] = layers.map(Number);
      expect(uiZ).toBeGreaterThan(arrowZ!);

      // Next to the elder the arrow is gone; the key speaks and the Quests button shows its quests.
      goToElder(id);
      await expect.poll(async () => (await arrow(page)).visible, { timeout: 20_000 }).toBe(false);
      await page.locator('#npc-talk').waitFor({ timeout: 20_000 });
      await page.keyboard.press('KeyE');
      await page.locator('#dialogue').waitFor({ timeout: 10_000 });
      await page.locator('.dialogue-choice[data-choice="role:quests"]').click();
      const offer = page.locator('#quest-offer');
      await offer.waitFor({ timeout: 10_000 });
      // Only the first quest is offered: the knight's oath needs it done.
      expect(await offer.locator('[data-quest]').count()).toBe(1);
      expect(await offer.locator('[data-quest="1"] strong').textContent()).toBe('Slime Trouble');
      expect(await offer.textContent()).toContain('Drive off two slimes.');
      expect(await offer.textContent()).toContain('120 gold');
      await writeFile(resolve(dir, 'quest-offer.png'), await page.screenshot());
      await offer.locator('[data-accept="1"]').click();
      await offer.locator('[data-quest="1"][data-state="active"]').waitFor({ timeout: 10_000 });
      await page.locator('#quest-offer-close').click();
      await offer.waitFor({ state: 'detached' });

      // The tracker counts as the monsters die.
      const tracker = page.locator('#quest-tracker [data-tracked="1"]');
      await tracker.waitFor({ timeout: 10_000 });
      expect(await tracker.textContent()).toContain('Defeat Slime (0/2)');
      killSlime(id);
      await expect.poll(() => tracker.textContent(), { timeout: 15_000 }).toContain('(1/2)');
      killSlime(id);
      await expect
        .poll(() => tracker.getAttribute('data-state'), { timeout: 15_000 })
        .toBe('ready');
      expect(await tracker.textContent()).toContain('Ready to hand in');
      await page.locator('#npc-tags .marker[data-marker="ready"]').waitFor({ timeout: 15_000 });
      await writeFile(resolve(dir, 'quest-tracker.png'), await page.screenshot());

      // The log lists it too (the L key).
      await page.keyboard.press('KeyL');
      const log = page.locator('#quest-log');
      await log.waitFor({ timeout: 10_000 });
      expect(await log.locator('[data-quest="1"]').first().getAttribute('data-state')).toBe(
        'ready',
      );
      expect(await log.locator('#quest-detail').textContent()).toContain('Defeat Slime (2/2)');
      await page.keyboard.press('Escape');
      await log.waitFor({ state: 'detached' });

      // Handing in gives the gold, the potions and EXP, once.
      const before = await apis.chars.progress.progress(id);
      await page.keyboard.press('KeyE');
      await page.locator('#dialogue').waitFor({ timeout: 10_000 });
      await page.locator('.dialogue-choice[data-choice="role:quests"]').click();
      await offer.waitFor({ timeout: 10_000 });
      await offer.locator('[data-turn-in="1"]').click();
      await expect.poll(() => apis.chars.gold.balance(id), { timeout: 15_000 }).toBe(120);
      expect(await apis.inventory.count(id, POTION)).toBe(3);
      const after = await apis.chars.progress.progress(id);
      expect(after.level > before.level || after.exp > before.exp).toBe(true);
      await page.locator('#quest-toast[data-kind="completed"]').waitFor({ timeout: 10_000 });
      // Now the knight's oath is offered, and handing it in changes the job.
      await offer.locator('[data-quest="2"][data-state="available"]').waitFor({ timeout: 10_000 });
      await offer.locator('[data-accept="2"]').click();
      await offer.locator('[data-quest="2"][data-state="ready"]').waitFor({ timeout: 10_000 });
      expect(apis.chars.stats.ifLoaded(id)!.jobId).toBe(NOVICE);
      await offer.locator('[data-turn-in="2"]').click();
      await expect
        .poll(() => apis.chars.stats.ifLoaded(id)!.jobId, { timeout: 15_000 })
        .toBe(KNIGHT);
      const [saved] = await ts.server.db.query<{ job_id: number }>(
        'SELECT job_id FROM characters WHERE id = $1',
        [id],
      );
      expect(saved!.job_id).toBe(KNIGHT);
      expect(errors).toEqual([]);
    },
  );

  it(
    'on a phone the tracker and the log fit the screen and are tapped',
    { timeout: 180_000 },
    async () => {
      const { page, id } = await join('bo@example.com', 'Bowen', PHONE);
      await apis.quests.start(id, Q_SLIMES);
      const tracker = page.locator('#quest-tracker');
      await tracker.waitFor({ timeout: 20_000 });
      const box = (await tracker.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(844);
      expect(box.y + box.height).toBeLessThanOrEqual(390);
      // B5.9d: it sits under the top-left group, beside the Shop and Party spots, and clear
      // of the Menu button, the level and bars, and the D-pad.
      for (const other of ['#menu-button', '#hud-bar', '#touch-dpad', '#touch-chat', '#hud-gold']) {
        const o = (await page.locator(other).boundingBox())!;
        const apart =
          box.x + box.width <= o.x + 1 ||
          o.x + o.width <= box.x + 1 ||
          box.y + box.height <= o.y + 1 ||
          o.y + o.height <= box.y + 1;
        expect(apart, `the tracker and ${other}`).toBe(true);
      }
      await page.locator('#quest-tracker-open').tap();
      const log = page.locator('#quest-log');
      await log.waitFor({ timeout: 10_000 });
      const rect = (await log.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(844);
      expect(rect.y + rect.height).toBeLessThanOrEqual(390);
      for (const b of [page.locator('#quest-log-close'), page.locator('#quest-track')]) {
        const r = (await b.boundingBox())!;
        expect(r.height).toBeGreaterThanOrEqual(30);
      }
      await page.waitForTimeout(300);
      await writeFile(resolve(dir, 'quest-log-phone.png'), await page.screenshot());
      await page.locator('#quest-track').tap();
      await expect.poll(() => page.locator('#quest-track').textContent()).toBe('Track');
      await page.locator('#quest-log-close').tap();
      await log.waitFor({ state: 'detached' });
      expect(errors).toEqual([]);
    },
  );
});

import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { startingKits, statDefs } from '@mmorpg/module-characters';
import { weaponTypes } from '@mmorpg/module-combat';
import { itemDefs } from '@mmorpg/module-items';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { QuestsApi } from '@mmorpg/module-quests';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The in-game windows (menus polish): each opens from its key and from the menu bar, a window
 * dragged by its title keeps its place after it is closed and opened again, Escape closes the
 * one in front, the equipment window shows the worn weapon in its slot, and the quest window
 * shows a quest with its step progress. On a phone one Menu button opens the same windows
 * across the screen.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

const SWORD = 1;
const SLIME = 1;
const ELDER = 1;
const Q_SLIMES = 1;

let quests: QuestsApi;
const bodies = new Map<number, EntityId>();
const probe = defineModule({
  manifest: {
    id: 'menus-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { quests: '^0.1.0', 'core-world': '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    quests = c.modules.api<QuestsApi>('quests')!;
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
  const c = ts.server.content;
  const a = { author: 'test' };
  const [kit] = await c.drafts(startingKits);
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
    startingKits,
    { ...kit!.row, items: [{ item: String(SWORD), quantity: 1 }] },
    a,
  );
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('npc.elder.name', 'Elder Mira');
  await text('npc.elder.greeting', 'The slimes are bothering the village.');
  await text('mob.slime.name', 'Slime');
  await text('quest.slimes.name', 'Slime Trouble');
  await text('quest.slimes.summary', 'Drive off two slimes.');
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
  await save('quests.quest', Q_SLIMES, {
    id: Q_SLIMES,
    name: 'quest.slimes.name',
    summary: 'quest.slimes.summary',
    level: 1,
    heading: 'main',
    giver: ELDER,
    turn_in: ELDER,
    steps: [{ objectives: [{ kind: 'kill', mob: SLIME, count: 10 }] }],
    rewards: { exp: 30, gold: 120 },
  });
  expect(await call('POST', '/publish', { note: 'menus' })).toMatchObject({ ok: true });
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

/** The windows: the key that opens each, its menu button and its element. */
const WINDOWS = [
  { id: 'stats', key: 'KeyC', box: '#stats-window' },
  { id: 'inventory', key: 'KeyI', box: '#inventory-bag' },
  { id: 'equipment', key: 'KeyU', box: '#inventory-equipment' },
  { id: 'skills', key: 'KeyK', box: '#skills-window' },
  { id: 'quests', key: 'KeyL', box: '#quest-log' },
  { id: 'party', key: 'KeyP', box: '#party-window' },
  { id: 'mail', key: 'KeyM', box: '#mail' },
  { id: 'pvp', key: 'KeyH', box: '#pvp-window' },
] as const;

describe('the in-game windows', () => {
  it(
    'opens each window from its key and the menu bar, keeps a dragged place, shows the weapon and the quest',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('ana@example.com', 'Ana');
      await quests.start(id, Q_SLIMES);
      const bar = page.locator('#menu-bar');
      await bar.waitFor({ timeout: 20_000 });
      for (const w of WINDOWS) {
        const win = page.locator(w.box);
        // The key opens it and the same key shuts it; the menu button does the same.
        await page.keyboard.press(w.key);
        await win.waitFor({ timeout: 10_000 });
        await page.keyboard.press(w.key);
        await win.waitFor({ state: 'detached' });
        await bar.locator(`#menu-${w.id}`).click();
        await win.waitFor({ timeout: 10_000 });
        expect(await bar.locator(`#menu-${w.id}`).textContent()).toMatch(/\(.+\)/);
        await win
          .getByRole('button', { name: /^(Close|X)$/ })
          .first()
          .click();
        await win.waitFor({ state: 'detached' });
      }

      // A window dragged by its title keeps its place when it is shut and opened again.
      await page.keyboard.press('KeyC');
      const stats = page.locator('#stats-window');
      await stats.waitFor();
      const first = (await stats.boundingBox())!;
      // Opened, its title is not under the menu bar.
      const menu = (await page.locator('#menu-bar').boundingBox())!;
      expect(first.y).toBeGreaterThanOrEqual(menu.y + menu.height);
      const title = stats.locator('strong').first();
      const grip = (await title.boundingBox())!;
      await page.mouse.move(grip.x + 10, grip.y + 8);
      await page.mouse.down();
      await page.mouse.move(grip.x + 210, grip.y + 148, { steps: 6 });
      await page.mouse.up();
      const moved = (await stats.boundingBox())!;
      expect(Math.round(moved.x - first.x)).toBe(200);
      expect(Math.round(moved.y - first.y)).toBe(140);
      await page.keyboard.press('KeyC');
      await stats.waitFor({ state: 'detached' });
      await page.keyboard.press('KeyC');
      await stats.waitFor();
      const again = (await stats.boundingBox())!;
      expect([Math.round(again.x), Math.round(again.y)]).toEqual([
        Math.round(moved.x),
        Math.round(moved.y),
      ]);
      // The character window names the character, the level and the EXP.
      expect(await stats.locator('#stats-name').textContent()).toBe('Ana');
      await stats.locator('#stats-exp-bar').waitFor({ state: 'attached' });

      // Escape shuts the window in front, one at a time.
      await page.keyboard.press('KeyI');
      const bag = page.locator('#inventory-bag');
      await bag.waitFor();
      await page.keyboard.press('Escape');
      await bag.waitFor({ state: 'detached' });
      expect(await stats.count()).toBe(1);
      await page.keyboard.press('Escape');
      await stats.waitFor({ state: 'detached' });

      // The sword from the starting kit is worn by double-click and shows in its slot.
      await page.keyboard.press('KeyI');
      await bag.waitFor();
      await bag.locator(`[data-bag="equipment"][data-item="${SWORD}"]`).dblclick();
      await page.keyboard.press('KeyU');
      const gear = page.locator('#inventory-equipment');
      const slot = gear.locator(`[data-worn="weapon"][data-item="${SWORD}"]`);
      await slot.waitFor({ timeout: 10_000 });
      expect(await slot.getAttribute('data-tip')).toBeTruthy();
      await gear.locator('#equipment-doll[data-drawn="1"]').waitFor({ timeout: 10_000 });
      expect(await bag.locator(`[data-item="${SWORD}"]`).count()).toBe(0);
      await writeFile(resolve(dir, 'menus-equipment.png'), await page.screenshot());

      // The quest window lists the quest with its step progress and where to hand it in.
      await page.keyboard.press('KeyL');
      const log = page.locator('#quest-log');
      await log.waitFor();
      await log.locator('[data-tab="active"]').waitFor();
      await log.locator('[data-tab="nearby"]').waitFor();
      await log.locator('[data-tab="done"]').waitFor();
      const detail = log.locator('#quest-detail');
      await detail.waitFor({ timeout: 10_000 });
      const read = (await detail.textContent())!;
      expect(read).toContain('Slime Trouble');
      expect(read).toContain('Defeat Slime (0/10)');
      expect(read).toContain('120 gold');
      expect(read).toContain('Hand in to: Elder Mira');
      await log.locator('#quest-track').click();
      await page.locator('#quest-tracker [data-tracked="1"]').waitFor({ timeout: 10_000 });
      await writeFile(resolve(dir, 'menus-quests.png'), await page.screenshot());
      expect(errors).toEqual([]);
    },
  );

  it(
    'on a phone one Menu button opens the windows across the screen',
    { timeout: 180_000 },
    async () => {
      const { page } = await join('bo@example.com', 'Bowen', PHONE);
      await page.locator('#menu-button').tap();
      await page.locator('#menu-grid').waitFor();
      // The round Menu button is at the top left; the grid has Settings and Party in it, and
      // an entry is left out where its module is absent (B5.9d).
      const button = (await page.locator('#menu-button').boundingBox())!;
      expect(button.x).toBeLessThan(40);
      expect(button.y).toBeLessThan(40);
      expect(await page.locator('#menu-settings').count()).toBe(1);
      expect(await page.locator('#menu-grid [role="menuitem"]').count()).toBeGreaterThanOrEqual(6);
      await page.locator('#menu-stats').tap();
      const stats = page.locator('#stats-window');
      await stats.waitFor();
      const box = (await stats.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(844);
      expect(box.width).toBeLessThan(844 - 24);
      expect(box.y + box.height).toBeLessThanOrEqual(390);
      await writeFile(resolve(dir, 'menus-phone.png'), await page.screenshot());
      await stats.getByRole('button', { name: 'Close' }).tap();
      await stats.waitFor({ state: 'detached' });
      expect(errors).toEqual([]);
    },
  );
});

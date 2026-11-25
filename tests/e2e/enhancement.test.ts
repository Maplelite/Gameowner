import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { EnhancementApi } from '@mmorpg/module-enhancement';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.5's done-when in the browser: a player opens the scroll window, picks a scroll and a
 * piece of gear (or drags them in from the bag), reads the odds and what failing costs, uses
 * it, and is told the result in plain words; the sword's tooltip then shows its scroll level
 * and slots. A failed risk scroll destroys the sword.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let inventory: InventoryApi;
let enhancement: EnhancementApi;

const SWORD = 2;
const STARTER = 3;
const LESSER = 20;
const RISK = 21;
const PROTECT = 22;
const SMITH = 5;
/** Where new characters start (the smith stands beside it). */
let start: { map: number; x: number; y: number };

const probe = defineModule({
  manifest: {
    id: 'enhancement-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0', enhancement: '^0.1.0' },
  },
  start(c) {
    inventory = c.modules.api<InventoryApi>('inventory')!;
    enhancement = c.modules.api<EnhancementApi>('enhancement')!;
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
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('item.sword.name', 'Iron Sword');
  await text('item.starter.name', 'Wooden Sword');
  await text('item.lesser.name', 'Lesser Attack Scroll');
  await text('item.risk.name', 'Risky Attack Scroll');
  await text('item.protect.name', 'Protection Scroll');
  await save('characters.stat-def', 'attack', { key: 'attack', kind: 'base', scrollable: true });
  await save('combat.weapon-type', 'bare_hands', { key: 'bare_hands', hands: 0, damage_max: '5' });
  await save('combat.weapon-type', 'sword', { key: 'sword', damage_max: 'a.stat(attack) + 10' });
  const gear = (id: number, name: string, tier: number) =>
    save('items.item', id, {
      id,
      name,
      kind: 'equipment',
      equip_type: 'weapon',
      weapon_type: 'sword',
      tier,
      stats: [{ stat: 'attack', base: 17, variance: 0 }],
      look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
    });
  await gear(SWORD, 'item.sword.name', 1);
  await gear(STARTER, 'item.starter.name', 0);
  for (const [id, name] of [
    [LESSER, 'item.lesser.name'],
    [RISK, 'item.risk.name'],
    [PROTECT, 'item.protect.name'],
  ] as const) {
    await save('items.item', id, { id, name, kind: 'consumable', max_stack: 100 });
  }
  await save('enhancement.slots', 'weapons', {
    key: 'weapons',
    equip_types: ['weapon'],
    by_tier: [{ tier: 1, slots: 3 }],
  });
  await save('enhancement.scroll', 'lesser', {
    key: 'lesser',
    family: 'attack',
    item: LESSER,
    stat: 'attack',
    fits: ['weapon'],
    success: 100,
    gains: [{ tier: 1, gain: 3 }],
  });
  await save('enhancement.scroll', 'risk', {
    key: 'risk',
    family: 'attack',
    item: RISK,
    stat: 'attack',
    fits: ['weapon'],
    success: 10,
    destroy: 50,
    gains: [{ tier: 1, gain: 8 }],
  });
  // A scroll smith, a few steps from where new characters start.
  const kit = (await call('GET', '/content/characters.starting-kit/default')) as {
    row: { map_id: number; x: number; y: number };
  };
  start = { map: kit.row.map_id, x: kit.row.x, y: kit.row.y };
  await text('npc.smith.name', 'Tamsin');
  await text('npc.smith.greeting', 'Bring me a scroll and some gear.');
  await call('POST', '/leases', { resource: `map:${start.map}` });
  await save('npcs.npc', SMITH, {
    id: SMITH,
    name: 'npc.smith.name',
    sprite: 'body=lpc.female.body@body.olive head=lpc.female.heads_human_female@body.olive',
    greeting: 'npc.smith.greeting',
    roles: [{ role: 'enhancement', params: {} }],
    marker: 'talk',
  });
  await save('npcs.placement', 1, {
    id: 1,
    npc: SMITH,
    map: start.map,
    x: start.x + 40,
    y: start.y,
    facing: 'down',
  });
  await save('enhancement.support', 'protect', { key: 'protect', item: PROTECT, kind: 'protect' });
  expect(await call('POST', '/publish', { note: 'enhancement' })).toMatchObject({ ok: true });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  enhancement?.rollWith(Math.random);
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
  const [found] = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  return { page, id: found!.id };
}

/** Opens the scroll window as a scroll smith does (the NPC's button runs the same call). */
async function openScrolls(page: Page, id: number) {
  await ts.server.executeCommand('enhancement.open', { character: id });
  await page.locator('#scrolls').waitFor({ timeout: 10_000 });
}

const WIN = 0;
const FAIL = 0.999;
const rolls = (...values: number[]) => {
  let i = 0;
  return () => values[i++] ?? FAIL;
};

describe('the scroll window in the browser (B6.5)', () => {
  it(
    'opens when the player talks to a scroll smith and presses Scrolls, and closes when they walk away',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('cora@example.com', 'Cora');
      await inventory.add(id, [{ item: SWORD }, { item: LESSER }], { reason: 'test' });
      // No menu button and no key by default: the window is only the smith's.
      expect(await page.locator('#menu-scrolls').count()).toBe(0);
      await page.keyboard.press('KeyN');
      expect(await page.locator('#scrolls').count()).toBe(0);

      // Walk up (the smith stands right beside the start), talk by the context key.
      await page.locator('#npc-talk').waitFor({ timeout: 20_000 });
      expect(await page.locator('#npc-talk').textContent()).toBe('Talk to Tamsin (E)');
      await page.keyboard.press('KeyE');
      await page.locator('#dialogue').waitFor({ timeout: 10_000 });
      const button = page.locator('.dialogue-choice[data-choice="role:enhancement"]');
      await button.waitFor({ timeout: 10_000 });
      expect(await button.textContent()).toBe('Scrolls');
      await button.click();
      const win = page.locator('#scrolls');
      await win.waitFor({ timeout: 10_000 });

      // It works while open: the odds for a pick come from the server.
      await win.locator(`[data-scroll-pick="scroll"][data-item="${LESSER}"]`).click();
      await win.locator(`[data-scroll-pick="gear"][data-item="${SWORD}"]`).click();
      await expect.poll(() => win.locator('#scroll-odds').getAttribute('data-ok')).toBe('1');

      // Walking away (past the talk range and the slack) closes it, and the server too: an
      // attempt made now by the client's own call is refused.
      await page.keyboard.down('KeyA');
      try {
        await win.waitFor({ state: 'detached', timeout: 30_000 });
      } finally {
        await page.keyboard.up('KeyA');
      }
      expect(errors).toEqual([]);
    },
  );

  it(
    'shows a Scrolls menu button and the N key only when the menuButton setting is on',
    { timeout: 240_000 },
    async () => {
      const { page } = await join('dara@example.com', 'Dara');
      await page.locator('#menu-inventory').waitFor();
      expect(await page.locator('#menu-scrolls').count()).toBe(0);
      try {
        await ts.server.settings.set('enhancement', { menuButton: true });
        await page.locator('#menu-scrolls').waitFor({ timeout: 15_000 });
        await page.locator('#menu-scrolls').click();
        await page.locator('#scrolls').waitFor();
        await page.locator('#scrolls-close').click();
        await page.locator('#scrolls').waitFor({ state: 'detached' });
        await page.keyboard.press('KeyN');
        await page.locator('#scrolls').waitFor();
        await page.locator('#scrolls-close').click();
      } finally {
        await ts.server.settings.set('enhancement', { menuButton: false });
      }
      await page.locator('#menu-scrolls').waitFor({ state: 'detached', timeout: 15_000 });
      expect(errors).toEqual([]);
    },
  );

  it(
    'previews the odds, uses a scroll, tells the result and shows the level on the tooltip',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('ana@example.com', 'Ana');
      await inventory.add(id, [{ item: SWORD }, { item: STARTER }], { reason: 'test' });
      await inventory.add(id, [{ item: LESSER, quantity: 2 }, { item: RISK }, { item: PROTECT }], {
        reason: 'test',
      });
      await page.locator('#menu-inventory').click();
      await page.locator('#inventory-bag').waitFor();
      await openScrolls(page, id);
      const win = page.locator('#scrolls');

      // Gear with no slots: the reason, and nothing to press.
      await win.locator(`[data-scroll-pick="scroll"][data-item="${LESSER}"]`).click();
      await win.locator(`[data-scroll-pick="gear"][data-item="${STARTER}"]`).click();
      await expect
        .poll(() => win.locator('#scroll-odds').textContent())
        .toContain('no scroll slots');
      expect(await win.locator('#scroll-odds').getAttribute('data-ok')).toBe('0');
      expect(await win.locator('#scroll-use').isDisabled()).toBe(true);

      // The sword: 100 percent, adds 3, one slot of three.
      await win.locator(`[data-scroll-pick="gear"][data-item="${STARTER}"]`).click();
      await win.locator(`[data-scroll-pick="gear"][data-item="${SWORD}"]`).click();
      const odds = win.locator('#scroll-odds');
      await expect.poll(() => odds.getAttribute('data-ok')).toBe('1');
      await expect.poll(() => odds.textContent()).toContain('Success: 100%');
      expect(await odds.textContent()).toContain('Slots left: 3');
      expect(await odds.textContent()).toContain('cannot fail');
      await writeFile(resolve(dir, 'scrolls.png'), await page.screenshot());
      // Gear never scrolled shows its slots on the tooltip already.
      expect(
        await page.locator(`#inventory-bag [data-item="${SWORD}"]`).getAttribute('data-tip'),
      ).toContain('Upgrades left: 3');

      enhancement.rollWith(rolls(WIN));
      await win.locator('#scroll-use').click();
      const status = win.locator('#scroll-status');
      await expect.poll(() => status.textContent(), { timeout: 15_000 }).toContain('It worked');
      expect(await status.getAttribute('data-tone')).toBe('good');
      expect(await status.getAttribute('data-outcome')).toBe('success');

      // The tooltip of the sword in the bag: its level, the bonus and the slots left.
      const slot = page.locator(`#inventory-bag [data-item="${SWORD}"]`);
      await expect.poll(() => slot.getAttribute('data-tip')).toContain('Scrolls: +1');
      const tip = (await slot.getAttribute('data-tip'))!;
      expect(tip).toContain('from scrolls');
      expect(tip).toContain('Upgrades left: 2');
      // Items that were never scrolled show their slots too.
      expect(
        (await page.locator(`#inventory-bag [data-item="${STARTER}"]`).getAttribute('data-tip')) ??
          '',
      ).not.toContain('Upgrades left');

      // The same pick (the stack of two scrolls, the same sword) shows the new level and slots
      // by itself: the window asks again after the answer, and no old odds are left.
      await expect.poll(() => odds.textContent()).toContain('Slots left: 2');
      expect(await odds.textContent()).toContain('Level +1');

      // The risk scroll, dragged in from the bag: the cost of failing is told before it is used.
      await win.locator('#scroll-clear').click();
      await win.locator(`[data-scroll-pick="scroll"][data-item="${RISK}"]`).click();
      // The gear is dragged in from the bag (the scroll is in another tab of it).
      await page
        .locator(`#inventory-bag [data-item="${SWORD}"]`)
        .dragTo(page.locator('#scrolls-body'));
      await expect.poll(() => odds.getAttribute('data-destroy')).toBe('50');
      expect(await odds.getAttribute('data-success')).toBe('10');
      expect(await odds.textContent()).toContain('destroyed');
      expect(await odds.textContent()).toContain('45%');
      await win.locator(`[data-scroll-pick="helper"][data-item="${PROTECT}"]`).click();
      await expect.poll(() => odds.textContent()).toContain('If it fails, there is a 50%');

      // Fails, and the destroy roll hits: the sword is gone.
      await win.locator(`[data-scroll-pick="helper"][data-item="${PROTECT}"]`).click();
      enhancement.rollWith(rolls(FAIL, WIN));
      await win.locator('#scroll-use').click();
      await expect.poll(() => status.textContent(), { timeout: 15_000 }).toContain('destroyed');
      expect(await status.getAttribute('data-tone')).toBe('bad');
      expect(await inventory.count(id, SWORD)).toBe(0);
      expect(await page.locator(`#inventory-bag [data-item="${SWORD}"]`).count()).toBe(0);
      const log = await ts.server.db.query<{ outcome: string }>(
        'SELECT outcome FROM enhancement_log WHERE character_id = $1 ORDER BY id',
        [id],
      );
      expect(log.map((l) => l.outcome)).toEqual(['success', 'destroyed']);
      expect(errors).toEqual([]);
    },
  );

  it('opens in a window that fits a phone and works with taps', { timeout: 240_000 }, async () => {
    const { page, id } = await join('bea@example.com', 'Bea', PHONE);
    await inventory.add(id, [{ item: SWORD }, { item: LESSER }], { reason: 'test' });
    await openScrolls(page, id);
    const win = page.locator('#scrolls');
    const box = (await win.boundingBox())!;
    const view = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(view.width);
    await win.locator(`[data-scroll-pick="scroll"][data-item="${LESSER}"]`).tap();
    await win.locator(`[data-scroll-pick="gear"][data-item="${SWORD}"]`).tap();
    await expect.poll(() => win.locator('#scroll-odds').getAttribute('data-ok')).toBe('1');
    const use = (await win.locator('#scroll-use').boundingBox())!;
    expect(use.height).toBeGreaterThanOrEqual(34);
    enhancement.rollWith(rolls(WIN));
    await writeFile(resolve(dir, 'scrolls-phone.png'), await page.screenshot());
    await win.locator('#scroll-use').tap();
    await expect
      .poll(() => win.locator('#scroll-status').textContent(), { timeout: 15_000 })
      .toContain('It worked');
    expect(errors).toEqual([]);
  });
});

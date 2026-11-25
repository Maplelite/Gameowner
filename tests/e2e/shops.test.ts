import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.7's done-when in the browser: a shopkeeper NPC made with the editor's routes offers a
 * Shop button; the button opens the shop window; a fast double click on Buy buys one potion;
 * a sword is sold from the bag and bought back. On a PC and on a phone held sideways.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let inventory: InventoryApi;
let chars: CharactersApi;

const POTION = 1;
const SWORD = 2;
const KEEPER = 1;

const probe = defineModule({
  manifest: {
    id: 'shops-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0', characters: '^0.1.0' },
  },
  start(c) {
    inventory = c.modules.api<InventoryApi>('inventory')!;
    chars = c.modules.api<CharactersApi>('characters')!;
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
  const start = { map: kit.row.map_id, x: kit.row.x, y: kit.row.y };
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('npc.vera.name', 'Vera');
  await text('npc.vera.greeting', 'Fine goods, fair prices.');
  await text('shop.vera.name', 'Vera’s Goods');
  await text('item.potion.name', 'Red Potion');
  await text('item.sword.name', 'Iron Sword');
  await save('characters.stat-def', 'attack', { key: 'attack', kind: 'base' });
  await save('combat.weapon-type', 'bare_hands', { key: 'bare_hands', hands: 0, damage_max: '5' });
  await save('combat.weapon-type', 'sword', { key: 'sword', damage_max: 'a.stat(attack) + 10' });
  await save('items.item', POTION, {
    id: POTION,
    name: 'item.potion.name',
    kind: 'consumable',
    max_stack: 100,
    value: 20,
  });
  await save('items.item', SWORD, {
    id: SWORD,
    name: 'item.sword.name',
    kind: 'equipment',
    equip_type: 'weapon',
    weapon_type: 'sword',
    stats: [{ stat: 'attack', base: 17, variance: 5 }],
    look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
    value: 400,
  });
  await save('shops.shop', 1, { id: 1, name: 'shop.vera.name' });
  await save('shops.entry', 1, { id: 1, shop: 1, item: POTION, price: 50, sort: 1 });
  await save('shops.entry', 2, { id: 2, shop: 1, item: SWORD, price: 500, sort: 2 });
  await save('npcs.npc', KEEPER, {
    id: KEEPER,
    name: 'npc.vera.name',
    sprite:
      'body=lpc.male.body@body.olive head=lpc.male.heads_human_male@body.olive hair_front=lpc.male.hair_plain@hair.blonde torso=lpc.male.torso_clothes_longsleeve@cloth.purple legs=lpc.male.legs_pants@cloth.brown',
    greeting: 'npc.vera.greeting',
    roles: [{ role: 'shop', params: { shop: '1' } }],
    marker: 'talk',
  });
  await call('POST', '/leases', { resource: `map:${start.map}` });
  await save('npcs.placement', 1, {
    id: 1,
    npc: KEEPER,
    map: start.map,
    x: start.x + 40,
    y: start.y,
    facing: 'down',
  });
  expect(await call('POST', '/publish', { note: 'shops' })).toMatchObject({ ok: true });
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
  const [found] = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  return { page, id: found!.id };
}

type Shown = { entity: number; npc: number };
type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      npcs: { shown(): Shown[] };
      net?: { remote(id: number): { x: number; y: number; z: number } | undefined };
    };
  };
};

/** Where on the page the shopkeeper's body is drawn. */
async function keeperAt(page: Page): Promise<{ x: number; y: number }> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (npc) =>
            (globalThis as unknown as Debug).mmorpgDebug.world.npcs
              .shown()
              .some((s) => s.npc === npc),
          KEEPER,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
  return page.evaluate((npc) => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const entity = world.npcs.shown().find((s) => s.npc === npc)!.entity;
    const at = world.net!.remote(entity)!;
    const ndc = stage.view.project(at, at.z + 24);
    const rect = stage.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((ndc.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - ndc.y) / 2) * rect.height,
    };
  }, KEEPER);
}

const gold = (id: number) => chars.gold.balance(id);
const count = (id: number, item: number) => inventory.count(id, item);

/** Walks the whole trip on a page; `touch` taps and double taps instead of clicking. */
async function trip(page: Page, id: number, touch: boolean, shot: string) {
  await chars.gold.change(id, 1000, 'test');
  await inventory.add(id, [{ item: SWORD }], { reason: 'test' });
  const press = (l: Locator) => (touch ? l.tap() : l.click());
  // Speak to the shopkeeper, and choose its Shop button.
  const dialogue = page.locator('#dialogue');
  // A busy machine can miss a click while the page is still settling: speak up to 3 times.
  for (let i = 0; i < 3 && !(await dialogue.isVisible()); i++) {
    const at = await keeperAt(page);
    if (touch) await page.touchscreen.tap(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
    await dialogue.waitFor({ timeout: 6000 }).catch(() => {});
  }
  await dialogue.waitFor({ timeout: 10_000 });
  const shopButton = page.locator('.dialogue-choice[data-choice="role:shop"]');
  expect(await shopButton.textContent()).toBe('Shop');
  await press(shopButton);
  const shop = page.locator('#shop');
  await shop.waitFor({ timeout: 10_000 });
  await page.locator('#dialogue').waitFor({ state: 'detached' });
  expect(await page.locator('#shop-title').textContent()).toBe('Vera’s Goods');
  await expect.poll(() => shop.getAttribute('data-shop')).toBe('1');
  expect(await page.locator('#shop-gold').getAttribute('data-gold')).toBe('1000');
  const box = (await shop.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);

  // Buy: choose the potion, then a fast double click on Buy buys one.
  await press(page.locator('[data-entry="1"]'));
  const buy = page.locator('#shop-buy');
  expect(await buy.isEnabled()).toBe(true);
  if (touch) {
    const b = (await buy.boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(34);
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  } else {
    await buy.dblclick();
  }
  await expect.poll(() => page.locator('#shop-notice').textContent()).toContain('Bought 1');
  await expect.poll(() => gold(id)).toBe(950);
  // Let any second buy that was on its way arrive, then count: one potion.
  await page.waitForTimeout(800);
  expect(await count(id, POTION)).toBe(1);
  expect(await gold(id)).toBe(950);
  expect(await page.locator('#shop-gold').getAttribute('data-gold')).toBe('950');
  // A click a moment later is a new purchase.
  await press(buy);
  await expect.poll(() => count(id, POTION)).toBe(2);
  expect(await gold(id)).toBe(900);
  // The card a tap opens carries Buy too, so a phone never scrolls for the button (owner,
  // 15 November: "How do I buy an item?"). A moment after the last buy: the server holds a
  // buy that follows another at once ("Not so fast").
  await page.waitForTimeout(1200);
  await press(page.locator('[data-entry="1"]'));
  await press(page.locator('[data-action="buy"]'));
  await expect.poll(() => count(id, POTION)).toBe(3);
  expect(await gold(id)).toBe(850);
  await chars.gold.change(id, 50, 'test');
  await expect.poll(() => gold(id)).toBe(900);

  // Sell: the sword goes for a quarter of its value.
  await press(page.locator('[data-tab-button="sell"]'));
  await press(page.locator('#shop [data-item="2"]'));
  await press(page.locator('#shop-sell'));
  await expect.poll(() => page.locator('#shop-notice').textContent()).toContain('Sold 1');
  await expect.poll(() => count(id, SWORD)).toBe(0);
  expect(await gold(id)).toBe(1000);

  // Buy back: at the price it was sold for.
  await press(page.locator('[data-tab-button="buyback"]'));
  await press(page.locator('#shop [data-buyback]'));
  await page.waitForTimeout(300);
  await writeFile(resolve(dir, shot), await page.screenshot());
  await press(page.locator('#shop-buyback'));
  await expect.poll(() => count(id, SWORD)).toBe(1);
  expect(await gold(id)).toBe(900);
  await expect.poll(() => page.locator('#shop-notice').textContent()).toContain('Bought back 1');
  expect(await page.locator('#shop [data-buyback]').count()).toBe(0);

  // A refusal reads in the window: not enough gold.
  await chars.gold.change(id, -(await gold(id)), 'test');
  await press(page.locator('[data-tab-button="buy"]'));
  await press(page.locator('[data-entry="2"]'));
  await page.waitForTimeout(500);
  await press(page.locator('#shop-buy'));
  await expect.poll(() => page.locator('#shop-notice').textContent()).toContain('500 gold');
  expect(await page.locator('#shop-notice').getAttribute('data-refused')).toBe('1');

  // Escape (or Close) puts the window away.
  if (touch) await press(page.locator('#shop-close'));
  else await page.keyboard.press('Escape');
  await shop.waitFor({ state: 'detached' });
  expect(await count(id, POTION)).toBe(3);
}

describe('the shop window in the browser (B6.7)', () => {
  it(
    'talks to a shopkeeper, buys a potion once by a fast double click, sells a sword and buys it back',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('ana@example.com', 'Ana');
      await trip(page, id, false, 'shop.png');
      expect(errors).toEqual([]);
    },
  );

  it(
    'does the same on a phone, with taps, in a window that fits the screen',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('bo@example.com', 'Bowen', PHONE);
      await trip(page, id, true, 'shop-phone.png');
      expect(errors).toEqual([]);
    },
  );
});

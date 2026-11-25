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
 * B7.10 in the browser: an auctioneer NPC made with the editor's routes offers an Auction House
 * button; one player lists a sword from the Sell tab (picked by a double click in the bag), with
 * the fee and the tax shown; another finds it by name, buys it after the confirmation, and both
 * get their mail.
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
    id: 'auction-e2e-probe',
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
  await ts.server.settings.set('trade', { goldTax: 2.5 });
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
  await save('npcs.npc', KEEPER, {
    id: KEEPER,
    name: 'npc.vera.name',
    sprite:
      'body=lpc.male.body@body.olive head=lpc.male.heads_human_male@body.olive hair_front=lpc.male.hair_plain@hair.blonde torso=lpc.male.torso_clothes_longsleeve@cloth.purple legs=lpc.male.legs_pants@cloth.brown',
    greeting: 'npc.vera.greeting',
    roles: [{ role: 'auction', params: {} }],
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
  expect(await call('POST', '/publish', { note: 'auction' })).toMatchObject({ ok: true });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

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

async function talk(page: Page) {
  const dialogue = page.locator('#dialogue');
  for (let i = 0; i < 3 && !(await dialogue.isVisible()); i++) {
    const at = await keeperAt(page);
    await page.mouse.click(at.x, at.y);
    await dialogue.waitFor({ timeout: 6000 }).catch(() => {});
  }
  const button = page.locator('.dialogue-choice[data-choice="role:auction"]');
  expect(await button.textContent()).toBe('Auction House');
  await button.click();
  await page.locator('#auction-window').waitFor({ timeout: 10_000 });
}

const gold = (id: number) => chars.gold.balance(id);
const subjects = async (id: number) =>
  (
    await ts.server.db.query<{ subject: string }>(
      'SELECT subject FROM mail_messages WHERE character_id = $1 ORDER BY id',
      [id],
    )
  ).map((r) => r.subject);

describe('the auction house (B7.10)', () => {
  it(
    'lists from the bag, finds by name, buys after asking, and pays by mail',
    { timeout: 300_000 },
    async () => {
      const ana = await join('aana@example.com', 'Aana');
      const bob = await join('abob@example.com', 'Abob');
      await inventory.add(ana.id, [{ item: SWORD }], { reason: 'test' });
      await chars.gold.change(ana.id, 100, 'test');
      await chars.gold.change(bob.id, 5000, 'test');

      // Ana lists the sword for 2,000: the fee (20) and the tax (50) are shown first.
      await talk(ana.page);
      await ana.page.locator(`[data-bag][data-item="${SWORD}"]`).dblclick({ timeout: 15_000 });
      await ana.page.locator('#auction-sell-name').waitFor();
      expect(await ana.page.locator('#auction-sell-name').textContent()).toBe('Iron Sword');
      await ana.page.locator('#auction-price').fill('2000');
      expect(await ana.page.locator('#auction-fee').textContent()).toBe(
        'Fee 20 gold, kept even if it does not sell. Lasts 48 hours.',
      );
      expect(await ana.page.locator('#auction-tax').textContent()).toBe(
        'Gold tax 2.50% on the sale: you get 1,950 gold.',
      );
      await writeFile(resolve(dir, 'auction-sell.png'), await ana.page.screenshot());
      await ana.page.locator('#auction-list').click();
      await expect.poll(() => inventory.count(ana.id, SWORD), { timeout: 10_000 }).toBe(0);
      expect(await gold(ana.id)).toBe(80);
      await ana.page.locator('#auction-tab-mine').click();
      await expect
        .poll(() => ana.page.locator('[data-auction-cancel]').count(), { timeout: 10_000 })
        .toBe(1);
      expect(await ana.page.locator('#auction-slots').textContent()).toBe('Listings 1 of 10');

      // Bob searches by name and buys it, after the confirmation.
      await talk(bob.page);
      await bob.page.locator('#auction-text').fill('iron');
      await bob.page.locator('#auction-search').click();
      const tile = bob.page.locator('[data-auction-row]');
      await expect.poll(() => tile.count(), { timeout: 10_000 }).toBe(1);
      await writeFile(resolve(dir, 'auction-browse.png'), await bob.page.screenshot());
      // The tile opens the listing: its card, the try-on on Bob, then Buy asks first.
      await tile.click();
      await bob.page.locator('#auction-card').waitFor();
      expect(await bob.page.locator('#auction-card').textContent()).toContain('Iron Sword');
      await expect
        .poll(() => bob.page.locator('#auction-try-on').getAttribute('data-ready'), {
          timeout: 10_000,
        })
        .toBe('yes');
      await writeFile(resolve(dir, 'auction-chosen.png'), await bob.page.screenshot());
      const buy = bob.page.locator('[data-auction-buy]');
      await buy.click();
      expect(await bob.page.locator('#auction-buy-ask').textContent()).toContain(
        'Buy Iron Sword x1 for 2,000 gold?',
      );
      await bob.page.locator('#auction-buy-yes').click();
      await expect.poll(() => gold(bob.id), { timeout: 10_000 }).toBe(3000);
      await expect.poll(() => tile.count(), { timeout: 10_000 }).toBe(0);
      expect(await subjects(bob.id)).toContain('auction.mail.won.subject');
      expect(await subjects(ana.id)).toContain('auction.mail.sold.subject');
      // Walking away is the window's close: the close button closes it.
      await bob.page
        .locator('#auction-window [aria-label="Close"], #auction-window button:has-text("X")')
        .first()
        .click();
      await bob.page.locator('#auction-window').waitFor({ state: 'detached', timeout: 10_000 });
      expect(errors).toEqual([]);
    },
  );
});

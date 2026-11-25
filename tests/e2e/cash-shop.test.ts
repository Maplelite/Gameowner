import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { CashApi } from '../../modules/cash-shop/src/index.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { signUp } from '../support/accounts.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The cash shop in the browser (B7.11): the shop opened with its key, a random-colour costume
 * with every chance shown and tried on, the first-purchase notice, Buy, the prize card, the locker
 * to the bag; a megaphone asking for its line and its banner; and the dyer's window with its
 * confirmation.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let chars: CharactersApi;
let inv: InventoryApi;
let cash: CashApi;
const HAT = 9100;
const HAT_RED = 9101;
const HAT_NAVY = 9102;
const HAT_GOLD = 9103;
const MEGA = 9110;
const DYE = 9120;

const probe = defineModule({
  manifest: {
    id: 'cash-e2e-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { characters: '^0.1.0', inventory: '^0.1.0', 'cash-shop': '^0.1.0' },
  },
  start(c) {
    chars = c.modules.api<CharactersApi>('characters')!;
    inv = c.modules.api<InventoryApi>('inventory')!;
    cash = c.modules.api<CashApi>('cash-shop')!;
  },
});

async function editor() {
  const cookie = await signUp(ts, 'tdee@example.com');
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: 'tdee@example.com', role });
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
  expect(
    (await ts.server.content.publish({ author: 'test' })).issues.filter(
      (i) => i.severity === 'error',
    ),
  ).toEqual([]);
  const call = await editor();
  const save = (type: string, key: string | number, row: Record<string, unknown>) =>
    call('PUT', `/content/${type}/${encodeURIComponent(String(key))}`, { row, revision: 0 });
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  // A bandana sold with a random colour (gold rare), a megaphone and two dye tickets.
  const colours: [number, string, string, boolean][] = [
    [HAT_RED, 'red', 'Red', false],
    [HAT_NAVY, 'navy', 'Navy', false],
    [HAT_GOLD, 'yellow', 'Gold', true],
  ];
  await text('item.cbandana.name', 'Bandana');
  await save('items.item', HAT, { id: HAT, name: 'item.cbandana.name', kind: 'misc' });
  for (const [id, palette, name] of colours) {
    await text(`item.cbandana.${palette}`, `Bandana (${name})`);
    await save('items.item', id, {
      id,
      name: `item.cbandana.${palette}`,
      kind: 'costume',
      equip_type: 'hat',
      look: [{ layer: 'hat', part: 'lpc.{body}.hat_bandana', palette: `cloth.${palette}` }],
    });
  }
  await save('cash-shop.box', HAT, {
    item: HAT,
    open_on_buy: true,
    prizes: colours.map(([item, colour, , rare]) => ({ item, colour, rare })),
  });
  await save('cash-shop.entry', 1, {
    id: 1,
    tab: 'boxes',
    item: HAT,
    price: 2000,
    badges: ['new'],
  });
  await text('item.cmega.name', 'Megaphone');
  await save('items.use', 'cmega', {
    key: 'cmega',
    effects: [{ type: 'cash-shop.megaphone', params: { scope: 'world' } }],
  });
  await save('items.item', MEGA, {
    id: MEGA,
    name: 'item.cmega.name',
    kind: 'consumable',
    use: 'cmega',
    max_stack: 100,
  });
  await save('cash-shop.entry', 2, { id: 2, tab: 'use', item: MEGA, price: 300 });
  await text('item.cdye.name', 'Costume Dye (Navy)');
  await save('items.use', 'cdye', {
    key: 'cdye',
    effects: [{ type: 'cash-shop.dye', params: { colour: 'navy' } }],
  });
  await save('items.item', DYE, {
    id: DYE,
    name: 'item.cdye.name',
    kind: 'consumable',
    use: 'cdye',
  });
  expect(await call('POST', '/publish', { note: 'cash' })).toMatchObject({ ok: true });
  await ts.server.settings.set('cash-shop', {
    verifiedOnly: false,
    buying: true,
    megaphoneLevel: 1,
  });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const press = (l: Locator) => (options.hasTouch ? l.tap() : l.click());
  await page.goto(client.url);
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

const idOf = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

describe('the cash shop (B7.11)', () => {
  it(
    'buys a random-colour costume after the odds, the notice and a confirmation, and takes it',
    { timeout: 300_000 },
    async () => {
      const page = await join('cshop@example.com', 'Cshop');
      const id = await idOf('Cshop');
      const account = await chars.service.accountOf(id);
      await cash.grant(account, 5000, 'bonus', 'test');
      await page.keyboard.press('KeyO');
      await page.locator('#cash-shop').waitFor({ timeout: 15_000 });
      await expect
        .poll(() => page.locator('#cash-balance').getAttribute('data-bonus'), { timeout: 10_000 })
        .toBe('5000');
      await page.locator('#cash-tab-boxes').click();
      await page.locator('[data-cash-entry="1"]').click();
      // Every chance shown first: 40%, 40% and the rare gold 20%.
      const odds = page.locator('#cash-odds [data-chance]');
      await expect.poll(() => odds.count()).toBe(3);
      expect(
        await odds.evaluateAll((els) => els.map((e) => e.getAttribute('data-chance'))),
      ).toEqual(['0.4', '0.4', '0.2']);
      await page.locator(`[data-cash-odd="${HAT_GOLD}"]`).click();
      await expect
        .poll(() => page.locator('#cash-try-on').getAttribute('data-ready'), { timeout: 10_000 })
        .toBe('yes');
      await writeFile(resolve(dir, 'cash-detail.png'), await page.screenshot());
      await page.locator('#cash-buy').click();
      await page.locator('#cash-notice-ok').click();
      await page.locator('#cash-buy').click();
      await page.locator('#cash-yes').click();
      await page.locator('#cash-won').waitFor({ timeout: 15_000 });
      expect(await page.locator('#cash-won-name').textContent()).toMatch(
        /^Bandana \((Red|Navy|Gold)\)$/,
      );
      await writeFile(resolve(dir, 'cash-won.png'), await page.screenshot());
      await page.locator('#cash-won-ok').click();
      await page.locator('#cash-tab-locker').click();
      await page.locator('[data-cash-take]').first().click();
      await expect
        .poll(
          async () =>
            (await inv.count(id, HAT_RED)) +
            (await inv.count(id, HAT_NAVY)) +
            (await inv.count(id, HAT_GOLD)),
          { timeout: 10_000 },
        )
        .toBe(1);
      expect((await cash.wallet(account)).bonus).toBe(3000);
      await page.keyboard.press('KeyO');
      await page.locator('#cash-shop').waitFor({ state: 'detached' });

      // A megaphone asks for its line, and the world sees the banner.
      await inv.add(id, [{ item: MEGA }], { reason: 'test' });
      if (!(await page.locator('button[data-tab="consumable"]').isVisible())) {
        await page.keyboard.press('KeyI');
      }
      await page.locator('button[data-tab="consumable"]').click();
      await page.locator(`[data-bag][data-item="${MEGA}"]`).dblclick({ timeout: 15_000 });
      await page.locator('#use-prompt-input').fill('Selling bandanas!');
      await page.locator('#use-prompt-ok').click();
      await page.locator('#megaphone-banner').waitFor({ timeout: 10_000 });
      expect(await page.locator('#megaphone-banner').textContent()).toBe(
        'Cshop: Selling bandanas!',
      );
      expect(await inv.count(id, MEGA)).toBe(0);

      // The dyer: choose the bandana and the navy ticket, confirm, and it is navy.
      const navy = await inv.count(id, HAT_NAVY);
      if (navy > 0) await inv.remove(id, HAT_NAVY, navy, { reason: 'test' });
      await inv.add(id, [{ item: HAT_RED }, { item: DYE }], { reason: 'test' });
      cash.openDye(id);
      await page.locator('#dye-window').waitFor({ timeout: 10_000 });
      await page.locator(`#dye-costumes [data-dye-item="${HAT_RED}"]`).first().click();
      await page.locator(`#dye-tickets [data-dye-item="${DYE}"]`).click();
      await page.locator('#dye-do').click();
      expect(await page.locator('#cash-confirm').textContent()).toContain(
        'Use Costume Dye (Navy) on Bandana (Red)? The ticket is used up.',
      );
      await writeFile(resolve(dir, 'cash-dye.png'), await page.screenshot());
      await page.locator('#cash-yes').click();
      await expect.poll(() => inv.count(id, HAT_NAVY), { timeout: 10_000 }).toBe(1);
      expect(await inv.count(id, DYE)).toBe(0);
      expect(errors).toEqual([]);
    },
  );
});

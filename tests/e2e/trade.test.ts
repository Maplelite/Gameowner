import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { signUp } from '../support/accounts.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Trade in the browser (B7.6, B7.6c): Trade in the player menu, the request prompt, the window
 * with both sides, adding an item and gold, the tax shown, Lock and Trade on both, and the swap.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let chars: CharactersApi;
let inv: InventoryApi;

const probe = defineModule({
  manifest: {
    id: 'trade-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', inventory: '^0.1.0', items: '^0.1.0' },
  },
  start(c) {
    chars = c.modules.api<CharactersApi>('characters')!;
    inv = c.modules.api<InventoryApi>('inventory')!;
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
  await call('PUT', `/strings/en/${encodeURIComponent('item.tsword.name')}`, {
    text: 'Iron Sword',
  });
  await call('PUT', '/content/items.item/9001', {
    row: {
      id: 9001,
      name: 'item.tsword.name',
      kind: 'equipment',
      equip_type: 'weapon',
      value: 400,
    },
    revision: 0,
  });
  await call('POST', '/publish', {});
  await ts.server.settings.set('trade', { goldTax: 2.5 });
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

type Debug = {
  mmorpgDebug: {
    playerUi: {
      getState(): { openMenu(c: number, at: { x: number; y: number }): void };
      setState(s: { menu: null }): void;
    };
    ui: { getState(): { setSetting(k: string, v: unknown): void } };
  };
};

const idOf = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

/** Opens `page`'s player menu on character `of` and picks an entry. */
async function pick(page: Page, of: number, action: string) {
  await page.evaluate(
    (c) =>
      (globalThis as unknown as Debug).mmorpgDebug.playerUi
        .getState()
        .openMenu(c, { x: 400, y: 300 }),
    of,
  );
  await page.locator(`#player-menu [data-action="${action}"]`).click({ timeout: 15_000 });
}

describe('trade (B7.6)', () => {
  it(
    'asks from the player menu, accepts from the prompt, swaps an item and gold less the tax',
    { timeout: 300_000 },
    async () => {
      const ana = await join('tana@example.com', 'Tana');
      const bob = await join('tbob@example.com', 'Tbob');
      const anaId = await idOf('Tana');
      const bobId = await idOf('Tbob');
      // A tradable item from the game's own content, and some gold.
      const item = { id: 9001 };
      await inv.add(anaId, [{ item: item.id }], { reason: 'test' });
      await chars.gold.change(bobId, 1000, 'test');

      await pick(ana, bobId, 'trade.request');
      await bob.locator('#trade-invite').waitFor({ timeout: 15_000 });
      expect(await bob.locator('#trade-invite-text').textContent()).toBe('Tana wants to trade.');
      await bob.locator('#trade-accept').click();
      for (const page of [ana, bob])
        await page.locator('#trade-window').waitFor({ timeout: 15_000 });

      // Ana adds her item; Bob puts in 1,000 gold, and both see the 2.5% tax (25).
      // Ana puts her sword in three ways: from the window's own bag, by double-clicking it in the
      // bag (which the trade opened), and by dragging it from the bag onto a slot. A click on her
      // slot takes it back each time.
      const mine = ana.locator('#trade-mine [data-trade-item]');
      const bagSlot = ana.locator(`[data-bag][data-item="${item.id}"]`);
      await ana.locator(`#trade-bag [data-trade-bag="${item.id}"]`).click({ timeout: 15_000 });
      await expect.poll(() => mine.count(), { timeout: 10_000 }).toBe(1);
      expect(await mine.getAttribute('title')).toBe('Iron Sword');
      await mine.click();
      await expect.poll(() => mine.count(), { timeout: 10_000 }).toBe(0);
      await bagSlot.dblclick({ timeout: 15_000 });
      await expect.poll(() => mine.count(), { timeout: 10_000 }).toBe(1);
      await mine.click();
      await expect.poll(() => mine.count(), { timeout: 10_000 }).toBe(0);
      await bagSlot.dragTo(ana.locator('#trade-mine [data-trade-slot="0"]'));
      await expect.poll(() => mine.count(), { timeout: 10_000 }).toBe(1);
      await bob.locator('#trade-gold').fill('1000');
      await bob.locator('#trade-gold').blur();
      await expect
        .poll(
          () => ana.locator('#trade-theirs [data-trade-gold]').getAttribute('data-trade-gold'),
          {
            timeout: 10_000,
          },
        )
        .toBe('1000');
      await expect
        .poll(() => bob.locator('#trade-theirs [data-trade-item]').count(), { timeout: 10_000 })
        .toBe(1);
      expect(await bob.locator('#trade-tax-note').textContent()).toBe(
        'Gold tax 2.50%: Tana gets 975.',
      );
      await writeFile(resolve(dir, 'trade.png'), await bob.screenshot());

      for (const page of [ana, bob]) await page.locator('#trade-lock').click();
      for (const page of [ana, bob]) {
        await expect
          .poll(() => page.locator('#trade-confirm').isDisabled(), { timeout: 10_000 })
          .toBe(false);
      }
      for (const page of [ana, bob]) await page.locator('#trade-confirm').click();
      for (const page of [ana, bob]) {
        await page.locator('#trade-window').waitFor({ state: 'detached', timeout: 15_000 });
      }
      expect(await inv.count(bobId, item.id)).toBe(1);
      expect(await inv.count(anaId, item.id)).toBe(0);
      const gold = async (id: number) =>
        Number(
          (
            await ts.server.db.query<{ gold: string }>(
              'SELECT gold FROM characters WHERE id = $1',
              [id],
            )
          )[0]!.gold,
        );
      expect(await gold(anaId)).toBe(975);
      expect(await gold(bobId)).toBe(0);
      expect(errors).toEqual([]);
    },
  );
});

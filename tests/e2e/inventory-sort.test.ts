import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { itemDefs } from '@mmorpg/module-items';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The bag's Sort button in the browser (owner, 8 November: "sort does nothing"): stacks of
 * one item merge, items pack from the first slot with no gaps, and they come in the
 * documented order (kind, item id, grade, bigger stack first). A refusal shows its reason.
 */

const root = resolve(import.meta.dirname, '../..');
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let ctx: ModuleContext;
const errors: string[] = [];

const probe = defineModule({
  manifest: { id: 'probe', version: '1.0.0', layer: 'gameplay', requires: { inventory: '^0.1.0' } },
  start(c) {
    ctx = c;
  },
});
const inventory = () => ctx.modules.api<InventoryApi>('inventory')!;

// Item ids are deliberately not in kind order: the arrow has the lowest id.
const ARROW = 1;
const ETHER = 2;
const POTION = 3;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  for (const s of [
    { key: 'max_hp', kind: 'base', default_value: 100 },
    { key: 'max_mp', kind: 'base', default_value: 50 },
  ]) {
    await c.saveDraft(statDefs, statDefs.schema.parse(s), a);
  }
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', label: 'HP', max_stat: 'max_hp', color: '#e5484d' }),
    a,
  );
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0 }), a);
  const item = (row: Record<string, unknown>) =>
    c.saveDraft(itemDefs, itemDefs.schema.parse(row), a);
  await item({ id: ARROW, name: 'Arrow', kind: 'ammo', ammo_type: 'arrow', max_stack: 2000 });
  await item({ id: ETHER, name: 'Ether', kind: 'consumable', max_stack: 100 });
  await item({ id: POTION, name: 'Red Potion', kind: 'consumable', max_stack: 100 });
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** Logs in, creates a character on the creation screen and plays it. */
async function join(email: string, name: string): Promise<Page> {
  await signUp(ts, email);
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 720 } })
  ).newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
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

type Debug = { mmorpgDebug: { game: { getState(): { world: { characterId: number } | null } } } };
const characterIdOf = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as Debug).mmorpgDebug.game.getState().world!.characterId,
  );

/** What the consumable tab shows: [slot, item, quantity] of every filled slot. */
const shown = (page: Page) =>
  page.evaluate<number[][]>(`[...document.querySelectorAll(
    '#inventory-bag [data-bag="consumable"]:not([data-item=""])')]
    .map((e) => [Number(e.dataset.slot), Number(e.dataset.item), Number(e.dataset.quantity)])`);

describe('sorting the bag in the browser', () => {
  it(
    'merges stacks, packs the items from the first slot and puts them in order',
    { timeout: 180_000 },
    async () => {
      const page = await join('ana@example.com', 'Ana');
      const id = await characterIdOf(page);
      const give = (item: number, quantity: number) =>
        ts.server.executeCommand('inventory.give', { character: id, item, quantity });
      // Two part stacks of the potion far apart, and items out of order with gaps.
      await give(POTION, 30);
      await inventory().split(id, 'consumable', 0, 10, 17);
      await give(ARROW, 7);
      await give(ETHER, 3);
      const held = async () =>
        (await ts.server.db.query<{ slot: number; item_id: number }>(
          `SELECT slot, item_id FROM inventory_items WHERE character_id = $1
           AND place = 'bag' AND tab = 'consumable'`,
          [id],
        ))!;
      const at = async (item: number) => (await held()).find((x) => x.item_id === item)!.slot;
      await inventory().move(id, 'consumable', await at(ARROW), 9);
      await inventory().move(id, 'consumable', await at(ETHER), 4);

      await page
        .locator('canvas')
        .first()
        .click({ position: { x: 640, y: 500 } });
      await page.keyboard.press('KeyI');
      const bag = page.locator('#inventory-bag');
      await bag.locator('[role="tab"][data-tab="consumable"]').click();
      await bag
        .locator(`[data-bag="consumable"][data-slot="17"][data-item="${POTION}"]`)
        .waitFor(SOON);
      await expect
        .poll(() => shown(page), SOON)
        .toEqual([
          [0, POTION, 20],
          [4, ETHER, 3],
          [9, ARROW, 7],
          [17, POTION, 10],
        ]);

      await bag.locator('#bag-sort').click();
      // Consumables before ammo (the arrow has the lowest id), then by id; the potion
      // stacks merged into one; no gaps.
      await expect
        .poll(() => shown(page), SOON)
        .toEqual([
          [0, ETHER, 3],
          [1, POTION, 30],
          [2, ARROW, 7],
        ]);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );
});

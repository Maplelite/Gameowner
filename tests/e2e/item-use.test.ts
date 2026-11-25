import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import type { CombatApi } from '@mmorpg/module-combat';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import { statusDefs } from '@mmorpg/module-status-effects';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * Item use in the browser on a computer (B6.3, the done-when): a potion dragged from the bag
 * onto the skill bar shows how many the bag holds and drinks at once on its key (owner,
 * combat-potions: no wait); a buff scroll is used by double-clicking it in the bag; a book
 * the player is too young for is kept and the game says why.
 */

const root = resolve(import.meta.dirname, '../..');
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let ctx: ModuleContext;
const errors: string[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { combat: '^0.1.0', characters: '^0.1.0' },
  },
  start(c) {
    ctx = c;
  },
});
const combat = () => ctx.modules.api<CombatApi>('combat')!;
const chars = () => ctx.modules.api<CharactersApi>('characters')!;

const POTION = 1;
const SCROLL = 2;
const BOOK = 3;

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
    { key: 'attack', kind: 'base' },
  ]) {
    await c.saveDraft(statDefs, statDefs.schema.parse(s), a);
  }
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', label: 'HP', max_stat: 'max_hp', color: '#e5484d' }),
    a,
  );
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'mp', label: 'MP', max_stat: 'max_mp', hud_slot: 1 }),
    a,
  );
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0 }), a);
  await c.saveDraft(
    statusDefs,
    statusDefs.schema.parse({
      key: 'might',
      category: 'buff',
      duration_ms: 60_000,
      modifiers: [{ stat: 'attack', stage: 'flat', value: 12 }],
    }),
    a,
  );
  const use = (key: string, effects: unknown[]) =>
    c.saveDraft(useDefs, useDefs.schema.parse({ key, effects }), a);
  await use('potion', [{ type: 'combat.heal', params: { amount: 30 } }]);
  await use('might', [{ type: 'status-effects.apply', params: { status: 'might' } }]);
  await use('book', [{ type: 'combat.heal', params: { amount: 1 } }]);
  const item = (id: number, name: string, use: string, extra: Record<string, unknown> = {}) =>
    c.saveDraft(
      itemDefs,
      itemDefs.schema.parse({ id, name, kind: 'consumable', max_stack: 100, use, ...extra }),
      a,
    );
  await item(POTION, 'Red Potion', 'potion');
  await item(SCROLL, 'Might Scroll', 'might');
  await item(BOOK, 'Sage Book', 'book', { level: 10 });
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
const bar = async (page: Page, key: string) =>
  Number(
    await page.locator(`#hud-bar .hud-resource[data-key="${key}"]`).getAttribute('data-value'),
  );

describe('item use in the browser (B6.3)', () => {
  it(
    'a potion on the skill bar drinks on its key; the bag uses a scroll; a refused book is kept',
    { timeout: 180_000 },
    async () => {
      const page = await join('ana@example.com', 'Ana');
      const id = await characterIdOf(page);
      for (const [item, quantity] of [
        [POTION, 5],
        [SCROLL, 1],
        [BOOK, 1],
      ] as const) {
        await ts.server.executeCommand('inventory.give', { character: id, item, quantity });
      }
      await page
        .locator('canvas')
        .first()
        .click({ position: { x: 640, y: 500 } });
      await page.keyboard.press('KeyI');
      const bag = page.locator('#inventory-bag');
      await bag.locator('[role="tab"][data-tab="consumable"]').click();
      const potion = bag.locator(`[data-bag="consumable"][data-item="${POTION}"]`);
      await potion.waitFor(SOON);
      expect(await potion.getAttribute('data-quantity')).toBe('5');

      // Dragged onto the skill bar's first slot: the potion, with how many the bag holds.
      const slot = page.locator('#skill-bar .hud-slot[data-slot="0"]');
      await potion.dragTo(slot);
      await expect.poll(() => slot.getAttribute('data-kind'), SOON).toBe('item');
      expect(await slot.getAttribute('data-ref')).toBe(String(POTION));
      await expect.poll(() => slot.getAttribute('data-count'), SOON).toBe('5');
      expect(await slot.getAttribute('title')).toBe('Red Potion');

      // Hurt, the slot's key drinks one at once: 30 HP, one fewer.
      const entity = combat().entityOf(id)! as EntityId;
      combat().damage(entity, 60);
      await expect.poll(() => bar(page, 'hp'), SOON).toBe(40);
      await page
        .locator('canvas')
        .first()
        .click({ position: { x: 640, y: 500 } });
      await page.keyboard.press('Digit1');
      await expect.poll(() => bar(page, 'hp'), SOON).toBe(70);
      await expect.poll(() => slot.getAttribute('data-count'), SOON).toBe('4');
      expect(await potion.getAttribute('data-quantity')).toBe('4');
      // Pressed again and again, with no wait between (owner, combat-potions).
      await page.keyboard.press('Digit1');
      await page.keyboard.press('Digit1');
      await expect.poll(() => slot.getAttribute('data-count'), SOON).toBe('2');
      await expect.poll(() => bar(page, 'hp'), SOON).toBe(100);

      // A double-click in the bag reads the scroll: its buff is on.
      const attack = chars().stats.value(id, 'attack');
      await bag.locator(`[data-item="${SCROLL}"]`).dblclick();
      await expect.poll(() => chars().stats.value(id, 'attack'), SOON).toBe(attack + 12);
      await bag.locator(`[data-item="${SCROLL}"]`).waitFor({ state: 'detached' });

      // The book needs level 10: kept, and the game says why.
      await bag.locator(`[data-item="${BOOK}"]`).dblclick();
      const notice = page.locator('#world [role="status"]');
      await expect
        .poll(() => notice.textContent(), SOON)
        .toBe('You do not meet the requirements for that item.');
      expect(await bag.locator(`[data-item="${BOOK}"]`).count()).toBe(1);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );
});

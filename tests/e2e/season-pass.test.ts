import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { ContentRow, ContentTypeDef } from '@mmorpg/sdk';
import { itemDefs } from '../../modules/items/src/index.js';
import { rewards, seasons, type SeasonPassApi } from '../../modules/season-pass/src/index.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The seasonal pass in the browser (owner, 18 November): the Quests window opens it; it shows the
 * season, the pass level and EXP, the points and the reward list; points buy a reward into the bag.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let pass: SeasonPassApi;

const probe = defineModule({
  manifest: {
    id: 'pass-e2e-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { 'season-pass': '^0.1.0' },
  },
  start(c) {
    pass = c.modules.api<SeasonPassApi>('season-pass')!;
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], {
    autoTick: true,
    website: true,
  });
  await ts.server.start();
  await ts.server.seed();
  expect(
    (await ts.server.content.publish({ author: 'test' })).issues.filter(
      (i) => i.severity === 'error',
    ),
  ).toEqual([]);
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
  await press(row.getByRole('button', { name: 'Play', exact: true }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

const idOf = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

describe('the seasonal pass in the browser', () => {
  it(
    'opens from the Quests window and spends points on a reward',
    { timeout: 300_000 },
    async () => {
      // A season from yesterday, with one reward: the first item of the seeded game, if any.
      const start = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const rows: [ContentTypeDef, unknown][] = [
        [itemDefs, { id: 9001, kind: 'consumable', max_stack: 100, value: 10 }],
        [seasons, { id: 1, name: 'Lanterns Rekindled', starts: start, level_exp: 100 }],
        [rewards, { id: 1, season: 1, item: 9001, quantity: 3, cost: 1, times: 1 }],
      ];
      for (const [d, row] of rows) {
        await ts.server.content.saveDraft(d, d.schema.parse(row) as ContentRow<typeof d>, {
          author: 'test',
        });
      }
      expect(
        (await ts.server.content.publish({ author: 'test' })).issues.filter(
          (i) => i.severity === 'error',
        ),
      ).toEqual([]);
      const page = await join('pass@example.com', 'Passer');
      const id = await idOf('Passer');
      await page.keyboard.press('KeyL');
      await page.locator('#season-pass-open').click();
      const win = page.locator('#season-pass-window');
      await win.locator('#season-pass-level').waitFor({ timeout: 15_000 });
      expect(await win.locator('#season-pass-level').textContent()).toBe('Level 0 of 50');
      expect(await win.locator('[data-buy="1"]').isDisabled()).toBe(true);
      await pass.gain(id, 150, false);
      await expect
        .poll(() => win.locator('#season-pass-level').textContent())
        .toBe('Level 1 of 50');
      expect(await win.locator('#season-pass-points').textContent()).toBe('1 point to spend');
      await page.screenshot({ path: resolve(dir, 'season-pass.png') });
      await win.locator('[data-buy="1"]').click();
      await expect
        .poll(() => win.locator('#season-pass-points').textContent())
        .toBe('0 points to spend');
      expect(await win.locator('[data-reward="1"]').textContent()).toContain('Taken 1 of 1');
      expect(errors).toEqual([]);
    },
  );
});

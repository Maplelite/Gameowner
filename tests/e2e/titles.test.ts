import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { ContentRow } from '@mmorpg/sdk';
import { titleDefs, type TitlesApi } from '../../modules/titles/src/index.js';
import type { GuildsApi } from '../../modules/guilds/src/index.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Titles and rankings in the browser (C5, owner, 18 November): a title earned shows in the
 * Character window's picker; shown, it stands under the name, above the guild line, for the
 * player and for others; the Rankings window lists the boards with the player's own place.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let titles: TitlesApi;
let guilds: GuildsApi;

const probe = defineModule({
  manifest: {
    id: 'titles-e2e-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { titles: '^0.1.0', guilds: '^0.1.0' },
  },
  start(c) {
    titles = c.modules.api<TitlesApi>('titles')!;
    guilds = c.modules.api<GuildsApi>('guilds')!;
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

describe('titles and rankings in the browser', () => {
  it(
    'shows a picked title under the name above the guild, and the Rankings window',
    { timeout: 300_000 },
    async () => {
      await ts.server.settings.set('guilds', { atCenter: false, minLevel: 1, createFee: 0 });
      for (const row of [
        { id: 1, name: 'the Ascendant', color: '#ffd24a', rule: 'board', board: 'level' },
        { id: 40, name: "Cat's Friend", color: '#9be7a3', rule: 'quest', value: 312 },
      ]) {
        await ts.server.content.saveDraft(
          titleDefs,
          titleDefs.schema.parse(row) as ContentRow<typeof titleDefs>,
          { author: 'test' },
        );
      }
      await ts.server.content.publish({ author: 'test' });
      const ana = await join('tana@example.com', 'Titleana');
      const bo = await join('tbo@example.com', 'Titlebo');
      const id = await idOf('Titleana');
      await guilds.create(id, 'Lanterns');
      // KichiTale's "Cat's Friend" (40) and the Ascendant (1, the level board's top).
      await titles.grant(id, 40);
      await titles.checkBoards();
      expect((await titles.earned(id)).sort((a, b) => a - b)).toEqual([1, 40]);

      // The Character window's picker lists both; picking one shows it.
      await ana.keyboard.press('KeyC');
      const select = ana.locator('#stats-title-select');
      await select.waitFor({ timeout: 15_000 });
      expect(await select.locator('option').allTextContents()).toEqual([
        'No title',
        "Cat's Friend · Achievement",
        'the Ascendant · Ranking (checked daily)',
      ]);
      await select.selectOption('40');
      // Under the name, above the guild line: on the player's own tag and on others' screens.
      for (const page of [ana, bo]) {
        const tag = page.locator('.overhead-title', { hasText: "Cat's Friend" });
        await tag.waitFor({ timeout: 15_000 });
        const order = await tag.evaluate((el) => {
          const box = el.parentElement!;
          const kids = [...box.children].filter(
            (k) => !(k.getAttribute('style') ?? '').includes('display: none'),
          );
          return kids.map((k) => (k.className || k.tagName).toString());
        });
        const title = order.indexOf('overhead-title');
        const guild = order.indexOf('overhead-sub');
        expect(title).toBeGreaterThan(0);
        expect(guild).toBeGreaterThan(title);
      }
      // Ana walks a few steps aside, so the two tags don't sit on each other, then a close-up.
      await ana.keyboard.down('ArrowRight');
      await ana.waitForTimeout(900);
      await ana.keyboard.up('ArrowRight');
      await bo.waitForTimeout(1500);
      await ana.screenshot({ path: resolve(dir, 'titles-name-tag.png') });
      await bo.screenshot({
        path: resolve(dir, 'titles-close-up.png'),
        clip: { x: 520, y: 230, width: 360, height: 200 },
      });
      await bo.screenshot({ path: resolve(dir, 'titles-seen-by-another.png') });

      // The Rankings window: the level board, the player's own place.
      await ana.locator('#stats-rankings').click();
      const win = ana.locator('#rankings-window');
      await win.locator('[data-rank-row]').first().waitFor({ timeout: 15_000 });
      await win.locator('#rankings-mine [data-rank-row]').waitFor();
      expect(await win.locator('#rankings-list').textContent()).toContain('Titleana');
      await win.locator('[data-board="fame"]').click();
      await win.locator('[data-board="fame"][aria-selected="true"]').waitFor();
      await ana.screenshot({ path: resolve(dir, 'titles-rankings.png') });

      // None: the line goes.
      await select.selectOption('0');
      await bo
        .locator('.overhead-title')
        .filter({ hasText: "Cat's Friend" })
        .waitFor({ state: 'hidden', timeout: 15_000 });
      expect(errors).toEqual([]);
    },
  );
});

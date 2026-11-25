import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { PvpApi } from '../../modules/pvp/src/index.js';
import type { WantedApi } from '../../modules/wanted/src/index.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The PvP window in the browser (B8.2, B8.1b): H opens it with the player's honor and rank and
 * the last fights; honor from a boss (owner, 18 November) shows in it; H closes it.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let pvp: PvpApi;
let wanted: WantedApi;

const probe = defineModule({
  manifest: {
    id: 'pvp-e2e-probe',
    version: '1.0.0',
    layer: 'social',
    optional: { pvp: '^0.1.0', wanted: '^0.1.0' },
    requires: { characters: '^0.1.0' },
  },
  start(c) {
    pvp = c.modules.api<PvpApi>('pvp')!;
    wanted = c.modules.api<WantedApi>('wanted')!;
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  // The game cuts the wanted board (owner, 25 November); the module stays in the tree, and this
  // test still proves it, so it loads the dormant module itself.
  ts = testServer([...(await loadEnabledModules(sources, [...enabled, 'wanted'])), probe], {
    autoTick: true,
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
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

const idOf = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

describe('the PvP window (B8.2, B8.1b)', () => {
  it(
    'shows honor, rank and the last fights, and boss honor arrives in it',
    { timeout: 300_000 },
    async () => {
      const page = await join('pvpw@example.com', 'Pvpwin');
      const other = await join('pvpo@example.com', 'Pvpother');
      const id = await idOf('Pvpwin');
      const them = await idOf('Pvpother');
      await other.close();
      await ts.server.db.query(
        `INSERT INTO pvp_kills (killer_id, victim_id, map_id, rule, killer_colour, victim_colour, honor_gained)
       VALUES ($1, $2, 1, 'normal', 'white', 'white', 10)`,
        [id, them],
      );
      await pvp.bossKilled({ boss: true, miniBoss: false, honor: 25, characters: [id] });
      await page.keyboard.press('KeyH');
      await page.locator('#pvp-window').waitFor({ timeout: 15_000 });
      await expect
        .poll(() => page.locator('#pvp-honor').textContent(), { timeout: 10_000 })
        .toBe('25');
      await expect.poll(() => page.locator('.pvp-kill').count(), { timeout: 10_000 }).toBe(1);
      expect(await page.locator('.pvp-kill').first().textContent()).toContain(
        'You defeated Pvpother',
      );
      await writeFile(resolve(dir, 'pvp-window.png'), await page.screenshot());
      await page.keyboard.press('KeyH');
      await page.locator('#pvp-window').waitFor({ state: 'detached', timeout: 10_000 });

      // The wanted board (B8.2c): a bounty on the one who defeated Pvpwin, after a confirmation.
      await ts.server.db.query(
        `INSERT INTO pvp_kills (killer_id, victim_id, map_id, rule, killer_colour, victim_colour)
         VALUES ($1, $2, 1, 'normal', 'white', 'white')`,
        [them, id],
      );
      await ts.server.db.query('UPDATE characters SET gold = 20000 WHERE id = $1', [id]);
      await wanted.opened(id);
      await page.locator('#wanted-window').waitFor({ timeout: 15_000 });
      expect(await page.locator('#wanted-target').inputValue()).toBe('Pvpother');
      await page.locator('#wanted-gold').fill('15000');
      await page.locator('#wanted-post').click();
      expect(await page.locator('#wanted-ask').textContent()).toContain(
        'Post a bounty of 15,000 gold on Pvpother?',
      );
      await page.locator('#wanted-yes').click();
      await page.locator('[data-wanted="Pvpother"]').waitFor({ timeout: 10_000 });
      await writeFile(resolve(dir, 'wanted.png'), await page.screenshot());
      const [g] = await ts.server.db.query<{ gold: string }>(
        'SELECT gold FROM characters WHERE id = $1',
        [id],
      );
      expect(Number(g!.gold)).toBe(5000);
      expect(errors).toEqual([]);
    },
  );
});

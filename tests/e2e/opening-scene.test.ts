import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { MAPS } from '@mmorpg/module-opening';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The waking scene (owner, 20 November): its words large over the whole screen with nothing of
 * the map or the character behind them, rain over the first lines, white for the headlights,
 * and the shore once it is read. Screenshots in tests/.tmp/opening-scene-*.png.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  // As the deploy image starts (GAME_WORLD=opening, SEED_EMPTY=1).
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

describe('the waking scene', () => {
  it(
    'shows its words large over the whole screen, with rain, then wakes on the shore',
    { timeout: 240_000 },
    async () => {
      const errors: string[] = [];
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 720 } })
      ).newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      await page.getByLabel('Email').fill('sleeper@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Sleeper');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const row = page.locator('.character[data-name="Sleeper"]');
      await row.waitFor();
      await row.getByRole('button', { name: 'Play' }).click();
      await page.locator(`#world[data-map="${MAPS.shore}"]`).waitFor({ timeout: 60_000 });

      const words = page.locator('#dialogue[data-narration] #dialogue-text');
      const shot = (name: string) =>
        page.screenshot({ path: resolve(root, `tests/.tmp/opening-scene-${name}.png`) });
      // The rain over the first lines, the words large and in the middle, no box.
      await words.waitFor({ timeout: 30_000 });
      await page
        .locator('canvas[data-weather="rain"]')
        .waitFor({ state: 'attached', timeout: 10_000 });
      await page.waitForTimeout(500);
      expect(await words.innerText()).toContain('Rain on a city street');
      const box = (await words.boundingBox())!;
      expect(box.width).toBeGreaterThan(1280 * 0.3);
      expect(await page.locator('#dialogue:not([data-narration])').count()).toBe(0);
      await shot('rain');
      // On through the lines to the white, then to waking.
      for (const line of ['black and white cat', 'Headlights', 'White.']) {
        await page.locator('#dialogue[data-narration]').click();
        await expect.poll(() => words.innerText(), { timeout: 15_000 }).toContain(line);
      }
      await expect.poll(() => page.locator('canvas[data-weather="rain"]').count()).toBe(0);
      await page.waitForTimeout(1500);
      await shot('white');
      for (const line of ['Dawn.', "don't remember", 'watching']) {
        await page.locator('#dialogue[data-narration]').click();
        await expect.poll(() => words.innerText(), { timeout: 15_000 }).toContain(line);
      }
      await page.locator('#dialogue[data-narration]').click();
      await page.waitForTimeout(2500);
      await shot('shore');
      expect(errors).toEqual([]);
    },
  );
});

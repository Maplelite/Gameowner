import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { ContentRow } from '@mmorpg/sdk';
import { hotTimeSlots, type HotTimeApi } from '../../modules/hot-time/src/index.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Hot time in the browser (owner, 18 November): a hot time that starts while a player is in the
 * world shows its banner and a chat line, then a pill with its boosts and time left; the
 * website's Events page shows it on now and lists the week.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let hot: HotTimeApi;

const probe = defineModule({
  manifest: {
    id: 'hot-time-e2e-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { 'hot-time': '^0.1.0' },
  },
  start(c) {
    hot = c.modules.api<HotTimeApi>('hot-time')!;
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

describe('hot time in the browser', () => {
  it(
    'starts with a banner and a chat line, then a pill; the Events page lists it',
    { timeout: 300_000 },
    async () => {
      const page = await join('hot@example.com', 'Hotplayer');
      // A hot time from this minute, UTC, for an hour: +50% EXP and +20% gold.
      const now = new Date();
      const row = {
        id: 1,
        day: now.getUTCDay(),
        start: now.getUTCHours() * 60 + now.getUTCMinutes(),
        minutes: 60,
        exp: 50,
        drops: 0,
        craft: 0,
        gold: 20,
      };
      await ts.server.content.saveDraft(hotTimeSlots, row as ContentRow<typeof hotTimeSlots>, {
        author: 'test',
      });
      expect(
        (await ts.server.content.publish({ author: 'test' })).issues.filter(
          (i) => i.severity === 'error',
        ),
      ).toEqual([]);
      hot.tick();
      const pill = page.locator('#hot-time');
      await pill.waitFor({ timeout: 15_000 });
      expect(await pill.getAttribute('data-banner')).toBe('start');
      expect(await pill.textContent()).toBe('Hot time has started!');
      expect(await pill.getAttribute('title')).toBe('+50% EXP, +20% gold');
      await expect
        .poll(() => page.locator('#chat').textContent(), { timeout: 10_000 })
        .toContain('Hot time has started: +50% EXP, +20% gold');
      await page.screenshot({ path: resolve(dir, 'hot-time-banner.png') });
      // After the banner, the pill: the boosts and the time left.
      await expect.poll(() => pill.getAttribute('data-banner'), { timeout: 20_000 }).toBe('');
      expect(await pill.textContent()).toMatch(/^Hot time · (\d+h( \d+m)?|\d+m)$/);
      await page.screenshot({ path: resolve(dir, 'hot-time-pill.png') });

      // The website's Events page: on now, and the week.
      const site = await (
        await browser.newContext({ viewport: { width: 390, height: 844 } })
      ).newPage();
      await site.goto(ts.server.url('/#/events'));
      await site.locator('[data-hot-time-on]').waitFor({ timeout: 30_000 });
      expect(await site.locator('[data-hot-time-on]').textContent()).toContain(
        '+50% EXP, +20% gold',
      );
      expect(await site.locator('[data-hot-slot]').count()).toBe(1);
      const over = await site
        .locator('body')
        .evaluate(
          (el, width) =>
            [...el.querySelectorAll('[data-hot-week] *, [data-hot-time-on] *')]
              .map((e) => e.getBoundingClientRect())
              .filter((r) => r.right > width + 1 || r.left < -1).length,
          390,
        );
      expect(over).toBe(0);
      await site.waitForTimeout(1500);
      await site.screenshot({ path: resolve(dir, 'hot-time-events.png') });
      expect(errors).toEqual([]);
    },
  );
});

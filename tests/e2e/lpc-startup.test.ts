import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Start-up art (B2.16b): the whole LPC generator is in the library, and the client still
 * downloads no more character art to reach the world than it did with the 103 hand-picked
 * items. It reads the small index, then only the parts files of the layers the character
 * wears and only the sheets of its parts.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };

/**
 * Bytes of character art (everything under /assets/lpc/) the client fetched from the first
 * page to a character standing in the world, measured the same way on the build before the
 * import of everything: the manifest was one 383 KB file and the sheets 24-bit PNGs, 53
 * requests in all. It may fetch no more now.
 *
 * How it was measured, to measure again: `git worktree add /tmp/before 031ce0e` (the commit
 * before the import), copy this file into its tests/e2e/ with the limit check removed and the
 * total logged, run it there with `pnpm vitest run tests/e2e/lpc-startup.test.ts`, and sum
 * `encodedDataLength` of every response under /assets/lpc/ from the first page to the
 * character standing in the world (the `art` list below). Re-measure the same way whenever
 * the start-up flow changes; a larger number here needs the owner's word.
 */
const BYTES_BEFORE = 1_781_047;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

describe('character art at start-up', () => {
  it(
    'fetches no more art to reach the world than before the whole generator was imported',
    { timeout: 240_000 },
    async () => {
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 800 } })
      ).newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      // Bytes on the wire, as the browser's network layer counts them.
      const art: { url: string; bytes: number }[] = [];
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Network.enable');
      const urls = new Map<string, string>();
      cdp.on('Network.responseReceived', (e) => {
        const path = new URL(e.response.url).pathname;
        if (path.includes('/assets/lpc/'))
          urls.set(e.requestId, path.slice(path.indexOf('/assets/lpc/') + 12));
      });
      cdp.on('Network.loadingFinished', (e) => {
        const url = urls.get(e.requestId);
        if (url) art.push({ url, bytes: e.encodedDataLength });
      });

      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      await page.getByLabel('Email').fill('startup@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.locator('#creation-preview').waitFor({ timeout: 60_000 });
      await page.getByLabel('New character name').fill('Startup');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const row = page.locator('.character[data-name="Startup"]');
      await row.waitFor();
      await row.getByRole('button', { name: 'Play' }).click();
      await page.locator('#world[data-character="Startup"]').waitFor({ timeout: 60_000 });
      // The character stands in the world drawn with its own look.
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const w = (
                globalThis as unknown as {
                  mmorpgDebug: {
                    world: { net?: { you: number }; drawnLooks(): Record<number, unknown> };
                  };
                }
              ).mmorpgDebug.world;
              return JSON.stringify(w.drawnLooks()[w.net!.you] ?? null);
            }),
          { timeout: 60_000 },
        )
        .toContain('lpc.male.body');

      const bytes = art.reduce((n, a) => n + a.bytes, 0);
      const kinds = (re: RegExp) => art.filter((a) => re.test(a.url));
      console.log(
        `LPC start-up art: ${bytes} bytes in ${art.length} requests ` +
          `(${kinds(/^manifest\.json$/).reduce((n, a) => n + a.bytes, 0)} manifest, ` +
          `${kinds(/^parts\//).reduce((n, a) => n + a.bytes, 0)} parts files, ` +
          `${kinds(/^sheets\//).reduce((n, a) => n + a.bytes, 0)} sheets)`,
      );
      expect(bytes).toBeLessThanOrEqual(BYTES_BEFORE);
      // The split manifest: the small index, parts files of the layers worn, male parts only.
      expect(art.some((a) => a.url === 'manifest.json')).toBe(true);
      expect(kinds(/^manifest\.json$/).reduce((n, a) => n + a.bytes, 0)).toBeLessThan(120_000);
      expect(kinds(/^parts\/(?!male\/)/)).toEqual([]);
      // Never the whole set: no parts file of a layer the character does not wear (every
      // character wears ears and a tail since 16 November, so horns stand in for the tail).
      for (const layer of ['backpack', 'hat_trim', 'wings', 'horns', 'earrings', 'charm']) {
        expect(
          art.some((a) => a.url === `parts/male/${layer}.json`),
          layer,
        ).toBe(false);
      }
      expect(art.filter((a) => a.url.startsWith('sheets/')).length).toBeLessThan(80);
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );
});

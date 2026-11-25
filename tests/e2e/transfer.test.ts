import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import type { ModuleDefinition } from '@mmorpg/sdk';
import { maps } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { ensureDatabase, LIVE_DATABASE_URL, resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
const OWNER = 'owner@example.com';
const a = { author: 'test' };

interface Side {
  ts: TestServer;
  app: { url: string; close(): Promise<void> };
  code(): string;
}
let browser: Browser;
let test: Side;
let live: Side;

/** A server seeded as a new game and published, with the owner as admin, and its editor. */
async function side(modules: ModuleDefinition[], role: 'test' | 'live'): Promise<Side> {
  const ts = testServer(modules, {
    serverRole: role,
    ...(role === 'live' && { databaseUrl: LIVE_DATABASE_URL }),
  });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish(a)).ok).toBe(true);
  const { code } = await signUpWithTwoStep(ts, OWNER);
  await ts.server.executeCommand('accounts.role', { email: OWNER, role: 'admin' });
  return { ts, app: await startApp('editor', ts.server.url()), code };
}

beforeAll(async () => {
  await ensureDatabase(LIVE_DATABASE_URL);
  await resetDatabase();
  await resetDatabase(LIVE_DATABASE_URL);
  const sources = await discoverModules([resolve(root, 'modules')]);
  const modules = await loadEnabledModules(
    sources,
    await readModulesFile(resolve(root, 'modules.json')),
  );
  [test, live, browser] = await Promise.all([
    side(modules, 'test'),
    side(modules, 'live'),
    launchBrowser(),
  ]);
  // On the test server: a new map, published, and its name in French.
  const c = test.ts.server.content;
  await c.saveDraft(
    maps,
    maps.schema.parse({ id: 7, name: 'game.map.glade', width: 12, height: 10 }),
    a,
  );
  expect((await c.publish(a)).ok).toBe(true);
  await test.ts.server.strings.setTranslation('game.map.glade', 'fr', 'Clairière');
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  for (const s of [test, live]) {
    await s?.app.close();
    await s?.ts.server.stop();
  }
});

/** Logs the owner in with the authenticator code, as the settings screen needs. */
async function logIn(page: Page, s: Side) {
  await page.goto(s.app.url);
  await page.getByLabel('Email').fill(OWNER);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByLabel('Authenticator code').fill(s.code());
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('button', { name: 'Log out' }).waitFor();
}

describe('moving a game from the test server to the live one (B4.8b)', () => {
  it(
    'exports the game from the test editor and imports it in the live one',
    { timeout: 120_000 },
    async () => {
      const errors: string[] = [];
      // The test server's editor: export.
      const testPage = await (await browser.newContext({ acceptDownloads: true })).newPage();
      testPage.on('pageerror', (e) => errors.push(`test: ${e.message}`));
      await logIn(testPage, test);
      await expect.poll(() => testPage.locator('.server-role').textContent()).toBe('Test server');
      await testPage.getByRole('button', { name: 'Transfer', exact: true }).click();
      await testPage.locator('[data-summary]').waitFor();
      const download = testPage.waitForEvent('download');
      await testPage.getByRole('button', { name: 'Export the game' }).click();
      const file = resolve(dir, (await download).suggestedFilename());
      expect(file).toMatch(/game-test-\d{4}-\d\d-\d\d\.game\.gz$/);
      await (await download).saveAs(file);

      // The live server's editor: check, then import.
      const before = live.ts.server.content.activeVersion;
      const livePage = await browser.newPage();
      livePage.on('pageerror', (e) => errors.push(`live: ${e.message}`));
      await logIn(livePage, live);
      await expect.poll(() => livePage.locator('.server-role').textContent()).toBe('Live server');
      await livePage.getByRole('button', { name: 'Transfer', exact: true }).click();
      await livePage.getByLabel('Game file').setInputFiles(file);
      const report = livePage.locator('section.report');
      await expect.poll(() => report.getAttribute('data-ok'), { timeout: 30_000 }).toBe('true');
      expect(await report.locator('h2').textContent()).toBe('The file can be imported.');
      await expect
        .poll(() => report.locator('tr[data-type="core-world.map"] td').allTextContents())
        .toEqual(['core-world.map', '1', '0', '0', '1']);
      // Nothing changes until the import is confirmed.
      expect(live.ts.server.content.activeVersion).toBe(before);
      const importButton = livePage.getByRole('button', { name: 'Import', exact: true });
      expect(await importButton.isDisabled()).toBe(true);
      await livePage.getByLabel('Import note').fill('the glade');
      await livePage.getByLabel(/Replace this live server’s game/).check();
      await importButton.click();
      await expect
        .poll(() => report.getAttribute('data-applied'), { timeout: 30_000 })
        .toBe('true');
      expect(live.ts.server.content.activeVersion).not.toBe(before);
      expect(live.ts.server.content.snapshot().get(maps, 7)?.name).toBe('game.map.glade');
      expect(live.ts.server.strings.t('game.map.glade', {}, 'fr')).toBe('Clairière');
      expect((await live.ts.server.content.versions())[0]!.note).toBe('the glade');
      expect(errors).toEqual([]);
    },
  );

  it('shows the test banner in the game on a test server only', { timeout: 120_000 }, async () => {
    const games = await Promise.all([
      startApp('client-web', test.ts.server.url()),
      startApp('client-web', live.ts.server.url()),
    ]);
    try {
      const roleOn = async (url: string) => {
        const page = await browser.newPage();
        await page.goto(url);
        await page
          .locator('#game[data-screen="login"]')
          .waitFor({ state: 'attached', timeout: 60_000 });
        // Once the game knows which server it is on, the banner shows or not.
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                (
                  globalThis as unknown as {
                    mmorpgDebug: { game: { getState(): { serverRole: string | null } } };
                  }
                ).mmorpgDebug.game.getState().serverRole,
            ),
          )
          .not.toBeNull();
        const shown = {
          role: await page.evaluate(
            () =>
              (
                globalThis as unknown as {
                  mmorpgDebug: { game: { getState(): { serverRole: string | null } } };
                }
              ).mmorpgDebug.game.getState().serverRole,
          ),
          banner: await page.locator('#server-role').count(),
        };
        await page.close();
        return shown;
      };
      expect(await roleOn(games[0].url)).toEqual({ role: 'test', banner: 1 });
      expect(await roleOn(games[1].url)).toEqual({ role: 'live', banner: 0 });
    } finally {
      for (const g of games) await g.close();
    }
  });
});

import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * The PvP tab (C1, B8.1b): honor ranks in plain words, a name, a side and the honor needed,
 * saved as content rows, at a computer's and a phone's width; and the PvP settings read as
 * sentences, not keys.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'pvp-admin@example.com';
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let code: () => string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  code = (await signUpWithTwoStep(ts, EMAIL)).code;
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'admin' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function open(viewport: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage();
  await page.goto(app.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByLabel('Authenticator code').fill(code());
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('navigation', { name: 'Sections' }).waitFor();
  return page;
}

describe('the PvP tab', () => {
  it(
    'makes an honor rank from plain fields and saves it as a draft row',
    { timeout: 180_000 },
    async () => {
      const page = await open({ width: 1440, height: 900 });
      await openSection(page, 'PvP');
      const tab = page.locator('#pvp-tab');
      await tab.waitFor();
      await tab.getByRole('button', { name: 'New rank' }).click();
      await tab.getByLabel('Name of rank 1').fill('Sentinel');
      await tab.getByLabel('Honor needed for rank 1').fill('250');
      expect(await tab.getByLabel('Side of rank 1').inputValue()).toBe('');
      expect(await tab.locator('code').first().textContent()).toBe('honor.1');
      await tab.getByRole('button', { name: 'Save ranks' }).click();
      await tab.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const res = await page.request.get(
        new URL('/api/editor/content/pvp.honor_rank/1', app.url).href,
      );
      expect(res.status()).toBe(200);
      expect(((await res.json()) as { row: unknown }).row).toMatchObject({
        id: 1,
        name: 'Sentinel',
        honor: 250,
        faction: null,
      });
      await page.context().close();
    },
  );

  it('fits a phone: nothing of the tab runs off the screen', { timeout: 180_000 }, async () => {
    const page = await open({ width: 390, height: 844 });
    await openSection(page, 'PvP');
    const tab = page.locator('#pvp-tab');
    await tab.locator('[data-rank]').first().waitFor();
    const over = await tab.evaluate(
      (el, width) =>
        [...el.querySelectorAll('input, select, button, code')]
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.right > width + 1 || r.left < -1).length,
      390,
    );
    expect(over).toBe(0);
    await page.context().close();
  });
});

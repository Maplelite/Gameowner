import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';
import { hotTimeSlots } from '../../modules/hot-time/src/index.js';

/**
 * The hot time calendar (owner, 18 November): the default week in one click (four a day), a
 * click on an empty hour adds one, the side panel sets its boosts, a clash of the same boost is
 * shown and blocks saving, and the week is saved as content rows; a phone's width fits.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'hot-admin@example.com';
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

describe('the hot time calendar', () => {
  it(
    'fills the default week, adds one, shows a clash and saves the rows',
    { timeout: 180_000 },
    async () => {
      const page = await open({ width: 1440, height: 900 });
      await openSection(page, 'Hot time');
      const tab = page.locator('#hot-time-tab');
      await tab.waitFor();
      await tab.locator('#hot-time-default').click();
      expect(await tab.locator('[data-slot-id]').count()).toBe(28);
      // A new one on Sunday at 14:00 (a free hour), moved to 12:30 in the panel: Sunday 12:00
      // already gives EXP for an hour, so an EXP hot time then clashes.
      await tab.locator('[data-cell="0-14"]').click();
      const panel = tab.locator('#hot-time-panel');
      await panel.getByLabel('Start time').fill('12:30');
      await panel.getByLabel('Start time').blur();
      await tab.locator('#hot-time-clashes').waitFor();
      expect(await tab.locator('#hot-time-save').isDisabled()).toBe(true);
      // Made a drops one instead, it no longer clashes (Sunday gives EXP and gold).
      await panel.getByLabel('EXP bonus in percent', { exact: true }).fill('0');
      await panel.getByLabel('Drops bonus in percent').fill('25');
      await tab.locator('#hot-time-clashes').waitFor({ state: 'detached' });
      await panel.getByLabel('Length in minutes').fill('90');
      await tab.locator('#hot-time-save').click();
      await tab.getByRole('status').filter({ hasText: 'Saved' }).waitFor({ timeout: 30_000 });
      const res = await page.request.get(
        new URL('/api/editor/content/hot-time.slot/29', app.url).href,
      );
      expect(res.status()).toBe(200);
      expect(((await res.json()) as { row: unknown }).row).toMatchObject({
        id: 29,
        day: 0,
        start: 750,
        minutes: 90,
        exp: 0,
        drops: 25,
      });
      const all = await ts.server.content.drafts(hotTimeSlots);
      expect(all).toHaveLength(29);
      // Publishing accepts the week.
      const published = await ts.server.content.publish({ author: 'test' });
      expect(
        published.issues.filter((i) => i.severity === 'error' && i.message.startsWith('Hot')),
      ).toEqual([]);
      await page.context().close();
    },
  );

  it('fits a phone: nothing of the tab runs off the screen', { timeout: 180_000 }, async () => {
    const page = await open({ width: 390, height: 844 });
    await openSection(page, 'Hot time');
    const tab = page.locator('#hot-time-tab');
    await tab.locator('[data-slot-id]').first().waitFor();
    await tab.locator('[data-slot-id]').first().click();
    // The week scrolls sideways inside its own box; everything else stays on the screen.
    const over = await tab.evaluate(
      (el, width) =>
        [...el.querySelectorAll('input, select, button, h3, h4, p, #hot-time-week')]
          .filter((e) => !e.closest('#hot-time-week') || e.id === 'hot-time-week')
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.right > width + 1 || r.left < -1).length,
      390,
    );
    expect(over).toBe(0);
    await page.context().close();
  });
});

import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';

// Trusted devices in the editor (B3.1e): tick "Trust this device" once, sign in again with no
// code, see the device in the account panel and remove it.

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let code: () => string;
const OWNER = 'owner@example.com';

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled));
  await ts.server.start();
  code = (await signUpWithTwoStep(ts, OWNER)).code;
  await ts.server.executeCommand('accounts.role', { email: OWNER, role: 'admin' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

/** The login form: email and password, then the code (and the tick) when it is asked for. */
async function logIn(page: Page, options: { code?: boolean; trust?: boolean } = {}) {
  await page.goto(app.url);
  await page.getByLabel('Email').fill(OWNER);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  if (options.code) {
    await page.getByLabel('Authenticator code').fill(code());
    if (options.trust) await page.getByLabel('Trust this device').check();
    await page.getByRole('button', { name: 'Log in' }).click();
  }
  await page.getByRole('button', { name: 'Log out' }).first().waitFor();
}

async function logOut(page: Page) {
  await page.getByRole('button', { name: 'Log out' }).first().click();
  await page.getByLabel('Email').waitFor();
}

describe('trusted devices in the editor (B3.1e)', () => {
  it(
    'trusts a browser with the code, signs in without it, lists the device and removes it',
    { timeout: 120_000 },
    async () => {
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const page = await context.newPage();

      // The code is asked for, with the tick; without it, no trust.
      await logIn(page, { code: true, trust: true });
      await logOut(page);

      // Signed in again on that browser with no code.
      await page.getByLabel('Email').fill(OWNER);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByRole('button', { name: 'Log out' }).first().waitFor();
      expect(await page.getByLabel('Authenticator code').count()).toBe(0);
      expect(await page.locator('.who').textContent()).toContain('admin');

      // Another browser still asks.
      const other = await (await browser.newContext()).newPage();
      await other.goto(app.url);
      await other.getByLabel('Email').fill(OWNER);
      await other.getByLabel('Password').fill(TEST_PASSWORD);
      await other.getByRole('button', { name: 'Log in' }).click();
      await other.getByLabel('Authenticator code').waitFor();
      await other.context().close();

      // The account panel lists the device; Remove asks for the code again.
      await page.getByRole('button', { name: 'File' }).click();
      await page.getByRole('menuitem', { name: /Account/ }).click();
      const list = page.getByRole('region', { name: 'Trusted devices' });
      await list.getByText('(this browser)').waitFor();
      expect(await list.locator('tbody tr').count()).toBe(1);
      await list
        .locator('tbody')
        .getByRole('button', { name: /^Remove / })
        .click();
      await list.getByText('No trusted devices.').waitFor();

      // This session stays (it asked); the next login on this browser asks for the code.
      await logOut(page);
      await page.getByLabel('Email').fill(OWNER);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByLabel('Authenticator code').waitFor();
      await context.close();
    },
  );

  it(
    'asks for the code before a publish from a trusted device when the setting says so',
    { timeout: 120_000 },
    async () => {
      await ts.server.settings.set('editor', { codeOnPublish: true });
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const page = await context.newPage();
      await logIn(page, { code: true, trust: true });
      await logOut(page);
      await page.getByLabel('Email').fill(OWNER);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByRole('button', { name: 'Log out' }).first().waitFor();

      await page
        .getByRole('navigation', { name: 'Sections' })
        .getByRole('button', { name: 'Publish', exact: true })
        .click();
      await page.getByRole('button', { name: 'Publish', exact: true }).last().click();
      const prompt = page.getByRole('dialog', { name: 'Authenticator code' });
      await prompt.waitFor();
      await prompt.getByLabel('Authenticator code').fill('000000');
      await prompt.getByRole('button', { name: 'Continue' }).click();
      await prompt.getByRole('alert').waitFor();
      await prompt.getByLabel('Authenticator code').fill(code());
      await prompt.getByRole('button', { name: 'Continue' }).click();
      // The publish that was waiting went through.
      await page.getByText(/Published version \d+/).waitFor();
      await context.close();
    },
  );
});

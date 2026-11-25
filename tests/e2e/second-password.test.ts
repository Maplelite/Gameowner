import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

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
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  // As in production: every player sets a second password before playing.
  await ts.server.settings.set('accounts', { secondPassword: 'required' });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function logIn(page: Page, email: string): Promise<void> {
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
}

async function create(page: Page, name: string): Promise<void> {
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.locator(`.character[data-name="${name}"]`).waitFor();
}

const play = (page: Page, name: string) =>
  page.locator(`.character[data-name="${name}"]`).getByRole('button', { name: 'Play' }).click();

const inWorld = (page: Page, name: string) =>
  page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });

async function setSecondPassword(page: Page, value: string): Promise<void> {
  await page.locator('#second-password[data-mode="set"]').waitFor();
  await page.getByLabel('Second password', { exact: true }).fill(value);
  await page.getByLabel('Repeat second password').fill(value);
  await page.getByRole('button', { name: 'Save' }).click();
}

describe('second password and one character per device (B3.1b)', () => {
  it(
    'asks the second password before play and delete, once per session, and plays one character per device',
    { timeout: 180_000 },
    async () => {
      await signUp(ts, 'ana@example.com');
      await signUp(ts, 'bo@example.com');
      const device = await browser.newContext({ viewport: { width: 800, height: 480 } });
      const a = await device.newPage();
      await logIn(a, 'ana@example.com');
      await create(a, 'Anika');
      // The first time, the game asks the player to set one before playing.
      await play(a, 'Anika');
      await setSecondPassword(a, '246810');
      await inWorld(a, 'Anika');
      // Once per session: leaving and playing again asks nothing.
      // Exit is in the settings window.
      await a.locator('#settings-button').click();
      await a.locator('#settings-tab-account').click();
      await a.locator('#settings-switch-character').click();
      await a.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await play(a, 'Anika');
      await inWorld(a, 'Anika');

      // A second tab in the same browser, another account: when it plays, the first stops.
      const b = await device.newPage();
      await b.goto(client.url);
      await b.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      // Log out is in the settings window's Account tab (B2.19c).
      await b.locator('#settings-button').click();
      await b.locator('#settings-tab-account').click();
      await b.locator('#settings-log-out').click();
      await b.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
      await b.getByLabel('Email').fill('bo@example.com');
      await b.getByLabel('Password').fill(TEST_PASSWORD);
      await b.getByRole('button', { name: 'Log in', exact: true }).click();
      await b.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await create(b, 'Bowen');
      await play(b, 'Bowen');
      await setSecondPassword(b, '135790');
      await inWorld(b, 'Bowen');
      await a
        .locator('#message', { hasText: 'Another character started playing on this device' })
        .waitFor({ timeout: 20_000 });
      await device.close();

      // Another browser, a new session: deleting asks the second password first.
      const other = await browser.newContext({ viewport: { width: 800, height: 480 } });
      const c = await other.newPage();
      await logIn(c, 'ana@example.com');
      await c.getByRole('button', { name: 'Delete Anika' }).click();
      await c.locator('#second-password[data-mode="enter"]').waitFor();
      await c.getByLabel('Second password', { exact: true }).fill('000000');
      await c.getByRole('button', { name: 'Continue' }).click();
      await c.locator('#message[role="alert"]', { hasText: 'not right' }).waitFor();
      await c.getByLabel('Second password', { exact: true }).fill('246810');
      await c.getByRole('button', { name: 'Continue' }).click();
      await c.locator('#delete-character').waitFor();
      await c.getByLabel('Character name').fill('Anika');
      await c.getByRole('button', { name: 'Delete', exact: true }).click();
      await c.locator('#message', { hasText: 'Anika was deleted' }).waitFor();
      expect(await c.locator('.character').count()).toBe(0);
      await other.close();

      // Forgotten: the emailed link's page sets a new one, which is then asked for.
      const later = await browser.newContext({ viewport: { width: 800, height: 480 } });
      const d = await later.newPage();
      await logIn(d, 'ana@example.com');
      await create(d, 'Anya');
      await play(d, 'Anya');
      await d.locator('#second-password[data-mode="enter"]').waitFor();
      await d.getByRole('button', { name: 'I forgot it' }).click();
      await d.locator('#message', { hasText: 'We sent a link' }).waitFor();
      const mail = ts.logs.filter((l) => l.msg === 'mail' && l.data?.to === 'ana@example.com');
      const token = /second-password\?token=([\w-]+)/.exec(String(mail.at(-1)?.data?.text))?.[1];
      expect(token).toBeTruthy();
      await d.goto(new URL(`account/second-password?token=${token}`, client.url).href);
      await d.locator('#second-password-reset').waitFor();
      await d.getByLabel('New second password', { exact: true }).fill('975310');
      await d.getByLabel('Repeat new second password').fill('975310');
      await d.getByRole('button', { name: 'Save' }).click();
      await d.locator('#message', { hasText: 'Your new second password is set' }).waitFor();
      await d.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await play(d, 'Anya');
      await d.locator('#second-password[data-mode="enter"]').waitFor();
      await d.getByLabel('Second password', { exact: true }).fill('246810');
      await d.getByRole('button', { name: 'Continue' }).click();
      await d.locator('#message[role="alert"]', { hasText: 'not right' }).waitFor();
      await d.getByLabel('Second password', { exact: true }).fill('975310');
      await d.getByRole('button', { name: 'Continue' }).click();
      await inWorld(d, 'Anya');
      await later.close();
    },
  );
});

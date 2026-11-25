import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page, WebSocket } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Log out from the settings window's Account tab (B2.19c review): while playing it takes the
 * character out of the world first, so the world connection closes, the other players stop
 * seeing the character, and the page shows the login screen with no world drawn. From the
 * character list it signs out the same way.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** A player in their own browser: signed up, a character made, on the character list. */
async function signUp(email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.locator(`.character[data-name="${name}"]`).waitFor();
  return page;
}

async function play(page: Page, name: string): Promise<void> {
  await page
    .locator(`.character[data-name="${name}"]`)
    .getByRole('button', { name: 'Play' })
    .click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
}

/** What the page has of a world: the store's, the movement client's and the element. */
const worldOf = (page: Page) =>
  page.evaluate(`(() => {
    const d = window.mmorpgDebug;
    return {
      world: d.game.getState().world !== null,
      net: d.world.net !== undefined,
      element: document.getElementById('world') !== null,
      screen: document.getElementById('game').dataset.screen,
    };
  })()`) as Promise<{ world: boolean; net: boolean; element: boolean; screen: string }>;

async function logOutFromSettings(page: Page): Promise<void> {
  await page.locator('#settings-button').click();
  await page.locator('#settings-tab-account').click();
  await page.locator('#settings-log-out').click();
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
}

describe('log out (B2.19c)', () => {
  it(
    'while playing: the character leaves the world, the other player stops seeing it, and the login screen has no world',
    { timeout: 180_000 },
    async () => {
      const a = await signUp('ana@example.com', 'Anika');
      // The world's connection, to see it closed.
      const sockets: WebSocket[] = [];
      a.on('websocket', (ws) => {
        if (new URL(ws.url()).pathname === '/ws') sockets.push(ws);
      });
      await play(a, 'Anika');
      const b = await signUp('bo@example.com', 'Bowen');
      await play(b, 'Bowen');
      await a.locator('#world[data-others="1"]').waitFor({ timeout: 20_000 });
      await b.locator('#world[data-others="1"]').waitFor({ timeout: 20_000 });
      expect(await worldOf(a)).toEqual({ world: true, net: true, element: true, screen: 'world' });
      expect(sockets.length).toBeGreaterThan(0);
      const closed = Promise.all(
        sockets.map((ws) => (ws.isClosed() ? undefined : ws.waitForEvent('close'))),
      );

      await logOutFromSettings(a);
      // The world connection is closed, and the other player no longer sees Anika.
      await closed;
      expect(sockets.every((ws) => ws.isClosed())).toBe(true);
      await b.locator('#world[data-others="0"]').waitFor({ timeout: 20_000 });
      // The login screen, with nothing of the world left on the page.
      expect(await worldOf(a)).toEqual({
        world: false,
        net: false,
        element: false,
        screen: 'login',
      });
      await a.getByLabel('Email').waitFor();
      // Signed out on the server too: the account's own page refuses this browser.
      expect(await a.evaluate(`fetch('/api/accounts/me').then((r) => r.status)`)).toBe(401);

      // Logging in again plays the character again, and the other player sees her come back.
      await a.getByLabel('Email').fill('ana@example.com');
      await a.getByLabel('Password').fill(TEST_PASSWORD);
      await a.getByRole('button', { name: 'Log in', exact: true }).click();
      await a.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await play(a, 'Anika');
      await b.locator('#world[data-others="1"]').waitFor({ timeout: 20_000 });
      await a.context().close();
      await b.context().close();
      expect(errors).toEqual([]);
    },
  );

  it('from the character list: the Account tab logs out', { timeout: 120_000 }, async () => {
    const page = await signUp('cy@example.com', 'Cyra');
    // The list has no Log out of its own: it is in the settings window's Account tab.
    expect(await page.locator('#characters').getByRole('button', { name: 'Log out' }).count()).toBe(
      0,
    );
    await logOutFromSettings(page);
    expect(await worldOf(page)).toEqual({
      world: false,
      net: false,
      element: false,
      screen: 'login',
    });
    expect(await page.evaluate(`fetch('/api/accounts/me').then((r) => r.status)`)).toBe(401);
    await page.context().close();
    expect(errors).toEqual([]);
  });
});

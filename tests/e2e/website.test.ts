import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { sh } from '../support/image.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The website at the front of the address (W0w) with the game's own website (packages/site, owner,
 * 14 November), on the production client build served by the server, in Chromium, at a PC size and a
 * phone size: with website mode on, the game is at /play (every old /client link goes there), the
 * game's mail pages under /play still open, an account made on the website signs in to the game,
 * the website's links move inside the page, and Play from here in the editor opens /play/; with it
 * off the game is at `/`. (The website's own pages: tests/e2e/site.test.ts.)
 */

const ROOT = resolve(import.meta.dirname, '../..');
vi.setConfig({ testTimeout: 180_000 });

const SIZES = {
  pc: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
} as const;

let browser: Browser;
let on: TestServer;
let off: TestServer;
const contexts: BrowserContext[] = [];
const errors: string[] = [];

async function startServer(website: boolean): Promise<TestServer> {
  const sources = await discoverModules([resolve(ROOT, 'modules')]);
  const enabled = await readModulesFile(resolve(ROOT, 'modules.json'));
  const ts = testServer(await loadEnabledModules(sources, enabled), {
    autoTick: true,
    secretsKey: randomBytes(32).toString('base64'),
    clientDir: resolve(ROOT, 'packages/client-web/dist'),
    editorDir: resolve(ROOT, 'packages/editor/dist'),
    website,
    serverRole: 'test',
  });
  await ts.server.start();
  if (website) {
    // The game as `pnpm dev` runs it, seeded and published: Play from here needs a world.
    await ts.server.seed();
    expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  }
  // The address the owner sets for the game (here, this test server's own).
  const origin = new URL(ts.server.url('/')).origin;
  if (website) await ts.server.settings.set('editor', { playUrl: origin });
  await ts.server.settings.set('accounts', {
    ...(website && { publicUrl: origin }),
    emailConfirmation: 'always',
    legal: { gameName: 'Mossgate Test Realm' },
  });
  return ts;
}

beforeAll(async () => {
  await resetDatabase();
  if (!process.env.TEST_RELEASE_BUILT) {
    // pnpm test:release has just built both (tools/test-release.mjs).
    await sh('export NODE_ENV=production; pnpm --filter @mmorpg/client-web build');
    await sh('export NODE_ENV=production; pnpm --filter @mmorpg/editor build');
  }
  browser = await launchBrowser();
  on = await startServer(true);
}, 600_000);

// Each test's pages close when it ends. Left open until afterAll they stayed busy (several draw
// the game's scene) and slowed every later test, and afterAll closed them one after another
// within the hook's 10 s: measured, 19 contexts and 22 pages took 9.6 s to close, and the hook
// timed out on a busier machine. Nothing in the teardown hangs (the servers stop in 0.1 s).
afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close().catch(() => undefined);
});

afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  await on?.server.stop();
  await off?.server.stop();
});

async function open(ts: TestServer, size: keyof typeof SIZES, path = '/'): Promise<Page> {
  const context = await browser.newContext({ viewport: SIZES[size] });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(ts.server.url(path));
  return page;
}

const bodyText = (page: Page) => page.locator('body').innerText();

/** The website's page has drawn its route. */
const ready = (page: Page) =>
  page.locator('main#main[aria-busy="false"]').waitFor({ timeout: 60_000 });

describe.each(Object.keys(SIZES) as (keyof typeof SIZES)[])('website mode on, %s size', (size) => {
  it('opens the game at /play from the Play button, down to its sign-in, and by every old spelling', async () => {
    const page = await open(on, size);
    await ready(page);
    const play = page.locator('main a[data-play]').first();
    await play.waitFor({ timeout: 30_000 });
    expect(await play.getAttribute('href')).toBe('/play/');
    await play.click();
    await page.waitForURL(/\/play\/$/);
    await page
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    // The same page by its other spellings, and by every old /client link.
    for (const path of ['/Play', '/play', '/Client', '/client', '/client/']) {
      const again = await open(on, size, path);
      await again.waitForURL(/\/play\/$/);
      await again
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
    }
  });
});

describe('the game under /play', () => {
  it('opens the pages its mails link to (and the old /client ones), and cleans the address back to /play/', async () => {
    const reset = await open(on, 'pc', '/client/account/reset?token=abc');
    await reset
      .locator('#game[data-screen="password-reset"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    expect(new URL(reset.url()).pathname).toBe('/play/');
    const verify = await open(on, 'pc', '/play/account/verify?token=nothing');
    await verify.waitForURL(/\/play\/$/, { timeout: 60_000 });
  });
});

describe('one account', () => {
  it('an account made on the website signs in to the game at /play', async () => {
    const page = await open(on, 'pc', '/#/sign-up');
    await ready(page);
    const email = 'maker@example.com';
    // The website's own sign-up form, with real clicks: e-mail, password, birth date, country, terms.
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
    await page.getByLabel('Date of birth').fill('1990-04-12');
    await page.getByLabel('Country').selectOption('US');
    await page.getByLabel(/I accept the terms of service/).check();
    await page.getByLabel(/I accept the privacy policy/).check();
    await page.getByRole('button', { name: 'Make my account' }).click();
    await page.locator('[data-welcome]').waitFor({ timeout: 30_000 });
    expect(await bodyText(page)).not.toMatch(/Something went wrong/);
    // The mailed link opens the website's own account page (L16), which confirms the account; the
    // game at /play is not where mail links go any more.
    const mail = on.logs.filter((l) => l.msg === 'mail' && l.data?.to === email).at(-1);
    const link = /https?:\/\/\S*\/#\/account\/verify\?token=[\w-]+/.exec(String(mail?.data?.text));
    expect(link, 'the mail links to the website account page').not.toBeNull();
    expect(link![0]).not.toContain('/client');
    await page.goto(link![0]);
    await page.locator('[data-account-result=verified]').waitFor({ timeout: 30_000 });
    const game = await open(on, 'pc', '/play/');
    await game
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    await game.getByLabel('Email').fill(email);
    await game.getByLabel('Password').fill(TEST_PASSWORD);
    await game.getByRole('button', { name: 'Log in', exact: true }).click();
    await game
      .locator('#game[data-screen="characters"], #game[data-screen="creation"]')
      .first()
      .waitFor({ state: 'attached', timeout: 60_000 });
    expect(new URL(game.url()).pathname).toBe('/play/');
  });

  it('a tap on a link in the website moves inside the page, with no reload', async () => {
    const page = await open(on, 'pc');
    await ready(page);
    await page.locator('html').evaluate((el) => el.setAttribute('data-kept', '1'));
    // On a computer too the menu is a drawer behind the Menu button (docs/site-redesign.md).
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.locator('.site-nav').getByRole('link', { name: 'Sign in' }).click();
    await page.waitForURL(/#\/sign-in$/);
    expect(new URL(page.url()).pathname).toBe('/');
    expect(await page.locator('html').getAttribute('data-kept')).toBe('1');
  });

  it('Play from here in the editor opens the test play at /play/', async () => {
    const designer = 'designer@example.com';
    await signUp(on, designer);
    await on.server.executeCommand('accounts.role', { email: designer, role: 'designer' });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    contexts.push(context);
    const editor = await context.newPage();
    editor.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
    await editor.goto(on.server.url('/editor/'));
    await editor.getByLabel('Email').fill(designer);
    await editor.getByLabel('Password').fill(TEST_PASSWORD);
    await editor.getByRole('button', { name: 'Log in', exact: true }).click();
    await editor.getByRole('button', { name: 'Maps', exact: true }).click();
    await editor
      .getByRole('complementary', { name: 'Map list' })
      .getByRole('button', { name: 'New map' })
      .click();
    await editor.getByLabel('Id', { exact: true }).fill('7');
    await editor.getByLabel('Name').fill('game.map.glade');
    await editor.getByLabel('Width (tiles)').fill('20');
    await editor.getByLabel('Height (tiles)').fill('16');
    await editor.getByRole('button', { name: 'Create and open' }).click();
    const canvas = editor.getByTestId('map-canvas');
    await canvas.waitFor({ timeout: 30_000 });
    const box = (await canvas.boundingBox())!;
    await editor
      .getByRole('listbox', { name: 'Tiles' })
      .getByRole('option', { name: 'grass', exact: true })
      .click();
    await editor
      .getByRole('radiogroup', { name: 'Tool' })
      .getByRole('radio', { name: 'Fill', exact: true })
      .click();
    await editor.mouse.click(box.x + 48, box.y + 48);
    await editor
      .getByRole('radiogroup', { name: 'Tool' })
      .getByRole('radio', { name: 'Start', exact: true })
      .click();
    await editor.mouse.click(box.x + 6 * 32 + 16, box.y + 9 * 32 + 16);
    // Play from here saves the map, then opens the game in a tab of its own: under /play/.
    const opened = context.waitForEvent('page');
    await editor.getByRole('button', { name: 'Play from here' }).click();
    const game = await opened;
    game.on('pageerror', (e) => errors.push(`game: ${e.message}`));
    await editor.locator('[data-test-play]').waitFor({ timeout: 30_000 });
    await game.waitForURL(/\/play\/(#.*)?$/, { timeout: 30_000 });
    expect(new URL(game.url()).pathname).toBe('/play/');
    await game.locator('#test-play').waitFor({ state: 'visible', timeout: 60_000 });
    await game.locator('#world').waitFor({ timeout: 60_000 });
    const manifest = (await (
      await fetch(on.server.url('/api/editor/app/game.webmanifest'))
    ).json()) as { start_url: string; scope: string };
    expect([manifest.start_url, manifest.scope]).toEqual(['/play/', '/play/']);
  });

  it('no page error on the website or the game', () => {
    expect(errors).toEqual([]);
  });
});

describe('website mode off', () => {
  it('leaves the game at / as before, with no website', async () => {
    off = await startServer(false);
    const page = await open(off, 'pc');
    await page
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    expect(new URL(page.url()).pathname).toBe('/');
    expect((await fetch(off.server.url('/api/public/games'))).status).toBe(404);
    expect((await fetch(off.server.url('/api/session'))).status).toBe(404);
    expect((await fetch(off.server.url('/api/site/info'))).status).toBe(404);
    const manifest = (await (
      await fetch(off.server.url('/api/editor/app/game.webmanifest'))
    ).json()) as { start_url: string };
    expect(manifest.start_url).toBe('/');
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { sh } from '../support/image.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * Opening the game or the editor never asks to refresh (B3.10c), on the production builds
 * served by the server, in Chromium, with the service worker ON. A newer build is made the way
 * the update test always made one: the served `sw.js` and `build.json` carry the next build
 * number. Checked: the loading screen shows first and goes once the first screen is ready, the
 * page takes the new build behind it with at most one reload and never the banner, a page in
 * the world asks and one on the sign-in screen reloads by itself, an open editor never reloads
 * by itself (its bar asks, Refresh loads it once), the worker an earlier version registered for
 * / is retired, and the screen fits phones, an iPad and a PC.
 */

const ROOT = resolve(import.meta.dirname, '../..');
vi.setConfig({ testTimeout: 180_000 });
declare const navigator: any;
declare const caches: any;
declare const sessionStorage: any;
declare const document: any;
declare const getComputedStyle: any;
declare const MutationObserver: any;

const APPS = {
  game: resolve(ROOT, 'packages/client-web/dist'),
  editor: resolve(ROOT, 'packages/editor/dist'),
};
const SIZES = {
  'phone 844x390': { width: 844, height: 390, mobile: true },
  'phone 740x360': { width: 740, height: 360, mobile: true },
  'phone portrait 390x844': { width: 390, height: 844, mobile: true },
  'iPad 1024x768': { width: 1024, height: 768, mobile: true },
  'PC 1280x720': { width: 1280, height: 720, mobile: false },
} as const;

let browser: Browser;
let off: TestServer;
let on: TestServer;
const contexts: BrowserContext[] = [];
const restores: (() => void)[] = [];

async function startServer(
  website: boolean,
  editorDir = APPS.editor,
  clientDir = APPS.game,
): Promise<TestServer> {
  const sources = await discoverModules([resolve(ROOT, 'modules')]);
  const enabled = await readModulesFile(resolve(ROOT, 'modules.json'));
  const ts = testServer(await loadEnabledModules(sources, enabled), {
    autoTick: true,
    secretsKey: randomBytes(32).toString('base64'),
    clientDir,
    editorDir,
    website,
    serverRole: 'test',
  });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  return ts;
}

beforeAll(async () => {
  await resetDatabase();
  await sh('export NODE_ENV=production; pnpm --filter @mmorpg/client-web build');
  await sh('export NODE_ENV=production; pnpm --filter @mmorpg/editor build');
  browser = await launchBrowser();
  off = await startServer(false);
}, 600_000);

// Each test's pages close when it ends: a game page left open goes on drawing its scene, and
// those of the earlier tests starve the next page of the machine (measured: with ten left open,
// the next game page ran its bundle as one 4.2 s task instead of 0.12 s, and showed its name at
// 5.2 s instead of 0.3 s; with all of the file's left open, 32 pages, the game's name test failed
// with "expected '' to be 'Sample Realm'", as it did in full runs).
afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close().catch(() => undefined);
});

afterAll(async () => {
  for (const restore of restores.splice(0)) restore();
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  await off?.server.stop();
  await on?.server.stop();
}, 120_000);

async function context(size: keyof typeof SIZES = 'PC 1280x720', extra = {}) {
  const s = SIZES[size];
  const c = await browser.newContext({
    viewport: { width: s.width, height: s.height },
    isMobile: s.mobile,
    hasTouch: s.mobile,
    ...extra,
  });
  contexts.push(c);
  // What the page itself saw, kept across the reloads in sessionStorage: whether the banner
  // ever drew, and whether the loading screen's status line ever said Updating.
  await c.addInitScript(() => {
    const note = (key: string) => {
      try {
        sessionStorage.setItem(key, '1');
      } catch {
        // No storage.
      }
    };
    new MutationObserver(() => {
      if (document.getElementById('update-banner')) note('seen.banner');
      const status = document.querySelector('.splash-status');
      if (status && /Updating/.test(status.textContent ?? '')) note('seen.updating');
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  return c;
}

/** The page's main-frame loads: the first and every reload. */
function loads(page: Page): { count(): number } {
  let n = 0;
  page.on('framenavigated', (f) => f === page.mainFrame() && n++);
  return { count: () => n };
}

const seen = (page: Page, key: string) =>
  page.evaluate((k: string) => sessionStorage.getItem(k) === '1', key);

/** The next build: the served worker and build.json carry a number one higher. Restored after. */
function nextBuild(app: 'game' | 'editor'): { old: number; next: number } {
  const dist = APPS[app];
  const swFile = resolve(dist, 'sw.js');
  const buildFile = resolve(dist, 'build.json');
  const sw = readFileSync(swFile, 'utf8');
  const build = readFileSync(buildFile, 'utf8');
  const old = Number(/"build":"(\d+)"/.exec(sw)![1]);
  const next = old + 1;
  writeFileSync(swFile, sw.replace(`"build":"${old}"`, `"build":"${next}"`));
  writeFileSync(buildFile, JSON.stringify({ build: next }));
  restores.push(() => {
    writeFileSync(swFile, sw);
    writeFileSync(buildFile, build);
  });
  return { old, next };
}

const restoreAll = () => restores.splice(0).forEach((fn) => fn());

const swReady = (page: Page) =>
  page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
const cacheNames = (page: Page): Promise<string[]> => page.evaluate(() => caches.keys());

const FIRST: Record<'game' | 'editor', { path: string; ready: string }> = {
  game: { path: '/', ready: '#game[data-screen="login"]' },
  editor: { path: '/editor/', ready: 'form, input[type="password"]' },
};

describe('opening an app that has a newer build', () => {
  for (const app of ['game', 'editor'] as const) {
    for (const size of ['phone 844x390', 'PC 1280x720'] as const) {
      it(`${app} on a ${size}: the loading screen, the new build taken behind it, one reload at most, never the banner`, async () => {
        const c = await context(size);
        const page = await c.newPage();
        const nav = loads(page);
        const url = off.server.url(FIRST[app].path);
        await page.goto(url);
        await page
          .locator(FIRST[app].ready)
          .first()
          .waitFor({ state: 'attached', timeout: 60_000 });
        await swReady(page);
        // A visit with the current build: nothing to take, no reload, no banner.
        expect(await seen(page, 'seen.banner')).toBe(false);
        const { old, next } = nextBuild(app);
        try {
          const before = nav.count();
          await page.goto(url);
          // The loading screen is there at the start of the page, before the app draws.
          await page
            .locator(FIRST[app].ready)
            .first()
            .waitFor({ state: 'attached', timeout: 60_000 });
          await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
          // The new worker has taken over: its cache is there, with the build before it kept.
          await expect
            .poll(() => cacheNames(page), { timeout: 30_000 })
            .toContain(`${app}-shell-${next}`);
          expect(await cacheNames(page)).toContain(`${app}-shell-${old}`);
          // One load for the visit and one reload at most; the banner never drew; the screen
          // said Updating.
          expect(nav.count() - before).toBeLessThanOrEqual(2);
          expect(await seen(page, 'seen.banner')).toBe(false);
          expect(await page.locator('#update-banner').count()).toBe(0);
          expect(await seen(page, 'seen.updating')).toBe(true);
          // And it stays put: no second reload for the same build.
          const settled = nav.count();
          await page.waitForTimeout(2500);
          expect(nav.count()).toBe(settled);
          expect(
            await page.evaluate(
              (k: string) => sessionStorage.getItem(k),
              `kc.updated.${app === 'game' ? '/' : '/editor/'}`,
            ),
          ).toBe(String(next));
        } finally {
          restoreAll();
        }
      });
    }
  }

  it('a build.json that hangs ends the check within its bound: the app displays well before the loading screen gives up', async () => {
    for (const app of ['game', 'editor'] as const) {
      const c = await context();
      const page = await c.newPage();
      // Never answered: only the check's own bound (about 3 seconds) ends the wait.
      await page.route('**/build.json', () => undefined);
      const nav = loads(page);
      const t0 = Date.now();
      await page.goto(off.server.url(FIRST[app].path));
      await page.locator(FIRST[app].ready).first().waitFor({ state: 'attached', timeout: 60_000 });
      await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      // The loading screen's own bound is 12 seconds: the check's bound comes well before it.
      expect(Date.now() - t0).toBeLessThan(10_000);
      expect(nav.count()).toBe(1);
      expect(await seen(page, 'seen.banner')).toBe(false);
    }
  });

  it('a build.json that does not answer still opens the app, game and editor, with no reload', async () => {
    for (const app of ['game', 'editor'] as const) {
      const c = await context();
      const page = await c.newPage();
      await page.route('**/build.json', (route) => route.abort());
      const nav = loads(page);
      await page.goto(off.server.url(FIRST[app].path));
      await page.locator(FIRST[app].ready).first().waitFor({ state: 'attached', timeout: 60_000 });
      await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      expect(nav.count()).toBe(1);
      expect(await seen(page, 'seen.banner')).toBe(false);
    }
  });
});

/** A player: signed up, a character made, on the character list; then in the world. */
async function toCharacters(page: Page, email: string, name: string): Promise<void> {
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
}

describe('a page that is open when the newer build arrives', () => {
  it('one in the world asks and is not reloaded under the player; one on the sign-in screen loads it by itself', async () => {
    const c = await context('PC 1280x720');
    const playing = await c.newPage();
    await playing.goto(off.server.url('/'));
    await toCharacters(playing, 'upd@example.com', 'Updra');
    await playing
      .locator('.character[data-name="Updra"]')
      .getByRole('button', { name: 'Play' })
      .click();
    await playing.locator('#world[data-character="Updra"]').waitFor({ timeout: 30_000 });
    await swReady(playing);
    // A second page of the same browser: it is signed in, so it opens on the character
    // list, a screen that is not the world.
    const idle = await c.newPage();
    await idle.goto(off.server.url('/'));
    await idle
      .locator('#game[data-screen="characters"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    await swReady(idle);
    const playNav = loads(playing);
    const idleNav = loads(idle);
    const { next } = nextBuild('game');
    try {
      // The browser looks for a new worker (it does so on its own now and then).
      await playing.evaluate(() =>
        navigator.serviceWorker.getRegistration().then((r: any) => r.update()),
      );
      // The sign-in page takes it by itself, through the loading screen.
      await expect.poll(() => idleNav.count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
      await expect
        .poll(() => cacheNames(idle), { timeout: 30_000 })
        .toContain(`game-shell-${next}`);
      // Exactly one reload, and no loop after it.
      await idle.waitForTimeout(3000);
      expect(idleNav.count()).toBe(1);
      expect(await seen(idle, 'seen.banner')).toBe(false);
      // The page in the world got the banner, and stayed where it was.
      await playing.locator('#update-banner').waitFor({ timeout: 30_000 });
      expect(playNav.count()).toBe(0);
      expect(await playing.locator('#world[data-character="Updra"]').count()).toBe(1);
      // Back out of the world (the settings window's Log out): not in play, it takes the new
      // version by itself, with no tap.
      await playing.locator('#settings-button').click();
      await playing.locator('#settings-tab-account').click();
      await playing.locator('#settings-log-out').click();
      await expect.poll(() => playNav.count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
      await playing
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await playing.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      await playing.waitForTimeout(3000);
      expect(playNav.count()).toBe(1);
      expect(await playing.locator('#update-banner').count()).toBe(0);
    } finally {
      restoreAll();
    }
  });

  it('an open editor never reloads by itself, with or without unsaved edits: the bar asks, and Refresh loads the new version once', async () => {
    const c = await context('PC 1280x720');
    const open = async () => {
      const page = await c.newPage();
      await page.goto(off.server.url('/editor/'));
      await page
        .locator(FIRST.editor.ready)
        .first()
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      await swReady(page);
      return page;
    };
    // One with nothing unsaved (the sign-in, no mark anywhere), one with a mark.
    const clean = await open();
    const dirty = await open();
    await dirty.evaluate(() => {
      const mark = document.createElement('div');
      mark.setAttribute('data-unsaved', 'true');
      document.body.appendChild(mark);
    });
    expect(await clean.locator('[data-unsaved="true"], .dialog-backdrop').count()).toBe(0);
    const cleanNav = loads(clean);
    const dirtyNav = loads(dirty);
    const { next } = nextBuild('editor');
    const waitingState = (page: Page) =>
      page.evaluate(() =>
        navigator.serviceWorker
          .getRegistration()
          .then((r: any) => (r?.waiting?.state as string | undefined) ?? null),
      );
    try {
      await clean.evaluate(() =>
        navigator.serviceWorker.getRegistration().then((r: any) => r.update()),
      );
      // The new worker installs and waits: no page tells it to take over by itself.
      await expect.poll(() => waitingState(clean), { timeout: 30_000 }).toBe('installed');
      await clean.locator('#update-banner').waitFor({ timeout: 30_000 });
      await dirty.locator('#update-banner').waitFor({ timeout: 30_000 });
      await clean.waitForTimeout(3000);
      expect(cleanNav.count()).toBe(0);
      expect(dirtyNav.count()).toBe(0);
      expect(await waitingState(clean)).toBe('installed');
      // On the sign-in the bar sits under the form: on screen, covering none of it.
      const form = (await clean.locator('form.login').boundingBox())!;
      const bar = (await clean.locator('#update-banner').boundingBox())!;
      expect(bar.y).toBeGreaterThanOrEqual(form.y + form.height);
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.x + bar.width).toBeLessThanOrEqual(1280);
      expect(bar.y + bar.height).toBeLessThanOrEqual(720);
      // Refresh, the maker's word: the page loads the new version, exactly once.
      await clean.locator('#update-banner').getByRole('button', { name: 'Refresh' }).click();
      await expect.poll(() => cleanNav.count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
      await clean
        .locator(FIRST.editor.ready)
        .first()
        .waitFor({ state: 'attached', timeout: 60_000 });
      await clean.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      await expect
        .poll(() => cacheNames(clean), { timeout: 30_000 })
        .toContain(`editor-shell-${next}`);
      await clean.waitForTimeout(3000);
      expect(cleanNav.count()).toBe(1);
      expect(await clean.locator('#update-banner').count()).toBe(0);
      // The other editor is still where it was, its edits kept, its bar still up.
      expect(dirtyNav.count()).toBe(0);
      expect(await dirty.locator('#update-banner').count()).toBe(1);
    } finally {
      restoreAll();
    }
  });
});

describe('a real release: a fresh page with the new bundle, the previous worker still active', () => {
  // The editor's build is small, so a second real build is made: the number one higher, the
  // whole folder swapped in, as a release does. The page comes fresh from the server (the
  // worker serves navigations from the network), so it is already the new build: it must
  // take the worker with no reload and no banner.
  let released: TestServer;
  let live: string;
  let previous: string;
  let next: string;
  let nextBuildNumber = 0;

  beforeAll(async () => {
    const base = mkdtempSync(resolve(tmpdir(), 'kc-release-'));
    live = resolve(base, 'live');
    previous = resolve(base, 'previous');
    next = resolve(base, 'next');
    cpSync(APPS.editor, previous, { recursive: true });
    const old = (
      JSON.parse(readFileSync(resolve(previous, 'build.json'), 'utf8')) as { build: number }
    ).build;
    nextBuildNumber = old + 1;
    await sh(
      `export NODE_ENV=production CLIENT_BUILD=${nextBuildNumber}; pnpm --filter @mmorpg/editor exec vite build --outDir ${next} --emptyOutDir`,
    );
    cpSync(previous, live, { recursive: true });
    released = await startServer(false, live);
  }, 300_000);

  afterAll(async () => {
    await released?.server.stop();
  });

  const swap = (from: string) => {
    rmSync(live, { recursive: true, force: true });
    cpSync(from, live, { recursive: true });
  };

  for (const size of ['phone 844x390', 'PC 1280x720'] as const) {
    it(`the editor on a ${size} ends on the new build with no reload and no banner`, async () => {
      swap(previous);
      const c = await context(size);
      const page = await c.newPage();
      const url = released.server.url('/editor/');
      await page.goto(url);
      await page
        .locator(FIRST.editor.ready)
        .first()
        .waitFor({ state: 'attached', timeout: 60_000 });
      await swReady(page);
      swap(next);
      const nav = loads(page);
      await page.goto(url);
      await page
        .locator(FIRST.editor.ready)
        .first()
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      // The page is the new bundle: the script it loaded is the one the new index.html names.
      const bundle = /bundle\/index-[\w-]+\.js/.exec(
        readFileSync(resolve(next, 'index.html'), 'utf8'),
      )![0];
      expect(
        await page.evaluate(() =>
          document.querySelector('script[type="module"]')!.getAttribute('src'),
        ),
      ).toContain(bundle);
      // The new worker took over behind the loading screen.
      await expect
        .poll(() => cacheNames(page), { timeout: 30_000 })
        .toContain(`editor-shell-${nextBuildNumber}`);
      // One load, no reload, no banner, and the mark of a reload never made.
      await page.waitForTimeout(2000);
      expect(nav.count()).toBe(1);
      expect(await seen(page, 'seen.banner')).toBe(false);
      expect(await page.locator('#update-banner').count()).toBe(0);
      expect(await page.evaluate(() => sessionStorage.getItem('kc.updated./editor/'))).toBeNull();
    });
  }
});

describe('an editor with unsaved edits in a form that is not a map', () => {
  it('is asked, not reloaded under the typing nor after the save, and loads the new version once on Refresh', async () => {
    const email = 'upd-editor@example.com';
    const { code } = await signUpWithTwoStep(off, email);
    await off.server.executeCommand('accounts.role', { email, role: 'admin' });
    const c = await context('PC 1280x720');
    const page = await c.newPage();
    await page.goto(off.server.url('/editor/'));
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByLabel('Authenticator code').fill(code());
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByRole('button', { name: 'Log out' }).waitFor();
    await swReady(page);
    // A settings form (a draft kept in the page, not in a map): typed, not saved.
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('navigation', { name: 'Settings groups' })
      .getByRole('button', { name: 'accounts', exact: true })
      .click();
    const form = page.getByRole('region', { name: 'accounts settings' });
    await form.getByLabel('operatorName', { exact: true }).fill('Ana Games Ltd');
    // The form says it holds unsaved edits.
    await expect.poll(() => page.locator('html[data-unsaved="true"]').count()).toBe(1);
    const nav = loads(page);
    nextBuild('editor');
    try {
      await page.evaluate(() =>
        navigator.serviceWorker.getRegistration().then((r: any) => r.update()),
      );
      await page.locator('#update-banner').waitFor({ timeout: 30_000 });
      await page.waitForTimeout(1500);
      expect(nav.count()).toBe(0);
      // Saved: nothing is unsaved, and still the page is not reloaded by itself: the bar stays.
      await form.getByRole('button', { name: 'Save accounts' }).click();
      await expect.poll(() => page.locator('html[data-unsaved="true"]').count()).toBe(0);
      await page.waitForTimeout(3000);
      expect(nav.count()).toBe(0);
      expect(await page.locator('#update-banner').count()).toBe(1);
      // Refresh loads the new version, exactly once, and the bar is gone.
      await page.locator('#update-banner').getByRole('button', { name: 'Refresh' }).click();
      await expect.poll(() => nav.count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
      await page.getByRole('button', { name: 'Log out' }).waitFor({ timeout: 60_000 });
      await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      await page.waitForTimeout(3000);
      expect(nav.count()).toBe(1);
      expect(await page.locator('#update-banner').count()).toBe(0);
    } finally {
      restoreAll();
    }
  });
});

describe('a real release of the game: the new bundle, the previous worker still active', () => {
  // A second real build of the game (the number one higher) is swapped into the folder the
  // server serves, as a release does; the page must end on the new bundle with one load, no
  // banner, and, with the website on, only the game's own worker left (never the one for /).
  let live: string;
  let previous: string;
  let next: string;
  let nextBuildNumber = 0;
  const servers: TestServer[] = [];
  const swap = (from: string) => {
    rmSync(live, { recursive: true, force: true });
    cpSync(from, live, { recursive: true });
  };

  beforeAll(async () => {
    const base = mkdtempSync(resolve(tmpdir(), 'kc-game-release-'));
    live = resolve(base, 'live');
    previous = resolve(base, 'previous');
    next = resolve(base, 'next');
    cpSync(APPS.game, previous, { recursive: true });
    const old = (
      JSON.parse(readFileSync(resolve(previous, 'build.json'), 'utf8')) as { build: number }
    ).build;
    nextBuildNumber = old + 1;
    await sh(
      `export NODE_ENV=production CLIENT_BUILD=${nextBuildNumber}; pnpm --filter @mmorpg/client-web exec vite build --outDir ${next} --emptyOutDir`,
    );
    cpSync(previous, live, { recursive: true });
  }, 600_000);

  afterAll(async () => {
    for (const x of servers) await x.server.stop();
  });

  for (const website of [false, true]) {
    for (const size of ['phone 844x390', 'PC 1280x720'] as const) {
      it(`the game on a ${size}, website ${website ? 'on' : 'off'}, ends on the new build: one load, no banner`, async () => {
        swap(previous);
        const x = await startServer(website, APPS.editor, live);
        servers.push(x);
        const path = website ? '/play/' : '/';
        const scope = website ? '/play/' : '/';
        const c = await context(size);
        const page = await c.newPage();
        const url = x.server.url(path);
        await page.goto(url);
        await page
          .locator(FIRST.game.ready)
          .first()
          .waitFor({ state: 'attached', timeout: 60_000 });
        await swReady(page);
        if (website) {
          // The worker an earlier version registered for / is still there.
          await page.evaluate(() =>
            navigator.serviceWorker
              .register('/sw.js', { scope: '/' })
              .then((r: any) => navigator.serviceWorker.ready.then(() => r)),
          );
        }
        swap(next);
        const nav = loads(page);
        await page.goto(url);
        await page
          .locator(FIRST.game.ready)
          .first()
          .waitFor({ state: 'attached', timeout: 60_000 });
        await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
        const html = readFileSync(resolve(next, 'index.html'), 'utf8');
        const bundle = /bundle\/index-[\w-]+\.js/.exec(html)![0];
        expect(
          await page.evaluate(() =>
            document.querySelector('script[type="module"]')!.getAttribute('src'),
          ),
        ).toContain(bundle);
        await expect
          .poll(() => cacheNames(page), { timeout: 30_000 })
          .toContain(`game-shell-${nextBuildNumber}`);
        await page.waitForTimeout(3000);
        // One load (the visit itself): the page was the new build, so it took the worker
        // and nothing more.
        expect(nav.count()).toBe(1);
        expect(await seen(page, 'seen.banner')).toBe(false);
        expect(await page.locator('#update-banner').count()).toBe(0);
        expect(
          await page.evaluate((k: string) => sessionStorage.getItem(k), `kc.updated.${scope}`),
        ).toBeNull();
        const scopes = await page.evaluate(() =>
          navigator.serviceWorker
            .getRegistrations()
            .then((all: any[]) => all.map((r) => new URL(r.scope).pathname).sort()),
        );
        expect(scopes).toEqual([scope]);
        await x.server.stop();
        servers.splice(servers.indexOf(x), 1);
      });
    }
  }
});

describe('the worker an earlier version registered for /', () => {
  it('is retired by the website’s front page and by the game at /play/, which shows no banner on its first visit', async () => {
    on = await startServer(true);
    const c = await context('PC 1280x720');
    const page = await c.newPage();
    const scopes = () =>
      page.evaluate(() =>
        navigator.serviceWorker
          .getRegistrations()
          .then((all: any[]) => all.map((r) => new URL(r.scope).pathname).sort()),
      );
    const registerRoot = async () => {
      // A worker for / as the earlier version made, from any page of the site.
      await page.goto(on.server.url('/play/?sw=off'));
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.evaluate(() =>
        navigator.serviceWorker
          .register('/sw.js', { scope: '/' })
          .then((r: any) => navigator.serviceWorker.ready.then(() => r)),
      );
      expect(await scopes()).toContain('/');
    };
    await registerRoot();
    // Visiting the front page removes it.
    await page.goto(on.server.url('/'));
    await expect.poll(scopes, { timeout: 30_000 }).not.toContain('/');
    // Made again, the game's own page at /play/ removes it, and its first visit (a first
    // install for its own scope, under the controller of the one for /) is not an update.
    await registerRoot();
    const nav = loads(page);
    await page.goto(on.server.url('/play/'));
    await page
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    await expect.poll(scopes, { timeout: 30_000 }).toEqual(['/play/']);
    await page.waitForTimeout(1500);
    expect(await seen(page, 'seen.banner')).toBe(false);
    expect(await page.locator('#update-banner').count()).toBe(0);
    // The first visit is the one load: a first install is not an update, no reload.
    expect(nav.count()).toBe(1);
    // The editor's own registration is never touched by it.
    const editor = await c.newPage();
    await editor.goto(on.server.url('/editor/'));
    await editor
      .locator(FIRST.editor.ready)
      .first()
      .waitFor({ state: 'attached', timeout: 60_000 });
    await swReady(editor);
    await page.goto(on.server.url('/play/'));
    await page
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    await page.waitForTimeout(1000);
    // scopes() sorts, so the list is in the alphabetical order of the paths.
    expect(await scopes()).toEqual(['/editor/', '/play/']);
  });
});

describe('the loading screen fits every screen', () => {
  const parts = [
    '.splash-logo',
    '.splash-name',
    '.splash-track',
    '.splash-cat',
    '.splash-bar',
    '.splash-status',
    '.splash-version',
  ];
  /** Every part of the screen, inside the viewport, and the stacked ones apart. */
  async function check(page: Page, size: { width: number; height: number }, label: string) {
    const boxes: Record<string, { x: number; y: number; width: number; height: number }> = {};
    for (const part of parts) {
      const box = await page.locator(part).boundingBox();
      expect(box, `${label} ${part}`).not.toBeNull();
      boxes[part] = box!;
      expect(box!.x, `${label} ${part} left`).toBeGreaterThanOrEqual(-0.5);
      expect(box!.y, `${label} ${part} top`).toBeGreaterThanOrEqual(-0.5);
      expect(box!.x + box!.width, `${label} ${part} right`).toBeLessThanOrEqual(size.width + 0.5);
      expect(box!.y + box!.height, `${label} ${part} bottom`).toBeLessThanOrEqual(
        size.height + 0.5,
      );
    }
    // The column: logo, name, track, status, version, one above the other.
    const column = [
      '.splash-logo',
      '.splash-name',
      '.splash-track',
      '.splash-status',
      '.splash-version',
    ];
    for (let i = 1; i < column.length; i++) {
      const a = boxes[column[i - 1]!]!;
      const b = boxes[column[i]!]!;
      expect(a.y + a.height, `${label} ${column[i - 1]} above ${column[i]}`).toBeLessThanOrEqual(
        b.y + 0.5,
      );
    }
    // The cat walks inside its track, above the bar.
    const cat = boxes['.splash-cat']!;
    const track = boxes['.splash-track']!;
    const bar = boxes['.splash-bar']!;
    expect(cat.x).toBeGreaterThanOrEqual(track.x - 0.5);
    expect(cat.x + cat.width).toBeLessThanOrEqual(track.x + track.width + 0.5);
    expect(cat.y + cat.height).toBeLessThanOrEqual(bar.y + bar.height + 0.5);
  }

  for (const app of ['game', 'editor'] as const) {
    for (const [label, size] of Object.entries(SIZES)) {
      it(`${app} at ${label}: every part inside the screen while the scripts load, gone once the first screen shows`, async () => {
        const c = await context(label as keyof typeof SIZES);
        const page = await c.newPage();
        // The scripts are held back: only index.html's own loading screen is on show.
        await page.route('**/bundle/*.js', () => undefined);
        await page.goto(off.server.url(FIRST[app].path), { waitUntil: 'commit' });
        await page.locator('#splash').waitFor({ state: 'visible', timeout: 30_000 });
        // Painted without a script: the cat's picture is there.
        expect(
          await page
            .locator('.splash-cat-art')
            .evaluate((e: any) => getComputedStyle(e).backgroundImage),
        ).toContain('Tuxedo-Run.png');
        expect(
          await page
            .locator('.splash-logo')
            .evaluate((e: any) => getComputedStyle(e).backgroundImage),
        ).toContain('Tuxedo-Idle.png');
        await check(page, size, `${app} ${label}`);
        // Later in the walk, and with reduced motion and the light look.
        await page.waitForTimeout(1700);
        await check(page, size, `${app} ${label} later`);
        await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
        await check(page, size, `${app} ${label} reduced and light`);
        // The game's name is not there before it is known; the editor's says its name.
        const name = await page.locator('.splash-name').innerText();
        if (app === 'editor') expect(name.replace(/\s+/g, ' ')).toBe('KichiCreator Editor');
        else expect(name).toBe('');
        // Released, the app draws and the screen goes.
        await page.unroute('**/bundle/*.js');
        await page.goto(off.server.url(FIRST[app].path));
        await page
          .locator(FIRST[app].ready)
          .first()
          .waitFor({ state: 'attached', timeout: 60_000 });
        await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      });
    }
  }

  it('the game’s screen shows the game’s own name, as its manifest has it, once known, while the screen is up', async () => {
    const c = await context();
    const page = await c.newPage();
    // The first screen waits for the sign-up data, held here until the name is checked: the
    // loading screen stays up until the first screen is ready or its own bound passes,
    // whatever the speed of the machine (a wait counted from the page's start, as this test
    // once had, failed whenever the bundle took long to run).
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route('**/api/accounts/sign-up', async (route) => {
      await held;
      await route.continue().catch(() => undefined);
    });
    try {
      await page.goto(off.server.url('/'), { waitUntil: 'commit' });
      const manifest = (await (
        await page.request.get(off.server.url('/api/editor/app/game.webmanifest'))
      ).json()) as { name: string };
      expect(manifest.name).toBeTruthy();
      // Whichever comes first: the name on the screen, or the screen going without it.
      const first = await page.waitForFunction(
        () => {
          const splash = document.getElementById('splash');
          // What shows behind it, should it go first (the sign-in, or a screen that says why not).
          const behind = document.getElementById('game')?.getAttribute('data-screen') ?? 'none';
          if (!splash || splash.classList.contains('gone')) return { up: false, name: '', behind };
          const name = (splash.querySelector('.splash-name') as any)?.innerText ?? '';
          return name ? { up: true, name, behind } : false;
        },
        undefined,
        { polling: 50 },
      );
      const result = (await first.jsonValue()) as { up: boolean; name: string; behind: string };
      expect({ up: result.up, name: result.name }, `behind it: ${result.behind}`).toEqual({
        up: true,
        name: manifest.name,
      });
    } finally {
      release();
    }
    // Then the first screen shows and the loading screen goes.
    await page
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
    await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
  });
});

// Last in the file: it seeds the opening's items, which later servers would otherwise publish.
describe('an editor with an item form changed and not saved', () => {
  it('shows the bar, is not reloaded under the typing nor after the save, and loads the new version once on Refresh', async () => {
    const email = 'upd-items@example.com';
    // The opening's items, so the Items tab has rows with stats to change.
    await off.server.settings.set('opening', { seed: true });
    await off.server.seed();
    const { code } = await signUpWithTwoStep(off, email);
    await off.server.executeCommand('accounts.role', { email, role: 'admin' });
    const c = await context('PC 1280x720');
    const page = await c.newPage();
    await page.goto(off.server.url('/editor/'));
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByLabel('Authenticator code').fill(code());
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByRole('button', { name: 'Log out' }).waitFor();
    await swReady(page);
    await openSection(page, 'Items');
    const list = page.getByRole('region', { name: 'Items' });
    const rows = list.locator('table.items-table tbody tr');
    await rows.first().waitFor();
    const first = rows.filter({ hasText: /[a-z_]+ \d+/ }).first();
    const id = Number(await first.getAttribute('data-item'));
    await first.click();
    const editor = page.getByRole('region', { name: `Item ${id}` });
    const amount = editor.getByLabel('Stat 1 amount', { exact: true });
    await amount.fill(String(Number(await amount.inputValue()) + 7));
    await expect.poll(() => page.locator('html[data-unsaved="true"]').count()).toBe(1);
    const nav = loads(page);
    nextBuild('editor');
    try {
      await page.evaluate(() =>
        navigator.serviceWorker.getRegistration().then((r: any) => r.update()),
      );
      await page.locator('#update-banner').waitFor({ timeout: 30_000 });
      await page.waitForTimeout(2000);
      expect(nav.count()).toBe(0);
      // The bar covers neither the Save button nor the field being typed in.
      const bar = (await page.locator('#update-banner').boundingBox())!;
      const apart = (box: { x: number; y: number; width: number; height: number }) =>
        box.x + box.width <= bar.x ||
        bar.x + bar.width <= box.x ||
        box.y + box.height <= bar.y ||
        bar.y + bar.height <= box.y;
      const save = editor.getByRole('button', { name: 'Save item' });
      expect(apart((await save.boundingBox())!)).toBe(true);
      expect(apart((await amount.boundingBox())!)).toBe(true);
      // Saved: nothing is unsaved, and still the page is not reloaded by itself.
      await save.click();
      await expect.poll(() => page.locator('html[data-unsaved="true"]').count()).toBe(0);
      await page.waitForTimeout(3000);
      expect(nav.count()).toBe(0);
      expect(await page.locator('#update-banner').count()).toBe(1);
      // Refresh loads the new version, exactly once, and the bar is gone.
      await page.locator('#update-banner').getByRole('button', { name: 'Refresh' }).click();
      await expect.poll(() => nav.count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
      await page.getByRole('button', { name: 'Log out' }).waitFor({ timeout: 60_000 });
      await page.locator('#splash').waitFor({ state: 'detached', timeout: 30_000 });
      await page.waitForTimeout(3000);
      expect(nav.count()).toBe(1);
      expect(await page.locator('#update-banner').count()).toBe(0);
    } finally {
      restoreAll();
    }
  });
});

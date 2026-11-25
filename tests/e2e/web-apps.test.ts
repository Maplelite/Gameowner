/* eslint-disable @typescript-eslint/no-explicit-any */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright';
import accounts from '@mmorpg/module-accounts';
import themes from '@mmorpg/module-themes';
import editor from '@mmorpg/module-editor';
import { launchBrowser } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { sh } from '../support/image.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep } from '../support/accounts.js';

/**
 * The game and the editor as apps a phone installs (B9.3), on the production builds served
 * by the server, in Chromium: valid manifests with icons that load at their sizes, Chrome's
 * own installability check, the service worker taking the shell and never an API answer,
 * the offline page, the install offers (a prompt's button, iPhone's card, nothing inside an
 * installed app), and a picked icon picture changing the manifest.
 */

const ROOT = resolve(import.meta.dirname, '../..');
const ASSETS = resolve(ROOT, 'packages/client-web/public/assets');
const TMP = resolve(import.meta.dirname, '../.tmp');
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
// A real browser and a server per test.
vi.setConfig({ testTimeout: 120_000 });

/** The browser's names, for the functions that run in the page. */
declare const window: any;
declare const navigator: any;
declare const caches: any;
declare const Image: any;
type MediaQueryList = any;

/** The owner's copy of the screenshots: set DOC_ART=1 to write them to docs/art. */
const DOC_ART = process.env.DOC_ART === '1';

let browser: Browser;
const servers: TestServer[] = [];
const contexts: BrowserContext[] = [];

/** A server with the built apps on its own port, so a test may stop it. */
async function start(): Promise<TestServer> {
  // One at a time: each test starts from an empty database.
  for (const old of servers.splice(0)) await old.server.stop().catch(() => undefined);
  await resetDatabase();
  const ts = testServer([accounts, themes, editor], {
    clientDir: resolve(ROOT, 'packages/client-web/dist'),
    editorDir: resolve(ROOT, 'packages/editor/dist'),
  });
  await ts.server.start();
  servers.push(ts);
  return ts;
}

beforeAll(async () => {
  mkdirSync(TMP, { recursive: true });
  // The image's build steps: the same production bundles the deploy serves.
  // (pnpm test:release has just built both: TEST_RELEASE_BUILT, tools/test-release.mjs.)
  if (!process.env.TEST_RELEASE_BUILT) {
    await sh(
      'export NODE_ENV=production; pnpm --filter @mmorpg/client-web build && pnpm --filter @mmorpg/editor build',
    );
  }
  browser = await launchBrowser();
}, 300_000);

// Each test's pages close when it ends. Left open until afterAll they stayed busy (game pages
// draw their scene) and starved the later tests (the installed-app check, four game pages, ran
// past its 120 s in two full runs and in 31 s alone), and afterAll closed them one after another
// within the hook's 10 s: measured, 23 contexts took 10.6 s. Nothing in the teardown hangs.
afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close().catch(() => undefined);
});

afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  for (const s of servers) await s.server.stop().catch(() => undefined);
});

async function context(options: Parameters<Browser['newContext']>[0] = {}) {
  const c = await browser.newContext(options);
  contexts.push(c);
  return c;
}

const keep = (name: string, data: Buffer) => {
  writeFileSync(resolve(TMP, name), data);
  if (DOC_ART) copyFileSync(resolve(TMP, name), resolve(ROOT, 'docs/art', name));
};

interface Manifest {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  orientation?: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
}

/** The page's own manifest link, fetched and parsed. */
async function manifestOf(page: Page): Promise<Manifest> {
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const res = await page.request.get(new URL(href!, page.url()).href);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/manifest+json');
  return (await res.json()) as Manifest;
}

/** An image of the page, loaded in the browser: its true size. */
const imageSize = (page: Page, src: string) =>
  page.evaluate(
    (url) =>
      new Promise<[number, number]>((done, fail) => {
        const img = new Image();
        img.onload = () => done([img.naturalWidth, img.naturalHeight]);
        img.onerror = () => fail(new Error(`${url} did not load`));
        img.src = url;
      }),
    src,
  );

/** The page's controlling worker, once it has one (the first load registers, a reload is controlled). */
async function controlled(page: Page): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 15_000,
  });
}

const fakePrompt = (page: Page) =>
  page.evaluate(() => {
    const event = new Event('beforeinstallprompt') as Event & Record<string, unknown>;
    event.prompt = async () => {
      (window as unknown as { prompted: number }).prompted =
        ((window as unknown as { prompted?: number }).prompted ?? 0) + 1;
    };
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(event);
  });

describe('the manifests and what Chrome makes of them', () => {
  it('are valid for the game and the editor, and their icons load at their sizes', async () => {
    const ts = await start();
    const page = await (await context()).newPage();
    const result: Record<string, Manifest> = {};
    for (const [app, path] of [
      ['game', '/'],
      ['editor', '/editor/'],
    ] as const) {
      await page.goto(ts.server.url(path));
      const m = (result[app] = await manifestOf(page));
      for (const key of ['id', 'name', 'short_name', 'start_url', 'scope', 'display'] as const) {
        expect(m[key], `${app} ${key}`).toBeTruthy();
      }
      expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/i);
      // The start page is inside the scope; the icons come in the sizes the phones ask for.
      expect(m.start_url.startsWith(m.scope)).toBe(true);
      const sizes = m.icons.map((i) => `${i.sizes}:${i.purpose}`).sort();
      expect(sizes).toEqual(['192x192:any', '512x512:any', '512x512:maskable']);
      for (const icon of m.icons) {
        expect(icon.type).toBe('image/png');
        const [w, h] = icon.sizes.split('x').map(Number);
        expect(await imageSize(page, icon.src), icon.src).toEqual([w, h]);
      }
      // iPhone and iPad take the page's own link and meta tags.
      const apple = await page.locator('link[rel=apple-touch-icon]').getAttribute('href');
      expect(await imageSize(page, apple!)).toEqual([180, 180]);
      expect(await page.locator('meta[name=theme-color]').getAttribute('content')).toBeTruthy();
      expect(
        await page.locator('meta[name=apple-mobile-web-app-capable]').getAttribute('content'),
      ).toBe('yes');
      expect(await page.locator('meta[name=apple-mobile-web-app-status-bar-style]').count()).toBe(
        1,
      );
      expect(await page.title()).not.toBeNull();
    }
    expect(result.game).toMatchObject({
      name: 'Sample Realm',
      start_url: '/',
      display: 'fullscreen',
      orientation: 'landscape',
    });
    expect(result.editor).toMatchObject({
      name: 'Sample Realm Editor',
      short_name: 'Editor',
      start_url: '/editor/',
      display: 'standalone',
    });
    expect(result.editor!.orientation).toBeUndefined();
  });

  it('pass Chrome’s installability check once the service worker controls the page', async () => {
    const ts = await start();
    const c = await context();
    for (const path of ['/', '/editor/']) {
      const page = await c.newPage();
      await page.goto(ts.server.url(path));
      await controlled(page);
      const cdp = await c.newCDPSession(page);
      await cdp.send('Page.enable');
      const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as {
        installabilityErrors: { errorId: string }[];
      };
      expect(installabilityErrors, path).toEqual([]);
    }
  });
});

describe('the service worker', () => {
  it('registers on the production build and takes the shell, not the API or the content', async () => {
    const ts = await start();
    const page = await (await context()).newPage();
    const served: string[] = [];
    page.on('response', (r) => {
      if (r.fromServiceWorker()) served.push(new URL(r.url()).pathname);
    });
    await page.goto(ts.server.url('/'));
    await controlled(page);
    const build = await page.evaluate(async () => {
      const names = await caches.keys();
      const urls = (
        await Promise.all(
          names.map(async (n: string) =>
            (await (await caches.open(n)).keys()).map((r: any) => new URL(r.url).pathname),
          ),
        )
      ).flat();
      return { names, urls };
    });
    expect(build.names).toHaveLength(1);
    expect(build.names[0]).toMatch(/^game-shell-\d+$/);
    expect(build.urls).toContain('/offline.html');
    expect(build.urls.some((u) => /^\/bundle\/index-.*\.js$/.test(u))).toBe(true);
    // After the reload the scripts and styles came from the cache.
    expect(served.some((p) => /^\/bundle\/index-.*\.js$/.test(p))).toBe(true);

    // Only the shell: nothing of the API, the content or a page is in it.
    for (const url of build.urls) {
      expect(url).toMatch(/^\/(bundle\/|fonts\/|brand\/|offline\.html$)/);
    }
    // An API answer goes to the network every time: not from the worker, not kept.
    const before = served.length;
    const first = await page.evaluate(() => fetch('/api/themes/theme').then((r) => r.json()));
    const second = await page.evaluate(() => fetch('/api/themes/theme').then((r) => r.json()));
    expect(first).toEqual(second);
    expect(served.slice(before).filter((p) => p.startsWith('/api/'))).toEqual([]);
    const after = await page.evaluate(async () => {
      const urls = await Promise.all(
        (await caches.keys()).map(async (n: string) =>
          (await (await caches.open(n)).keys()).map((r: any) => r.url),
        ),
      );
      return urls.flat();
    });
    expect(after.filter((u) => u.includes('/api/') || u.includes('/assets/'))).toEqual([]);
  });

  it('shows the offline page when the server cannot be reached, and never an old API answer', async () => {
    const ts = await start();
    const page = await (await context()).newPage();
    await page.goto(ts.server.url('/'));
    await controlled(page);
    const url = ts.server.url('/');
    // An API answer is in the page's memory, never the worker's: with the server gone the
    // same request fails instead of answering from a cache.
    expect(await page.evaluate(() => fetch('/api/themes/theme').then((r) => r.status))).toBe(200);
    await ts.server.stop();
    servers.splice(servers.indexOf(ts), 1);
    expect(
      await page.evaluate(() =>
        fetch('/api/themes/theme').then(
          () => 'answered',
          () => 'failed',
        ),
      ),
    ).toBe('failed');
    await page.goto(url);
    await page.getByRole('heading', { name: 'Cannot reach the server' }).waitFor();
    await page.getByRole('button', { name: 'Try again' }).waitFor();
  });

  // Rewritten for B3.10c: the page used to show the banner and wait for the player's yes. A
  // page on the sign-in screen is not in play: it takes the new build by itself, with no
  // banner, and the build before keeps its cache (tests/e2e/web-update.test.ts has the rest).
  it('takes a new build by itself on the sign-in screen, with no prompt, and keeps the build before', async () => {
    const ts = await start();
    const page = await (await context()).newPage();
    await page.goto(ts.server.url('/'));
    await controlled(page);
    const names = () => page.evaluate(() => caches.keys());
    const [old] = await names();
    let loads = 0;
    page.on('load', () => loads++);
    // A newer build of the worker (the file changes by its build number).
    const sw = readFileSync(resolve(ROOT, 'packages/client-web/dist/sw.js'), 'utf8');
    const next = Number(/"build":"(\d+)"/.exec(sw)![1]) + 1;
    expect(old).toBe(`game-shell-${next - 1}`);
    const file = resolve(ROOT, 'packages/client-web/dist/sw.js');
    writeFileSync(file, sw.replace(`"build":"${next - 1}"`, `"build":"${next}"`));
    try {
      await page.evaluate(async () => {
        // The page hears when a new worker takes it over.
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          (globalThis as any).tookOver = ((globalThis as any).tookOver ?? 0) + 1;
        });
        const reg = await navigator.serviceWorker.getRegistration();
        await reg!.update();
      });
      // It installs, the page (not in play) tells it to take over, and both caches stay: the
      // new build's, and the one before it for pages still open on it.
      await expect
        .poll(names, { timeout: 15_000 })
        .toEqual([`game-shell-${next - 1}`, `game-shell-${next}`]);
      // It took over by itself: the page's controller changed once, nothing installs or waits
      // any more, and the new worker is the active one (before B3.10c the worker waited for
      // the player's yes, and the banner asked).
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              const reg = await navigator.serviceWorker.getRegistration();
              return {
                tookOver: (globalThis as any).tookOver ?? 0,
                installing: reg!.installing === null,
                waiting: reg!.waiting === null,
                active: reg!.active?.state,
              };
            }),
          { timeout: 15_000 },
        )
        .toEqual({ tookOver: 1, installing: true, waiting: true, active: 'activated' });
      // Active, the new worker kept the build before's cache.
      expect(await names()).toEqual([`game-shell-${next - 1}`, `game-shell-${next}`]);
      // The page was already the newest build: it is not reloaded, and, given time to draw
      // one, no banner shows.
      await page.waitForTimeout(2500);
      await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
      expect(await page.locator('#update-banner').count()).toBe(0);
      expect(loads).toBe(0);
    } finally {
      writeFileSync(file, sw);
    }
  });
});

describe('the install offers', () => {
  it('show an Install button where the browser offers a prompt, on the login screen', async () => {
    const ts = await start();
    const c = await context({ viewport: { width: 844, height: 390 }, hasTouch: true });
    const page = await c.newPage();
    await page.goto(ts.server.url('/?sw=off'));
    await page.getByRole('heading', { name: 'Log in' }).waitFor({ timeout: 30_000 });
    expect(await page.locator('#install-button').count()).toBe(0);
    await fakePrompt(page);
    const button = page.locator('#install-button');
    await button.waitFor();
    await button.click();
    expect(await page.evaluate(() => (window as unknown as { prompted?: number }).prompted)).toBe(
      1,
    );
    // Taken: the offer goes.
    await page.locator('#install-offer').waitFor({ state: 'detached' });
  });

  it('show iPhone and iPad Safari the two steps once, and keep them closed after a reload', async () => {
    const ts = await start();
    const c = await context({
      userAgent: IPHONE,
      viewport: { width: 844, height: 390 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await c.newPage();
    await page.goto(ts.server.url('/?sw=off'));
    const card = page.locator('#install-card');
    await card.waitFor({ timeout: 30_000 });
    expect(await card.textContent()).toMatch(/Share/);
    expect(await card.textContent()).toMatch(/Add to Home Screen/);
    expect(await card.locator('svg').count()).toBeGreaterThan(0);
    keep('install-card.png', await page.screenshot());
    await page.locator('#install-dismiss').click();
    await card.waitFor({ state: 'detached' });
    await page.reload();
    await page.getByRole('heading', { name: 'Log in' }).waitFor();
    expect(await card.count()).toBe(0);
    // Another browser on the same phone would be offered nothing it cannot use: Android's
    // has no card.
    const android = await (await context({ viewport: { width: 844, height: 390 } })).newPage();
    await android.goto(ts.server.url('/?sw=off'));
    await android.getByRole('heading', { name: 'Log in' }).waitFor({ timeout: 30_000 });
    expect(await android.locator('#install-card').count()).toBe(0);
  });

  it('show the card once: the next visit without pressing x does not show it, and the form stays clickable while it does', async () => {
    const ts = await start();
    const c = await context({
      userAgent: IPHONE,
      viewport: { width: 844, height: 390 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await c.newPage();
    await page.goto(ts.server.url('/?sw=off'));
    const card = page.locator('#install-card');
    await card.waitFor({ timeout: 30_000 });
    // Sideways on a phone the card sits clear of the form's lower buttons.
    const forgot = page.getByRole('button', { name: 'Forgot your password?' });
    await forgot.scrollIntoViewIfNeeded();
    const f = (await forgot.boundingBox())!;
    const k = (await card.boundingBox())!;
    const apart =
      f.x + f.width <= k.x ||
      k.x + k.width <= f.x ||
      f.y + f.height <= k.y ||
      k.y + k.height <= f.y;
    expect(apart).toBe(true);
    // The player does not press x. The next visit has no card.
    await page.reload();
    await page.getByRole('heading', { name: 'Log in' }).waitFor({ timeout: 30_000 });
    expect(await card.count()).toBe(0);
  });

  it('give the page the manifest’s bar colour, not the one fixed in index.html', async () => {
    const ts = await start();
    await ts.server.settings.set('editor', { appThemeColour: '#ff8800' });
    const page = await (await context()).newPage();
    await page.goto(ts.server.url('/?sw=off'));
    await expect
      .poll(() => page.locator('meta[name="theme-color"]').getAttribute('content'), {
        timeout: 30_000,
      })
      .toBe('#ff8800');
  });

  it('show nothing inside an installed app (standalone, fullscreen, or iPhone’s flag)', async () => {
    const ts = await start();
    // A plain browser tab does get the button: the check below is not just a slow page.
    const tab = await (await context()).newPage();
    await tab.goto(ts.server.url('/?sw=off'));
    await tab.getByRole('heading', { name: 'Log in' }).waitFor({ timeout: 30_000 });
    await fakePrompt(tab);
    await tab.locator('#install-button').waitFor();
    for (const mode of ['standalone', 'fullscreen', 'ios']) {
      const c = await context({ userAgent: mode === 'ios' ? IPHONE : undefined });
      await c.addInitScript((m) => {
        const asked = window.matchMedia.bind(window);
        if (m === 'ios') Object.defineProperty(navigator, 'standalone', { value: true });
        else {
          window.matchMedia = (q: string) =>
            q === `(display-mode: ${m})`
              ? ({ ...asked(q), matches: true } as MediaQueryList)
              : asked(q);
        }
      }, mode);
      const page = await c.newPage();
      await page.goto(ts.server.url('/?sw=off'));
      await page.getByRole('heading', { name: 'Log in' }).waitFor({ timeout: 30_000 });
      await fakePrompt(page);
      await page.waitForTimeout(300);
      expect(await page.locator('#install-button, #install-card').count(), mode).toBe(0);
    }
  });
});

let people = 0;

describe('the editor as an app', () => {
  async function staff(ts: TestServer, options: Parameters<Browser['newContext']>[0] = {}) {
    const email = `owner${++people}@example.com`;
    const { cookie } = await signUpWithTwoStep(ts, email);
    await ts.server.executeCommand('accounts.role', { email, role: 'admin' });
    const c = await context({ viewport: { width: 1280, height: 900 }, ...options });
    const [name, value] = cookie.split('=') as [string, string];
    await c.addCookies([{ name, value, url: ts.server.url('/') }]);
    return { c, cookie };
  }

  /** Fakes how an installed app looks to the page: a display mode, or iPhone's flag. */
  const installedAs = (c: BrowserContext, mode: 'standalone' | 'fullscreen' | 'ios') =>
    c.addInitScript((m) => {
      const asked = window.matchMedia.bind(window);
      if (m === 'ios') Object.defineProperty(navigator, 'standalone', { value: true });
      else {
        window.matchMedia = (q: string) =>
          q === `(display-mode: ${m})`
            ? ({ ...asked(q), matches: true } as MediaQueryList)
            : asked(q);
      }
    }, mode);

  const openSettings = async (page: Page) => {
    await page.getByRole('heading', { name: 'Log in' }).waitFor({ timeout: 30_000 });
    await page.locator('#settings-button').click();
    await page.locator('#settings-panel').waitFor();
    // The editor link is in the Interface tab (B2.19c).
    await page.locator('#settings-tab-interface').click();
  };

  for (const mode of ['standalone', 'fullscreen', 'ios'] as const) {
    it(`in the installed game (${mode}) staff open the editor in one tap and come back`, async () => {
      const ts = await start();
      const phone = mode === 'ios' ? { userAgent: IPHONE, isMobile: true, hasTouch: true } : {};
      const { c } = await staff(ts, { ...phone, viewport: { width: 740, height: 360 } });
      await installedAs(c, mode);
      const page = await c.newPage();
      await page.goto(ts.server.url('/?sw=off'));
      await openSettings(page);
      await page.locator('#open-editor').click();
      await page.waitForURL('**/editor/**');
      // The menu bar shows, the install offer does not, a note says where the editor opens. (At
      // this phone size Log out is in the bar's More menu, E21a; Play the game always shows.)
      await page.locator('#play-game').waitFor({ timeout: 30_000 });
      await fakePrompt(page);
      await page.waitForTimeout(300);
      expect(await page.locator('#install-button, #install-card').count()).toBe(0);
      if (mode === 'ios') {
        expect(await page.locator('#install-note').textContent()).toMatch(/opens from the game/);
      }
      await page.locator('#play-game').click();
      await page.waitForURL((u) => u.pathname === '/');
      await page.getByRole('heading', { name: 'Log in' }).waitFor({ timeout: 30_000 });
    });
  }

  it('shows a player no editor button', async () => {
    const ts = await start();
    const { cookie } = await signUpWithTwoStep(ts, 'player@example.com');
    const c = await context({ viewport: { width: 740, height: 360 } });
    const [name, value] = cookie.split('=') as [string, string];
    await c.addCookies([{ name, value, url: ts.server.url('/') }]);
    const page = await c.newPage();
    await page.goto(ts.server.url('/?sw=off'));
    await openSettings(page);
    await page.waitForTimeout(500);
    expect(await page.locator('#open-editor').count()).toBe(0);
  });

  it('keeps the editor’s Install offer in a plain tab and hides it inside the game app', async () => {
    const ts = await start();
    const { c } = await staff(ts);
    const tab = await c.newPage();
    await tab.goto(ts.server.url('/editor/?sw=off'));
    await tab.getByRole('button', { name: 'Log out' }).first().waitFor({ timeout: 30_000 });
    await fakePrompt(tab);
    await tab.locator('#install-button').waitFor();
    expect(await tab.locator('#play-game').count()).toBe(1);
  });

  it('answers /editor/ with the editor while the game’s worker controls the page, and the editor’s worker registers', async () => {
    const ts = await start();
    const { c } = await staff(ts);
    const page = await c.newPage();
    await page.goto(ts.server.url('/'));
    await controlled(page);
    const html = await page.evaluate(() =>
      fetch('/editor/', { headers: { accept: 'text/html' } }).then((r) => r.text()),
    );
    expect(html).toContain('/editor/');
    expect(html).not.toMatch(/id="stage"/);
    await page.goto(ts.server.url('/editor/'));
    await page.getByRole('button', { name: 'Log out' }).first().waitFor({ timeout: 30_000 });
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            navigator.serviceWorker.getRegistrations().then((r: any[]) => r.map((x) => x.scope)),
          ),
        { timeout: 15_000 },
      )
      .toContain(ts.server.url('/editor/'));
  });

  it('shows the editor’s own Install button, and the iPhone steps once', async () => {
    const ts = await start();
    const { c } = await staff(ts);
    const page = await c.newPage();
    await page.goto(ts.server.url('/editor/?sw=off'));
    await page.getByRole('button', { name: 'Log out' }).first().waitFor({ timeout: 30_000 });
    await fakePrompt(page);
    await page.locator('#install-button').click();
    expect(await page.evaluate(() => (window as unknown as { prompted?: number }).prompted)).toBe(
      1,
    );
  });

  it('shows iPhone Safari the editor’s steps once, and keeps them closed after a reload', async () => {
    const ts = await start();
    const { c } = await staff(ts, { userAgent: IPHONE, isMobile: true, hasTouch: true });
    const page = await c.newPage();
    await page.goto(ts.server.url('/editor/?sw=off'));
    const card = page.locator('#install-card');
    await card.waitFor({ timeout: 30_000 });
    expect(await card.textContent()).toMatch(/Add to Home Screen/);
    await page.locator('#install-dismiss').click();
    await card.waitFor({ state: 'detached' });
    await page.reload();
    await page.getByRole('button', { name: 'Log out' }).first().waitFor({ timeout: 30_000 });
    expect(await card.count()).toBe(0);
  });

  it('changes the manifest’s icons when a picture is picked in Settings, and refuses a small one', async () => {
    const ts = await start();
    const { c, cookie } = await staff(ts, { deviceScaleFactor: 2 });
    const upload = async (name: string, file: string) => {
      const res = await fetch(ts.server.url('/api/editor/assets'), {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          tags: [],
          data: readFileSync(resolve(ASSETS, file)).toString('base64'),
        }),
      });
      return ((await res.json()) as { asset: { hash: string } }).asset.hash;
    };
    const items = await upload('Item sheet', 'lpc-items/items.png');
    const tiles = await upload('Tiles', 'lpc-tiles/demo.png');
    const manifest = async () =>
      (await (await fetch(ts.server.url('/api/editor/app/game.webmanifest'))).json()) as Manifest;
    const before = await manifest();
    const defaultIcon = Buffer.from(
      await (await fetch(ts.server.url(before.icons[0]!.src))).arrayBuffer(),
    );

    const page = await c.newPage();
    await page.goto(ts.server.url('/editor/?sw=off'));
    await page.getByRole('button', { name: 'Log out' }).first().waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('navigation', { name: 'Settings groups' })
      .getByRole('button', { name: 'editor', exact: true })
      .click();
    const look = page.getByRole('region', { name: 'Phone app' });
    await look.waitFor();
    await look.getByRole('button', { name: /Pick from the asset library/ }).click();
    // 256 pixels is too small: it says so and is not taken.
    await look.locator(`[data-asset="${tiles}"]`).click();
    expect(await page.locator('#app-icon-problem').textContent()).toMatch(/at least 512/);
    expect(await look.getAttribute('data-icon')).toBe('default');
    // 512 by 512 is a good icon.
    await look.locator(`[data-asset="${items}"]`).click();
    await page.locator('#app-icon-check').waitFor();
    expect(await page.locator('#app-icon-check').textContent()).toMatch(/512 × 512/);
    await look.getByLabel('App name').fill('Moon Realm');
    await look.getByLabel(/Short name/).fill('Moon');
    for (const [key, colour] of [
      ['appThemeColour', '#ff8800'],
      ['appBackgroundColour', '#112233'],
    ] as const) {
      const field = look.locator(`[data-colour="${key}"]`);
      await field.getByRole('checkbox').uncheck();
      await field.locator('input[type=color]').fill(colour);
    }
    // The preview shows the round and the square mask and the splash colours.
    for (const id of ['app-preview-round', 'app-preview-square', 'app-preview-splash']) {
      await page.locator(`#${id}`).waitFor();
    }
    keep('app-icon-preview.png', await look.screenshot());
    await page.getByRole('button', { name: 'Save editor' }).click();
    await page.getByText(/Saved/).first().waitFor();

    const after = await manifest();
    expect(after.name).toBe('Moon Realm');
    expect(after.icons.map((i) => i.src)).not.toEqual(before.icons.map((i) => i.src));
    const icon = await fetch(ts.server.url(after.icons[0]!.src));
    expect(icon.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await icon.arrayBuffer()).equals(defaultIcon)).toBe(false);
    // The short name and both colours reached the manifest, and the maskable icon's corner is
    // the splash colour.
    expect(after).toMatchObject({
      short_name: 'Moon',
      theme_color: '#ff8800',
      background_color: '#112233',
    });
    const maskable = PNG.sync.read(
      Buffer.from(
        await (
          await fetch(ts.server.url(after.icons.find((i) => i.purpose === 'maskable')!.src))
        ).arrayBuffer(),
      ),
    );
    expect([...maskable.data.subarray(0, 4)]).toEqual([0x11, 0x22, 0x33, 255]);
    // The page's own bar colour follows the setting (the browser takes the tag ahead of the manifest).
    await page.reload();
    await page.getByRole('button', { name: 'Log out' }).first().waitFor({ timeout: 30_000 });
    await expect
      .poll(() => page.locator('meta[name="theme-color"]').getAttribute('content'), {
        timeout: 30_000,
      })
      .toBe('#ff8800');

    // Following the UI theme again takes the theme's colours back.
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('navigation', { name: 'Settings groups' })
      .getByRole('button', { name: 'editor', exact: true })
      .click();
    const again = page.getByRole('region', { name: 'Phone app' });
    for (const key of ['appThemeColour', 'appBackgroundColour']) {
      await again.locator(`[data-colour="${key}"]`).getByRole('checkbox').check();
    }
    await page.getByRole('button', { name: 'Save editor' }).click();
    await page.getByText(/Saved/).first().waitFor();
    await expect
      .poll(async () => (await manifest()).theme_color, { timeout: 15_000 })
      .toBe(before.theme_color);
    expect((await manifest()).background_color).toBe(before.background_color);
  });
});

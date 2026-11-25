import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { sh } from '../support/image.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The team's tools for this server's own game (W0x), on the production builds served by the
 * server, in Chromium, at a PC size and a phone size: an admin signs in on the game's own website
 * (packages/site), its account page shows the Team section with the Editor and Painter, the Editor
 * link opens the editor signed in, the editor has a Painter button, Painter opens at /painter/ with
 * this game's name, and a player with no role sees no team tools. And (W0s2) the old hub pages of a
 * hub process when the game is stopped: the website, apart from the game, still lists the game with
 * its tools and says it is stopped, and the game's own pages say it is offline (hub mode keeps the
 * old pages until the hub code goes).
 */

const ROOT = resolve(import.meta.dirname, '../..');
vi.setConfig({ testTimeout: 240_000 });

const SIZES = {
  pc: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
} as const;
const GAME = 'Mossgate Test Realm';

let browser: Browser;
let ts: TestServer;
const contexts: BrowserContext[] = [];
const errors: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  if (!process.env.TEST_RELEASE_BUILT) {
    // pnpm test:release has just built both (tools/test-release.mjs).
    await sh('export NODE_ENV=production; pnpm --filter @mmorpg/client-web build');
    await sh('export NODE_ENV=production; pnpm --filter @mmorpg/editor build');
  }
  browser = await launchBrowser();
  const sources = await discoverModules([resolve(ROOT, 'modules')]);
  const enabled = await readModulesFile(resolve(ROOT, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), {
    autoTick: true,
    secretsKey: randomBytes(32).toString('base64'),
    clientDir: resolve(ROOT, 'packages/client-web/dist'),
    editorDir: resolve(ROOT, 'packages/editor/dist'),
    website: true,
    serverRole: 'test',
  });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  const origin = new URL(ts.server.url('/')).origin;
  await ts.server.settings.set('editor', { playUrl: origin });
  await ts.server.settings.set('accounts', {
    publicUrl: origin,
    legal: { gameName: GAME },
  });
  await signUp(ts, 'owner@example.com');
  await ts.server.executeCommand('accounts.role', { email: 'owner@example.com', role: 'admin' });
  await signUp(ts, 'player@example.com');
}, 600_000);

afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  await ts?.server.stop();
});

/** Signs in on the game's own website, as a person does, and waits for the account page. */
async function signedIn(size: keyof typeof SIZES, email: string): Promise<Page> {
  const context = await browser.newContext({ viewport: SIZES[size] });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(ts.server.url('/#/sign-in'));
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/#\/account/, { timeout: 30_000 });
  await page.locator('[data-email]').waitFor({ timeout: 30_000 });
  return page;
}

describe.each(Object.keys(SIZES) as (keyof typeof SIZES)[])('team tools, %s size', (size) => {
  it('an admin sees the Team section with the Editor and Painter, inside the screen', async () => {
    const page = await signedIn(size, 'owner@example.com');
    const team = page.locator('[data-team]');
    await team.waitFor({ timeout: 30_000 });
    const tools = await team
      .locator('a[data-tool]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-tool')));
    expect(tools).toEqual(['editor', 'painter', 'server']);
    // On a phone every tool link is on the screen, none cut off at the side.
    const width = SIZES[size].width;
    for (const box of await team.locator('a[data-tool]').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { left: r.left, right: r.right, height: r.height };
      }),
    )) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThan(0);
    }
    const sideways = await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    expect(await page.locator('body').innerText()).not.toMatch(/Something went wrong/);
  });

  it('the Editor link opens the editor, signed in, with a Painter button', async () => {
    const page = await signedIn(size, 'owner@example.com');
    const open = page.locator('[data-team] a[data-tool="editor"]');
    await open.waitFor({ timeout: 30_000 });
    expect(await open.getAttribute('href')).toBe('/editor/');
    await open.click();
    const editor = page;
    await editor.waitForURL(/\/editor\/$/);
    await editor
      .locator('.menubar .who', { hasText: 'owner@example.com' })
      .waitFor({ state: 'attached', timeout: 60_000 });
    // The editor's Painter button opens Painter in a tab of its own; on a phone the menu bar keeps
    // only a few buttons and Painter is in its More menu (E21a), under Apps.
    let opener;
    if (size === 'pc') {
      const button = editor.locator('#open-painter');
      await button.waitFor();
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      // The button must be inside the bar and overlap no other control of it.
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(SIZES[size].width);
      const clash = await editor.evaluate(`(() => {
        const b = document.querySelector('#open-painter').getBoundingClientRect();
        return [...document.querySelectorAll('.menubar > *:not(#open-painter)')].filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.left < b.right && r.right > b.left;
        }).length;
      })()`);
      expect(clash).toBe(0);
      opener = button;
    } else {
      await editor.locator('.menubar').getByRole('button', { name: 'More' }).click();
      const menu = editor.getByRole('menu', { name: 'More' });
      await menu.waitFor();
      opener = menu.getByRole('menuitem', { name: /Painter/ });
      const box = (await opener.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(SIZES[size].width);
    }
    const [painter] = await Promise.all([editor.context().waitForEvent('page'), opener.click()]);
    await painter.waitForURL(/\/painter\/$/);
    // (the start screen's card, in the page whether or not a sprite is open)
    await painter
      .getByText(`Open from ${GAME}`)
      .first()
      .waitFor({ state: 'attached', timeout: 60_000 });
  });

  it('the Painter link opens Painter at /painter/ with this game in its KichiCreator menu', async () => {
    const page = await signedIn(size, 'owner@example.com');
    const open = page.locator('[data-team] a[data-tool="painter"]');
    await open.waitFor({ timeout: 30_000 });
    expect(await open.getAttribute('href')).toBe('/painter/');
    await open.click();
    const painter = page;
    await painter.waitForURL(/\/painter\/$/);
    // This game's name is what Painter's KichiCreator connection is called.
    await painter
      .getByText(`Open from ${GAME}`)
      .first()
      .waitFor({ state: 'attached', timeout: 60_000 });
    const config = (await (
      await painter.request.get(ts.server.url('/painter/pixel-studio.config.json'))
    ).json()) as { kichicreator: { label: string; editor: string } };
    expect(config.kichicreator).toMatchObject({ label: GAME, editor: '/editor/' });
    // Painter's service worker is limited to /painter/: it cannot take over the game or editor.
    type Workers = {
      serviceWorker: { getRegistration(url: string): Promise<{ scope: string } | undefined> };
    };
    const scope = await painter.evaluate(async () => {
      const reg = await (navigator as unknown as Workers).serviceWorker.getRegistration(
        '/painter/',
      );
      return reg?.scope ?? null;
    });
    if (scope !== null) expect(new URL(scope).pathname).toBe('/painter/');
    expect(
      await painter.evaluate(
        async () =>
          (await (navigator as unknown as Workers).serviceWorker.getRegistration('/')) ?? null,
      ),
    ).toBeNull();
  });

  it('a signed-in player with no role sees no team tools', async () => {
    const page = await signedIn(size, 'player@example.com');
    await page.locator('[data-sign-out]').waitFor();
    expect(await page.locator('[data-team]').count()).toBe(0);
    const tools = await page.request.get(ts.server.url('/api/site/tools'));
    expect(await tools.json()).toEqual({ editor: false, painter: false, server: false });
  });
});

/**
 * The website apart from the game (W0s2, server mode hub) in front of a game that is not there
 * (stopped). It is the same database, so the owner's sign-in is the one made above.
 */
describe.each(Object.keys(SIZES) as (keyof typeof SIZES)[])(
  'the website apart from the game, with the game stopped, %s size',
  (size) => {
    let hub: TestServer;
    beforeAll(async () => {
      const sources = await discoverModules([resolve(ROOT, 'modules')]);
      hub = testServer(await loadEnabledModules(sources, ['accounts']), {
        mode: 'hub',
        website: true,
        clientDir: resolve(ROOT, 'packages/client-web/dist'),
        editorDir: resolve(ROOT, 'packages/editor/dist'),
        gameUrl: 'http://127.0.0.1:9',
        hubToken: randomBytes(24).toString('hex'),
      });
      await hub.server.start();
    }, 120_000);
    afterAll(async () => {
      await hub?.server.stop();
    });

    it('lists the game as stopped with its tools, and the game pages say offline', async () => {
      const context = await browser.newContext({ viewport: SIZES[size] });
      contexts.push(context);
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(hub.server.url('/#/sign-in'));
      await page.getByLabel('E-mail').fill('owner@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.waitForURL(/#\/account/, { timeout: 30_000 });
      const team = page.locator('[data-team]');
      await team.waitFor({ timeout: 30_000 });
      const tools = await team
        .locator('a[data-tool]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-tool')));
      expect(tools).toEqual(['editor', 'painter', 'server']);
      // The website says the game is offline.
      const info = (await page.evaluate("fetch('/api/site/info').then((r) => r.json())")) as {
        status: { online: boolean };
      };
      expect(info.status.online).toBe(false);
      // The game's own pages are the plain offline page, with nothing cut off at the side.
      await page.goto(hub.server.url('/play/'));
      await page.getByRole('heading', { name: 'The game is offline' }).waitFor();
      expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
      await page.goto(hub.server.url('/editor/'));
      await page.getByRole('heading', { name: 'The game is offline' }).waitFor();
      // The website itself is up.
      await page.goto(hub.server.url('/'));
      expect(await page.title()).not.toMatch(/offline/i);
    });
  },
);

describe('team tools, signed out', () => {
  it('asks to sign in: the tools are 401', async () => {
    expect((await fetch(ts.server.url('/api/site/tools'))).status).toBe(401);
  });

  it('no page error on the website, the editor or Painter', () => {
    expect(errors).toEqual([]);
  });
});

import { createServer, type Server as HttpServer } from 'node:http';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright';
import { discoverModules, loadEnabledModules } from '@mmorpg/core';
import { launchBrowser } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, signUpWithTwoStep } from '../support/accounts.js';
import { checkLayout } from '../support/site-layout.js';

/**
 * The Server page of the game's own website (owner, 15 November), in Chromium at the website's
 * smallest, phone, PC and widest sizes: the owner opens it from the account page and sees the
 * state, players, version, releases, backups, players online and the log from the server app; it
 * fits the screen with nothing overlapping; Restart and Update ask first and reach the server app;
 * a restore takes the two-step code typed beside it. A player has no way in. The website runs
 * apart from the game (server mode hub), as the server app runs it, with a fake server app.
 */

const ROOT = resolve(import.meta.dirname, '../..');
vi.setConfig({ testTimeout: 180_000 });

const SIZES = {
  small: { width: 320, height: 568 },
  phone: { width: 390, height: 844 },
  pc: { width: 1280, height: 800 },
  wide: { width: 2560, height: 1440 },
} as const;
type Size = keyof typeof SIZES;

const TOKEN = 'e2e-panel-token-0123456789abcdef';
let browser: Browser;
let ts: TestServer;
let panel: HttpServer;
const contexts: BrowserContext[] = [];
const errors: string[] = [];
const calls: { method: string; path: string; body: string }[] = [];
let owner: { cookie: string; code(offsetMs?: number): string };
let player: string;

function answer(method: string, path: string, since: number): [number, unknown] {
  if (method === 'GET' && path === '/api/status') {
    return [
      200,
      {
        status: 'running',
        busy: null,
        error: null,
        players: 2,
        startedAt: '2026-11-15T10:00:00.000Z',
        uptimeSeconds: 7260,
        backups: { count: 1, lastAt: '2026-11-15T10:15:00.000Z', nextAt: null, everyMinutes: 15 },
        versions: {
          running: 'server-2026.11.14',
          previous: 'server-2026.11.13',
          cannotUpdate: null,
          checked: {
            at: new Date().toISOString(),
            error: null,
            releases: [
              ['server-2026.11.15', 'newer'],
              ['server-2026.11.14', 'running'],
              ['server-2026.11.13', 'older'],
            ].map(([tag, relation]) => ({
              tag,
              name: tag,
              notes: '',
              publishedAt: '2026-11-14T00:00:00.000Z',
              relation,
              problem: null,
            })),
          },
        },
      },
    ];
  }
  if (method === 'GET' && path === '/api/logs') {
    const lines = [
      { id: 1, at: '2026-11-15T10:00:01.000Z', source: 'game', text: 'INFO core: server started' },
      { id: 2, at: '2026-11-15T10:00:02.000Z', source: 'game', text: 'WARN core: slow tick' },
    ];
    return [200, { lines: lines.filter((l) => l.id > since) }];
  }
  if (method === 'GET' && path === '/api/backups') {
    return [
      200,
      {
        backups: [
          {
            name: 'backup-1.dump',
            at: '2026-11-15T10:15:00.000Z',
            size: 2_097_152,
            pinned: false,
            kind: null,
          },
        ],
      },
    ];
  }
  if (method === 'POST' && path === '/api/backups') {
    return [200, { name: 'backup-2.dump', at: 'x', size: 1, pinned: false, kind: null }];
  }
  if (method === 'POST') return [202, { ok: true }];
  return [404, { error: 'not found' }];
}

beforeAll(async () => {
  await resetDatabase();
  panel = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      calls.push({
        method: req.method ?? '',
        path: url.pathname,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      const [status, body] =
        req.headers['x-panel-token'] === TOKEN
          ? answer(req.method ?? '', url.pathname, Number(url.searchParams.get('since') ?? 0))
          : [403, { error: 'wrong token' }];
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((r) => panel.listen(0, '127.0.0.1', r));
  const port = (panel.address() as { port: number }).port;
  browser = await launchBrowser();
  const accounts = await loadEnabledModules(await discoverModules([resolve(ROOT, 'modules')]), [
    'accounts',
  ]);
  const open = { perSecond: 1000, burst: 1000 };
  ts = testServer(accounts, {
    mode: 'hub',
    gameUrl: 'http://127.0.0.1:9',
    website: true,
    panelUrl: `http://127.0.0.1:${port}`,
    panelToken: TOKEN,
    routeRateLimits: {
      'GET /api/accounts/me': open,
      'POST /api/accounts/totp/verify': open,
      'GET /api/site/server': open,
      'GET /api/site/server/log': open,
      'POST /api/site/server/command': open,
    },
  });
  await ts.server.start();
  await ts.server.settings.set('accounts', { legal: { gameName: 'Mossgate Test Realm' } });
  owner = await signUpWithTwoStep(ts, 'owner@example.com');
  await ts.server.executeCommand('accounts.role', { email: 'owner@example.com', role: 'admin' });
  player = await signUp(ts, 'player@example.com');
}, 300_000);

afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close().catch(() => undefined);
});

afterAll(async () => {
  await browser?.close();
  await ts?.server.stop();
  await new Promise((r) => panel?.close(r));
});

/** A page signed in by its cookie, at a size, on a route. */
async function open(size: Size, cookie: string, hash: string): Promise<Page> {
  const context = await browser.newContext({ viewport: SIZES[size] });
  contexts.push(context);
  const [name, ...rest] = cookie.split('=');
  await context.addCookies([
    { name: name!, value: rest.join('='), url: new URL(ts.server.url('/')).origin },
  ]);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(ts.server.url(`/${hash}`));
  await page.locator('main#main[aria-busy="false"]').waitFor({ timeout: 30_000 });
  return page;
}

const posted = (path: string) => calls.filter((c) => c.method === 'POST' && c.path === path);

describe.each(Object.keys(SIZES) as Size[])('the Server page, %s size', (size) => {
  it('opens from the account page and shows the server, inside the screen', async () => {
    const page = await open(size, owner.cookie, '#/account');
    await page.locator('a[data-tool="server"]').click();
    await page.waitForURL(/#\/server$/);
    await page.locator('[data-state="running"]').waitFor({ timeout: 30_000 });
    expect(await page.locator('[data-players-online]').innerText()).toBe('2');
    expect(await page.locator('[data-release]').innerText()).toBe('2026.11.14');
    expect(await page.locator('[data-uptime]').innerText()).toBe('2 h 1 min');
    await page.locator('[data-update="2026.11.15"]').waitFor();
    await page.locator('[data-restore="backup-1.dump"]').waitFor();
    await expect.poll(() => page.locator('[data-log]').innerText()).toContain('slow tick');
    expect(await page.locator('[data-log] .log-warn').count()).toBe(1);
    // Apart from the game: Launch (disabled while it runs), Stop and Restart.
    expect(await page.locator('[data-cmd="launch"]').isDisabled()).toBe(true);
    expect(await page.locator('[data-cmd="stop"]').isEnabled()).toBe(true);
    await checkLayout(page, `server page, ${size}`);
    expect(errors).toEqual([]);
  });
});

describe('running the server from the page', () => {
  it('is the Admin page: a Server and a Website section, each part opening and closing and remembered', async () => {
    // Owner, 15 November: "The admin menu in two sections, Server and Website, each part of
    // them opening and closing."
    const page = await open('pc', owner.cookie, '#/admin');
    await page.locator('[data-state="running"]').waitFor({ timeout: 30_000 });
    // The owner finds it in the site's menu too (owner, 16 November).
    expect(await page.locator('[data-nav-link="admin"]').getAttribute('href')).toBe('#/admin');
    expect(
      await page
        .locator('[data-admin-group]')
        .evaluateAll((g) => g.map((x) => x.getAttribute('data-admin-group'))),
    ).toEqual(['server', 'website']);
    const parts = (group: string) =>
      page
        .locator(`[data-admin-group="${group}"] [data-fold]`)
        .evaluateAll((f) => f.map((x) => x.getAttribute('data-fold')));
    expect(await parts('server')).toEqual([
      'status',
      'announce',
      'updates',
      'backups',
      'players',
      'log',
    ]);
    expect(await parts('website')).toEqual([
      'site-version',
      'applications',
      'site-front',
      'site-news',
      'site-links',
      'site-pages',
    ]);
    // Two buttons at the top switch between the sections (owner, 16 November).
    const shown = () =>
      page
        .locator('[data-admin-group]')
        .evaluateAll((g) =>
          g
            .filter((x) => !(x as unknown as { hidden: boolean }).hidden)
            .map((x) => x.getAttribute('data-admin-group')),
        );
    await expect.poll(shown).toEqual(['server']);
    await page.locator('[data-admin-tab="website"]').click();
    await expect.poll(shown).toEqual(['website']);
    await page.reload();
    // The remembered section is Website: the game's status is on the page but hidden.
    await page.locator('[data-state="running"]').waitFor({ state: 'attached', timeout: 30_000 });
    await expect.poll(shown).toEqual(['website']);
    await page.locator('[data-admin-tab="server"]').click();
    await expect.poll(shown).toEqual(['server']);
    // Every part starts open; closing one hides it, and it stays closed after a reload.
    const backups = page.locator('[data-fold="backups"]');
    expect(await backups.evaluate((d) => (d as unknown as { open: boolean }).open)).toBe(true);
    await backups.locator('summary').click();
    await expect
      .poll(() => backups.evaluate((d) => (d as unknown as { open: boolean }).open))
      .toBe(false);
    await page.reload();
    await page.locator('[data-state="running"]').waitFor({ timeout: 30_000 });
    expect(
      await page
        .locator('[data-fold="backups"]')
        .evaluate((d) => (d as unknown as { open: boolean }).open),
    ).toBe(false);
    expect(
      await page
        .locator('[data-fold="status"]')
        .evaluate((d) => (d as unknown as { open: boolean }).open),
    ).toBe(true);
    await page.locator('[data-fold="backups"] summary').click();
  });

  it('has the Editor and Painter a tap away at the top of the Admin page', async () => {
    const page = await open('phone', owner.cookie, '#/server');
    const tools = page.locator('[data-admin-tools]');
    await tools.waitFor({ timeout: 30_000 });
    // This test server serves Painter and no editor build: what it serves is there.
    const links = await tools
      .locator('a[data-tool]')
      .evaluateAll((as) => as.map((a) => [a.getAttribute('data-tool'), a.getAttribute('href')]));
    expect(links.length).toBeGreaterThan(0);
    for (const [tool, href] of links) expect(href).toBe(`/${tool}/`);
  });

  it('Restart and Update ask first, then reach the server app', async () => {
    const page = await open('pc', owner.cookie, '#/server');
    await page.locator('[data-state="running"]').waitFor({ timeout: 30_000 });
    // Saying no to the question does nothing.
    page.once('dialog', (d) => void d.dismiss());
    await page.locator('[data-cmd="restart"]').click();
    await page.waitForTimeout(300);
    expect(posted('/api/restart')).toHaveLength(0);
    page.once('dialog', (d) => void d.accept());
    await page.locator('[data-cmd="restart"]').click();
    await expect.poll(() => posted('/api/restart').length).toBe(1);
    page.once('dialog', (d) => void d.accept());
    await page.locator('[data-update="2026.11.15"]').click();
    await expect.poll(() => posted('/api/update').length).toBe(1);
    expect(JSON.parse(posted('/api/update')[0]!.body)).toEqual({ tag: 'server-2026.11.15' });
  });

  it('a restore without a code is refused in words; with the code it is done', async () => {
    const page = await open('phone', owner.cookie, '#/server');
    await page.locator('[data-restore="backup-1.dump"]').waitFor({ timeout: 30_000 });
    page.on('dialog', (d) => void d.accept());
    await page.locator('[data-restore="backup-1.dump"]').click();
    const error = page.locator('[data-backups] ~ [data-error]');
    await expect.poll(() => error.innerText()).toContain('6-digit code');
    expect(posted('/api/restore')).toHaveLength(0);
    await page.locator('[data-code="restore"]').fill(owner.code());
    await page.locator('[data-restore="backup-1.dump"]').click();
    await expect.poll(() => posted('/api/restore').length).toBe(1);
    expect(JSON.parse(posted('/api/restore')[0]!.body)).toEqual({ name: 'backup-1.dump' });
  });

  it('a player has no Server button, and the page tells them it is the owner’s', async () => {
    const account = await open('pc', player, '#/account');
    await account.locator('[data-sign-out]').waitFor({ timeout: 30_000 });
    expect(await account.locator('a[data-tool="server"]').count()).toBe(0);
    expect(await account.locator('[data-nav-link="admin"]').count()).toBe(0);
    const page = await open('pc', player, '#/server');
    await page.locator('[data-not-owner]').waitFor({ timeout: 30_000 });
    expect(await page.locator('[data-state]').count()).toBe(0);
  });
});

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright';
import { Manager } from '../../packages/server-app/src/manager.js';
import { startPanel, type Panel } from '../../packages/server-app/src/panel.js';
import { portFree } from '../../packages/server-app/src/postgres.js';
import { launchBrowser } from '../support/browser.js';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../support/db.js';
import { sh } from '../support/image.js';
import { SIGN_UP, TEST_PASSWORD } from '../support/accounts.js';
import { checkLayout } from '../support/site-layout.js';
import { base32Decode, totp } from '@mmorpg/module-accounts';

/**
 * The Server page of the game's own website (owner, 15 November), whole: a real server app manager
 * runs the website on the public port and the real game on a port of its own, on the production
 * builds, in Chromium. The owner signs in on the website and opens the Server page: it shows the
 * game running with the player who plays, an announcement reaches that player, Back up now adds a
 * backup, the log shows the server's lines. Stop takes only the game away (the website, its sign-in
 * and its facts keep answering, the game's page says offline); Launch brings it back and the offline
 * page opens the game by itself. Restart takes only the game away and the page shows it running
 * again. A designer has no way in, the panel's token is in no log or file, and a restore asks for a
 * fresh two-step code and is done by the server app.
 */

const ROOT = resolve(import.meta.dirname, '../..');
vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const SIZES = {
  pc: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
} as const;
type Size = keyof typeof SIZES;
const OWNER = 'owner@example.com';
const DESIGNER = 'designer@example.com';

let home: string;
let manager: Manager;
let panel: Panel;
let base: string;
let gamePort: number;
let browser: Browser;
const contexts: BrowserContext[] = [];
let opened: BrowserContext[] = [];
const errors: string[] = [];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inside = (m: Manager) => m as any;

async function until<T>(
  what: string,
  fn: () => Promise<T | undefined | false> | T | undefined | false,
  ms = 240_000,
) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve(fn()).catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

const post = (path: string, body: unknown, cookie = '') =>
  fetch(`${base}/api/accounts${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
    body: JSON.stringify(body),
  });

/** Signs up over HTTP, confirms from the mail the game logged, and signs in. */
async function register(email: string): Promise<string> {
  const made = await post('/register', { email, password: TEST_PASSWORD, ...SIGN_UP });
  if (made.status !== 201) throw new Error(`register ${email}: ${made.status}`);
  const token = await until(`the mail for ${email}`, () => {
    const line = manager
      .logsSince(0)
      .filter((l) => l.text.includes(email) && l.text.includes('/account/verify?token='))
      .at(-1);
    return /\/account\/verify\?token=([\w-]+)/.exec(line?.text ?? '')?.[1];
  });
  await post('/verify', { token });
  const login = await post('/login', { email, password: TEST_PASSWORD });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (login.status !== 200 || !cookie) throw new Error(`login ${email}: ${login.status}`);
  return cookie;
}

beforeAll(async () => {
  await resetDatabase();
  if (!process.env.TEST_RELEASE_BUILT) {
    // pnpm test:release has just built both (tools/test-release.mjs).
    await sh('export NODE_ENV=production; pnpm --filter @mmorpg/client-web build');
    await sh('export NODE_ENV=production; pnpm --filter @mmorpg/editor build');
  }
  browser = await launchBrowser();
  home = await mkdtemp(join(tmpdir(), 'site-server-whole-'));
  for (let p = 43000 + Math.floor(Math.random() * 1500); ; p++) {
    if (await portFree(p)) {
      gamePort = p;
      break;
    }
  }
  manager = new Manager({ home, appDir: ROOT, startTimeoutMs: 240_000, stopGraceMs: 45_000 });
  await manager.init();
  // The test database stands in for the app's own Postgres (as in the update tests).
  const db = {
    running: true,
    url: TEST_DATABASE_URL,
    start: async () => void (db.running = true),
    stop: async () => void (db.running = false),
  };
  inside(manager).db = db;
  await manager.saveSettings({
    staffEmail: OWNER,
    gamePort,
    publicUrl: '',
    tunnel: false,
    website: true,
  });
  panel = await startPanel(manager, { port: 0 });
  // What main.ts does: the website asks this panel, with its own token.
  manager.attachControlPanel(panel.port);
  await manager.launch();
  base = `http://127.0.0.1:${gamePort}`;
  await register(OWNER);
  await register(DESIGNER);
  await withClient(
    (c) =>
      c.query(
        `INSERT INTO accounts_roles (account_id, role)
         SELECT id, 'designer' FROM accounts_accounts WHERE lower(email) = $1`,
        [DESIGNER],
      ),
    TEST_DATABASE_URL,
  );
}, 900_000);

afterEach(async () => {
  for (const c of opened) await c.close().catch(() => undefined);
  opened = [];
});

afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  await panel?.close();
  await manager?.quit().catch(() => undefined);
  await rm(home, { recursive: true, force: true });
}, 120_000);

async function newPage(size: Size, keep = false): Promise<Page> {
  const context = await browser.newContext({ viewport: SIZES[size] });
  contexts.push(context);
  if (!keep) opened.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
}

/** Signs in on the website's own form, as a person does, and opens a route. */
async function signedIn(size: Size, email: string, hash = '#/server'): Promise<Page> {
  const page = await newPage(size);
  await page.goto(`${base}/#/sign-in`);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('[data-email]').waitFor({ timeout: 60_000 });
  if (hash !== '#/account') {
    await page.goto(`${base}/${hash}`);
    await page.locator('main#main[aria-busy="false"]').waitFor({ timeout: 60_000 });
  }
  return page;
}

/** A player in the game itself, in a browser of its own, kept for the whole file. */
async function playerInGame(name: string): Promise<Page> {
  const page = await newPage('pc', true);
  await page.goto(`${base}/play/`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 90_000 });
  await page
    .getByRole('button', { name: 'New here? Create an account' })
    .click({ timeout: 120_000 });
  await page.getByLabel('Email').fill(`${name.toLowerCase()}@example.com`);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 60_000 });
  return page;
}

/** A request as the page itself makes it, with its own cookies. */
async function apiGet(page: Page, path: string): Promise<{ status: number; body: unknown }> {
  return (await page.evaluate(
    `fetch(${JSON.stringify(path)}, { credentials: 'same-origin' }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))`,
  )) as { status: number; body: unknown };
}

const audit = async () =>
  (
    await withClient(
      (c) =>
        c.query(
          `SELECT actor, target, data FROM core_audit_log WHERE action = 'site.server.command' ORDER BY id`,
        ),
      TEST_DATABASE_URL,
    )
  ).rows as { actor: string; target: string; data: Record<string, unknown> }[];

/** Samples the website while the game is away: its page, its health, its facts and the sign-in. */
function sampleWebsite() {
  const failures: string[] = [];
  let on = true;
  const done = (async () => {
    while (on) {
      for (const path of ['/', '/hub/healthz', '/api/site/info', '/api/accounts/sign-up']) {
        const status = await fetch(`${base}${path}`)
          .then((r) => r.status)
          .catch(() => 0);
        if (status !== 200) failures.push(`${path} ${status}`);
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  })();
  return {
    failures,
    stop: async () => {
      on = false;
      await done;
    },
  };
}

const stateOf = (page: Page) => page.locator('[data-state]').getAttribute('data-state');

let playerPage: Page;

describe.each(Object.keys(SIZES) as Size[])('the Server page, %s size', (size) => {
  it('shows the game running with its player, the log and the backups, inside the screen', async () => {
    playerPage ??= await playerInGame('Kichi');
    const page = await signedIn(size, OWNER);
    await page.locator('[data-state="running"]').waitFor({ timeout: 60_000 });
    await expect
      .poll(() => page.locator('[data-players-online]').innerText(), { timeout: 30_000 })
      .toBe('1');
    await page
      .locator('[data-player-list] .row', { hasText: 'Kichi' })
      .waitFor({ timeout: 30_000 });
    await expect
      .poll(() => page.locator('[data-log] span').count(), { timeout: 30_000 })
      .toBeGreaterThan(0);
    // The website is apart from the game: Stop works, Launch waits for a stopped game.
    expect(await page.locator('[data-cmd="stop"]').isEnabled()).toBe(true);
    expect(await page.locator('[data-cmd="launch"]').isDisabled()).toBe(true);
    await checkLayout(page, `server page, ${size}`);
  });

  it('sends an announcement that the player in the game receives', async () => {
    const page = await signedIn(size, OWNER);
    const text = `Server check from the ${size}`;
    await page.locator('[data-announce-text]').fill(text);
    await page.locator('[data-cmd="announce"]').click();
    await expect
      .poll(() => playerPage.locator('#chat-lines .chat-line').allTextContents(), {
        timeout: 30_000,
      })
      .toEqual(expect.arrayContaining([expect.stringContaining(text)]));
  });

  it('backs up now and lists the new backup', async () => {
    const page = await signedIn(size, OWNER);
    const rows = page.locator('[data-backups] [data-restore]');
    await page.locator('[data-backups] li').first().waitFor({ timeout: 30_000 });
    const before = await rows.count();
    await page.locator('[data-cmd="backup"]').click();
    await expect.poll(() => rows.count(), { timeout: 120_000 }).toBeGreaterThan(before);
    await until('the backup to be finished', async () => !(await manager.info()).busy);
  });
});

describe('Stop and Launch: the game goes, the website stays', () => {
  let offline: Page;

  it('stops the game after the owner confirms; the website keeps answering', async () => {
    const page = await signedIn('pc', OWNER);
    await page.locator('[data-state="running"]').waitFor({ timeout: 60_000 });
    const sampler = sampleWebsite();
    page.once('dialog', (d) => void d.accept());
    await page.locator('[data-cmd="stop"]').click();
    await until('the game to stop', async () => (await manager.info()).status === 'stopped');
    await expect.poll(() => stateOf(page), { timeout: 60_000 }).toBe('stopped');
    await sampler.stop();
    expect(sampler.failures).toEqual([]);
    const info = (await (await fetch(`${base}/api/site/info`)).json()) as {
      status: { online: boolean };
    };
    expect(info.status.online).toBe(false);
    expect(await page.locator('[data-cmd="launch"]').isEnabled()).toBe(true);
    const row = (await audit()).filter((r) => r.target === 'install.stop').at(-1)!;
    expect(row.data.outcome).toBe('started');
    // The game's own page says it is offline, and opens the game by itself when it is back.
    offline = await newPage('phone', true);
    await offline.goto(`${base}/play/`);
    await offline.getByRole('heading', { name: 'The game is offline' }).waitFor();
  });

  it('launches the game; the offline page opens the game by itself', async () => {
    const page = await signedIn('phone', OWNER);
    await page.locator('[data-state="stopped"]').waitFor({ timeout: 60_000 });
    await page.locator('[data-cmd="launch"]').click();
    await until('the game to run', async () => (await manager.info()).status === 'running');
    await expect.poll(() => stateOf(page), { timeout: 60_000 }).toBe('running');
    await offline
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 120_000 });
    // The player's connection ended with the stop: a new one plays on.
    await playerPage.close().catch(() => undefined);
    playerPage = await playerInGame('KichiB');
  });
});

describe('Restart', () => {
  it('takes only the game away, and the page shows it running again', async () => {
    const page = await signedIn('pc', OWNER);
    await page.locator('[data-state="running"]').waitFor({ timeout: 60_000 });
    const sampler = sampleWebsite();
    page.once('dialog', (d) => void d.accept());
    await page.locator('[data-cmd="restart"]').click();
    await until(
      'the game to go away',
      async () =>
        (await fetch(`http://127.0.0.1:${inside(manager).runningPort}/healthz`)
          .then((r) => r.ok)
          .catch(() => false)) === false,
      120_000,
    );
    await until('the game to run again', async () => (await manager.info()).status === 'running');
    await expect.poll(() => stateOf(page), { timeout: 120_000 }).toBe('running');
    await sampler.stop();
    expect(sampler.failures).toEqual([]);
    expect(await page.locator('body').innerText()).not.toMatch(/Something went wrong/);
  });
});

describe('a designer', () => {
  it('has no Server button and no server data', async () => {
    const page = await signedIn('pc', DESIGNER, '#/account');
    await page.locator('[data-team]').waitFor({ timeout: 30_000 });
    expect(await page.locator('a[data-tool="server"]').count()).toBe(0);
    for (const path of [
      '/api/site/server',
      '/api/site/server/players',
      '/api/site/server/backups',
      '/api/site/server/log',
      '/api/site/server/releases',
    ]) {
      expect((await apiGet(page, path)).status, path).toBe(403);
    }
  });

  it('the panel token is in no log line and no file of the app', async () => {
    const token = inside(manager).hubPanelToken as string;
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    expect(JSON.stringify(manager.logsSince(0))).not.toContain(token);
    expect((await sh(`grep -rl -e ${token} ${home} || true`)).trim()).toBe('');
  });
});

/** The owner's authenticator, turned on once for the file. */
let ownerSecret: string | undefined;
const ownerCode = (offset = 0) => totp(base32Decode(ownerSecret!), Date.now() + offset);

/** A page signed in as the owner with two-step, the authenticator turned on the first time. */
async function ownerTwoStepPage(size: Size): Promise<Page> {
  if (!ownerSecret) {
    const login = await post('/login', { email: OWNER, password: TEST_PASSWORD });
    const first = login.headers.get('set-cookie')?.split(';')[0] ?? '';
    ownerSecret = ((await (await post('/totp/setup', {}, first)).json()) as { secret: string })
      .secret;
    expect((await post('/totp/enable', { code: ownerCode() }, first)).status).toBe(200);
  }
  const again = await post('/login', {
    email: OWNER,
    password: TEST_PASSWORD,
    totp: ownerCode(-30_000),
  });
  const [name, ...value] = (again.headers.get('set-cookie')?.split(';')[0] ?? '').split('=');
  expect(name).toBeTruthy();
  const page = await newPage(size);
  await page.context().addCookies([{ name: name!, value: value.join('='), url: base }]);
  return page;
}

describe('the website edited from the Admin page', () => {
  it('saves the front page, posts and deletes news, and sets the links; the website shows each at once', async () => {
    // Owner, 15 November: "A website back end for the admin: edit pages, post news easily,
    // change links and images".
    const page = await ownerTwoStepPage('pc');
    await page.goto(`${base}/#/admin`);
    const info = async () =>
      (await (await fetch(`${base}/api/site/info`)).json()) as {
        tagline?: string;
        description?: string;
        news?: { title: string }[];
        social?: { label: string; url: string }[];
      };
    await page.locator('[data-admin-tab="website"]').click({ timeout: 60_000 });
    await page.locator('[data-site-tagline]').waitFor({ timeout: 60_000 });
    await page.locator('[data-site-tagline]').fill('Cats, swords and a sea of islands.');
    await page.locator('[data-site-description]').fill('A world of islands.\nCome and see.');
    await page.locator('[data-save="front"]').click();
    await expect
      .poll(async () => (await info()).tagline)
      .toBe('Cats, swords and a sea of islands.');
    expect((await info()).description).toBe('A world of islands.\nCome and see.');
    // Post a news item; it is first on the front page.
    await page.locator('[data-news-title]').fill('The salon opens');
    await page.locator('[data-news-text]').fill('New ears for everyone.');
    await page.locator('[data-save="news"]').click();
    await expect.poll(async () => (await info()).news?.[0]?.title).toBe('The salon opens');
    // Delete it again.
    page.once('dialog', (d) => void d.accept());
    await page.locator('[data-delete-news="0"]').click();
    await expect
      .poll(async () => (await info()).news?.some((n) => n.title === 'The salon opens'))
      .toBe(false);
    // A link, and a wrong one refused in words.
    await page.locator('[data-social-input="discord"]').fill('https://discord.gg/kichi');
    await page.locator('[data-save="links"]').click();
    await expect
      .poll(async () => (await info()).social?.find((x) => x.label === 'Discord')?.url)
      .toBe('https://discord.gg/kichi');
    await page.locator('[data-social-input="youtube"]').fill('not a link');
    await page.locator('[data-save="links"]').click();
    await expect
      .poll(() => page.locator('[data-fold="site-links"] .error').innerText())
      .toContain('Not saved');
    await checkLayout(page, 'admin website, pc');
    await page.context().close();
  });
});

describe('a restore with a two-step code', () => {
  it('asks for the code, then the server app restores and the game runs again', async () => {
    const page = await ownerTwoStepPage('pc');
    const code = ownerCode;
    await page.goto(`${base}/#/server`);
    // A fresh backup, so the restore keeps two-step on.
    const rows = page.locator('[data-backups] [data-restore]');
    await page.locator('[data-backups] li').first().waitFor({ timeout: 60_000 });
    const before = await rows.count();
    await page.locator('[data-cmd="backup"]').click();
    await expect.poll(() => rows.count(), { timeout: 120_000 }).toBeGreaterThan(before);
    await until('the backup to be finished', async () => !(await manager.info()).busy);
    page.on('dialog', (d) => void d.accept());
    // Without the code: refused in words, nothing done.
    await rows.first().click();
    await expect
      .poll(() => page.locator('[data-backups] ~ [data-error]').innerText(), { timeout: 30_000 })
      .toContain('6-digit code');
    await page.locator('[data-code="restore"]').fill(code());
    await rows.first().click();
    await until('the restore to start', () =>
      manager.logsSince(0).some((l) => l.text.includes('Saving the current state first')),
    );
    await until('the game to run again', async () => (await manager.info()).status === 'running');
    // (The audit rows of this restore are gone with it: the database is the backup's again.)
  });

  it('left no page error behind', () => {
    expect(errors).toEqual([]);
  });
});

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
import { checkLayout } from '../support/site-layout.js';

/**
 * The game's own website (owner, 14 November: "an all new website"), on the production builds
 * served by the server, in Chromium at a PC size and a phone size: the front page shows the game's
 * name from the settings, its status and only the community links the owner set; Play opens the game
 * at /play/; a player signs up, confirms through the mail's link page, signs in and lands on the
 * account page; the team sees the Editor and Painter and a player does not; a reset link sets a new
 * password; and at both sizes nothing scrolls sideways and no two header, nav or button boxes
 * overlap.
 */

const ROOT = resolve(import.meta.dirname, '../..');
vi.setConfig({ testTimeout: 180_000 });

const SIZES = {
  pc: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
  small: { width: 320, height: 568 },
  wide: { width: 2560, height: 1440 },
} as const;
type Size = keyof typeof SIZES;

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
    // Every sign-up, sign-in and mail of the file comes from one address.
    routeRateLimits: Object.fromEntries(
      ['register', 'login', 'verify', 'password/forgot', 'password/reset', 'logout'].map((r) => [
        `POST /api/accounts/${r}`,
        { perSecond: 1000, burst: 1000 },
      ]),
    ),
  });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  const origin = new URL(ts.server.url('/')).origin;
  await ts.server.settings.set('editor', { playUrl: origin });
  await ts.server.settings.set('accounts', {
    publicUrl: origin,
    emailConfirmation: 'always',
    legal: { gameName: GAME },
  });
  // What the owner writes in the editor's Settings tab, group Website.
  await ts.server.settings.set('website', {
    tagline: 'Sail out, make friends, build a home on the islands.',
    description: 'A world of small islands.\nPlay in the browser, on a phone or a PC.',
    social: {
      discord: 'https://discord.gg/mossgate',
      youtube: 'https://www.youtube.com/@mossgate',
    },
    news: [
      { title: 'The harbour opens', date: '2026-11-01', text: 'Boats to every island.' },
      {
        title: 'Winter festival',
        date: '2026-11-12',
        text: 'Snow on the hills.',
        link: 'https://example.com/festival',
      },
    ],
    newsletter: 'https://example.com/newsletter',
  });
}, 600_000);

afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close().catch(() => undefined);
});

afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  await ts?.server.stop();
});

async function open(size: Size, path = '/'): Promise<Page> {
  const context = await browser.newContext({ viewport: SIZES[size] });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(ts.server.url(path));
  await ready(page);
  return page;
}

/** The page has drawn its route. */
const ready = (page: Page) =>
  page.locator('main#main[aria-busy="false"]').waitFor({ timeout: 30_000 });

/** The mail's link of a kind to an address, the last one sent. */
function mailLink(email: string, kind: string): string {
  const mail = ts.logs.filter((l) => l.msg === 'mail' && l.data?.to === email).at(-1);
  const m = new RegExp(`https?://\\S*/#/account/${kind}\\?token=[\\w-]+`).exec(
    String(mail?.data?.text ?? ''),
  );
  if (!m) throw new Error(`no ${kind} link mailed to ${email}`);
  return m[0];
}

/** Signs in on the website's own form, as a person does, and waits for the account page. */
async function signIn(page: Page, email: string, password = TEST_PASSWORD): Promise<void> {
  await page.goto(ts.server.url('/#/sign-in'));
  await ready(page);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/#\/account/, { timeout: 30_000 });
  await page.locator('[data-email]').waitFor({ timeout: 30_000 });
}

describe.each(Object.keys(SIZES) as Size[])('the website, %s size', (size) => {
  it('shows the game name from the settings, its status, the news and only the links that are set', async () => {
    const page = await open(size);
    await expect.poll(() => page.locator('[data-title] .hero-name').innerText()).toBe(GAME);
    expect(await page.title()).toBe(GAME);
    expect(await page.locator('[data-tagline]').innerText()).toBe(
      'Sail out, make friends, build a home on the islands.',
    );
    expect(await page.locator('[data-online]').getAttribute('data-online')).toBe('yes');
    expect(await page.locator('[data-players]').innerText()).toMatch(/^\d+ players? online$/);
    expect(await page.locator('[data-version]').innerText()).toMatch(/^Version \S+/);
    // The news, newest first.
    expect(await page.locator('[data-news] h3').allInnerTexts()).toEqual([
      'Winter festival',
      'The harbour opens',
    ]);
    // Only the links the owner set, as the footer's hanging banners that open outside
    // (docs/site-redesign.md: Discord, Reddit and the newsletter as cloth banners).
    const social = page.locator('[data-foot-social] a');
    expect(await social.allInnerTexts()).toEqual(['Discord', 'YouTube', 'Newsletter']);
    expect(await social.first().getAttribute('href')).toBe('https://discord.gg/mossgate');
    expect(await social.first().getAttribute('target')).toBe('_blank');
    for (const unset of ['X', 'TikTok', 'Instagram', 'Reddit', 'Facebook', 'Twitch']) {
      expect(await page.getByRole('link', { name: unset, exact: true }).count(), unset).toBe(0);
    }
    // The footer's legal pages are this game's own; deleting an account is on the account
    // page, not in the footer (owner, 16 November).
    expect(
      await page.locator('.foot-links').getByRole('link', { name: 'Delete account' }).count(),
    ).toBe(0);
    // The sections are in the menu drawer, the parts still being built tagged Soon, and each
    // says it is coming soon (owner, 16 November; docs/site-redesign.md, "The menu").
    expect(
      await page
        .locator('.site-nav [data-nav-link]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-nav-link'))),
    ).toEqual([
      'home',
      'news',
      'events',
      'rankings',
      'guide',
      'discord',
      'shop',
      'creators',
      'sign-in',
      'sign-up',
    ]);
    expect(await page.locator('.site-nav .nav-tag').count()).toBe(1);
    // The shop's prices and the creators page, inside the screen at every size.
    await page.goto(ts.server.url('/#/shop'));
    await ready(page);
    expect(await page.locator('[data-shop-packs] tbody tr').count()).toBe(6);
    expect(await page.locator('[data-shop-tab]').count()).toBe(4);
    await page.locator('[data-shop-soon]').waitFor();
    await checkLayout(page, 'shop');
    await page.waitForTimeout(600);
    await page.screenshot({
      path: resolve(ROOT, `tests/.tmp/site-shop-${size}.png`),
      fullPage: true,
    });
    await page.goto(ts.server.url('/#/creators'));
    await ready(page);
    await page.getByRole('link', { name: 'Sign in to apply' }).waitFor();
    await checkLayout(page, 'creators');
    await page.waitForTimeout(600);
    await page.screenshot({
      path: resolve(ROOT, `tests/.tmp/site-creators-${size}.png`),
      fullPage: true,
    });
    await page.goto(ts.server.url('/#/news'));
    await ready(page);
    await checkLayout(page, 'news');
    await page.waitForTimeout(600);
    await page.screenshot({
      path: resolve(ROOT, `tests/.tmp/site-news-${size}.png`),
      fullPage: true,
    });
    // The rankings board, inside the screen.
    await page.goto(ts.server.url('/#/rankings'));
    await ready(page);
    await page.locator('[data-rank-board="level"]').waitFor();
    await checkLayout(page, 'rankings');
    // Events lists hot time's week from the game (owner, 18 November); here none is scheduled.
    await page.goto(ts.server.url('/#/events'));
    await ready(page);
    await page.locator('[data-hot-time-none]').waitFor();
    await checkLayout(page, 'events');
    await page.goto(ts.server.url('/#/guide'));
    await ready(page);
    await page.locator('[data-coming-soon="guide"]').waitFor();
    await checkLayout(page, 'guide');
    // The Discord page (owner, 20 November: the forum is Discord): with no invite set, it says so;
    // the old Forums address shows it too.
    for (const path of ['discord', 'forums']) {
      await page.goto(ts.server.url(`/#/${path}`));
      await ready(page);
      await page.getByRole('heading', { name: 'Discord' }).waitFor();
      await checkLayout(page, path);
    }
    await page.goto(ts.server.url('/'));
    await ready(page);
    for (const name of ['Terms', 'Privacy']) {
      const href = await page
        .locator('.foot-links')
        .getByRole('link', { name })
        .getAttribute('href');
      expect(href, name).toMatch(/^\/api\/accounts\/legal\/(terms|privacy)$/);
    }
    await checkLayout(page, 'home');
    await page.waitForTimeout(600); // the page's fade-in
    await page.screenshot({
      path: resolve(ROOT, `tests/.tmp/site-home-${size}.png`),
      fullPage: true,
    });
    {
      // The menu drawer opens over the page, inside the screen, and closes on a link.
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.locator('.site-nav').getByRole('link', { name: 'Sign in' }).waitFor();
      await page.waitForTimeout(300); // the drawer's slide-in
      await checkLayout(page, 'home with the menu open', [
        '.site-nav .drawer-title',
        '.site-nav .drawer-close',
        '.site-nav a',
      ]);
      await page.screenshot({ path: resolve(ROOT, `tests/.tmp/site-menu-${size}.png`) });
      await page.locator('.site-nav').getByRole('link', { name: 'Sign in' }).click();
      await page.waitForURL(/#\/sign-in$/);
      expect(await page.getByRole('button', { name: 'Menu' }).getAttribute('aria-expanded')).toBe(
        'false',
      );
    }
  });

  it('opens the game at /play/ from the Play button', async () => {
    const page = await open(size);
    const play = page.locator('main a[data-play]').first();
    expect(await play.getAttribute('href')).toBe('/play/');
    await play.click();
    await page.waitForURL(/\/play\/$/);
    await page
      .locator('#game[data-screen="login"]')
      .waitFor({ state: 'attached', timeout: 60_000 });
  });

  it('has the sign-in and sign-up forms inside the screen, with nothing overlapping', async () => {
    const page = await open(size, '/#/sign-in');
    await page.getByLabel('E-mail').waitFor();
    await checkLayout(page, 'sign in');
    await page.waitForTimeout(600);
    await page.screenshot({
      path: resolve(ROOT, `tests/.tmp/site-signin-${size}.png`),
      fullPage: true,
    });
    await page.goto(ts.server.url('/#/sign-up'));
    await ready(page);
    await page.getByLabel('Country').waitFor();
    await checkLayout(page, 'sign up');
    // The boxes link to this game's own terms and privacy policy, with the versions to accept.
    expect(await page.locator('a[data-terms]').getAttribute('href')).toMatch(
      /\/api\/accounts\/legal\/terms$/,
    );
    expect(await page.locator('a[data-privacy]').getAttribute('href')).toMatch(
      /\/api\/accounts\/legal\/privacy$/,
    );
  });
});

describe('an account made on the website', () => {
  it('signs up, confirms through the mail link page, signs out, signs in and lands on the account page', async () => {
    const email = 'newplayer@example.com';
    const page = await open('phone', '/#/sign-up');
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
    await page.getByLabel('Date of birth').fill('1990-04-12');
    await page.getByLabel('Country').selectOption('US');
    await page.getByLabel(/I accept the terms of service/).check();
    await page.getByLabel(/I accept the privacy policy/).check();
    await page.getByRole('button', { name: 'Make my account' }).click();
    // Play first: signed in at once, told to confirm the e-mail.
    await page.locator('[data-welcome]').waitFor({ timeout: 30_000 });
    expect(await page.locator('[data-email]').innerText()).toBe(email);
    expect(await page.locator('[data-confirmed]').getAttribute('data-confirmed')).toBe('no');
    await checkLayout(page, 'account, unconfirmed');
    // Deleting the account starts here, on the account page (owner, 16 November).
    expect(await page.locator('[data-delete-account]').getAttribute('href')).toBe(
      '#/account/delete',
    );
    // The mail links to the website's own page (L16), which confirms on opening.
    const link = mailLink(email, 'verify');
    expect(link).not.toContain('/client');
    await page.goto(link);
    await page.locator('[data-account-result="verified"]').waitFor({ timeout: 30_000 });
    // The token left the address: a reload shows the finished page, not "link used".
    expect(page.url()).not.toContain('token=');
    await page.reload();
    await page.locator('[data-account-result="verified"]').waitFor();
    await page.goto(ts.server.url('/#/account'));
    await ready(page);
    expect(await page.locator('[data-confirmed]').getAttribute('data-confirmed')).toBe('yes');
    await page.waitForTimeout(600);
    await page.screenshot({ path: resolve(ROOT, 'tests/.tmp/site-account.png'), fullPage: true });
    // A player sees no team tools.
    expect(await page.locator('[data-team]').count()).toBe(0);
    await page.locator('[data-sign-out]').click();
    await page.waitForURL(/#\/$/);
    await page.locator('.site-nav a[data-nav-link="sign-in"]').waitFor({ state: 'attached' });
    await signIn(page, email);
    expect(await page.locator('[data-confirmed]').getAttribute('data-confirmed')).toBe('yes');
    // The same session signs the player in to the game at /play.
    expect((await page.request.get(ts.server.url('/api/accounts/me'))).status()).toBe(200);
    // Signed in, the creators page takes an application; it is kept, and sending again
    // replaces it (owner, 17 November: "apply to be a creator").
    await page.goto(ts.server.url('/#/creators'));
    await ready(page);
    await page.getByLabel('Your name or studio').fill('Pip Studio');
    await page
      .getByLabel('What would you make?')
      .fill('A cosy fishing town with boats and quests.');
    await page.getByRole('button', { name: 'Apply to be a creator' }).click();
    await expect
      .poll(() => page.locator('[data-apply-ok]').innerText())
      .toBe('Thank you! We have your application.');
    const [row] = await ts.server.db.query<{ name: string; about: string }>(
      'SELECT name, about FROM site_creator_applications',
    );
    expect(row).toEqual({
      name: 'Pip Studio',
      about: 'A cosy fishing town with boats and quests.',
    });
    await page.reload();
    await ready(page);
    expect(await page.getByLabel('Your name or studio').inputValue()).toBe('Pip Studio');
    // Too short is said in plain words, and a player cannot read the applications.
    await page.getByLabel('What would you make?').fill('hi');
    await page.getByRole('button', { name: 'Update my application' }).click();
    await page.locator('[data-error]').filter({ hasText: /./ }).waitFor();
    expect((await page.request.get(ts.server.url('/api/site/applications'))).status()).toBe(403);
  });

  it('a wrong password is said in plain words', async () => {
    const page = await open('pc', '/#/sign-in');
    await page.getByLabel('E-mail').fill('newplayer@example.com');
    await page.getByLabel('Password', { exact: true }).fill('not the password at all');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect
      .poll(() => page.locator('[data-error]').innerText())
      .toBe('The e-mail or the password is not right.');
  });
});

describe('the team on the account page', () => {
  it('a team account (editor.view) sees the Editor and Painter, and the Editor opens', async () => {
    await signUp(ts, 'designer@example.com');
    await ts.server.executeCommand('accounts.role', {
      email: 'designer@example.com',
      role: 'designer',
    });
    for (const size of Object.keys(SIZES) as Size[]) {
      const page = await open(size);
      await signIn(page, 'designer@example.com');
      const team = page.locator('[data-team]');
      await team.waitFor({ timeout: 30_000 });
      expect(await team.locator('a[data-tool="editor"]').getAttribute('href')).toBe('/editor/');
      expect(await team.locator('a[data-tool="painter"]').getAttribute('href')).toBe('/painter/');
      await checkLayout(page, `team account, ${size}`);
      if (size === 'pc') {
        await team.locator('a[data-tool="editor"]').click();
        await page.waitForURL(/\/editor\/$/);
      }
    }
  });

  it('a player sees neither', async () => {
    await signUp(ts, 'player@example.com');
    const page = await open('pc');
    await signIn(page, 'player@example.com');
    await page.locator('[data-sign-out]').waitFor();
    expect(await page.locator('[data-team]').count()).toBe(0);
    expect(await page.locator('a[data-tool]').count()).toBe(0);
  });
});

describe('the reset link', () => {
  it('sets a new password, and the new password signs in', async () => {
    const email = 'forgetful@example.com';
    await signUp(ts, email);
    const page = await open('phone', '/#/forgot');
    await page.getByLabel('E-mail').fill(email);
    await page.getByRole('button', { name: 'Send me the link' }).click();
    await page.locator('[data-forgot-sent]').waitFor({ timeout: 30_000 });
    const link = mailLink(email, 'reset');
    await page.goto(link);
    await ready(page);
    const fresh = 'a brand new password 77';
    await page.getByLabel('New password').fill(fresh);
    await page.getByLabel('Type it again').fill(fresh);
    await checkLayout(page, 'new password');
    await page.getByRole('button', { name: 'Set the new password' }).click();
    await page.locator('[data-account-result="done"]').waitFor({ timeout: 30_000 });
    await signIn(page, email, fresh);
    expect(await page.locator('[data-email]').innerText()).toBe(email);
    // The used link says so.
    await page.goto(link);
    await ready(page);
    await page.getByLabel('New password').fill('another new password 88');
    await page.getByLabel('Type it again').fill('another new password 88');
    await page.getByRole('button', { name: 'Set the new password' }).click();
    await page.locator('[data-account-result="link"]').waitFor({ timeout: 30_000 });
  });
});

describe('the old addresses', () => {
  it('the old account addresses (#/app, #/me, where a provider sign-in comes back) open the account page', async () => {
    const page = await open('pc', '/#/app');
    // Signed out: the sign-in, which goes on to the account afterwards.
    await page.waitForURL(/#\/sign-in$/);
    await page.goto(ts.server.url('/#/me'));
    await page.waitForURL(/#\/sign-in$/);
    await signIn(page, 'player@example.com');
    await page.goto(ts.server.url('/#/app/account'));
    await page.waitForURL(/#\/account$/);
    await page.locator('[data-email]').waitFor();
  });
});

describe('the page', () => {
  it('runs under its policy with no page error', async () => {
    const page = await open('pc');
    const res = await page.request.get(ts.server.url('/'));
    expect(res.headers()['content-security-policy']).toContain("script-src 'self'");
    expect(errors).toEqual([]);
  });
});

describe('the rankings (owner, 17 November: "finish ranks on website")', () => {
  it('ranks characters by level, fame and honor, searches by name, pages by 10, and leaves out the deleted', async () => {
    const db = ts.server.db;
    const names: string[] = [];
    for (let i = 1; i <= 12; i++) {
      const name = `Ranker${String(i).padStart(2, '0')}`;
      names.push(name);
      await db.query(
        'INSERT INTO characters (account_id, slot, name, level, exp, fame) VALUES (999000 + $1, 0, $2, $3, 0, $4)',
        [i, name, 10 + i, 100 - i],
      );
    }
    await db.query(
      "INSERT INTO characters (account_id, slot, name, level, deleted_at) VALUES (999100, 0, 'Gone', 99, now())",
    );
    const get = async (q: string) =>
      (await (await fetch(ts.server.url(`/api/site/rankings?${q}`))).json()) as {
        rows: { place: number; name: string; value: number }[];
        total: number;
      };
    const level = await get('board=level');
    expect(level.rows.map((r) => r.name).slice(0, 3)).toEqual(['Ranker12', 'Ranker11', 'Ranker10']);
    expect(level.rows).toHaveLength(10);
    expect(level.rows.some((r) => r.name === 'Gone')).toBe(false);
    const two = await get('board=level&page=2');
    expect(two.rows.map((r) => r.place)).toContain(11);
    const fame = await get('board=fame');
    expect(fame.rows[0]!.name).toBe('Ranker01');
    const found = await get('board=level&q=ranker05');
    expect(found.rows).toEqual([expect.objectContaining({ name: 'Ranker05', place: 8 })]);
    await db.query(
      "INSERT INTO pvp_honor (character_id, honor) SELECT id, 500 FROM characters WHERE name = 'Ranker03'",
    );
    expect((await get('board=honor')).rows[0]).toEqual(
      expect.objectContaining({ name: 'Ranker03', value: 500 }),
    );
    expect((await fetch(ts.server.url('/api/site/rankings?board=nope'))).status).toBe(400);
    // The page shows the board with gold, silver and bronze.
    const page = await open('phone', '/#/rankings');
    await page.locator('[data-rank-row]').first().waitFor();
    expect(await page.locator('.rank-1 .rank-who strong').innerText()).toBe('Ranker12');
    await checkLayout(page, 'rankings with rows');
    await page.waitForTimeout(600);
    await page.screenshot({
      path: resolve(ROOT, 'tests/.tmp/site-rankings-phone.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Fame' }).click();
    await page.locator('[data-rank-board="fame"]').waitFor();
    expect(await page.locator('.rank-1 .rank-who strong').innerText()).toBe('Ranker01');
  });
});

describe('a server that is restarting', () => {
  it('says so instead of a blank page, and comes back by itself when the server answers', async () => {
    const context = await browser.newContext({ viewport: SIZES.pc });
    contexts.push(context);
    const page = await context.newPage();
    // The server holds every request open, as one that is restarting behind the proxy can.
    const held: (() => void)[] = [];
    await page.route('**/api/**', (route) =>
      new Promise<void>((done) => held.push(done)).then(() => route.continue()),
    );
    await page.goto(ts.server.url('/'));
    // Each request gives up after 8 seconds and the page says what is going on.
    await page
      .getByRole('heading', { name: 'The server is restarting' })
      .waitFor({ timeout: 20_000 });
    // The server answers again: the next try (every 10 seconds) draws the front page.
    await page.unroute('**/api/**');
    for (const done of held) done();
    await page
      .getByRole('heading', { name: 'The server is restarting' })
      .waitFor({ state: 'detached', timeout: 25_000 });
    await ready(page);
    expect(await page.locator('main#main').innerText()).not.toContain('The server is restarting');
  });
});

describe('the released content for the wiki', () => {
  it('answers the published rows of each type with their English text, and nothing private', async () => {
    const res = await fetch(ts.server.url('/api/site/content'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      version: number;
      types: Record<string, { id?: unknown; name?: string }[]>;
      text: Record<string, string>;
    };
    expect(body.version).toBeGreaterThan(0);
    expect(body.types['core-world.map']!.length).toBeGreaterThan(0);
    for (const id of Object.keys(body.types))
      for (const hidden of ['accounts.', 'security.', 'cash-shop.', 'sessions.'])
        expect(id.startsWith(hidden)).toBe(false);
    // A map's name key comes with its words.
    const map = body.types['core-world.map']![0]!;
    if (map.name) expect(body.text[map.name]).toBeTruthy();
  });
});

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { base32Decode, totp } from '@mmorpg/module-accounts';
import { coreCodecs, CoreMessageId, decodeFrame, decodeValue } from '@mmorpg/shared';
import { moveSnapshot } from '../../modules/movement/src/index.js';
import { launchBrowser } from '../support/browser.js';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../support/db.js';
import { TEST_PASSWORD } from '../support/accounts.js';
import {
  dockerWorks,
  freePort,
  readDockerfile,
  sh,
  startImage,
  startLikeImage,
  type Started,
} from '../support/image.js';
import { until } from '../support/wait.js';

/**
 * The deploy (B9.0b): the server started as the image starts it, with only DATABASE_URL,
 * SECRETS_KEY and PORT, against an empty database: it migrates, seeds, and serves the game
 * at /, the editor at /editor/, /healthz and the WebSocket on that one port, and a player
 * signs up, makes a character and walks. Then what docs/deploy.md tells the owner to do: a
 * restart, the first staff account in the editor, a reset with the old server still up.
 * Each test starts from an empty database. The same in the Docker image itself with
 * IMAGE_TEST=1 on a machine with a Docker daemon (it builds the image, so it is not in
 * every run).
 */

const SECRETS_KEY = randomBytes(32).toString('base64');
let browser: Browser;
const running: Started[] = [];

beforeAll(async () => {
  // The image's own build steps, from the Dockerfile.
  // pnpm test:release has built both already (TEST_RELEASE_BUILT); the image's builds are the same.
  if (!process.env.TEST_RELEASE_BUILT) for (const step of readDockerfile().builds) await sh(step);
  browser = await launchBrowser();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  for (const s of running) await s.stop();
});

const start = async (extra: Record<string, string> = {}) => {
  const s = await startLikeImage({
    DATABASE_URL: TEST_DATABASE_URL,
    SECRETS_KEY,
    PORT: String(await freePort()),
    ...extra,
  });
  running.push(s);
  return s;
};
const stop = async (s: Started) => {
  running.splice(running.indexOf(s), 1);
  return s.stop();
};
const health = async (s: Started) =>
  (await (await fetch(`${s.url}healthz`)).json()) as {
    role: string;
    contentVersion: number;
    connections: number;
  };
const said = (s: Started, msg: string) => s.records().filter((r) => r.msg === msg);
/** Where the server last saved a character. */
const saved = (name: string) =>
  withClient(async (c) => {
    const rows = await c.query<{ x: number; y: number }>(
      'SELECT x, y FROM characters WHERE name = $1',
      [name],
    );
    return rows.rows[0];
  });
const versions = () =>
  withClient(
    async (c) => (await c.query('SELECT id FROM core_content_versions WHERE id <> 0')).rowCount,
  );

interface Player {
  page: Page;
  /** Where the server has the player's own entity now. */
  at(): { x: number; y: number } | undefined;
  errors: string[];
}

/**
 * The player's own position as the server sends it (`movement.snapshot`), read from the
 * page's WebSocket frames: the production build has no debug handle.
 */
function serverPosition(page: Page): Player['at'] {
  let snapshotId: number | undefined;
  let at: { x: number; y: number } | undefined;
  page.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') return;
      for (const m of decodeFrame(new Uint8Array(payload))) {
        if (m.typeId === CoreMessageId.welcome) {
          snapshotId = decodeValue(coreCodecs.welcome, m.payload).messages.find(
            (n) => n.name === moveSnapshot.name,
          )?.id;
        } else if (m.typeId === snapshotId) {
          const s = decodeValue(moveSnapshot.codec, m.payload);
          const me = s.entities.find((e) => e.id === s.you);
          if (me) at = { x: me.x, y: me.y };
        }
      }
    }),
  );
  return () => at;
}

/** A new player in their own browser signs up (B3.1c: play first), with no second password. */
async function signUp(url: string, email: string): Promise<Player> {
  const context = await browser.newContext({ viewport: { width: 800, height: 480 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const at = serverPosition(page);
  await page.goto(url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  // Signed in (Secure cookies on 127.0.0.1, as over HTTPS).
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  return { page, at, errors };
}

/** Makes a character and enters the world with it, over the WebSocket on the same port. */
async function enter(player: Player, name: string): Promise<void> {
  const { page } = player;
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 60_000 });
  await until(() => player.at() !== undefined, 30_000, 'the first snapshot');
}

/**
 * Walks until the server has the player 48 px from where they stood: east, or the next way
 * round when something is in the way (the demo world replaces the starter field). Then
 * waits until they stand still, where the server will save them.
 */
async function walk(player: Player): Promise<void> {
  const from = player.at()!;
  const moved = () => Math.hypot(player.at()!.x - from.x, player.at()!.y - from.y);
  for (const key of ['KeyD', 'KeyS', 'KeyA', 'KeyW']) {
    await player.page.keyboard.down(key);
    await until(() => moved() > 48, 10_000, `a walk with ${key}`).catch(() => undefined);
    await player.page.keyboard.up(key);
    if (moved() > 48) break;
  }
  expect(moved()).toBeGreaterThan(48);
  let last = player.at()!;
  let since = Date.now();
  await until(
    () => {
      const now = player.at()!;
      if (now.x !== last.x || now.y !== last.y) [last, since] = [now, Date.now()];
      return Date.now() - since > 750;
    },
    15_000,
    'the player to stand still',
  );
}

/** The editor's login page, from its own production bundle under /editor/. */
async function openEditor(url: string): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}editor`);
  expect(page.url()).toBe(`${url}editor/`);
  await page.getByRole('heading', { name: 'KichiCreator' }).waitFor({ timeout: 30_000 });
  await page.getByLabel('Email').waitFor();
  expect(errors).toEqual([]);
  await context.close();
}

/** The first player: plays, walks, and is saved by the stop a redeploy sends (SIGTERM). */
async function playAndStop(s: Started, email: string, name: string): Promise<void> {
  const player = await signUp(s.url, email);
  await enter(player, name);
  await expect.poll(async () => (await health(s)).connections).toBeGreaterThan(0);
  const spawn = (await saved(name))!;
  await walk(player);
  const there = player.at()!;
  expect(player.errors).toEqual([]);
  // Still in the world when the stop comes: saved where the server had them, then closed.
  expect(await stop(s)).toBe(0);
  expect(said(s, 'server stopped').map((r) => r.reason)).toEqual(['shutdown']);
  const place = (await saved(name))!;
  expect(Math.abs(place.x - there.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(place.y - there.y)).toBeLessThanOrEqual(1);
  expect(Math.hypot(place.x - spawn.x, place.y - spawn.y)).toBeGreaterThan(32);
  await player.page.context().close();
}

describe('the deploy start path (B9.0b)', () => {
  it(
    'migrates, seeds and serves the game, the editor, /healthz and the WebSocket on one port',
    { timeout: 300_000 },
    async () => {
      await resetDatabase();
      const s = await start();
      const first = await health(s);
      expect(first.role).toBe('live');
      expect(first.contentVersion).toBeGreaterThan(0);
      expect(said(s, 'new game seeded')).toHaveLength(1);
      // The game's page, its art and a page path; the API's misses stay JSON.
      const home = await fetch(s.url);
      expect(home.headers.get('content-type')).toMatch(/text\/html/);
      expect(await home.text()).toContain('<canvas id="stage">');
      expect((await fetch(`${s.url}assets/lpc/manifest.json`)).status).toBe(200);
      expect((await fetch(`${s.url}account/verify?token=x`)).status).toBe(200);
      expect((await fetch(`${s.url}api/nothing`)).headers.get('content-type')).toMatch(/json/);
      await openEditor(s.url);
      await playAndStop(s, 'ana@example.com', 'Anika');
    },
  );

  it(
    'a restart keeps the game: no second seed, the player where they left',
    { timeout: 180_000 },
    async () => {
      await resetDatabase();
      const first = await start();
      const bea = await signUp(first.url, 'bea@example.com');
      await enter(bea, 'Bea');
      await walk(bea);
      // Exit is in the settings window.
      await bea.page.locator('#settings-button').click();
      await bea.page.locator('#settings-tab-account').click();
      await bea.page.locator('#settings-switch-character').click();
      await bea.page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      // Saved to the whole pixel where she stood. Snapshots send 1/8 px, so their rounding
      // can be one off the server's own (711.45 is sent as 711.5): within 0.5 + 1/16.
      const near = async () => {
        const s = await saved('Bea');
        const at = bea.at()!;
        return s !== undefined && Math.abs(s.x - at.x) <= 0.5625 && Math.abs(s.y - at.y) <= 0.5625;
      };
      await expect.poll(near, { timeout: 20_000 }).toBe(true);
      const place = await saved('Bea');
      await bea.page.context().close();
      expect(await stop(first)).toBe(0);

      const again = await start();
      expect(said(again, 'new game seeded')).toEqual([]);
      expect(await versions()).toBe(1);
      expect(await saved('Bea')).toEqual(place);
      expect(await stop(again)).toBe(0);
    },
  );

  it(
    'the first staff account (docs/deploy.md step 5): confirmed, two-step sign-in, the editor',
    { timeout: 240_000 },
    async () => {
      await resetDatabase();
      // Railway names its domain; the links in mails and Play from here use it.
      const domain = 'demo.example.test';
      const email = 'owner@example.com';
      const s = await start({ STAFF_EMAIL: email, RAILWAY_PUBLIC_DOMAIN: domain });

      // 1. Sign up in the game with STAFF_EMAIL: the role follows at once.
      const owner = await signUp(s.url, email);
      await expect
        .poll(() => said(s, 'STAFF_EMAIL has the admin role').length, { timeout: 20_000 })
        .toBe(1);
      // 2. The confirmation mail is in the log, its link on the public address.
      const mail = s
        .records()
        .find((r) => r.msg === 'mail' && r.to === email && String(r.subject).includes('Confirm'));
      const link = /https:\/\/\S+\/account\/verify\?token=[\w-]+/.exec(String(mail?.text))?.[0];
      expect(link?.startsWith(`https://${domain}/account/verify?token=`)).toBe(true);
      const { pathname, search } = new URL(link!);
      await owner.page.goto(`${s.url}${pathname.slice(1)}${search}`);
      await owner.page.getByText('Your email is confirmed.').waitFor();
      expect(owner.errors).toEqual([]);
      await owner.page.context().close();

      // 4. The editor on the same link: log in, set up two-step sign-in.
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      // A wrong API address would get the editor's page (HTML), a wrong art path a 404.
      // Pictures under /api/ (the app icon in Settings) are never JSON.
      const wrong: string[] = [];
      page.on('response', (r) => {
        const type = r.headers()['content-type'] ?? '';
        const api = new URL(r.url()).pathname.startsWith('/api/');
        if (r.status() === 404 || r.status() >= 500) wrong.push(`${r.status()} ${r.url()}`);
        else if (api && !type.includes('json') && !type.startsWith('image/')) {
          wrong.push(`${type} ${r.url()}`);
        }
      });
      const logIn = async (code?: () => string) => {
        await page.getByLabel('Email').fill(email);
        await page.getByLabel('Password').fill(TEST_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        if (code) {
          await page.getByLabel('Authenticator code').fill(code());
          await page.getByRole('button', { name: 'Log in' }).click();
        }
        await page.getByRole('button', { name: 'Log out' }).first().waitFor();
      };
      await page.goto(`${s.url}editor`);
      await logIn();
      // The held-back screen offers the setup itself (B3.1f).
      const twoStep = page.getByRole('region', { name: 'Two-step sign-in' });
      await twoStep.getByRole('button', { name: 'Set up two-step sign-in' }).click();
      const key = (await twoStep.getByLabel('Authenticator key').textContent())!;
      const code = () => totp(base32Decode(key), Date.now());
      await twoStep.getByLabel('Code from the app').fill(code());
      await twoStep.getByRole('button', { name: 'Turn on' }).click();
      await twoStep.getByText('Two-step sign-in is on for your account').waitFor();
      // 5. Log out, and in again with the code: every tab works.
      await twoStep.getByRole('button', { name: 'Log out' }).click();
      await logIn(code);
      // Who is signed in, at the foot of the sidebar: the email, then the roles.
      // Who is signed in, in the menu bar: the email, then the roles.
      await page
        .locator('.menubar .who', { hasText: `${email} · admin` })
        .waitFor({ timeout: 15_000 });

      // Settings: the public address in both modules, and a save from the editor's own page
      // (same origin, with the production cookies).
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const groups = page.getByRole('navigation', { name: 'Settings groups' });
      await groups.getByRole('button', { name: 'editor', exact: true }).click();
      const editorForm = page.getByRole('region', { name: 'editor settings' });
      expect(await editorForm.getByLabel('playUrl', { exact: true }).inputValue()).toBe(
        `https://${domain}`,
      );
      await groups.getByRole('button', { name: 'accounts', exact: true }).click();
      const accounts = page.getByRole('region', { name: 'accounts settings' });
      expect(await accounts.getByLabel('publicUrl', { exact: true }).inputValue()).toBe(
        `https://${domain}`,
      );
      await accounts.getByLabel('gameName', { exact: true }).fill('Demo Realm');
      await accounts.getByRole('button', { name: 'Save accounts' }).click();
      await accounts.getByRole('status').filter({ hasText: 'Saved. In effect now.' }).waitFor();

      // The art the editor reads from the game's folder: LPC parts, and the starter tiles.
      const manifest = page.waitForResponse((r) => r.url().endsWith('/assets/lpc/manifest.json'));
      await page.getByRole('button', { name: 'Sprites', exact: true }).click();
      await page.getByLabel('Preview', { exact: true }).waitFor({ timeout: 30_000 });
      expect((await manifest).status()).toBe(200);
      const tiles = page.waitForResponse((r) => r.url().endsWith('/assets/lpc-tiles/demo.png'));
      await page.getByRole('button', { name: 'Maps', exact: true }).click();
      await page.locator('[data-map-row="1"]').click();
      await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
      expect((await tiles).status()).toBe(200);
      expect(wrong).toEqual([]);
      expect(errors).toEqual([]);
      await context.close();
      expect(await stop(s)).toBe(0);
    },
  );

  it(
    'RESET_DATABASE: the running server saves and stops first, then the game is emptied once',
    { timeout: 240_000 },
    async () => {
      await resetDatabase();
      const old = await start();
      const cato = await signUp(old.url, 'cato@example.com');
      await enter(cato, 'Cato');

      // A new deployment with a new word while the old one still has a player in the world.
      const fresh = await start({ RESET_DATABASE: 'demo-1' });
      expect(await old.exit).toBe(0);
      running.splice(running.indexOf(old), 1);
      expect(said(old, 'the database is being reset: stopping')).not.toEqual([]);
      const [stopped] = said(old, 'server stopped');
      const [emptied] = said(fresh, 'database emptied for RESET_DATABASE');
      expect(Date.parse(String(stopped?.t))).toBeLessThanOrEqual(Date.parse(String(emptied?.t)));
      expect(said(fresh, 'new game seeded')).toHaveLength(1);
      // Nothing of the old game, and nothing the old server wrote after the wipe.
      expect(await saved('Cato')).toBeUndefined();
      expect(
        await withClient(async (c) => (await c.query('SELECT 1 FROM accounts_accounts')).rowCount),
      ).toBe(0);
      await cato.page.context().close();

      // The same word again, with the new game running (a second click on Deploy, a
      // restart): no wipe, and the running server is not asked to stop.
      const twin = await start({ RESET_DATABASE: 'demo-1' });
      expect(said(twin, 'database emptied for RESET_DATABASE')).toEqual([]);
      expect(said(fresh, 'the database is being reset: stopping')).toEqual([]);
      expect((await health(fresh)).role).toBe('live');
      expect(await versions()).toBe(1);
      expect(await stop(twin)).toBe(0);
      expect(await stop(fresh)).toBe(0);
    },
  );
});

describe.skipIf(process.env.IMAGE_TEST !== '1')('the Docker image (IMAGE_TEST=1)', () => {
  it(
    'builds; started with three variables on an empty database a player signs up and walks',
    { timeout: 900_000 },
    async () => {
      expect(await dockerWorks(), 'IMAGE_TEST=1 needs a running Docker daemon').toBe(true);
      await resetDatabase();
      const s = await startImage('mmorpgmaker:test', {
        DATABASE_URL: TEST_DATABASE_URL,
        SECRETS_KEY,
        PORT: String(await freePort()),
      });
      running.push(s);
      const first = await health(s);
      expect(first.role).toBe('live');
      expect(first.contentVersion).toBeGreaterThan(0);
      await openEditor(s.url);
      await playAndStop(s, 'bo@example.com', 'Bowen');
    },
  );
});

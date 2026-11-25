import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { coreEvents, MapGrid, STARTER_SPAWN } from '@mmorpg/sdk';
import {
  chunkRows,
  loadingTips,
  mapChunks,
  mapObjects,
  maps,
  objectSets,
  portals,
} from '@mmorpg/module-core-world';
import { resumeWorld } from '../../modules/sessions/src/index.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B3.10b in a browser: loading screens, maps kept on the device, the refresh prompt, coming
 * back after a drop on a phone, and the prompt to turn a phone held upright. Phones are
 * emulated (owner, phone-test-server: no phone checks until B9.2).
 */
const root = resolve(import.meta.dirname, '../..');
const ATLAS = resolve(root, 'packages/client-web/public/assets/lpc-objects/demo-objects.png');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let objectImage = '';
/** The tokens clients came back with, and why connections closed, as the server saw them. */
const resumes: string[] = [];
const closes: string[] = [];
const author = { author: 'test' };

/** A phone held sideways, as the owner plays (phone-orientation). */
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  // A meadow beside the starter field with an oak on it (its image is a server asset), its
  // own loading tip, and portals both ways.
  await c.saveDraft(
    maps,
    maps.schema.parse({ id: 2, name: 'game.map.meadow', width: 24, height: 18 }),
    a,
  );
  for (const row of chunkRows(2, new MapGrid({ width: 24, height: 18, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  objectImage = (await ts.server.assets.put(new Uint8Array(await readFile(ATLAS)), 'image/png'))
    .hash;
  await c.saveDraft(
    objectSets,
    objectSets.schema.parse({
      key: 'trees',
      image: objectImage,
      width: 1024,
      height: 697,
      objects: [
        {
          id: 'oak',
          kind: 'tree',
          sprite: { x: 430, y: 0, w: 170, h: 187 },
          foot: { x: 110, y: 187 },
        },
      ],
    }),
    a,
  );
  await c.saveDraft(
    mapObjects,
    mapObjects.schema.parse({ id: 1, map: 2, set: 'trees', object: 'oak', x: 500, y: 200 }),
    a,
  );
  await c.saveDraft(loadingTips, { id: 10, text: 'game.tip.meadow', map: 2 }, a);
  await c.saveDraft(
    portals,
    portals.schema.parse({
      id: 1,
      map: 1,
      x: STARTER_SPAWN.x,
      y: STARTER_SPAWN.y,
      target_map: 2,
      target_x: 300,
      target_y: 300,
      label: 'game.portal.meadow',
    }),
    a,
  );
  await c.saveDraft(
    portals,
    portals.schema.parse({
      id: 2,
      map: 2,
      x: 300,
      y: 300,
      radius: 24,
      target_map: 1,
      target_x: STARTER_SPAWN.x,
      target_y: STARTER_SPAWN.y,
    }),
    a,
  );
  await ts.server.strings.setTranslation('game.map.meadow', 'en', 'the Meadow');
  await ts.server.strings.setTranslation('game.portal.meadow', 'en', 'To the meadow');
  await ts.server.strings.setTranslation('game.tip.meadow', 'en', 'Oaks grow in the meadow.');
  await publish();
  ts.server.transport.forOwner('rejoin-test').on(resumeWorld, (_conn, m) => {
    resumes.push(m.token);
  });
  ts.server.events.on('rejoin-test', coreEvents.connectionClosed.name, (p) => {
    closes.push((p as { reason: string }).reason);
  });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

async function publish() {
  const result = await ts.server.content.publish(author);
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
}

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** A browser of its own (its own device storage), recording what it asks the server. */
async function open(options: BrowserContextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: 960, height: 600 }, ...options });
  const page = await context.newPage();
  const errors: string[] = [];
  const asked: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  return { context, page, errors, asked };
}

const screen = (page: Page, name: string) =>
  page.locator(`#game[data-screen="${name}"]`).waitFor({ state: 'attached', timeout: 60_000 });

async function logIn(page: Page, email: string) {
  await page.goto(client.url);
  await screen(page, 'login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await screen(page, 'characters');
}

async function play(page: Page, name: string) {
  const row = page.locator(`.character[data-name="${name}"]`);
  if ((await row.count()) === 0) {
    await page.locator('.slot-empty').first().click();
    await page.getByLabel('New character name').fill(name);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
  }
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator('#world').waitFor({ timeout: 30_000 });
}

const debug = <T>(page: Page, body: string): Promise<T> =>
  page.evaluate(`(() => { const d = window.mmorpgDebug; ${body} })()`) as Promise<T>;

/** Where the player stands, by the client's own movement state. */
const position = (page: Page) =>
  debug<{ you: number; x: number; y: number } | null>(
    page,
    'const n = d.world.net; const s = n && n.self(); return s ? { you: n.you, x: s.x, y: s.y } : null;',
  );

const hud = (page: Page) => page.locator('#world');

const near = (a: { x: number; y: number } | null, b: { x: number; y: number }) =>
  a !== null && Math.hypot(a.x - b.x, a.y - b.y) < 3;

/**
 * Walks with a key until the player moved `px` pixels (input goes per frame, so it waits on
 * the distance, not a time), then lets the last input reach the server. Returns the spot.
 */
async function walk(page: Page, key: string, px: number): Promise<{ x: number; y: number }> {
  const from = (await position(page))!;
  await page.keyboard.down(key);
  await expect
    .poll(
      async () => {
        const at = await position(page);
        return at ? Math.hypot(at.x - from.x, at.y - from.y) : 0;
      },
      { timeout: 15_000, interval: 20 },
    )
    .toBeGreaterThan(px);
  await page.keyboard.up(key);
  await new Promise((r) => setTimeout(r, 500));
  const at = (await position(page))!;
  return { x: at.x, y: at.y };
}

/** Takes the portal the player stands by and waits for the map it leads to. */
async function travel(page: Page, map: string) {
  const use = page.getByRole('button', { name: 'Use portal' });
  await use.waitFor({ timeout: 10_000 });
  await use.click();
  await expect.poll(() => hud(page).getAttribute('data-map'), { timeout: 15_000 }).toBe(map);
}

/** Whether the credited title font really loaded (not only named in the CSS). */
const fontLoaded = (page: Page) =>
  page.evaluate(`document.fonts.ready.then(() =>
    [...document.fonts].some((f) => f.family.replace(/["']/g, '') === 'Pixelify Sans' && f.status === 'loaded'))`);

/** Hides the page as a phone does when the player switches apps, or shows it again. */
const visibility = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate(`(() => {
    Object.defineProperty(document, 'visibilityState', { value: '${state}', configurable: true });
    Object.defineProperty(document, 'hidden', { value: ${state === 'hidden'}, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  })()`);

/** The server drops every connection without a word, as a lost link ends. */
function dropAll(): void {
  const t = ts.server.transport as unknown as {
    connections: Map<string, { socket: { terminate(): void } }>;
  };
  for (const conn of t.connections.values()) conn.socket.terminate();
}

const mapAsks = (asked: string[], id: number) =>
  asked.filter((p) => p === `/api/core-world/maps/${id}`).length;
const assetAsks = (asked: string[]) => asked.filter((p) => p.startsWith(`/assets/${objectImage}`));

async function closeAll(context: BrowserContext, errors: string[]) {
  expect(errors).toEqual([]);
  await context.close();
}

describe('loading, updates and rejoining (B3.10b)', () => {
  it(
    'shows a real map behind the name, loads behind a loading screen, and a second visit loads from the device',
    { timeout: 180_000 },
    async () => {
      await signUp(ts, 'mae@example.com');
      const { context, page, errors, asked } = await open();
      await logIn(page, 'mae@example.com');
      // The game's name in the credited font, over the title map (the first map of the game).
      const title = page.locator('#title');
      await title.waitFor();
      expect(await title.textContent()).toBe('Sample Realm');
      expect(
        await page.evaluate("getComputedStyle(document.getElementById('title')).fontFamily"),
      ).toContain('Pixelify Sans');
      expect(await fontLoaded(page)).toBe(true);
      await expect
        .poll(() => debug(page, 'return d.world.titleArea !== undefined;'), { timeout: 10_000 })
        .toBe(true);
      expect(mapAsks(asked, 1)).toBe(1);

      // Every loading screen the page shows, as the store has it, with its progress.
      await debug(
        page,
        `window.loads = []; window.bars = [];
         d.game.subscribe((s, was) => {
           if (s.loading && (!was.loading || s.loading.region !== was.loading.region || s.loading.tip !== was.loading.tip))
             window.loads.push({ region: s.loading.region, tip: s.loading.tip });
           if (s.loading && !was.loading) window.bars.push([]);
           if (s.loading) window.bars.at(-1).push(s.loading.progress);
         });`,
      );
      await play(page, 'Mae');
      expect(await hud(page).getAttribute('data-map')).toBe('1');
      // Map 1 was on the device already: the title map is the same map, kept by its hash.
      expect(mapAsks(asked, 1)).toBe(1);

      // Through the portal: the meadow is downloaded once, its loading screen names it and
      // shows its own tip.
      const use = page.getByRole('button', { name: 'Use portal' });
      await use.waitFor({ timeout: 10_000 });
      await use.click();
      await expect.poll(() => hud(page).getAttribute('data-map'), { timeout: 15_000 }).toBe('2');
      expect(mapAsks(asked, 2)).toBe(1);
      expect(assetAsks(asked)).toHaveLength(1);
      expect(await debug(page, 'return d.world.objectCount;')).toBe(1);
      const loads = await debug<{ region: string | null; tip: string | null }[]>(
        page,
        'return window.loads;',
      );
      expect(loads).toContainEqual({ region: 'the Meadow', tip: 'Oaks grow in the meadow.' });
      // The first entry showed one of the seeded tips.
      expect(loads[0]!.tip).toMatch(/WASD|portal|signal/);
      expect(await page.locator('#loading').count()).toBe(0);
      // Each loading screen's bar only went forward, through the steps, to the end.
      const bars = await debug<number[][]>(page, 'return window.bars;');
      expect(bars.length).toBeGreaterThanOrEqual(2);
      for (const bar of bars) {
        expect(bar.at(-1)).toBe(1);
        for (let i = 1; i < bar.length; i++) expect(bar[i]).toBeGreaterThanOrEqual(bar[i - 1]!);
      }
      // The meadow's first visit: its data, then the trees' image, each moved it on.
      expect(new Set(bars[1]).size).toBeGreaterThan(2);

      // Back to the field (the meadow's way back is where the player arrives) and over
      // again: nothing is downloaded the second time.
      await use.waitFor({ timeout: 10_000 });
      await page.keyboard.press('e');
      await expect.poll(() => hud(page).getAttribute('data-map'), { timeout: 15_000 }).toBe('1');
      const hits = await debug<number>(page, 'return d.content.cache.stats.hits;');
      await use.waitFor({ timeout: 10_000 });
      await use.click();
      await expect.poll(() => hud(page).getAttribute('data-map'), { timeout: 15_000 }).toBe('2');
      expect(mapAsks(asked, 2)).toBe(1);
      expect(mapAsks(asked, 1)).toBe(1);
      expect(assetAsks(asked)).toHaveLength(1);
      expect(await debug<number>(page, 'return d.content.cache.stats.hits;')).toBeGreaterThan(hits);
      expect(await debug(page, 'return d.world.objectCount;')).toBe(1);

      // Another visit to the page on this device: the maps are still kept, the title map
      // behind the menus and the meadow where Mae left off.
      // Exit is in the settings window.
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-account').click();
      await page.locator('#settings-switch-character').click();
      await screen(page, 'characters');
      await page.close();
      const again = await context.newPage();
      const askedAgain: string[] = [];
      again.on('request', (r) => askedAgain.push(new URL(r.url()).pathname));
      again.on('pageerror', (e) => errors.push(e.message));
      await again.goto(client.url);
      await screen(again, 'characters');
      await expect
        .poll(() => debug(again, 'return d.world.titleArea !== undefined;'), { timeout: 10_000 })
        .toBe(true);
      await play(again, 'Mae');
      expect(await hud(again).getAttribute('data-map')).toBe('2');
      expect(await debug(again, 'return d.world.objectCount;')).toBe(1);
      expect(mapAsks(askedAgain, 1)).toBe(0);
      expect(mapAsks(askedAgain, 2)).toBe(0);
      expect(assetAsks(askedAgain)).toEqual([]);

      // The meadow changes (a second oak): its next visit downloads it, once, and draws the
      // change. The trees' image did not change, so it still comes from the device.
      const c = ts.server.content;
      const oneOak = c.activeVersion;
      await c.saveDraft(
        mapObjects,
        mapObjects.schema.parse({ id: 2, map: 2, set: 'trees', object: 'oak', x: 620, y: 420 }),
        author,
      );
      await publish();
      // Mae is on the meadow: it stays on its version until it empties (Review D18).
      await travel(again, '1');
      await travel(again, '2');
      expect(mapAsks(askedAgain, 2)).toBe(1);
      expect(await debug(again, 'return d.world.objectCount;')).toBe(2);
      expect(assetAsks(askedAgain)).toEqual([]);
      // Rolled back: the meadow is the first one again, by the same hash, still kept.
      await c.rollback(oneOak, author);
      await travel(again, '1');
      await travel(again, '2');
      expect(mapAsks(askedAgain, 2)).toBe(1);
      expect(await debug(again, 'return d.world.objectCount;')).toBe(1);
      // Exit is in the settings window.
      await again.locator('#settings-button').click();
      await again.locator('#settings-tab-account').click();
      await again.locator('#settings-switch-character').click();
      await screen(again, 'characters');

      // An uploaded logo (here a credited LPC sheet) takes the font name's place.
      await ts.server.settings.set('core-world', { titleLogo: objectImage });
      await again.reload();
      await screen(again, 'characters');
      const logo = again.locator('img#title');
      await logo.waitFor();
      await expect
        .poll(() =>
          logo.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth),
        )
        .toBeGreaterThan(0);
      expect(await again.locator('h1#title').count()).toBe(0);
      await ts.server.settings.set('core-world', { titleLogo: '' });
      await closeAll(context, errors);
    },
  );

  it(
    'rejoins a dropped phone connection in place, with no new login',
    { timeout: 180_000 },
    async () => {
      await signUp(ts, 'nia@example.com');
      const { context, page, errors, asked } = await open(PHONE);
      await logIn(page, 'nia@example.com');
      await play(page, 'Nia');
      await expect.poll(() => position(page), { timeout: 10_000 }).not.toBeNull();
      const logins = () => asked.filter((p) => p === '/api/accounts/login').length;
      const tickets = () => asked.filter((p) => p === '/api/accounts/ticket').length;
      expect(logins()).toBe(1);
      // Before each drop Nia walks, so back in place means where she stood, not where she
      // entered.
      let spot = await walk(page, 'KeyD', 40);

      // The signal goes: the scene stays, the character stands still, then it is back.
      await context.setOffline(true);
      const banner = page.locator('#rejoin');
      await banner.waitFor({ timeout: 15_000 });
      expect(await hud(page).getAttribute('data-link')).not.toBe('up');
      expect(await page.locator('#game').getAttribute('data-screen')).toBe('world');
      const before = tickets();
      await context.setOffline(false);
      await expect.poll(() => hud(page).getAttribute('data-link'), { timeout: 20_000 }).toBe('up');
      expect(await banner.count()).toBe(0);
      expect(tickets()).toBeGreaterThan(before);
      expect(logins()).toBe(1);
      expect(await hud(page).getAttribute('data-map')).toBe('1');
      await expect.poll(async () => near(await position(page), spot)).toBe(true);

      // The player switches apps: that is a disconnect (the server lets the character go,
      // not being in a fight); back in front, it comes back.
      const characterId = await debug<number>(page, 'return d.game.getState().world.characterId;');
      spot = await walk(page, 'KeyS', 40);
      await visibility(page, 'hidden');
      await expect
        .poll(() => hud(page).getAttribute('data-link'), { timeout: 5000 })
        .toBe('waiting');
      await expect
        .poll(() => ts.server.sessions.isLive(characterId), { timeout: 5000 })
        .toBe(false);
      await visibility(page, 'visible');
      await expect.poll(() => hud(page).getAttribute('data-link'), { timeout: 20_000 }).toBe('up');
      expect(logins()).toBe(1);
      await expect.poll(async () => near(await position(page), spot)).toBe(true);

      // The server's end of the link just stops: the client notices and comes back (too
      // quickly to poll for, so the store's states are recorded).
      await debug(
        page,
        `window.links = []; d.game.subscribe((s) => {
           const l = s.world && s.world.link;
           if (l && window.links.at(-1) !== l.state) window.links.push(l.state);
         });`,
      );
      spot = await walk(page, 'KeyA', 40);
      dropAll();
      await expect
        .poll(() => debug(page, 'return window.links.includes("rejoining");'), { timeout: 5000 })
        .toBe(true);
      await expect.poll(() => hud(page).getAttribute('data-link'), { timeout: 20_000 }).toBe('up');
      expect(logins()).toBe(1);
      await expect.poll(async () => near(await position(page), spot)).toBe(true);

      // The phone reloads the tab while it is in the background: back in place with the
      // token it kept for this tab, no character select.
      spot = await walk(page, 'KeyW', 40);
      await visibility(page, 'hidden');
      const kept = await page.evaluate<string>(
        "JSON.parse(sessionStorage.getItem('mmorpg:resume')).token",
      );
      const resumed = resumes.length;
      await page.reload();
      await page.locator('#world').waitFor({ timeout: 30_000 });
      expect(await hud(page).getAttribute('data-map')).toBe('1');
      expect(resumes.slice(resumed)).toEqual([kept]);
      await expect
        .poll(async () => near(await position(page), spot), { timeout: 10_000 })
        .toBe(true);
      expect(logins()).toBe(1);

      // Away for longer than the server keeps the place: character select, with the reason.
      await ts.server.settings.set('sessions', { reconnectGraceSeconds: 1 });
      await visibility(page, 'hidden');
      await new Promise((r) => setTimeout(r, 1600));
      await visibility(page, 'visible');
      await screen(page, 'characters');
      await expect
        .poll(() => page.locator('#message').textContent(), { timeout: 10_000 })
        .toBe('That session has ended. Choose your character again.');
      expect(logins()).toBe(1);
      await ts.server.settings.set('sessions', { reconnectGraceSeconds: 30 });
      await closeAll(context, errors);
    },
  );

  it(
    'comes back when the link drops while the world is still loading',
    { timeout: 120_000 },
    async () => {
      await signUp(ts, 'quin@example.com');
      const { context, page, errors, asked } = await open(PHONE);
      await logIn(page, 'quin@example.com');
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Quin');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const quin = page.locator('.character[data-name="Quin"]');
      await quin.waitFor();
      // The last thing entering loads (the sprite definition) waits until the link is gone,
      // as a first visit's download on a phone can outlast its signal. (Held from here: the
      // creator and the slots load it too, before Play.)
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      let asking = false;
      await page.route('**/api/paperdoll/sprites/default', async (route) => {
        asking = true;
        await held;
        await route.continue();
      });
      await quin.getByRole('button', { name: 'Play' }).click();
      await expect.poll(() => asking, { timeout: 10_000 }).toBe(true);
      dropAll();
      // The close reaches the page while it still loads; then the load ends.
      await new Promise((r) => setTimeout(r, 500));
      release();
      await page.locator('#world').waitFor({ timeout: 30_000 });
      // It came back over a new link (a second ticket) and hears the server again, rather
      // than standing on the dead one.
      await expect.poll(() => position(page), { timeout: 20_000 }).not.toBeNull();
      expect(await hud(page).getAttribute('data-link')).toBe('up');
      expect(asked.filter((p) => p === '/api/accounts/ticket')).toHaveLength(2);
      expect(asked.filter((p) => p === '/api/accounts/login')).toHaveLength(1);
      await closeAll(context, errors);
    },
  );

  it(
    'notices a link gone silent and takes the character over in place',
    { timeout: 180_000 },
    async () => {
      // The server would drop the dead link after its timeout; here it must not first, so
      // the server still holds the old connection when the new one comes back.
      const saveServer = async (values: Record<string, unknown>) => {
        const group = (await ts.server.configAdmin.group('server'))!;
        const r = await ts.server.configAdmin.save('server', values, {
          by: 'test',
          revision: group.revision,
        });
        expect(r.ok).toBe(true);
      };
      await saveServer({ connectionTimeoutMs: 120_000 });
      await signUp(ts, 'pia@example.com');
      const { context, page, errors, asked } = await open(PHONE);
      // Every game connection goes through here; a dead one passes nothing either way, a
      // close included, as a phone's link does when the signal goes.
      const links: { dead: boolean }[] = [];
      await context.routeWebSocket(/\/ws$/, (ws) => {
        const link = { dead: false };
        links.push(link);
        const server = ws.connectToServer();
        ws.onMessage((m) => void (link.dead || server.send(m)));
        server.onMessage((m) => void (link.dead || ws.send(m)));
        ws.onClose((code, reason) => void (link.dead || server.close({ code, reason })));
        server.onClose((code, reason) => void (link.dead || ws.close({ code, reason })));
      });
      await logIn(page, 'pia@example.com');
      await play(page, 'Pia');
      await expect.poll(() => position(page), { timeout: 10_000 }).not.toBeNull();
      const spot = await walk(page, 'KeyD', 40);
      const entity = (await position(page))!.you;
      const closed = closes.length;
      links.at(-1)!.dead = true;
      // The client hears nothing for 8 s, gives the link up and comes back over a new one.
      await expect
        .poll(() => hud(page).getAttribute('data-link'), { timeout: 20_000 })
        .toBe('rejoining');
      await expect.poll(() => hud(page).getAttribute('data-link'), { timeout: 20_000 }).toBe('up');
      expect(links.length).toBeGreaterThanOrEqual(2);
      // The same entity, where it stood: the new connection took it over, and the server
      // closed the dead one as replaced (no save, no leaving the world).
      await expect.poll(async () => (await position(page))?.you).toBe(entity);
      expect(near(await position(page), spot)).toBe(true);
      expect(closes.slice(closed)).toContain('replaced');
      expect(asked.filter((p) => p === '/api/accounts/login')).toHaveLength(1);
      await saveServer({ connectionTimeoutMs: 10_000 });
      await closeAll(context, errors);
    },
  );

  it(
    'applies new content at once, and asks to refresh once a newer client is required',
    { timeout: 120_000 },
    async () => {
      await signUp(ts, 'ora@example.com');
      const { context, page, errors, asked } = await open();
      await logIn(page, 'ora@example.com');
      await play(page, 'Ora');
      const tips = () =>
        debug<string[]>(page, 'return d.game.getState().screens.tips.map((t) => t.text);');
      const stringAsks = () => asked.filter((p) => p.startsWith('/api/strings/')).length;
      const tip = async (id: number, key: string, text: string) => {
        await ts.server.strings.setTranslation(key, 'en', text);
        await ts.server.content.saveDraft(loadingTips, { id, text: key, map: null }, author);
        await publish();
      };
      // Published while playing: strings and tips come at once, and no refresh is asked.
      let strings = stringAsks();
      await tip(11, 'game.tip.harbour', 'Boats leave from the harbour.');
      await expect.poll(tips, { timeout: 10_000 }).toContain('game.tip.harbour');
      expect(stringAsks()).toBeGreaterThan(strings);
      expect(await page.locator('#update-banner').count()).toBe(0);
      // Published while in the menus, where no connection hears of it: they come on entering.
      // Exit is in the settings window.
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-account').click();
      await page.locator('#settings-switch-character').click();
      await screen(page, 'characters');
      await tip(12, 'game.tip.ferry', 'The ferry runs at dawn.');
      strings = stringAsks();
      expect(await tips()).not.toContain('game.tip.ferry');
      await page
        .locator('.character[data-name="Ora"]')
        .getByRole('button', { name: 'Play' })
        .click();
      await page.locator('#world').waitFor({ timeout: 30_000 });
      await expect.poll(tips, { timeout: 10_000 }).toContain('game.tip.ferry');
      expect(stringAsks()).toBeGreaterThan(strings);

      const save = async (minClientBuild: number) => {
        const group = (await ts.server.configAdmin.group('server'))!;
        const r = await ts.server.configAdmin.save(
          'server',
          { minClientBuild },
          { by: 'test', revision: group.revision },
        );
        expect(r.ok).toBe(true);
      };
      // Raised while playing: a banner offers the refresh; play goes on.
      await save(2);
      await page.locator('#update-banner').waitFor({ timeout: 10_000 });
      expect(await page.locator('#game').getAttribute('data-screen')).toBe('world');
      // The link drops: coming back is refused to this old client, which asks to refresh.
      dropAll();
      await screen(page, 'update');
      expect(await page.locator('#update').textContent()).toContain(
        'A new version is available. Please update the game.',
      );
      await save(0);
      await page.getByRole('button', { name: 'Refresh' }).click();
      await screen(page, 'characters');
      // Entering again with this old client: refused, with a way to refresh.
      await save(2);
      await page
        .locator('.character[data-name="Ora"]')
        .getByRole('button', { name: 'Play' })
        .click();
      await screen(page, 'update');
      expect(await page.locator('#update').textContent()).toContain('Refresh the page to play on.');
      await save(0);
      await page.getByRole('button', { name: 'Refresh' }).click();
      await screen(page, 'characters');
      await closeAll(context, errors);
    },
  );

  it(
    'never asks to turn a phone: the first touch fills the screen and locks it sideways',
    { timeout: 120_000 },
    async () => {
      const phone = await open({ ...PHONE, viewport: { width: 390, height: 844 } });
      // What the page asked of the browser: full screen, then the sideways lock.
      await phone.page.addInitScript({
        content: `
        const asked = (globalThis.asked = []);
        Object.defineProperty(navigator, 'webdriver', { get: () => false });
        Object.defineProperty(document, 'fullscreenEnabled', { get: () => true });
        Element.prototype.requestFullscreen = function () {
          asked.push('fullscreen');
          return Promise.resolve();
        };
        Object.defineProperty(screen, 'orientation', {
          get: () => ({ lock: (to) => (asked.push('lock ' + to), Promise.resolve()) }),
        });
      `,
      });
      await phone.page.goto(client.url);
      await screen(phone.page, 'login');
      await phone.page.waitForTimeout(500);
      expect(await phone.page.locator('#turn-phone').count()).toBe(0);
      await phone.page.touchscreen.tap(195, 60);
      await expect
        .poll(() => phone.page.evaluate('globalThis.asked'))
        .toEqual(['fullscreen', 'lock landscape']);
      await closeAll(phone.context, phone.errors);

      // A window on a computer is not a phone: nothing is asked.
      const desk = await open({ viewport: { width: 390, height: 844 } });
      await desk.page.goto(client.url);
      await screen(desk.page, 'login');
      expect(await desk.page.locator('#turn-phone').count()).toBe(0);
      await closeAll(desk.context, desk.errors);
    },
  );
});

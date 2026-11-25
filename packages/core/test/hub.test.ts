import { request as httpRequest } from 'node:http';
import { createServer as netServer } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import accounts from '../../../modules/accounts/src/index.js';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, standardEvents } from '@mmorpg/sdk';
import type { ServerControl } from '../src/net/server-control.js';
import {
  HUB_MODULES,
  RouteTable,
  clientAddress,
  gameLinkFrom,
  offlinePage,
  passesToGame,
} from '../src/net/hub.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/**
 * The hub apart from the game (W0s2): the engine started in hub mode loads only the accounts and
 * serves the website, and passes everything else to the game, which listens on its own port.
 * Both run on the same database, so a person signed in on one is signed in on the other.
 */

const HUB_TOKEN = 'hub-link-token-0123456789abcdef0123';

/** What the game heard of the hub's sign-ins (account.signed-in over the link). */
const heardSignIns: number[] = [];

/** A module only the game has: it echoes what reached it. */
const echo = defineModule({
  manifest: { id: 'echo', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    ctx.events.on(standardEvents.accountSignedIn, (p) => {
      heardSignIns.push(p.accountId);
    });
    ctx.http.route({
      method: 'POST',
      path: '/json',
      handler: async (req) => ({ status: 200, body: { got: req.body, ip: req.ip } }),
    });
    ctx.http.route({
      method: 'POST',
      path: '/upload',
      bodyLimit: 8 * 1024 * 1024,
      handler: async (req) => ({
        status: 200,
        body: { bytes: Buffer.isBuffer(req.body) ? req.body.length : -1 },
      }),
    });
    ctx.http.route({
      method: 'GET',
      path: '/cookie',
      handler: async (req) => ({
        status: 200,
        headers: { 'set-cookie': 'echo=1; Path=/; HttpOnly' },
        body: { cookie: req.headers.cookie ?? '' },
      }),
    });
  },
});

async function allocPort(): Promise<number> {
  return new Promise((resolve) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

let root: string;
let gamePort: number;
let game: TestServer | undefined;
let hub: TestServer;
let trusting: TestServer;

/** A response's JSON, loosely typed. */
const body = async (res: Response) => (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const hubGet = (path: string, headers: Record<string, string> = {}) =>
  fetch(hub.server.url(path), { headers, redirect: 'manual' });

function startGame(): TestServer {
  const g = testServer([accounts, echo], {
    mode: 'game',
    host: '127.0.0.1',
    port: gamePort,
    trustProxy: 1,
    hubToken: HUB_TOKEN,
    website: true,
    clientDir: join(root, 'client'),
    editorDir: join(root, 'editor'),
    painter: false,
  });
  return g;
}

beforeAll(async () => {
  await resetDatabase();
  root = await mkdtemp(join(tmpdir(), 'hub-'));
  await mkdir(join(root, 'client/bundle'), { recursive: true });
  await mkdir(join(root, 'editor'), { recursive: true });
  await writeFile(join(root, 'client/index.html'), '<title>the game client</title>');
  await writeFile(join(root, 'client/bundle/a.js'), 'game()');
  await writeFile(join(root, 'client/bundle/big.bin'), Buffer.alloc(3 * 1024 * 1024, 9));
  await writeFile(join(root, 'editor/index.html'), '<title>the editor</title>');
  gamePort = await allocPort();
  const open = { perSecond: 1000, burst: 1000 };
  const base = {
    mode: 'hub' as const,
    website: true,
    clientDir: join(root, 'client'),
    editorDir: join(root, 'editor'),
    painter: false,
    hubToken: HUB_TOKEN,
    gameUrl: `http://127.0.0.1:${gamePort}`,
    routeRateLimits: { 'GET /api/accounts/me': open },
  };
  // The hub starts first, with the game not there; the game comes later, as a Launch does.
  hub = testServer([accounts], base);
  trusting = testServer([accounts], { ...base, trustProxy: 1 });
  await hub.server.start();
  await trusting.server.start();
}, 120_000);

afterAll(async () => {
  await game?.server.stop();
  await hub?.server.stop();
  await trusting?.server.stop();
  await rm(root, { recursive: true, force: true });
});

describe('the hub loads only what it needs', () => {
  it('has only the accounts module, and serves the game website at /', async () => {
    expect(HUB_MODULES).toEqual(['accounts']);
    expect(hub.server.moduleIds).toEqual(['accounts']);
    const res = await hubGet('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('/site/web/site.js');
  });

  it('answers /hub/healthz itself and keeps the game out of the hub process', async () => {
    const res = await hubGet('/hub/healthz');
    expect(await body(res)).toMatchObject({ status: 'ok', mode: 'hub' });
    // No world, no tick, no game socket on the hub.
    expect(hub.server.isRunning()).toBe(true);
  });
});

describe('which paths go to the game', () => {
  const owns = (method: string, path: string) =>
    method === 'GET' &&
    (path === '/' || path === '/api/session' || /^\/api\/games\/[^/]+$/.test(path));

  it('keeps the hub own paths and sends every other to the game', () => {
    for (const path of [
      '/',
      '/api/session',
      '/api/games/mossgate',
      '/site/hub/x.js',
      '/hub/game-state',
    ])
      expect(passesToGame('GET', path, owns), path).toBe(false);
    for (const path of [
      '/play',
      '/play/',
      '/play/account/verify?token=1',
      '/editor/',
      '/painter/',
      '/ws',
      '/assets/lpc/manifest.json',
      '/bundle/index-abc.js',
      '/healthz',
      '/api/characters/mine',
      '/api/strings/en',
    ])
      expect(passesToGame('GET', path, owns), path).toBe(true);
    // A method the hub has no route for goes on too.
    expect(passesToGame('POST', '/api/session', owns)).toBe(true);
    expect(passesToGame('HEAD', '/api/session', owns)).toBe(false);
  });

  it('reads route patterns: named parts and a closing star', () => {
    const t = new RouteTable();
    t.add('GET', '/api/games/:id');
    t.add(['GET', 'POST'], '/api/me/*');
    t.add('GET', '/*');
    expect(t.has('GET', '/api/games/x')).toBe(true);
    expect(t.has('GET', '/api/games/x/y')).toBe(false);
    expect(t.has('POST', '/api/me/a/b')).toBe(true);
    expect(t.has('GET', '/anything')).toBe(false);
  });

  it('believes a forwarded address only from the proxies it is told of', () => {
    const headers = { 'x-forwarded-for': '6.6.6.6, 5.5.5.5' };
    expect(clientAddress(headers, '127.0.0.1', 0)).toBe('127.0.0.1');
    expect(clientAddress(headers, '::ffff:127.0.0.1', 1)).toBe('5.5.5.5');
    expect(clientAddress({}, '10.0.0.9', 1)).toBe('10.0.0.9');
  });
});

describe('while the game is not there', () => {
  it('answers a page for the game with the plain offline page, and 503 for a call', async () => {
    const page = await hubGet('/play/', { accept: 'text/html' });
    expect(page.status).toBe(503);
    expect(page.headers.get('content-type')).toContain('text/html');
    const html = await page.text();
    expect(html).toContain('The game is offline');
    expect(html).toContain('/hub/game-state');
    expect(html).toContain('location.reload()');
    const call = await fetch(hub.server.url('/api/characters/mine'));
    expect(call.status).toBe(503);
    expect(await body(call)).toEqual({ error: 'The game is offline.', code: 'game_offline' });
    expect((await hubGet('/editor/', { accept: 'text/html' })).status).toBe(503);
    expect((await hubGet('/healthz')).status).toBe(503);
  });

  it('keeps the website, sign-in and the accounts answering', async () => {
    expect((await hubGet('/')).status).toBe(200);
    const sign = await hubGet('/api/accounts/sign-up');
    expect(sign.status).toBe(200);
    // The website's own facts: up, and saying the game is offline.
    const info = await hubGet('/api/site/info');
    expect(info.status).toBe(200);
    expect(((await info.json()) as { status: { online: boolean } }).status.online).toBe(false);
    expect(await body(await hubGet('/hub/game-state'))).toEqual({ state: 'offline' });
  });

  it('says starting for a launch, a restart or an update, offline for a stop, and nothing without an app', async () => {
    const link = (status: string, busy: string | null, gamePort: number | null = 4000) =>
      gameLinkFrom({
        control: { status: async () => ({ status, busy, gamePort }) } as unknown as ServerControl,
      });
    expect(await link('starting', null).state()).toBe('starting');
    expect(await link('stopped', 'Restarting the server', null).state()).toBe('starting');
    expect(await link('stopping', 'Updating the game').state()).toBe('starting');
    // A game that is being stopped from the Server tab is offline, not "starting".
    expect(await link('stopping', 'Stopping the game').state()).toBe('offline');
    expect(await link('stopped', null, null).state()).toBe('offline');
    expect(await link('running', null).state()).toBe('running');
    expect(await gameLinkFrom({ control: null }).state()).toBeNull();
    expect(await link('stopped', null, null).target()).toBeNull();
    expect((await link('running', null, 4001).target())?.href).toBe('http://127.0.0.1:4001/');
    expect(offlinePage('starting')).toContain('data-game-state="starting"');
    expect(offlinePage('starting')).toContain('The game is starting');
    expect(offlinePage('offline')).toContain('data-game-state="offline"');
  });

  it('never passes the game private doors, even to a game that is there', async () => {
    for (const path of ['/local-admin/announce', '/metrics', '/hub-link/facts'])
      expect((await hubGet(path)).status, path).toBe(404);
  });
});

describe('with the game up', () => {
  beforeAll(async () => {
    game = startGame();
    await game.server.start();
  }, 60_000);

  it('answers an old /client link itself, sending it to the same place under /play (owner, 13 November)', async () => {
    const old = await fetch(hub.server.url('/client/account/verify?token=1'), {
      redirect: 'manual',
    });
    expect([old.status, old.headers.get('location')]).toEqual([
      301,
      '/play/account/verify?token=1',
    ]);
  });

  it('passes the game page, files, health and api unchanged', async () => {
    const page = await hubGet('/play/', { accept: 'text/html' });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('the game client');
    expect(await (await hubGet('/bundle/a.js')).text()).toBe('game()');
    expect((await body(await hubGet('/healthz'))).role).toBe('test');
    expect(await (await hubGet('/editor/', { accept: 'text/html' })).text()).toContain(
      'the editor',
    );
    expect((await hubGet('/api/strings/en')).status).toBe(200);
    expect(await body(await hubGet('/hub/game-state'))).toEqual({ state: 'running' });
  });

  it('passes a JSON body, a large upload and cookies both ways', async () => {
    const json = await fetch(hub.server.url('/api/echo/json'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hello: 'world' }),
    });
    expect((await body(json)).got).toEqual({ hello: 'world' });
    // 3 MB is over the hub's own 1 MB default for a body: it must stream through untouched.
    const big = Buffer.alloc(3 * 1024 * 1024, 7);
    const up = await fetch(hub.server.url('/api/echo/upload'), {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: big,
    });
    expect(await body(up)).toEqual({ bytes: big.length });
    const c = await fetch(hub.server.url('/api/echo/cookie'), { headers: { cookie: 'a=b' } });
    expect((await body(c)).cookie).toBe('a=b');
    expect(c.headers.get('set-cookie')).toContain('echo=1');
  });

  it('gives the game the address the hub saw, and drops a forged one', async () => {
    const forged = { 'x-forwarded-for': '6.6.6.6', 'content-type': 'application/json' };
    const post = (ts: TestServer) =>
      fetch(ts.server.url('/api/echo/json'), { method: 'POST', headers: forged, body: '{}' });
    // This hub trusts no proxy: the forged header is dropped and the game sees the real peer.
    expect((await body(await post(hub))).ip).toMatch(/127\.0\.0\.1$/);
    // A hub told of one proxy believes what that proxy reports for the client.
    expect((await body(await post(trusting))).ip).toBe('6.6.6.6');
  });

  it('passes the WebSocket upgrade to the game', async () => {
    const url = hub.server.url('/ws').replace(/^http/, 'ws');
    const opened = await new Promise<string>((resolve) => {
      const ws = new WebSocket(url);
      ws.once('open', () => {
        ws.close();
        resolve('open');
      });
      ws.once('error', (e) => resolve(`error ${e.message}`));
    });
    expect(opened).toBe('open');
  });

  it('streams a large file back byte for byte', async () => {
    const res = await hubGet('/bundle/big.bin');
    const got = Buffer.from(await res.arrayBuffer());
    expect(got.length).toBe(3 * 1024 * 1024);
    expect(got.every((b) => b === 9)).toBe(true);
  });

  it('shares sessions: signed in at the hub is signed in at the game, and the other way', async () => {
    const cookie = await signUp(hub, 'shared@example.com');
    const atGame = await fetch(game!.server.url('/api/accounts/me'), { headers: { cookie } });
    expect(atGame.status).toBe(200);
    expect((await body(atGame)).email).toBe('shared@example.com');
    const atHub = await fetch(hub.server.url('/api/accounts/me'), { headers: { cookie } });
    expect((await body(atHub)).email).toBe('shared@example.com');
    const back = await signUp(game!, 'other@example.com');
    const viaHub = await fetch(hub.server.url('/api/accounts/me'), { headers: { cookie: back } });
    expect((await body(viaHub)).email).toBe('other@example.com');
  });

  it('answers the hub only what it asks with its token', async () => {
    const asked = (token?: string) =>
      fetch(game!.server.url('/hub-link/facts'), {
        headers: token ? { 'x-hub-token': token } : {},
      });
    expect((await asked()).status).toBe(404);
    expect((await asked('wrong')).status).toBe(404);
    const ok = await asked(HUB_TOKEN);
    expect(ok.status).toBe(200);
    expect(await body(ok)).toMatchObject({ playersOnline: 0, playable: true });
  });

  it('is offline again the moment the game stops, and back when it returns', async () => {
    await game!.server.stop();
    game = undefined;
    expect((await hubGet('/play/', { accept: 'text/html' })).status).toBe(503);
    expect((await hubGet('/')).status).toBe(200);
    game = startGame();
    await game.server.start();
    const page = await hubGet('/play/', { accept: 'text/html' });
    expect(page.status).toBe(200);
  });
});

describe('a request that dies on the way', () => {
  it('does not take the hub down when a client goes away mid-request', async () => {
    await new Promise<void>((resolve) => {
      const u = new URL(hub.server.url('/api/echo/upload'));
      const req = httpRequest(
        {
          host: u.hostname,
          port: u.port,
          method: 'POST',
          path: u.pathname,
          headers: { 'content-type': 'application/octet-stream', 'content-length': '5000000' },
        },
        () => undefined,
      );
      req.on('error', () => resolve());
      req.write(Buffer.alloc(1000));
      setTimeout(() => req.destroy(), 100);
    });
    expect((await hubGet('/hub/healthz')).status).toBe(200);
  });
});

describe('what the hub leaves to the game', () => {
  it('does not purge deleted accounts: only the game has the modules that drop their data', async () => {
    await expect(hub.server.jobs.run('accounts.purge-deleted')).rejects.toThrow('no job');
    await expect(game!.server.jobs.run('accounts.purge-deleted')).resolves.toBeUndefined();
  });

  it('tells the game of a sign-in made at the hub, so the security module hears it', async () => {
    const cookie = await signUp(hub, 'heard@example.com');
    const me = await body(await fetch(hub.server.url('/api/accounts/me'), { headers: { cookie } }));
    await expect.poll(() => heardSignIns.includes(Number(me.accountId))).toBe(true);
  });

  it('closes the player in the game when the account is deleted at the hub', async () => {
    const cookie = await signUp(hub, 'thief@example.com');
    const ticket = (await body(
      await fetch(hub.server.url('/api/accounts/ticket'), {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: '{}',
      }),
    )) as { ticket: string };
    const client = new GameClient();
    const closed = new Promise<string>((done) => client.onClose(done));
    await client.connect({ url: hub.server.wsUrl(), clientBuild: 1, token: ticket.ticket });
    const res = await fetch(hub.server.url('/api/accounts/delete'), {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'correct horse battery' }),
    });
    expect(res.status).toBe(200);
    expect(await closed).toBe('account_deleted');
  });

  it('takes the hub events with its token only, and only the ones it knows', async () => {
    const send = (name: string, token?: string) =>
      fetch(game!.server.url('/hub-link/event'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token && { 'x-hub-token': token }) },
        body: JSON.stringify({ name, payload: { accountId: 1 } }),
      });
    expect((await send('account.signed-in')).status).toBe(404);
    expect((await send('account.signed-in', 'wrong')).status).toBe(404);
    expect((await send('account.purged', HUB_TOKEN)).status).toBe(400);
    expect((await send('account.signed-in', HUB_TOKEN)).status).toBe(204);
  });
});

describe('the offline page without the website', () => {
  it('has no picture and no link back to a website that is not there', async () => {
    const bare = testServer([accounts], {
      mode: 'hub',
      website: false,
      painter: false,
      hubToken: HUB_TOKEN,
      gameUrl: 'http://127.0.0.1:1',
    });
    await bare.server.start();
    try {
      const res = await fetch(bare.server.url('/play/'), { headers: { accept: 'text/html' } });
      expect(res.status).toBe(503);
      const html = await res.text();
      expect(html).toContain('The game is offline');
      expect(html).not.toContain('/site/hub/');
      expect(html).not.toContain('Back to the website');
    } finally {
      await bare.server.stop();
    }
    expect(offlinePage('offline')).toContain('Back to the website');
  });
});

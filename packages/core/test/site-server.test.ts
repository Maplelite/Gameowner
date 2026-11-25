import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server as HttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules } from '../src/index.js';
import { SERVER_WORDS } from '../src/net/site-server.js';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../../../tests/support/db.js';
import { signUp, signUpWithTwoStep } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * The Server section of the game's own website (owner, 15 November): the owner runs the live server
 * from the website, through the server app that started it. A fake control panel stands in for the
 * app: it records what it is asked, with which token, and answers the closed list of routes. `one`
 * is the game and its website in one process (Launch and Stop refused: the website would stop with
 * the game); `front` is the website apart from the game (server mode hub, Launch and Stop work);
 * `bare` was not started by the server app.
 */

const ROOT = resolve(import.meta.dirname, '../../..');
const TOKEN = 'site-panel-token-0123456789abcdef';

let root: string;
let one: TestServer;
let front: TestServer;
let bare: TestServer;
let panel: HttpServer;
let gameStatus = 'running';
const calls: { method: string; path: string; token: string; body: string }[] = [];
const cookies: Record<string, string> = {};
let ownerCode: (offsetMs?: number) => string;

const RELEASES = [
  ['server-2026.11.11', 'newer'],
  ['server-2026.11.10', 'running'],
  ['server-2026.11.09', 'older'],
] as const;

/** The app restarted since it last checked for releases: it holds no list. */
let forgotten = false;

function answer(method: string, path: string, since = 0): [number, unknown] {
  if (method === 'GET' && path === '/api/status') {
    return [
      200,
      {
        status: gameStatus,
        busy: null,
        error: null,
        players: 3,
        startedAt: '2026-11-11T10:00:00.000Z',
        uptimeSeconds: 4000,
        backups: { count: 1, lastAt: '2026-11-11T10:15:00.000Z', nextAt: null, everyMinutes: 15 },
        versions: {
          running: 'server-2026.11.10',
          previous: 'server-2026.11.09',
          cannotUpdate: null,
          // A restarted app has no list until it checks again.
          checked: forgotten
            ? null
            : {
                at: new Date().toISOString(),
                error: null,
                releases: RELEASES.map(([tag, relation]) => ({
                  tag,
                  name: tag,
                  notes: `Notes of ${tag}`,
                  publishedAt: '2026-11-10T00:00:00.000Z',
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
      { id: 7, at: '2026-11-11T10:00:01.000Z', source: 'game', text: 'INFO core: hello' },
      { id: 8, at: '2026-11-11T10:00:02.000Z', source: 'game', text: 'ERROR core: a problem' },
    ];
    return [200, { lines: lines.filter((l) => l.id > since) }];
  }
  if (method === 'GET' && path === '/api/backups') {
    return [
      200,
      {
        backups: [
          {
            name: 'backup-a.dump',
            at: '2026-11-11T10:15:00.000Z',
            size: 3_145_728,
            pinned: false,
            kind: null,
          },
          {
            name: 'before-update.dump',
            at: '2026-11-10T10:15:00.000Z',
            size: 1_048_576,
            pinned: true,
            kind: 'update',
          },
        ],
      },
    ];
  }
  if (method === 'POST' && path === '/api/backups') {
    return [200, { name: 'backup-new.dump', at: 'x', size: 1, pinned: false, kind: null }];
  }
  if (method === 'POST' && path === '/api/versions/check') {
    forgotten = false;
    return [200, { ok: true }];
  }
  if (
    method === 'POST' &&
    [
      '/api/restore',
      '/api/update',
      '/api/go-back',
      '/api/restart',
      '/api/announce',
      '/api/game/launch',
      '/api/game/stop',
    ].includes(path)
  ) {
    return [202, { ok: true }];
  }
  return [403, { error: 'not allowed' }];
}

beforeAll(async () => {
  await resetDatabase();
  panel = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const token = String(req.headers['x-panel-token'] ?? '');
      calls.push({
        method: req.method ?? '',
        path: url.pathname,
        token,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      const [status, body] =
        token === TOKEN
          ? answer(req.method ?? '', url.pathname, Number(url.searchParams.get('since') ?? 0))
          : [403, { error: 'wrong token' }];
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((r) => panel.listen(0, '127.0.0.1', r));
  const port = (panel.address() as { port: number }).port;

  root = await mkdtemp(join(tmpdir(), 'site-server-'));
  await mkdir(join(root, 'client'), { recursive: true });
  await mkdir(join(root, 'editor'), { recursive: true });
  await writeFile(join(root, 'client/index.html'), '<title>game</title>');
  await writeFile(join(root, 'editor/index.html'), '<title>editor</title>');
  const accounts = await loadEnabledModules(await discoverModules([join(ROOT, 'modules')]), [
    'accounts',
  ]);
  const open = { perSecond: 1000, burst: 1000 };
  const base = {
    clientDir: join(root, 'client'),
    editorDir: join(root, 'editor'),
    website: true,
    routeRateLimits: {
      'GET /api/accounts/me': open,
      'POST /api/accounts/totp/verify': open,
      'POST /api/site/server/command': open,
      'GET /api/site/server': open,
    },
  };
  const panelConfig = { panelUrl: `http://127.0.0.1:${port}`, panelToken: TOKEN };
  one = testServer(accounts, { ...base, ...panelConfig });
  front = testServer(accounts, {
    ...base,
    ...panelConfig,
    mode: 'hub',
    gameUrl: 'http://127.0.0.1:9',
  });
  bare = testServer(accounts, base);
  await one.server.start();
  await front.server.start();
  await bare.server.start();

  const owner = await signUpWithTwoStep(one, 'owner@example.com');
  cookies.owner = owner.cookie;
  ownerCode = owner.code;
  await one.server.executeCommand('accounts.role', { email: 'owner@example.com', role: 'admin' });
  cookies.designer = await signUp(one, 'designer@example.com');
  await one.server.executeCommand('accounts.role', {
    email: 'designer@example.com',
    role: 'designer',
  });
  cookies.player = await signUp(one, 'player@example.com');
}, 180_000);

afterAll(async () => {
  await one?.server.stop();
  await front?.server.stop();
  await bare?.server.stop();
  await new Promise((r) => panel?.close(r));
  await rm(root, { recursive: true, force: true });
});

const get = (server: TestServer, path: string, cookie?: string) =>
  fetch(server.server.url(path), { headers: cookie ? { cookie } : {} });

/** A command as the page sends it: the cookie, perhaps a two-step code, from this site's page. */
function command(
  server: TestServer,
  cookie: string | undefined,
  cmd: string,
  args: Record<string, unknown> = {},
  extra: { code?: string; origin?: string } = {},
) {
  const url = new URL(server.server.url('/api/site/server/command'));
  return fetch(url, {
    method: 'POST',
    headers: {
      ...(cookie && { cookie }),
      'content-type': 'application/json',
      origin: extra.origin ?? url.origin,
      ...(extra.code && { 'x-two-step-code': extra.code }),
    },
    body: JSON.stringify({ cmd, args }),
  });
}
const asked = (method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);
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

describe('who sees the Server section', () => {
  it('the owner is told to show it; the team and players are not', async () => {
    const tools = async (cookie: string) =>
      ((await (await get(one, '/api/site/tools', cookie)).json()) as { server: boolean }).server;
    expect(await tools(cookies.owner!)).toBe(true);
    expect(await tools(cookies.designer!)).toBe(false);
    expect(await tools(cookies.player!)).toBe(false);
  });

  it('refuses the signed-out (401) and anyone but the owner (403), on every route', async () => {
    for (const path of ['', '/players', '/log', '/backups', '/releases']) {
      expect((await get(one, `/api/site/server${path}`)).status).toBe(401);
      expect((await get(one, `/api/site/server${path}`, cookies.designer)).status).toBe(403);
      expect((await get(one, `/api/site/server${path}`, cookies.player)).status).toBe(403);
    }
    expect((await command(one, undefined, 'install.restart')).status).toBe(401);
    expect((await command(one, cookies.designer, 'install.restart')).status).toBe(403);
    expect(asked('POST', '/api/restart')).toHaveLength(0);
  });
});

describe('what the owner sees', () => {
  it('the state, players, version, uptime and last backup from the server app', async () => {
    const res = await get(one, '/api/site/server', cookies.owner);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const s = (await res.json()) as Record<string, unknown>;
    expect(s).toMatchObject({
      state: 'running',
      playersOnline: 3,
      release: '2026.11.10',
      previous: '2026.11.09',
      uptimeSec: 4000,
      lastBackupAt: '2026-11-11T10:15:00.000Z',
      control: { available: true, launch: false, stop: false, stopReason: SERVER_WORDS.apart },
    });
    // The panel's token is the server's own and never reaches the page.
    expect(JSON.stringify(s)).not.toContain(TOKEN);
    expect(calls.every((c) => c.token === TOKEN)).toBe(true);
  });

  it('apart from the game (the front process), Launch and Stop are offered', async () => {
    const s = (await (await get(front, '/api/site/server', cookies.owner)).json()) as {
      control: Record<string, unknown>;
    };
    expect(s.control).toMatchObject({
      available: true,
      launch: true,
      stop: true,
      stopReason: null,
    });
  });

  it('without the server app, says so and runs nothing', async () => {
    const s = (await (await get(bare, '/api/site/server', cookies.owner)).json()) as {
      control: Record<string, unknown>;
    };
    expect(s.control).toMatchObject({ available: false, reason: SERVER_WORDS.noApp });
    for (const path of ['/log', '/backups', '/releases']) {
      expect((await get(bare, `/api/site/server${path}`, cookies.owner)).status).toBe(409);
    }
    const r = await command(bare, cookies.owner, 'install.restart');
    expect(r.status).toBe(409);
    expect(((await r.json()) as { code: string }).code).toBe('no-panel');
  });

  it('the log, the newest lines after the one the page has, with their level', async () => {
    const all = (await (await get(one, '/api/site/server/log', cookies.owner)).json()) as {
      id: number;
      level: string;
    }[];
    expect(all.map((l) => [l.id, l.level])).toEqual([
      [7, 'info'],
      [8, 'error'],
    ]);
    const newer = (await (
      await get(one, '/api/site/server/log?after=7', cookies.owner)
    ).json()) as {
      id: number;
    }[];
    expect(newer.map((l) => l.id)).toEqual([8]);
  });

  it('the backups and the releases, the newer one marked', async () => {
    const backups = (await (await get(one, '/api/site/server/backups', cookies.owner)).json()) as {
      id: string;
      kind: string;
      sizeMb: number;
    }[];
    expect(backups).toEqual([
      expect.objectContaining({ id: 'backup-a.dump', kind: 'Automatic', sizeMb: 3 }),
      expect.objectContaining({ id: 'before-update.dump', kind: 'Before an update', sizeMb: 1 }),
    ]);
    const releases = (await (
      await get(one, '/api/site/server/releases', cookies.owner)
    ).json()) as { releases: { version: string; relation: string }[] };
    expect(releases.releases.map((r) => [r.version, r.relation])).toEqual([
      ['2026.11.11', 'newer'],
      ['2026.11.10', 'running'],
      ['2026.11.09', 'older'],
    ]);
  });
});

describe('the owner runs the server', () => {
  it('refuses a request from another site, and an unknown command', async () => {
    const other = await command(
      one,
      cookies.owner,
      'install.restart',
      {},
      {
        origin: 'https://evil.example',
      },
    );
    expect(other.status).toBe(403);
    expect(((await other.json()) as { code: string }).code).toBe('csrf');
    expect((await command(one, cookies.owner, 'rm -rf')).status).toBe(400);
    expect(asked('POST', '/api/restart')).toHaveLength(0);
  });

  it('restarts, backs up and tells the players', async () => {
    expect((await command(one, cookies.owner, 'install.restart')).status).toBe(202);
    expect(asked('POST', '/api/restart')).toHaveLength(1);
    expect((await command(one, cookies.owner, 'backup.now')).status).toBe(202);
    expect(asked('POST', '/api/backups')).toHaveLength(1);
    expect((await command(one, cookies.owner, 'game.announce', { message: '  ' })).status).toBe(
      400,
    );
    expect(
      (await command(one, cookies.owner, 'game.announce', { message: 'Back in 5 minutes' })).status,
    ).toBe(202);
    expect(JSON.parse(asked('POST', '/api/announce').at(-1)!.body)).toEqual({
      text: 'Back in 5 minutes',
    });
  });

  it('Launch and Stop only apart from the game; Stop needs a confirmation', async () => {
    const inOne = await command(one, cookies.owner, 'install.stop', { confirm: true });
    expect(inOne.status).toBe(409);
    expect(asked('POST', '/api/game/stop')).toHaveLength(0);
    expect((await command(front, cookies.owner, 'install.stop')).status).toBe(400);
    expect((await command(front, cookies.owner, 'install.stop', { confirm: true })).status).toBe(
      202,
    );
    expect(asked('POST', '/api/game/stop')).toHaveLength(1);
    // Running already: Launch is refused; stopped, it starts.
    expect((await command(front, cookies.owner, 'install.start')).status).toBe(409);
    gameStatus = 'stopped';
    try {
      expect((await command(front, cookies.owner, 'install.start')).status).toBe(202);
      expect(asked('POST', '/api/game/launch')).toHaveLength(1);
      // Stopped: Restart says to use Launch.
      expect((await command(front, cookies.owner, 'install.restart')).status).toBe(409);
    } finally {
      gameStatus = 'running';
    }
  });

  it('updates to a newer release only', async () => {
    expect(
      (await command(one, cookies.owner, 'install.update', { release: '2026.11.10' })).status,
    ).toBe(409);
    expect(
      (await command(one, cookies.owner, 'install.update', { release: '2026.11.09' })).status,
    ).toBe(409);
    expect(asked('POST', '/api/update')).toHaveLength(0);
    expect(
      (await command(one, cookies.owner, 'install.update', { release: '2026.11.11' })).status,
    ).toBe(202);
    expect(JSON.parse(asked('POST', '/api/update')[0]!.body)).toEqual({
      tag: 'server-2026.11.11',
    });
  });

  it('checks for releases again when the app forgot them in a restart, then updates (owner, 15 November)', async () => {
    forgotten = true;
    const checks = asked('POST', '/api/versions/check').length;
    const updates = asked('POST', '/api/update').length;
    expect(
      (await command(one, cookies.owner, 'install.update', { release: '2026.11.11' })).status,
    ).toBe(202);
    expect(asked('POST', '/api/versions/check').length).toBe(checks + 1);
    expect(asked('POST', '/api/update').length).toBe(updates + 1);
  });

  it('restores and goes back only with a fresh two-step code, each code once', async () => {
    const restore = { backup: 'backup-a.dump' };
    const none = await command(one, cookies.owner, 'backup.restore', restore);
    expect(none.status).toBe(401);
    expect(((await none.json()) as { code: string }).code).toBe('two-step');
    expect(
      (await command(one, cookies.owner, 'backup.restore', restore, { code: '000000' })).status,
    ).toBe(401);
    expect(asked('POST', '/api/restore')).toHaveLength(0);
    const code = ownerCode();
    expect((await command(one, cookies.owner, 'backup.restore', restore, { code })).status).toBe(
      202,
    );
    expect(JSON.parse(asked('POST', '/api/restore')[0]!.body)).toEqual({ name: 'backup-a.dump' });
    // The same code again is refused.
    const again = await command(one, cookies.owner, 'install.rollback', {}, { code });
    expect(again.status).toBe(401);
    expect(asked('POST', '/api/go-back')).toHaveLength(0);
    // Only the version before this one.
    const other = ownerCode(-30_000) === code ? ownerCode(30_000) : ownerCode(-30_000);
    expect(
      (
        await command(
          one,
          cookies.owner,
          'install.rollback',
          { release: '2026.11.01' },
          { code: other },
        )
      ).status,
    ).toBe(409);
    expect(asked('POST', '/api/go-back')).toHaveLength(0);
  });

  it('an owner without two-step is told to turn it on', async () => {
    const plain = await signUp(one, 'owner2@example.com');
    await one.server.executeCommand('accounts.role', {
      email: 'owner2@example.com',
      role: 'admin',
    });
    const r = await command(one, plain, 'backup.restore', { backup: 'x' }, { code: '123456' });
    expect(r.status).toBe(403);
    expect(((await r.json()) as { code: string }).code).toBe('two-step-setup');
  });

  it('writes every command, done or refused, in the audit log with the account', async () => {
    const rows = await audit();
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.every((r) => /^account:\d+$/.test(r.actor))).toBe(true);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: 'install.restart',
          data: { outcome: 'refused', why: 'csrf' },
        }),
        expect.objectContaining({ target: 'install.restart', data: { outcome: 'accepted' } }),
        expect.objectContaining({
          target: 'backup.restore',
          data: { outcome: 'refused', why: 'wrong-code' },
        }),
        expect.objectContaining({
          target: 'install.update',
          data: { outcome: 'accepted', release: 'server-2026.11.11' },
        }),
      ]),
    );
  });
});

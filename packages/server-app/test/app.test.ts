import { spawn, type ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FatalWait,
  freePort,
  pollUntil,
  requireBuilt,
  startBudgetMs,
  testLimit,
  waitForHealth,
} from './support/live-app.js';

/**
 * SLOW (about 35 s when it passes): the real app, as the launcher runs it, on this platform and in a
 * temp folder: its own Postgres, the game server, the control panel's calls, a backup, a
 * restore, an announcement and a clean shutdown. It starts nothing outside the temp folder
 * and two free ports; it never touches the test database. It needs the built game client and
 * editor and fails in seconds, naming the command, when they are missing; every wait is on the
 * game's own answers and ends within 30 s with the last lines of the app's log (T1).
 */

const root = resolve(import.meta.dirname, '../../..');
let home: string;
let app: ChildProcess;
let output = '';
let panel = '';
let token = '';
let gamePort = 0;

async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${panel}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-panel-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json()) as T;
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const until = <T>(what: string, fn: () => Promise<T | undefined | false>, ms?: number) =>
  pollUntil(what, fn, { log: () => output, child: app, timeoutMs: ms });

const status = () =>
  api<{
    status: string;
    database: string;
    busy: string | null;
    error: string | null;
    players: number | null;
  }>('/api/status');
const waitStatus = (want: string, ms?: number) =>
  until(
    `status ${want}`,
    async () => {
      const s = await status();
      if (s.error)
        throw new FatalWait(`the app reports an error: ${s.error}\n${output.slice(-3000)}`);
      return s.status === want && !s.busy && s;
    },
    ms,
  );

/** A connection to the app's own database, read from the files it keeps. */
async function database(): Promise<pg.Client> {
  const data = join(home, 'data');
  const { databasePassword } = JSON.parse(await readFile(join(data, 'app.json'), 'utf8'));
  const port = Number(
    (await readFile(join(data, 'postgres', 'postmaster.pid'), 'utf8')).split('\n')[3],
  );
  const client = new pg.Client({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password: databasePassword,
    database: 'mmorpg',
  });
  await client.connect();
  return client;
}

beforeAll(async () => {
  requireBuilt(root);
  home = await mkdtemp(join(tmpdir(), 'server-app-'));
  // Postgres cannot run as root; on a root-only Linux box it runs as `postgres`, which must be
  // able to walk down to the data folder.
  await chmod(home, 0o755);
  gamePort = await freePort();
  await mkdir(join(home, 'data'), { recursive: true });
  // Everything else about app.json is made by the app; only the port is chosen here.
  await writeFile(join(home, 'data', 'app.json'), JSON.stringify({ gamePort }));
  app = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      'packages/server-app/src/main.ts',
      '--home',
      home,
      '--no-open',
      '--panel-port',
      '0',
    ],
    {
      cwd: root,
      env: { ...process.env, MMORPG_PANEL_PORT: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  for (const s of [app.stdout!, app.stderr!]) s.on('data', (d: Buffer) => (output += d.toString()));
  const port = await until('the panel', async () => /PANEL_READY (\d+)/.exec(output)?.[1]);
  panel = `http://127.0.0.1:${port}`;
  // The page carries the token for its own calls, as the browser gets it.
  const page = await (await fetch(`${panel}/`)).text();
  token = /const TOKEN = '([a-f0-9]+)'/.exec(page)![1]!;
}, testLimit(30_000));

afterAll(async () => {
  if (app && app.exitCode === null) {
    app.kill('SIGTERM');
    const gone = new Promise((r) => app.once('exit', r));
    await Promise.race([gone, new Promise((r) => setTimeout(r, 15_000))]);
    if (app.exitCode === null) app.kill('SIGKILL');
  }
  await rm(home, { recursive: true, force: true });
}, 60_000);

describe('the server app (slow)', () => {
  it('guards the control panel', async () => {
    expect((await fetch(`${panel}/api/status`)).status).toBe(403);
    expect(
      (await fetch(`${panel}/api/status`, { headers: { 'x-panel-token': 'wrong' } })).status,
    ).toBe(403);
    // fetch will not send a Host of its own choosing; a raw request does.
    const rebound = await new Promise<number>((done, fail) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: new URL(panel).port,
          path: '/',
          headers: { host: 'evil.example' },
        },
        (res) => {
          res.resume();
          done(res.statusCode ?? 0);
        },
      );
      req.on('error', fail);
      req.end();
    });
    expect(rebound).toBe(403);
    const crossSite = await fetch(`${panel}/api/status`, {
      headers: { 'x-panel-token': token, origin: 'https://evil.example' },
    });
    expect(crossSite.status).toBe(403);
    expect((await status()).status).toBe('stopped');
  });

  it(
    'launches Postgres and the game, backs up, restores, announces and shuts down',
    async () => {
      await api('/api/launch', {});
      // The game's own health answer first (30 s, with the app's log in the failure), then the
      // app's status.
      await waitForHealth(`http://127.0.0.1:${gamePort}`, { log: () => output, child: app });
      await waitStatus('running');
      const health = await (await fetch(`http://127.0.0.1:${gamePort}/healthz`)).json();
      expect(health).toMatchObject({ status: 'ok', db: 'ok', role: 'live' });
      expect((await status()).database).toBe('running');
      // The built apps are served when they are built (pnpm --filter @mmorpg/client-web build).
      expect((await fetch(`http://127.0.0.1:${gamePort}/`)).status).toBeLessThan(500);

      // The data is in the app's folder, and the secrets key was made once.
      expect((await readdir(join(home, 'data', 'postgres'))).includes('PG_VERSION')).toBe(true);
      expect(
        JSON.parse(await readFile(join(home, 'data', 'app.json'), 'utf8')).secretsKey,
      ).toBeTruthy();

      // A marker row, a backup, then a change after the backup.
      const db = await database();
      await db.query(`CREATE TABLE app_test_marker (id serial PRIMARY KEY, note text)`);
      await db.query(`INSERT INTO app_test_marker (note) VALUES ('before')`);
      const tablesBefore = (
        await db.query(`SELECT count(*)::int n FROM pg_tables WHERE schemaname = 'public'`)
      ).rows[0].n;
      const backup = await api<{ name: string; size: number }>('/api/backups', {});
      expect(backup.name).toMatch(/^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.dump$/);
      expect(backup.size).toBeGreaterThan(1000);
      expect(
        (await api<{ backups: { name: string }[] }>('/api/backups')).backups.map((b) => b.name),
      ).toContain(backup.name);
      await db.query(`INSERT INTO app_test_marker (note) VALUES ('after')`);
      await db.query(`CREATE TABLE app_test_later (x int)`);
      await db.end();

      // The announcement goes through the local door; the door is shut to everyone else.
      await api('/api/announce', { text: 'Restart in five minutes' });
      expect(output).toContain('Announcement sent: Restart in five minutes');
      const door = await fetch(`http://127.0.0.1:${gamePort}/local-admin/announce`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer guess' },
        body: JSON.stringify({ text: 'hi' }),
      });
      expect(door.status).toBe(404);
      await expect(api('/api/announce', { text: '   ' })).rejects.toThrow(/Type a message/);

      // Keys and tokens (H2c): a sign-in key of the game is set from the panel through the
      // door, shows as set (the editor's Settings reads the same store), and is never shown.
      const planted = 'planted-e2e-client-secret-5b8e2c';
      type KeyList = {
        keys: { id: string; name: string; set: boolean }[];
        gameNote: string | null;
      };
      const google = (list: KeyList) => list.keys.find((k) => k.name.startsWith('Google sign-in'))!;
      const before = await api<KeyList>('/api/keys');
      expect(before.gameNote).toBeNull();
      expect(google(before).set).toBe(false);
      const page = await (await fetch(`${panel}/`)).text();
      expect(page).toContain('Keys and tokens');
      const afterSet = await api<KeyList>('/api/keys/set', {
        id: google(before).id,
        value: planted,
      });
      expect(google(afterSet).set).toBe(true);
      expect(
        (await api<KeyList>('/api/keys')).keys.find((k) => k.id === google(before).id)!.set,
      ).toBe(true);
      // The game keeps it encrypted: the app's folder and the log never hold it.
      expect(JSON.stringify(afterSet)).not.toContain(planted);
      expect(await (await fetch(`${panel}/`)).text()).not.toContain(planted);
      expect(await readFile(join(home, 'data', 'app.json'), 'utf8')).not.toContain(planted);
      expect(output).not.toContain(planted);
      const gameDb = await database();
      const stored = await gameDb.query(
        `SELECT module_id, encode(ciphertext, 'escape') AS c FROM core_secrets`,
      );
      expect(stored.rows).toHaveLength(1);
      expect(stored.rows[0].c).not.toContain(planted);
      await gameDb.end();
      const afterClear = await api<KeyList>('/api/keys/clear', { id: google(before).id });
      expect(google(afterClear).set).toBe(false);

      // The sign-in cards: the plain settings and the redirect address come from the game's own
      // settings (the editor's Settings shows the same).
      type Cards = {
        available: boolean;
        publicUrl: string;
        providers: { id: string; enabled: boolean; clientId: string; redirectUri: string }[];
      };
      const cards = await api<Cards>('/api/sign-in');
      expect(cards.available).toBe(true);
      expect(cards.providers.map((p) => p.id)).toEqual([
        'google',
        'discord',
        'apple',
        'twitch',
        'facebook',
        'other',
      ]);
      await expect(
        api('/api/sign-in/settings', { provider: 'google', enabled: true }),
      ).rejects.toThrow(/Needed to turn it on/);
      const base = 'https://play.example.com';
      await api('/api/sign-in/settings', { publicUrl: base });
      const on = await api<Cards>('/api/sign-in/settings', {
        provider: 'google',
        clientId: 'e2e-client.apps.example',
        enabled: true,
      });
      expect(on.providers[0]).toMatchObject({
        enabled: true,
        clientId: 'e2e-client.apps.example',
        redirectUri: `${base}/api/accounts/oauth/google/callback`,
      });
      await api('/api/sign-in/settings', { provider: 'google', enabled: false });

      // Restore: the game stops, the current state is saved, the database goes back, the game starts.
      await api('/api/restore', { name: backup.name });
      await until(
        'the restore to begin',
        async () => (await status()).busy || (await status()).status !== 'running',
      );
      await waitStatus('running', Math.max(60_000, 2 * startBudgetMs()));
      const after = await database();
      expect(
        (await after.query(`SELECT note FROM app_test_marker ORDER BY id`)).rows.map((r) => r.note),
      ).toEqual(['before']);
      expect((await after.query(`SELECT to_regclass('app_test_later') r`)).rows[0].r).toBeNull();
      expect(
        (await after.query(`SELECT count(*)::int n FROM pg_tables WHERE schemaname = 'public'`))
          .rows[0].n,
      ).toBe(tablesBefore);
      await after.end();
      const names = (await api<{ backups: { name: string; pinned: boolean }[] }>('/api/backups'))
        .backups;
      expect(names.some((b) => b.pinned)).toBe(true);
      expect(await (await fetch(`http://127.0.0.1:${gamePort}/healthz`)).json()).toMatchObject({
        status: 'ok',
      });

      // Shutdown stops the game, then Postgres.
      await api('/api/shutdown', {});
      await waitStatus('stopped');
      await until('the database to stop', async () => (await status()).database === 'stopped');
      await expect(fetch(`http://127.0.0.1:${gamePort}/healthz`)).rejects.toThrow();
      await expect(readFile(join(home, 'data', 'postgres', 'postmaster.pid'))).rejects.toThrow();
      expect(output).toContain('Everything is stopped.');
    },
    testLimit(90_000, 2),
  );

  it('closes the whole app from the panel', async () => {
    const exited = new Promise<number | null>((r) => app.once('exit', r));
    await api('/api/quit', {});
    expect(
      await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 60_000))]),
    ).toBe(0);
  }, 75_000);
});

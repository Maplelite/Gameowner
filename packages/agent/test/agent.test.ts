import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  Agent,
  LinuxUsers,
  canSwitchUsers,
  checkGameReachable,
  checkInstallId,
  databaseEnv,
  userName,
} from '../src/index.js';

/**
 * H5a: many installs under one agent. They use the real embedded Postgres (slow: a minute or
 * two for the file) and a stand-in for the game (support/fake-game.mjs) that tells what it was
 * given and what it may read. The real game is started by the server app's own tests.
 */

const IDS = ['kta', 'ktb'] as [string, string];
let fixture: string;
let agentHome: string;
let agent: Agent | undefined;

beforeAll(async () => {
  fixture = await mkdtemp(join(tmpdir(), 'agent-test-'));
  // Games may run as other accounts: they must be able to enter and read the fixtures.
  await chmod(fixture, 0o755);
  await mkdir(join(fixture, 'app'));
  await chmod(join(fixture, 'app'), 0o755);
  const game = join(fixture, 'fake-game.mjs');
  await writeFile(game, await readFile(join(import.meta.dirname, 'support/fake-game.mjs')));
  await chmod(game, 0o644);
  // The agent starts `node --import tsx <main.ts>`; this program ignores that and runs the stand-in.
  const node = join(fixture, 'fake-node.sh');
  await writeFile(node, `#!/bin/sh\nexec "${process.execPath}" "${game}"\n`);
  await chmod(node, 0o755);
});

afterEach(async () => {
  await agent?.quit().catch(() => undefined);
  agent = undefined;
  if (agentHome) await rm(agentHome, { recursive: true, force: true });
});

afterAll(async () => {
  await rm(fixture, { recursive: true, force: true });
  if (canSwitchUsers()) {
    for (const id of IDS) {
      try {
        execFileSync('userdel', [userName(id)], { stdio: 'ignore' });
      } catch {
        // Not made.
      }
    }
  }
});

function newAgent(users: 'auto' | 'off' = 'off') {
  agentHome = join(fixture, `agent-${Math.random().toString(36).slice(2)}`);
  agent = new Agent({
    appDir: join(fixture, 'app'),
    home: agentHome,
    users,
    install: {
      node: join(fixture, 'fake-node.sh'),
      startTimeoutMs: 60_000,
      stopGraceMs: 10_000,
      autoRestart: false,
      backupEveryMs: 3_600_000,
    },
  });
  return agent;
}

const get = async (port: number, path: string) =>
  (await (await fetch(`http://127.0.0.1:${port}${path}`)).json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
// The public port is the hub's now; the game itself listens on a port of its own on this computer.
const gamePortOf = async (i: { info(): Promise<{ gamePort: number | null }> }) =>
  (await i.info()).gamePort as number;
const read = (port: number, path: string, dir = false) =>
  get(port, `/read?path=${encodeURIComponent(path)}${dir ? '&dir=1' : ''}`);

async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql)).rows;
  } finally {
    await client.end();
  }
}

describe('install ids', () => {
  it('accepts short lower case ids and refuses anything that could reach outside the folder or the account list', () => {
    expect(userName('abc-1')).toBe('kc-abc-1');
    for (const bad of ['', 'A', '../x', 'a/b', 'a b', '-a', 'a'.repeat(25), 'a_b', 'x;id']) {
      expect(() => checkInstallId(bad), bad).toThrow(/not a good install id/);
    }
  });
});

describe('two installs under one agent (slow)', () => {
  it('run side by side with their own folders, databases and ports', async () => {
    const a = newAgent();
    expect(await a.start()).toBeNull();
    const [one, two] = [await a.create(IDS[0]), await a.create(IDS[1])];
    expect(one.gamePort).not.toBe(two.gamePort);

    await Promise.all([one.launch(), two.launch()]);
    expect(one.currentStatus).toBe('running');
    expect(two.currentStatus).toBe('running');

    // Each game answers on its own port and was given its own database.
    const [ra, rb] = await Promise.all([
      get(one.gamePort, '/report'),
      get(two.gamePort, '/report'),
    ]);
    expect(ra.env.PORT).toBe(String(one.gamePort));
    expect(rb.env.PORT).toBe(String(two.gamePort));
    expect(ra.env.DATABASE_URL).toBe(one.databaseUrl);
    expect(rb.env.DATABASE_URL).toBe(two.databaseUrl);
    expect(ra.env.SECRETS_KEY).not.toBe(rb.env.SECRETS_KEY);
    expect(new URL(one.databaseUrl).port).not.toBe(new URL(two.databaseUrl).port);

    // The databases are two: a table made in one is not in the other.
    await query(one.databaseUrl, 'CREATE TABLE only_in_one (a int)');
    expect(await query(one.databaseUrl, `SELECT to_regclass('only_in_one') AS t`)).toEqual([
      { t: 'only_in_one' },
    ]);
    expect(await query(two.databaseUrl, `SELECT to_regclass('only_in_one') AS t`)).toEqual([
      { t: null },
    ]);

    // Each has a folder and settings of its own, and the agent remembers both.
    for (const id of IDS) {
      expect((await stat(join(agentHome, 'installs', id, 'data', 'app.json'))).isFile()).toBe(true);
    }
    const file = JSON.parse(await readFile(join(agentHome, 'agent.json'), 'utf8'));
    expect(file.installs.map((i: { id: string }) => i.id)).toEqual(IDS);

    // Stopping one leaves the other running.
    await one.shutdown();
    expect(one.currentStatus).toBe('stopped');
    expect((await get(two.gamePort, '/healthz')).status).toBe('ok');
    await expect(fetch(`http://127.0.0.1:${one.gamePort}/healthz`)).rejects.toThrow();
  }, 240_000);

  it('opens the same installs again from agent.json, and only one agent may hold a folder', async () => {
    const a = newAgent();
    await a.start();
    await a.create(IDS[0]);
    // The lock names a process that is running (this one's parent): a second agent is refused.
    await a.quit();
    await writeFile(join(agentHome, 'app.lock'), String(process.ppid));
    const second = new Agent({ appDir: join(fixture, 'app'), home: agentHome, users: 'off' });
    expect(await second.start()).toEqual({ heldBy: process.ppid });
    await rm(join(agentHome, 'app.lock'));

    const again = new Agent({ appDir: join(fixture, 'app'), home: agentHome, users: 'off' });
    expect(await again.start()).toBeNull();
    expect(again.list().map((i) => i.id)).toEqual([IDS[0]]);
    await again.quit();
    agent = undefined;
  }, 120_000);

  it('gives each install its own Keys service: a token set on one is not set on the other', async () => {
    const a = newAgent();
    await a.start();
    const one = await a.create(IDS[0]);
    const two = await a.create(IDS[1]);
    const token = 'ghp_planted_test_token_for_install_one';
    await one.keys.set('app:releaseToken', token);
    const set = async (i: typeof one) =>
      (await i.keys.list()).keys.find((k) => k.id === 'app:releaseToken')?.set;
    expect(await set(one)).toBe(true);
    expect(await set(two)).toBe(false);
    // The token is in the first install's settings file only.
    const file = (id: string) => join(agentHome, 'installs', id, 'data', 'app.json');
    expect(await readFile(file(IDS[0]), 'utf8')).toContain(token);
    expect(await readFile(file(IDS[1]), 'utf8')).not.toContain(token);
  }, 120_000);

  it('refuses a game port that another install has, in Settings and at start', async () => {
    const a = newAgent();
    await a.start();
    const one = await a.create(IDS[0]);
    const two = await a.create(IDS[1]);
    const form = (port: number) => ({
      staffEmail: '',
      gamePort: port,
      publicUrl: '',
      tunnel: false,
    });
    await expect(two.saveSettings(form(one.gamePort))).rejects.toThrow(
      new RegExp(`Port ${one.gamePort} is used by the install "${IDS[0]}"`),
    );
    expect(two.gamePort).not.toBe(one.gamePort);
    // A free port is fine.
    await two.saveSettings(form(one.gamePort + 50));
    expect(two.gamePort).toBe(one.gamePort + 50);
    // The same id twice is refused too.
    await expect(a.create(IDS[0])).rejects.toThrow(/already an install/);
  }, 120_000);

  it('refuses at start a game port that another install has (settings edited by hand)', async () => {
    const a = newAgent();
    await a.start();
    const one = await a.create(IDS[0]);
    await a.create(IDS[1]);
    await a.quit();
    // The second install's settings now say the first one's port.
    const file = join(agentHome, 'installs', IDS[1], 'data', 'app.json');
    const settings = JSON.parse(await readFile(file, 'utf8'));
    settings.gamePort = one.gamePort;
    await writeFile(file, JSON.stringify(settings), { mode: 0o600 });

    const again = new Agent({
      appDir: join(fixture, 'app'),
      home: agentHome,
      users: 'off',
      install: {
        node: join(fixture, 'fake-node.sh'),
        startTimeoutMs: 60_000,
        stopGraceMs: 10_000,
        autoRestart: false,
        backupEveryMs: 3_600_000,
      },
    });
    agent = again;
    await again.start();
    const second = again.get(IDS[1])!;
    await expect(second.launch()).rejects.toThrow(
      new RegExp(`Port ${one.gamePort} is used by the install "${IDS[0]}"`),
    );
    expect(second.currentStatus).toBe('stopped');
  }, 180_000);

  it('makes an install with a world, limits and settings, and keeps them across a restart of the agent (K2)', async () => {
    const a = newAgent();
    await a.start();
    const made = await a.create(IDS[0], {
      world: 'demo',
      limits: { memoryMb: 512, cpu: 0.5 },
      settings: { publicUrl: 'https://moss.example.com', website: true },
    });
    const info = await made.info();
    expect(info.limits).toMatchObject({ memoryMb: 512, cpu: 0.5 });
    expect(['systemd', 'node']).toContain(info.limits.mode);
    expect(info.settings).toMatchObject({ publicUrl: 'https://moss.example.com', website: true });
    await a.setLimits(IDS[0], { memoryMb: 1024, cpu: 1 });
    expect(
      JSON.parse(await readFile(join(agentHome, 'agent.json'), 'utf8')).installs[0],
    ).toMatchObject({
      id: IDS[0],
      world: 'demo',
      limits: { memoryMb: 1024, cpu: 1 },
    });
    await a.quit();
    const again = new Agent({ appDir: join(fixture, 'app'), home: agentHome, users: 'off' });
    expect(await again.start()).toBeNull();
    expect((await again.get(IDS[0])!.info()).limits).toMatchObject({ memoryMb: 1024, cpu: 1 });
    await again.quit();
    agent = undefined;
  }, 120_000);

  it('removes an install for good: stopped, forgotten in agent.json, its folder deleted, its port free (K2)', async () => {
    const a = newAgent();
    await a.start();
    const made = await a.create(IDS[0]);
    const port = made.gamePort;
    const folder = join(agentHome, 'installs', IDS[0]);
    expect(existsSync(folder)).toBe(true);
    await expect(a.remove('nope')).rejects.toThrow(/no install/);
    await a.remove(IDS[0]);
    expect(a.get(IDS[0])).toBeUndefined();
    expect(existsSync(folder)).toBe(false);
    expect(JSON.parse(await readFile(join(agentHome, 'agent.json'), 'utf8')).installs).toEqual([]);
    // The same id and the same port can be used again.
    const again = await a.create(IDS[0]);
    expect(again.gamePort).toBe(port);
    await a.quit();
    agent = undefined;
    await rm(join(agentHome), { recursive: true, force: true });
  }, 240_000);

  it('gives two creates at once two installs with two ports, and refuses the same id twice', async () => {
    const a = newAgent();
    await a.start();
    const [one, two] = await Promise.all([a.create(IDS[0]), a.create(IDS[1])]);
    expect(one.gamePort).not.toBe(two.gamePort);
    const results = await Promise.allSettled([a.create('ktc'), a.create('ktc')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      a
        .list()
        .map((i) => i.id)
        .sort(),
    ).toEqual([IDS[0], IDS[1], 'ktc'].sort());
    await a.quit();
    agent = undefined;
    await rm(join(agentHome), { recursive: true, force: true });
  }, 240_000);

  it('sends a game key or sign-in save of one install through that install’s door only', async () => {
    const a = newAgent();
    await a.start();
    const one = await a.create(IDS[0]);
    const two = await a.create(IDS[1]);
    await Promise.all([one.launch(), two.launch()]);
    const calls = async (i: typeof one) =>
      (await get(await gamePortOf(i), '/door-calls')).calls as string[];
    const [before1, before2] = [await calls(one), await calls(two)];
    await one.keys.list();
    const [ra, rb] = await Promise.all([
      get(await gamePortOf(one), '/report'),
      get(await gamePortOf(two), '/report'),
    ]);
    expect(ra.env.ADMIN_TOKEN).not.toBe(rb.env.ADMIN_TOKEN);
    const after1 = await calls(one);
    expect(after1.length).toBeGreaterThan(before1.length);
    expect(new Set(after1)).toEqual(new Set([`Bearer ${ra.env.ADMIN_TOKEN}`]));
    expect(await calls(two)).toEqual(before2);
    await two.keys.list();
    const after2 = await calls(two);
    expect(after2.length).toBeGreaterThan(before2.length);
    expect(new Set(after2)).toEqual(new Set([`Bearer ${rb.env.ADMIN_TOKEN}`]));
    expect(await calls(one)).toEqual(after1);
  }, 240_000);
});

describe('what a game sees', () => {
  it('is nothing of the agent’s own environment', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      KC_AGENT_KEY: 'agent-private-key',
      HUB_TOKEN: 'hub-token',
      DATABASE_URL: 'postgres://agent-own/db',
      SECRETS_KEY: 'agent-secrets-key',
      GITHUB_TOKEN: 'ghp_agent',
      RELEASE_REPO: 'agent/repo',
      STAFF_EMAIL: 'agent@example.com',
      TWO_STEP: 'on',
    });
    try {
      const a = newAgent();
      await a.start();
      const one = await a.create(IDS[0]);
      await one.launch();
      const { env } = await get(await gamePortOf(one), '/report');
      expect(env.KC_AGENT_KEY).toBeUndefined();
      expect(env.NODE_OPTIONS).toBeUndefined();
      // The hub and the game share a token the install makes at each start (W0s2); never the agent's.
      expect(env.HUB_TOKEN).toMatch(/^[0-9a-f]{48}$/);
      expect(env.HUB_TOKEN).not.toBe('hub-token');
      expect(env.GITHUB_TOKEN).toBeUndefined();
      expect(env.RELEASE_REPO).toBe('maplelite/kichicreator-releases');
      expect(env.STAFF_EMAIL).toBeUndefined();
      // What the install's own settings say wins over the agent's.
      expect(env.DATABASE_URL).toBe(one.databaseUrl);
      expect(env.SECRETS_KEY).not.toBe('agent-secrets-key');
      // The owner's documented switch and what a program needs to run are allowed.
      expect(env.TWO_STEP).toBe('on');
      expect(env.PATH).toBe(saved.PATH);
      // NODE_CHANNEL_FD is Node's own; PWD, OLDPWD, SHLVL and _ come from the stand-in's shell script.
      // The temp folder names pass through only when the machine sets them.
      const names = Object.keys(env).filter(
        (n) => !/^(NODE_|PWD$|OLDPWD$|SHLVL$|_$|TEMP$|TMP$)/.test(n),
      );
      expect(names.sort()).toEqual(
        [
          'ADMIN_TOKEN',
          'CLIENT_DIR',
          'DATABASE_URL',
          'DEMO_WORLD',
          'EDITOR_DIR',
          'GAME_WORLD',
          // The game now runs apart from the hub (W0s2): on this computer only, behind the hub.
          'HOST',
          'HUB_TOKEN',
          'PATH',
          'PORT',
          'PUBLIC_URL',
          'RELEASE_REPO',
          'SECOND_PASSWORD',
          'SECRETS_KEY',
          'SEED_EMPTY',
          'SERVER_MODE',
          'SERVER_ROLE',
          'TRUST_PROXY',
          'TWO_STEP',
          ...(saved.LANG ? ['LANG'] : []),
          ...(saved.TZ ? ['TZ'] : []),
          ...(saved.TMPDIR ? ['TMPDIR'] : []),
          ...(saved.LC_ALL ? ['LC_ALL'] : []),
          ...(saved.LC_CTYPE ? ['LC_CTYPE'] : []),
        ].sort(),
      );
    } finally {
      for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
      Object.assign(process.env, saved);
    }
  }, 120_000);
});

describe('what the install’s database sees', () => {
  it('is built from the allowed list only', () => {
    const env = databaseEnv({
      PATH: '/bin',
      KC_AGENT_KEY: 'k',
      NODE_OPTIONS: '--require /x',
      LD_PRELOAD: '/x.so',
      GITHUB_TOKEN: 't',
      TWO_STEP: 'on',
      LANG: 'C',
    });
    expect(env).toEqual({ PATH: '/bin', LANG: 'C', LC_MESSAGES: 'C' });
  });

  it('is nothing of the agent’s own environment, and no password file is left in the shared temp folder', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, { KC_AGENT_KEY: 'agent-private-key', NODE_OPTIONS: '' });
    const seen = new Set<string>();
    const watch = setInterval(() => {
      readdir(tmpdir())
        .then((names) =>
          names.filter((n) => n.startsWith('pg-password')).forEach((n) => seen.add(n)),
        )
        .catch(() => undefined);
    }, 10);
    try {
      const a = newAgent();
      await a.start();
      const one = await a.create(IDS[0]);
      await one.launch();
      const dataDir = join(agentHome, 'installs', IDS[0], 'data');
      const pid = Number(
        (await readFile(join(dataDir, 'postgres', 'postmaster.pid'), 'utf8')).split('\n')[0],
      );
      const environ = await readFile(`/proc/${pid}/environ`, 'utf8');
      expect(environ).not.toContain('KC_AGENT_KEY');
      expect(environ).not.toContain('agent-private-key');
      expect(environ).toContain('LC_MESSAGES=C');
      // The password file was made in a folder beside the data, and is gone.
      expect(seen.size).toBe(0);
      expect((await readdir(dataDir)).filter((n) => n.startsWith('.initdb-'))).toEqual([]);
      // No Unix socket (and so no lock file in /tmp) for this port.
      const port = Number(new URL(one.databaseUrl).port);
      expect(existsSync(`/tmp/.s.PGSQL.${port}`)).toBe(false);
      expect(existsSync(`/tmp/.s.PGSQL.${port}.lock`)).toBe(false);
    } finally {
      clearInterval(watch);
      for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
      Object.assign(process.env, saved);
    }
  }, 180_000);

  it.skipIf(process.platform === 'win32')(
    'starts although a lock file for its port is left in /tmp by another account',
    async () => {
      const made: string[] = [];
      for (let port = 5432; port < 5472; port++) {
        const lock = `/tmp/.s.PGSQL.${port}.lock`;
        try {
          await writeFile(lock, '1\n', { flag: 'wx', mode: 0o600 });
          made.push(lock);
        } catch {
          // Someone else's own, or ours from before.
        }
      }
      try {
        const a = newAgent(canSwitchUsers() ? 'auto' : 'off');
        await a.start();
        const one = await a.create(IDS[0]);
        await one.launch();
        expect(one.currentStatus).toBe('running');
        await query(one.databaseUrl, 'SELECT 1');
      } finally {
        for (const lock of made) await rm(lock, { force: true });
      }
    },
    180_000,
  );
});

describe('the game’s account can reach the game', () => {
  const account = { uid: 54321, gid: 54321 };

  it('is checked before the first launch, and the refusal names the folder', async () => {
    const closed = join(fixture, 'closed');
    await mkdir(join(closed, 'app', 'packages', 'core', 'src'), { recursive: true });
    await writeFile(join(closed, 'app', 'packages', 'core', 'src', 'main.ts'), '');
    await chmod(closed, 0o700);
    try {
      await expect(
        checkGameReachable({
          appDir: join(closed, 'app'),
          node: join(fixture, 'fake-node.sh'),
          runAs: account,
        }),
      ).rejects.toThrow(new RegExp(`The folder ${closed} cannot be entered`));
      // The node program in a closed folder is named too.
      await expect(
        checkGameReachable({
          appDir: join(fixture, 'app'),
          node: join(closed, 'node'),
          runAs: account,
        }),
      ).rejects.toThrow(/cannot be entered/);
      // Nothing to check without an account of its own.
      await checkGameReachable({ appDir: join(closed, 'app') });
    } finally {
      await chmod(closed, 0o755);
    }
    await checkGameReachable({
      appDir: join(closed, 'app'),
      node: join(fixture, 'fake-node.sh'),
      runAs: account,
    });
  });
});

describe.skipIf(!canSwitchUsers())('an account per install (Linux, root; slow)', () => {
  it('keeps a game away from the agent’s key and from the other install’s files', async () => {
    const a = newAgent('auto');
    expect(a.isolation.mode).toBe('users');
    await a.start();
    // What the H5b agent will keep here; a stand-in with the same rights.
    const key = join(agentHome, 'agent-key.pem');
    await writeFile(key, 'PRIVATE', { mode: 0o600 });
    const one = await a.create(IDS[0]);
    const two = await a.create(IDS[1]);
    await Promise.all([one.launch(), two.launch()]);

    const homeOne = join(agentHome, 'installs', IDS[0]);
    const homeTwo = join(agentHome, 'installs', IDS[1]);
    const ra = await get(one.gamePort, '/report');
    const rb = await get(two.gamePort, '/report');
    // Not root, and not the same account.
    expect(ra.uid).not.toBe(0);
    expect(rb.uid).not.toBe(0);
    expect(ra.uid).not.toBe(rb.uid);
    expect(ra.uid).toBe((await new LinuxUsers().ensure(IDS[0])).uid);

    // Control: it can read what is its own (its database folder), so a refusal below is the
    // account's doing, not a wrong path.
    expect((await read(one.gamePort, join(homeOne, 'data', 'postgres', 'PG_VERSION'))).ok).toBe(
      true,
    );
    expect((await read(two.gamePort, join(homeTwo, 'data', 'postgres', 'PG_VERSION'))).ok).toBe(
      true,
    );

    // The agent's key and agent.json.
    expect(await read(one.gamePort, key)).toEqual({ ok: false, code: 'EACCES' });
    expect(await read(one.gamePort, join(agentHome, 'agent.json'))).toEqual({
      ok: false,
      code: 'EACCES',
    });
    // The other install: its settings, its database files, its backups.
    expect(await read(one.gamePort, join(homeTwo, 'data', 'app.json'))).toEqual({
      ok: false,
      code: 'EACCES',
    });
    expect(await read(one.gamePort, join(homeTwo, 'data', 'postgres', 'PG_VERSION'))).toEqual({
      ok: false,
      code: 'EACCES',
    });
    expect((await read(one.gamePort, join(homeTwo, 'backups'), true)).ok).toBe(false);
    expect(await read(two.gamePort, join(homeOne, 'data', 'app.json'))).toEqual({
      ok: false,
      code: 'EACCES',
    });
    // Not even its own settings (the secrets key, the database password, the release token).
    expect(await read(one.gamePort, join(homeOne, 'data', 'app.json'))).toEqual({
      ok: false,
      code: 'EACCES',
    });
    expect((await read(one.gamePort, join(homeOne, 'backups'), true)).ok).toBe(false);
    // It cannot even list the folders on the way.
    expect((await read(one.gamePort, join(agentHome, 'installs'), true)).ok).toBe(false);

    // The database of each install runs as that install's account.
    for (const [id, r] of [
      [IDS[0], ra],
      [IDS[1], rb],
    ] as const) {
      expect((await stat(join(agentHome, 'installs', id, 'data', 'postgres'))).uid).toBe(r.uid);
    }
    // And still works (the agent, as root, dumps and restores through it).
    await query(one.databaseUrl, 'SELECT 1');
    await one.shutdown();
  }, 300_000);

  it('would let a game read them if the install ran as the agent’s user (the control for the test above)', async () => {
    const a = newAgent('off');
    await a.start();
    const key = join(agentHome, 'agent-key.pem');
    await writeFile(key, 'PRIVATE', { mode: 0o600 });
    const one = await a.create(IDS[0]);
    await one.launch();
    expect(await read(one.gamePort, key)).toMatchObject({ ok: true, text: 'PRIVATE' });
  }, 120_000);

  it('makes the account once and finds it again', async () => {
    const users = new LinuxUsers();
    const first = await users.ensure(IDS[0]);
    expect(await users.ensure(IDS[0])).toEqual(first);
    expect(first.uid).toBeGreaterThan(0);
  });
});

describe('where the agent cannot run games as other accounts', () => {
  it('says so, and runs them as its own user', async () => {
    const a = newAgent('off');
    expect(a.isolation.mode).toBe('none');
    expect(a.isolation.reason).toBeTruthy();
  });

  it('says so in automatic mode too (the agent is not root)', () => {
    const original = process.getuid;
    process.getuid = () => 1000;
    try {
      const a = new Agent({ appDir: join(fixture, 'app'), users: 'auto' });
      expect(a.isolation.mode).toBe('none');
      expect(a.isolation.reason).toMatch(/not running as root|no account per install/);
    } finally {
      process.getuid = original;
    }
  });
});

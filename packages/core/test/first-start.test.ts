import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configFromEnv } from '../src/config.js';
import {
  grantStaff,
  holdLive,
  LIVE_LOCK,
  LIVE_NAME,
  publicUrlFrom,
  resetOnce,
} from '../src/deploy.js';
import { CoreLogger, type LogRecord } from '../src/logger.js';
import { discoverModules, loadEnabledModules } from '../src/modules/discover.js';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { SIGN_UP, TEST_PASSWORD } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';
import { atlasModule, towns } from './fixtures/atlas.js';

/**
 * A new game's first start (B9.0b): seeds published once, a failed or killed seed undone;
 * RESET_DATABASE with servers still running; the public address; the first staff account.
 */

const ROOT = resolve(import.meta.dirname, '../../..');

/** The seed this module writes, changed by each test. */
const seedRows: { id: number; name: string }[] = [];
let seedFails = false;
let seedRuns = 0;

const atlas = atlasModule(async (ctx) => {
  seedRuns++;
  for (const row of seedRows) {
    if ((await ctx.content.draft(towns, row.id)) === undefined) {
      await ctx.content.saveDraft(towns, row, { author: 'seed' });
    }
  }
  if (seedFails) throw new Error('the seed broke');
});

const servers: TestServer[] = [];
const start = async (config: { seedEmpty?: boolean } = { seedEmpty: true }) => {
  const ts = testServer([atlas], config);
  servers.push(ts);
  await ts.server.start();
  return ts;
};
const versions = () =>
  withClient(
    async (c) => (await c.query('SELECT id FROM core_content_versions WHERE id <> 0')).rows,
  );
const drafts = () =>
  withClient(
    async (c) =>
      (await c.query('SELECT id, name FROM atlas_towns WHERE content_version_id = 0 ORDER BY id'))
        .rows,
  );
const words = () =>
  withClient(async (c) =>
    (await c.query<{ word: string }>('SELECT word FROM core_resets ORDER BY word')).rows.map(
      (r) => r.word,
    ),
  );
const logged = (logs: LogRecord[]) => new CoreLogger('deploy', 'debug', (r) => logs.push(r));

beforeEach(async () => {
  await resetDatabase();
  seedRows.splice(0, seedRows.length, { id: 1, name: 'Oakvale' }, { id: 2, name: 'Ironhold' });
  seedFails = false;
  seedRuns = 0;
});

afterEach(async () => {
  for (const ts of servers.splice(0)) await ts.server.stop();
});

describe('a new game at its first start (seedEmpty)', () => {
  it('publishes the seeds on an empty database, so players have content at once', async () => {
    const ts = await start();
    expect(ts.server.content.activeVersion).toBeGreaterThan(0);
    expect([...ts.server.content.snapshot().all(towns).values()].map((t) => t.name)).toEqual([
      'Oakvale',
      'Ironhold',
    ]);
    expect((await ts.server.content.versions())[0]).toMatchObject({
      author: 'seed',
      note: 'starter content',
    });
    expect(ts.logs.some((l) => l.msg === 'new game seeded')).toBe(true);
  });

  it('never seeds or publishes again once something was published', async () => {
    const first = await start();
    const version = first.server.content.activeVersion;
    // An editor's change waits as a draft; a redeploy must not publish it for them.
    await first.server.content.saveDraft(towns, { id: 1, name: 'Oakvale Keep' }, { author: 'ed' });
    await first.server.stop();
    seedRows.push({ id: 3, name: 'Duskmoor' });
    seedRuns = 0;
    const again = await start();
    expect(seedRuns).toBe(0);
    expect(again.server.content.activeVersion).toBe(version);
    expect(await versions()).toHaveLength(1);
    expect(again.server.content.snapshot().get(towns, 1)?.name).toBe('Oakvale');
    expect(await drafts()).toEqual([
      { id: 1, name: 'Oakvale Keep' },
      { id: 2, name: 'Ironhold' },
    ]);
  });

  it('is off unless asked: a plain start seeds nothing', async () => {
    const ts = await start({});
    expect(seedRuns).toBe(0);
    expect(ts.server.content.activeVersion).toBe(0);
    expect(await versions()).toEqual([]);
  });

  it('seeds once when two servers start on one empty database together', async () => {
    const [a, b] = [
      testServer([atlas], { seedEmpty: true }),
      testServer([atlas], { seedEmpty: true }),
    ];
    servers.push(a, b);
    await Promise.all([a.server.start(), b.server.start()]);
    expect(await versions()).toHaveLength(1);
    expect(seedRuns).toBe(1);
  });

  it('a seed that does not publish stops the start and takes back only its own drafts', async () => {
    // A draft someone saved before (no version yet) is theirs: it stays.
    const pre = testServer([atlas]);
    servers.push(pre);
    await pre.server.prepare();
    await pre.server.content.saveDraft(towns, { id: 9, name: 'Kept' }, { author: 'ed' });
    await pre.server.stop();

    seedRows.push({ id: 3, name: 'broken' });
    const ts = testServer([atlas], { seedEmpty: true });
    servers.push(ts);
    await expect(ts.server.start()).rejects.toThrow(/did not publish: atlas.town 3 a broken town/);
    expect(ts.server.isRunning()).toBe(false);
    expect(await versions()).toEqual([]);
    expect(await drafts()).toEqual([{ id: 9, name: 'Kept' }]);

    // The seed fixed, the next start writes it again from the start and publishes it.
    seedRows.splice(2, 1, { id: 3, name: 'Duskmoor' });
    const fixed = await start();
    expect([...fixed.server.content.snapshot().all(towns).keys()]).toEqual(['1', '2', '3', '9']);
    expect(fixed.logs.some((l) => l.msg.includes('stopped part way'))).toBe(false);
  });

  it('a seed that throws is taken back too', async () => {
    seedFails = true;
    const ts = testServer([atlas], { seedEmpty: true });
    servers.push(ts);
    await expect(ts.server.start()).rejects.toThrow(/the seed broke/);
    expect(await drafts()).toEqual([]);
    expect(await versions()).toEqual([]);
  });

  it(
    'a seed killed part way is taken back at the next start, never published half built',
    { timeout: 60_000 },
    async () => {
      const pre = testServer([atlas]);
      servers.push(pre);
      await pre.server.prepare();
      await pre.server.content.saveDraft(towns, { id: 9, name: 'Kept' }, { author: 'ed' });
      await pre.server.stop();

      // A start whose process is killed after the seed's first draft (fixtures/killed-seed.ts).
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', resolve(import.meta.dirname, 'fixtures/killed-seed.ts')],
        { cwd: ROOT, stdio: 'ignore' },
      );
      const [, signal] = (await once(child, 'exit')) as [number | null, string | null];
      expect(signal).toBe('SIGKILL');
      expect(await drafts()).toEqual([
        { id: 1, name: 'Half-built' },
        { id: 9, name: 'Kept' },
      ]);
      expect(await versions()).toEqual([]);

      // The next start removes what the killed seed wrote, seeds again and publishes it all.
      const ts = await start();
      expect(ts.logs.some((l) => l.msg === 'a seed that stopped part way was taken back')).toBe(
        true,
      );
      expect(
        Object.fromEntries(
          [...ts.server.content.snapshot().all(towns).values()].map((t) => [t.id, t.name]),
        ),
      ).toEqual({ 1: 'Oakvale', 2: 'Ironhold', 9: 'Kept' });
      expect(
        await withClient(async (c) => (await c.query('SELECT 1 FROM core_seeding')).rows),
      ).toEqual([]);
    },
  );

  it('publishes nothing when no module has a seed', async () => {
    const ts = testServer([], { seedEmpty: true });
    servers.push(ts);
    await ts.server.start();
    expect(await ts.server.seedIfEmpty()).toBeUndefined();
    expect(await versions()).toEqual([]);
  });

  it('reads SEED_EMPTY, CLIENT_DIR and EDITOR_DIR from the environment', () => {
    expect(configFromEnv({}).seedEmpty).toBe(false);
    expect(configFromEnv({ SEED_EMPTY: '1' }).seedEmpty).toBe(true);
    expect(configFromEnv({ SEED_EMPTY: 'false' }).seedEmpty).toBe(false);
    expect(() => configFromEnv({ SEED_EMPTY: 'maybe' })).toThrow(/SEED_EMPTY/);
    const dirs = configFromEnv({ CLIENT_DIR: 'a/dist', EDITOR_DIR: '' });
    expect([dirs.clientDir, dirs.editorDir]).toEqual(['a/dist', '']);
  });
});

describe('RESET_DATABASE', () => {
  it('empties the database once for each new word', async () => {
    const ts = await start();
    await ts.server.stop();
    expect(await resetOnce(TEST_DATABASE_URL, 'monday')).toBe(true);
    expect(await versions().catch((e: { code?: string }) => e.code)).toBe('42P01');
    // The word is kept with the wipe, before any start.
    expect(await words()).toEqual(['monday']);

    // The start that follows seeds a new game; its migrations keep the word.
    const after = await start();
    await after.server.content.saveDraft(towns, { id: 5, name: 'Played' }, { author: 'ed' });
    await after.server.stop();
    expect(await words()).toEqual(['monday']);
    // The same word again (every later restart) leaves the game alone.
    expect(await resetOnce(TEST_DATABASE_URL, 'monday')).toBe(false);
    expect(await drafts()).toContainEqual({ id: 5, name: 'Played' });
    // A new word wipes it again.
    expect(await resetOnce(TEST_DATABASE_URL, 'tuesday')).toBe(true);
    expect(await versions().catch((e: { code?: string }) => e.code)).toBe('42P01');
    expect(await words()).toEqual(['tuesday']);
  });

  it('empties a database that never had a reset, even an empty one', async () => {
    // Nothing at all, not even the kernel's tables.
    expect(await resetOnce(TEST_DATABASE_URL, 'first')).toBe(true);
    expect(await words()).toEqual(['first']);
    const ts = await start();
    expect(ts.server.content.activeVersion).toBeGreaterThan(0);
    expect(await words()).toEqual(['first']);
  });

  it('empties once when two starts with the same word come together', async () => {
    const ts = await start();
    await ts.server.stop();
    const results = await Promise.all([
      resetOnce(TEST_DATABASE_URL, 'double'),
      resetOnce(TEST_DATABASE_URL, 'double'),
    ]);
    expect(results.sort()).toEqual([false, true]);
  });

  it('asks the running servers to stop and waits; they save into the old game first', async () => {
    const ts = await start();
    const order: string[] = [];
    const hold = await holdLive(
      TEST_DATABASE_URL,
      () =>
        void (async () => {
          // Asked each second until it stops: once is enough.
          if (order.includes('asked')) return;
          order.push('asked');
          // Its last saves, as a server stopping saves its players: still the old game.
          await ts.server.content.saveDraft(towns, { id: 7, name: 'Last' }, { author: 'ed' });
          order.push(`saved ${(await drafts()).length}`);
          await ts.server.stop();
          await hold.close();
          order.push('stopped');
        })(),
      logged([]),
    );
    expect(await resetOnce(TEST_DATABASE_URL, 'monday')).toBe(true);
    order.push('emptied');
    expect(order).toEqual(['asked', 'saved 3', 'stopped', 'emptied']);
    expect(await versions().catch((e: { code?: string }) => e.code)).toBe('42P01');
  });

  it('a start that waited stops no one once another start used its word', async () => {
    await start();
    let oldAsked = 0;
    const old = await holdLive(TEST_DATABASE_URL, () => oldAsked++, logged([]));
    // This start waits for the old server (a twin start with the same word, a double click).
    const waiting = resetOnce(TEST_DATABASE_URL, 'monday', 15_000);
    await until(() => oldAsked > 0, 5000, 'the old server asked to stop');
    // Meanwhile the other start emptied the database with the word, and its server runs.
    await withClient((c) => c.query("INSERT INTO core_resets (word) VALUES ('monday')"));
    let freshAsked = 0;
    const fresh = await holdLive(TEST_DATABASE_URL, () => freshAsked++, logged([]));
    await old.close();
    try {
      expect(await waiting).toBe(false);
      expect(freshAsked).toBe(0);
      expect(await versions()).toHaveLength(1);
    } finally {
      await fresh.close();
    }
  });

  it('gives up when a server does not stop in time, and leaves the game as it was', async () => {
    await start();
    let asked = 0;
    const hold = await holdLive(TEST_DATABASE_URL, () => asked++, logged([]));
    try {
      await expect(resetOnce(TEST_DATABASE_URL, 'monday', 1500)).rejects.toThrow(
        /did not stop within 1.5 s/,
      );
      expect(asked).toBeGreaterThan(0);
      expect(await versions()).toHaveLength(1);
      expect(await words()).toEqual([]);
    } finally {
      await hold.close();
    }
  });

  it('a server starting during a reset waits for it to finish', async () => {
    const reset = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await reset.connect();
    try {
      await reset.query('SELECT pg_advisory_lock($1)', [LIVE_LOCK]);
      let held = false;
      const pending = holdLive(TEST_DATABASE_URL, () => undefined, logged([])).then((h) => {
        held = true;
        return h;
      });
      await sleep(500);
      expect(held).toBe(false);
      await reset.query('SELECT pg_advisory_unlock($1)', [LIVE_LOCK]);
      await (await pending).close();
      expect(held).toBe(true);
    } finally {
      await reset.end();
    }
  });

  it('a server whose lock connection drops takes it again and still hears a reset', async () => {
    const logs: LogRecord[] = [];
    let asked = 0;
    const hold = await holdLive(TEST_DATABASE_URL, () => asked++, logged(logs));
    try {
      await withClient((c) =>
        c.query(
          'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1 AND datname = current_database()',
          [LIVE_NAME],
        ),
      );
      await until(
        () => logs.some((l) => l.msg === 'the live lock is held again'),
        15_000,
        'the lock taken again',
      );
      expect(logs.some((l) => l.msg === 'the live lock was lost: taking it again')).toBe(true);
      await expect(resetOnce(TEST_DATABASE_URL, 'monday', 1500)).rejects.toThrow(/did not stop/);
      expect(asked).toBeGreaterThan(0);
    } finally {
      await hold.close();
    }
  });
});

describe('the public address', () => {
  it('is PUBLIC_URL, else Railway’s domain over HTTPS; a bad one is refused', () => {
    expect(publicUrlFrom({})).toBeUndefined();
    expect(publicUrlFrom({ RAILWAY_PUBLIC_DOMAIN: 'demo.up.railway.app' })).toBe(
      'https://demo.up.railway.app',
    );
    expect(
      publicUrlFrom({ PUBLIC_URL: 'https://play.example.com/', RAILWAY_PUBLIC_DOMAIN: 'x.app' }),
    ).toBe('https://play.example.com');
    expect(publicUrlFrom({ PUBLIC_URL: '', RAILWAY_PUBLIC_DOMAIN: 'x.app' })).toBe('https://x.app');
    expect(() => publicUrlFrom({ PUBLIC_URL: 'play.example.com' })).toThrow(/PUBLIC_URL/);
    expect(() => publicUrlFrom({ PUBLIC_URL: 'ftp://play.example.com' })).toThrow(/PUBLIC_URL/);
  });
});

describe('STAFF_EMAIL', () => {
  it('gives the admin role to the account as it signs in, and only to it', async () => {
    const sources = await discoverModules([resolve(ROOT, 'modules')]);
    const ts = testServer(await loadEnabledModules(sources, ['accounts']));
    servers.push(ts);
    await ts.server.start();
    const post = async (path: string, body: unknown) =>
      (
        await fetch(ts.server.url(`/api/accounts${path}`), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).status;
    const roles = () =>
      withClient(
        async (c) =>
          (
            await c.query(
              `SELECT a.email, r.role FROM accounts_roles r
               JOIN accounts_accounts a ON a.id = r.account_id ORDER BY 1`,
            )
          ).rows,
      );
    let stop = grantStaff(ts.server, 'Owner@Example.com');
    try {
      await until(() => ts.logs.some((l) => l.msg.includes('no account yet')), 3000, 'a wait');
      for (const email of ['player@example.com', 'owner@example.com']) {
        expect(await post('/register', { email, password: TEST_PASSWORD, ...SIGN_UP })).toBe(201);
      }
      expect(await roles()).toEqual([]);
      const login = (email: string) => post('/login', { email, password: TEST_PASSWORD });
      expect(await login('player@example.com')).toBe(200);
      // Signing up in the game signs in: the role follows at once.
      expect(await login('owner@example.com')).toBe(200);
      await expect
        .poll(roles, { timeout: 5000 })
        .toEqual([{ email: 'owner@example.com', role: 'admin' }]);
      expect(await login('owner@example.com')).toBe(200);
      expect(ts.logs.filter((l) => l.msg === 'STAFF_EMAIL has the admin role')).toHaveLength(1);
    } finally {
      stop();
    }

    // At a later start the account is there: the role at once, with no sign-in.
    await ts.server.executeCommand('accounts.role', {
      email: 'owner@example.com',
      role: 'admin',
      grant: false,
    });
    expect(await roles()).toEqual([]);
    stop = grantStaff(ts.server, 'owner@example.com');
    try {
      await expect
        .poll(roles, { timeout: 5000 })
        .toEqual([{ email: 'owner@example.com', role: 'admin' }]);
    } finally {
      stop();
    }
  });
});

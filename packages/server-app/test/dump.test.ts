import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../../../tests/support/db.js';
import { dumpDatabase, readDumpMeta, restoreDatabase, unsupportedObjects } from '../src/dump.js';

/** Saving and restoring the database with no pg_dump (dump.ts), on the test database. */

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dump-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await resetDatabase();
});

const SCHEMA = `
  CREATE TABLE "Players ""odd""" (
    id bigserial PRIMARY KEY,
    name text NOT NULL UNIQUE,
    level integer NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 99),
    joined timestamptz NOT NULL DEFAULT '2026-01-01 10:00:00+00',
    stats jsonb,
    tags text[],
    avatar bytea,
    score numeric(12,3),
    double_level integer GENERATED ALWAYS AS (level * 2) STORED
  );
  CREATE TABLE items (
    id serial PRIMARY KEY,
    owner bigint NOT NULL REFERENCES "Players ""odd""" (id) ON DELETE CASCADE,
    kind text NOT NULL,
    note text
  );
  CREATE INDEX items_kind_partial ON items (kind) WHERE note IS NOT NULL;
  CREATE UNIQUE INDEX items_owner_kind ON items (owner, kind);
  CREATE UNLOGGED TABLE scratch (k text PRIMARY KEY, v text);
  CREATE TABLE empty_table (a int);
`;

/** Everything about the public schema that a restore must bring back. */
async function snapshot() {
  return withClient(async (c) => {
    const one = async (text: string) => (await c.query(text)).rows;
    return {
      columns:
        await one(`SELECT table_name, column_name, data_type, is_nullable, column_default, is_generated, generation_expression
        FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`),
      indexes: await one(
        `SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`,
      ),
      constraints:
        await one(`SELECT conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d FROM pg_constraint
        WHERE connamespace = 'public'::regnamespace ORDER BY conname`),
      persistence: await one(
        `SELECT relname, relpersistence FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY relname`,
      ),
      rows: await one(
        `SELECT id, name, level, joined, stats, tags, encode(avatar, 'hex') avatar, score, double_level FROM "Players ""odd""" ORDER BY id`,
      ),
      items: await one(`SELECT * FROM items ORDER BY id`),
      scratch: await one(`SELECT * FROM scratch ORDER BY k`),
    };
  }, TEST_DATABASE_URL);
}

describe('saving and restoring the database', () => {
  it('brings back tables, rows, sequences, constraints and indexes exactly', async () => {
    await withClient(async (c) => {
      await c.query(SCHEMA);
      await c.query(
        `INSERT INTO "Players ""odd""" (name, level, stats, tags, avatar, score) VALUES
           ('Ann', 5, '{"hp": [1, 2, {"x": null}]}', ARRAY['a','b,c','d"e', NULL], '\\x00ff10', 12.345),
           ($1, 50, NULL, '{}', NULL, NULL),
           ('Tab\tNew' || chr(10) || 'line \\ back', 7, '"text"', NULL, '\\x', -0.001)`,
        ['Ünï©ode ✓'],
      );
      await c.query(
        `INSERT INTO items (owner, kind, note) VALUES (1, 'sword', NULL), (1, 'shield', 'x'), (2, 'bow', 'y')`,
      );
      await c.query(`INSERT INTO scratch VALUES ('a', 'b')`);
    }, TEST_DATABASE_URL);
    const before = await snapshot();
    const file = join(dir, 'a.dump');
    const meta = await dumpDatabase(TEST_DATABASE_URL, file);
    expect(meta.tables).toBe(4);
    expect(await readDumpMeta(file)).toMatchObject({ format: 1, tables: 4 });
    expect((await stat(file)).size).toBeGreaterThan(100);

    // Change everything, then go back.
    await withClient(async (c) => {
      await c.query(`DELETE FROM "Players ""odd""" WHERE id = 1`);
      await c.query(`INSERT INTO "Players ""odd""" (name) VALUES ('Later')`);
      await c.query(`DROP TABLE scratch; CREATE TABLE brand_new (x int)`);
    }, TEST_DATABASE_URL);
    await restoreDatabase(TEST_DATABASE_URL, file);
    expect(await snapshot()).toEqual(before);

    // The sequences continue after the restored rows, and the foreign key and cascade work.
    await withClient(async (c) => {
      const next = await c.query(
        `INSERT INTO "Players ""odd""" (name) VALUES ('New') RETURNING id`,
      );
      expect(next.rows[0].id).toBe('4');
      const item = await c.query(`INSERT INTO items (owner, kind) VALUES (4, 'k') RETURNING id`);
      expect(item.rows[0].id).toBe(4);
      await expect(c.query(`INSERT INTO items (owner, kind) VALUES (999, 'k')`)).rejects.toThrow(
        /foreign key/,
      );
      await c.query(`DELETE FROM "Players ""odd""" WHERE id = 1`);
      expect((await c.query(`SELECT count(*)::int n FROM items WHERE owner = 1`)).rows[0].n).toBe(
        0,
      );
      expect((await c.query(`SELECT to_regclass('brand_new') r`)).rows[0].r).toBeNull();
    }, TEST_DATABASE_URL);
  });

  it('saves the same database to the same bytes of content twice', async () => {
    await withClient(
      (c) => c.query(SCHEMA + `INSERT INTO scratch VALUES ('k','v');`),
      TEST_DATABASE_URL,
    );
    await dumpDatabase(TEST_DATABASE_URL, join(dir, 'one.dump'));
    await restoreDatabase(TEST_DATABASE_URL, join(dir, 'one.dump'));
    await dumpDatabase(TEST_DATABASE_URL, join(dir, 'two.dump'));
    const { gunzipSync } = await import('node:zlib');
    const { readFileSync } = await import('node:fs');
    // Only the time in the first record differs.
    const text = (f: string) =>
      gunzipSync(readFileSync(f))
        .toString('latin1')
        .replace(/"createdAt":"[^"]+"/, '');
    expect(text(join(dir, 'two.dump'))).toBe(text(join(dir, 'one.dump')));
  });

  it('leaves the database as it was when the file is cut short', async () => {
    await withClient(
      (c) => c.query(SCHEMA + `INSERT INTO scratch VALUES ('k','v');`),
      TEST_DATABASE_URL,
    );
    const file = join(dir, 'cut.dump');
    await dumpDatabase(TEST_DATABASE_URL, file);
    const { readFileSync, writeFileSync } = await import('node:fs');
    const { gunzipSync, gzipSync } = await import('node:zlib');
    const whole = gunzipSync(readFileSync(file));
    writeFileSync(file, gzipSync(whole.subarray(0, whole.length - 5)));
    const before = await snapshot();
    await expect(restoreDatabase(TEST_DATABASE_URL, file)).rejects.toThrow(/cut short/);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a database with things it cannot carry, and writes no file', async () => {
    await withClient(
      (c) => c.query(`CREATE TABLE t (a int); CREATE VIEW v AS SELECT a FROM t;`),
      TEST_DATABASE_URL,
    );
    const file = join(dir, 'nope.dump');
    await expect(dumpDatabase(TEST_DATABASE_URL, file)).rejects.toThrow(/1 views/);
    await expect(stat(file)).rejects.toThrow();
    await expect(stat(`${file}.partial`)).rejects.toThrow();
    await withClient(
      async (c) => expect(await unsupportedObjects(c)).toEqual(['1 views']),
      TEST_DATABASE_URL,
    );
  });

  /** Rewrites the content of a backup file: what `change` returns is gzipped back in. */
  async function rewrite(file: string, change: (whole: Buffer) => Buffer) {
    const { readFileSync, writeFileSync } = await import('node:fs');
    const { gunzipSync, gzipSync } = await import('node:zlib');
    writeFileSync(file, gzipSync(change(gunzipSync(readFileSync(file)))));
  }

  async function bigTable() {
    await withClient(
      (c) =>
        c.query(
          `CREATE TABLE big (id int PRIMARY KEY, note text);
           INSERT INTO big SELECT i, repeat('row ', 20) || i FROM generate_series(1, 20000) i;`,
        ),
      TEST_DATABASE_URL,
    );
  }
  const count = () =>
    withClient(
      async (c) => (await c.query(`SELECT count(*)::int n FROM big`)).rows[0].n as number,
      TEST_DATABASE_URL,
    );

  it('gives up at once on a file damaged inside a table, with the database as it was', async () => {
    await bigTable();
    const file = join(dir, 'big.dump');
    await dumpDatabase(TEST_DATABASE_URL, file);
    const { readFileSync, writeFileSync } = await import('node:fs');
    const whole = readFileSync(file);

    // (1) the gzip stream cut in half, (2) valid gzip whose content stops among the rows,
    // (3) one byte flipped. Each used to leave a COPY open and the restore waiting for ever.
    const cuts: Record<string, () => void> = {
      'gzip cut': () => writeFileSync(file, whole.subarray(0, whole.length >> 1)),
      'content cut': () => {
        writeFileSync(file, whole);
        return rewrite(file, (c) => c.subarray(0, c.length >> 1)) as unknown as void;
      },
      'flipped byte': () => {
        const bad = Buffer.from(whole);
        bad[bad.length >> 1] = bad[bad.length >> 1]! ^ 0xff;
        writeFileSync(file, bad);
      },
    };
    for (const [what, damage] of Object.entries(cuts)) {
      await damage();
      await expect(restoreDatabase(TEST_DATABASE_URL, file), what).rejects.toThrow();
      expect(await count(), what).toBe(20000);
    }
  }, 60_000);

  it('rejects a backup that is not there instead of ending the process', async () => {
    await expect(restoreDatabase(TEST_DATABASE_URL, join(dir, 'missing.dump'))).rejects.toThrow(
      /ENOENT/,
    );
  });

  it('fails a backup whose disk is full, leaving nothing behind and the process alive', async () => {
    const { existsSync, symlinkSync } = await import('node:fs');
    if (!existsSync('/dev/full')) return;
    await withClient((c) => c.query(SCHEMA), TEST_DATABASE_URL);
    await bigTable();
    const file = join(dir, 'full.dump');
    symlinkSync('/dev/full', `${file}.partial`);
    await expect(dumpDatabase(TEST_DATABASE_URL, file)).rejects.toThrow(/ENOSPC/);
    await expect(stat(file)).rejects.toThrow();
    await expect(stat(`${file}.partial`)).rejects.toThrow();
  });

  /** Holds a lock, starts `work`, ends the backend running `match`, lets go. */
  async function killBackendOf(match: string, lockSql: string, work: () => Promise<unknown>) {
    const holder = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await holder.connect();
    const killer = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await killer.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(lockSql);
      const result = work().then(
        () => 'finished',
        (err: Error) => err,
      );
      let killed = 0;
      for (let i = 0; i < 100 && killed === 0; i++) {
        killed = (
          await killer.query(
            `SELECT count(pg_terminate_backend(pid))::int n FROM pg_stat_activity
              WHERE query LIKE $1 AND pid <> pg_backend_pid() AND state = 'active'
              AND datname = current_database()`,
            [match],
          )
        ).rows[0].n;
        if (killed === 0) await new Promise((r) => setTimeout(r, 50));
      }
      expect(killed).toBeGreaterThan(0);
      return await result;
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      await holder.end();
      await killer.end();
    }
  }

  it('reports a lost connection during a backup or a restore instead of ending the process', async () => {
    await bigTable();
    const file = join(dir, 'lost.dump');
    await dumpDatabase(TEST_DATABASE_URL, file);
    // The backup's COPY waits behind an exclusive lock; its connection is then ended.
    const saved = await killBackendOf(
      'COPY public."big" (%TO STDOUT',
      'LOCK TABLE big IN ACCESS EXCLUSIVE MODE',
      () => dumpDatabase(TEST_DATABASE_URL, join(dir, 'lost2.dump')),
    );
    expect(saved).toBeInstanceOf(Error);
    await expect(stat(join(dir, 'lost2.dump.partial'))).rejects.toThrow();
    // The restore's DROP waits behind a share lock; its connection is then ended.
    const restored = await killBackendOf(
      'DROP SCHEMA public CASCADE%',
      'LOCK TABLE big IN ACCESS SHARE MODE',
      () => restoreDatabase(TEST_DATABASE_URL, file),
    );
    expect(restored).toBeInstanceOf(Error);
    expect(await count()).toBe(20000);
  }, 60_000);

  it('restores a foreign key that rests on a unique index, not a constraint', async () => {
    await withClient(
      (c) =>
        c.query(`
          CREATE TABLE a (code text NOT NULL);
          CREATE UNIQUE INDEX a_code ON a (code);
          CREATE TABLE b (code text REFERENCES a (code));
          INSERT INTO a VALUES ('x'); INSERT INTO b VALUES ('x');`),
      TEST_DATABASE_URL,
    );
    const file = join(dir, 'fk.dump');
    await dumpDatabase(TEST_DATABASE_URL, file);
    await restoreDatabase(TEST_DATABASE_URL, file);
    await withClient(async (c) => {
      await expect(c.query(`INSERT INTO b VALUES ('nope')`)).rejects.toThrow(/foreign key/);
    }, TEST_DATABASE_URL);
  });

  it('carries where a sequence stands exactly, and an identity sequence of a renamed table', async () => {
    await withClient(
      (c) =>
        c.query(`
          CREATE TABLE t (id serial PRIMARY KEY);
          INSERT INTO t SELECT i FROM generate_series(1, 100) i;
          SELECT setval('t_id_seq', 101, false);
          CREATE TABLE old_name (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, v text);
          INSERT INTO old_name (v) VALUES ('a'), ('b');
          ALTER TABLE old_name RENAME TO new_name;`),
      TEST_DATABASE_URL,
    );
    const file = join(dir, 'seq.dump');
    await dumpDatabase(TEST_DATABASE_URL, file);
    await withClient((c) => c.query(`DELETE FROM t; DELETE FROM new_name`), TEST_DATABASE_URL);
    await restoreDatabase(TEST_DATABASE_URL, file);
    await withClient(async (c) => {
      // is_called = false: the next value is 101 itself, not the sequence's START.
      expect((await c.query(`INSERT INTO t DEFAULT VALUES RETURNING id`)).rows[0].id).toBe(101);
      expect((await c.query(`INSERT INTO new_name (v) VALUES ('c') RETURNING id`)).rows[0].id).toBe(
        3,
      );
    }, TEST_DATABASE_URL);
  });

  it('writes a backup for its owner only and leaves no half-written file', async () => {
    await withClient((c) => c.query(SCHEMA), TEST_DATABASE_URL);
    const file = join(dir, 'private.dump');
    await dumpDatabase(TEST_DATABASE_URL, file);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o077).toBe(0);
    await expect(stat(`${file}.partial`)).rejects.toThrow();
  });

  it('carries the real game schema: a fresh database migrated by the game', async () => {
    // Every table the game makes today must round-trip; this is the schema the app will back up.
    const { testServer } = await import('../../../tests/support/server.js');
    const ts = testServer([]);
    await ts.server.start();
    await ts.server.stop();
    const tables = async () =>
      withClient(
        async (c) =>
          (
            await c.query(
              `SELECT count(*)::int n, (SELECT count(*)::int FROM pg_indexes WHERE schemaname = 'public') i,
                      (SELECT count(*)::int FROM pg_constraint WHERE connamespace = 'public'::regnamespace) k
                 FROM pg_tables WHERE schemaname = 'public'`,
            )
          ).rows[0],
        TEST_DATABASE_URL,
      );
    const before = await tables();
    expect(before.n).toBeGreaterThan(5);
    const file = join(dir, 'game.dump');
    await dumpDatabase(TEST_DATABASE_URL, file);
    await restoreDatabase(TEST_DATABASE_URL, file);
    expect(await tables()).toEqual(before);
  });
});

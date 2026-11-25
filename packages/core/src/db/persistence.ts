import { createHash } from 'node:crypto';
import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Migration, Persistence, Queryable, Transaction, WriteBehind } from '@mmorpg/sdk';
import type { CoreLogger } from '../logger.js';
import * as schema from './schema.js';

// bigint columns come back as JS numbers. Ids and EXP stay below 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError(`bigint ${v} exceeds 2^53`);
  return n;
});

/** Advisory lock key shared by every process that migrates (or empties) the database. */
export const MIGRATION_LOCK = 0x6d6d6f;
const IDENT = /^[a-z_][a-z0-9_]*$/;

export type CoreDb = NodePgDatabase<typeof schema>;

function queryable(client: pg.Pool | pg.PoolClient): Queryable {
  return {
    async query<R extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const res = await client.query(sql, params);
      return res.rows as R[];
    },
  };
}

export function assertIdentifier(name: string): string {
  if (!IDENT.test(name)) throw new Error(`invalid SQL identifier: ${name}`);
  return name;
}

function transactionApi(client: pg.PoolClient): Transaction {
  const q = queryable(client);
  return {
    ...q,
    async lockRows<R extends Record<string, unknown>>(
      table: string,
      keyColumn: string,
      keys: readonly (string | number)[],
    ) {
      const sorted = [...new Set(keys)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (sorted.length === 0) return [];
      return q.query<R>(
        `SELECT * FROM ${assertIdentifier(table)} WHERE ${assertIdentifier(keyColumn)} = ANY($1) ORDER BY ${keyColumn} FOR UPDATE`,
        [sorted],
      );
    },
  };
}

export class CorePersistence {
  readonly pool: pg.Pool;
  readonly drizzle: CoreDb;
  readonly writeBehind: CoreWriteBehind;
  private readonly migrations = new Map<string, Migration[]>();

  constructor(
    databaseUrl: string,
    private readonly log: CoreLogger,
    writeBehindMs: number,
  ) {
    this.pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
    this.pool.on('error', (err) => log.error('idle database client failed', { err: String(err) }));
    this.drizzle = drizzle(this.pool, { schema });
    this.writeBehind = new CoreWriteBehind(log, writeBehindMs);
  }

  query<R extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<R[]> {
    return queryable(this.pool).query<R>(sql, params);
  }

  async transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(transactionApi(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /** Runs fn holding a session-level advisory lock (used for publish and migrations). */
  async withAdvisoryLock<T>(key: number, fn: () => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock($1)', [key]);
      try {
        return await fn();
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [key]);
      }
    } finally {
      client.release();
    }
  }

  setMigrations(owner: string, migrations: Migration[]): void {
    const ids = new Set<string>();
    for (const m of migrations) {
      if (ids.has(m.id)) throw new Error(`${owner}: duplicate migration id ${m.id}`);
      ids.add(m.id);
    }
    this.migrations.set(owner, migrations);
  }

  /**
   * Applies pending migrations for the given owners, in order. Each migration runs in
   * its own transaction. An applied migration whose SQL changed is an error: committed
   * migrations are immutable.
   */
  async migrate(owners: readonly string[]): Promise<string[]> {
    return this.withAdvisoryLock(MIGRATION_LOCK, async () => {
      await this.pool.query(`CREATE TABLE IF NOT EXISTS core_migrations (
        module_id text NOT NULL,
        migration_id text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (module_id, migration_id)
      )`);
      const applied: string[] = [];
      for (const owner of owners) {
        const rows = await this.query<{ migration_id: string; checksum: string }>(
          'SELECT migration_id, checksum FROM core_migrations WHERE module_id = $1',
          [owner],
        );
        const done = new Map(rows.map((r) => [r.migration_id, r.checksum]));
        for (const m of this.migrations.get(owner) ?? []) {
          const checksum = createHash('sha256').update(m.sql).digest('hex');
          const previous = done.get(m.id);
          if (previous !== undefined) {
            if (previous !== checksum) {
              throw new Error(`migration ${owner}/${m.id} was changed after it was applied`);
            }
            continue;
          }
          await this.transaction(async (tx) => {
            await tx.query(m.sql);
            await tx.query(
              'INSERT INTO core_migrations (module_id, migration_id, checksum) VALUES ($1, $2, $3)',
              [owner, m.id, checksum],
            );
          });
          this.log.info('migration applied', { module: owner, migration: m.id });
          applied.push(`${owner}/${m.id}`);
        }
      }
      return applied;
    });
  }

  forOwner(owner: string): Persistence {
    return {
      query: (sql, params) => this.query(sql, params),
      transaction: (fn) => this.transaction(fn),
      registerMigrations: (m) => this.setMigrations(owner, m),
      writeBehind: this.writeBehind,
    };
  }

  private closed = false;

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.writeBehind.stop();
    await this.pool.end();
  }
}

/**
 * Gameplay is simulated in memory and saved by write-behind every 30 seconds, and at
 * once for high-value events (design 2.5).
 */
export class CoreWriteBehind implements WriteBehind {
  private readonly dirty = new Map<string, () => Promise<void>>();
  private timer: NodeJS.Timeout | undefined;
  private flushing: Promise<void> = Promise.resolve();

  constructor(
    private readonly log: CoreLogger,
    private readonly intervalMs: number,
  ) {}

  get pending(): number {
    return this.dirty.size;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flushNow(), this.intervalMs);
    this.timer.unref();
  }

  markDirty(key: string, flush: () => Promise<void>): void {
    this.dirty.set(key, flush);
  }

  flushNow(key?: string): Promise<void> {
    const run = async () => {
      const entries =
        key === undefined
          ? [...this.dirty.entries()]
          : this.dirty.has(key)
            ? [[key, this.dirty.get(key)!] as const]
            : [];
      for (const [k, flush] of entries) {
        // A newer mark made during the flush stays queued.
        if (this.dirty.get(k) === flush) this.dirty.delete(k);
        try {
          await flush();
        } catch (err) {
          this.log.error('write-behind flush failed', { key: k, err: String(err) });
          if (!this.dirty.has(k)) this.dirty.set(k, flush);
        }
      }
    };
    this.flushing = this.flushing.then(run, run);
    return this.flushing;
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.flushNow();
  }
}

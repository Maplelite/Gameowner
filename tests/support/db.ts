import { readFileSync } from 'node:fs';
import pg from 'pg';

/**
 * A checkout can name its own test database in `.test-database-url` at the repository root (not
 * committed), so two checkouts can run their tests at the same time without sharing a database.
 */
export function localTestDatabaseUrl(): string | undefined {
  try {
    return (
      readFileSync(new URL('../../.test-database-url', import.meta.url), 'utf8').trim() || undefined
    );
  } catch {
    return undefined;
  }
}

/** The database all workers share the name of: from the environment, the checkout's file, or the default. */
export const BASE_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  localTestDatabaseUrl() ??
  'postgres://postgres:postgres@127.0.0.1:5432/mmorpg_test';

/** Adds `_w<id>` (or the given suffix) to the database name of a URL: each worker's own database. */
export function workerDatabaseUrl(
  base: string,
  poolId: string | undefined,
  suffix?: string,
): string {
  if (!poolId) return base;
  const url = new URL(base);
  url.pathname = `${url.pathname}_${suffix ?? `w${poolId}`}`;
  return url.toString();
}

/**
 * This worker's own test database (T1): the base name plus the vitest worker's pool id, so
 * test files running side by side never share one. Made when missing (setup-db.ts).
 */
export const TEST_DATABASE_URL = workerDatabaseUrl(
  BASE_DATABASE_URL,
  process.env.VITEST_POOL_ID,
  process.env.TEST_DB_SUFFIX,
);

/** Drops every table so each test file starts from an empty database. */
export async function resetDatabase(url = TEST_DATABASE_URL): Promise<void> {
  await ensureDatabase(url);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } finally {
    await client.end();
  }
}

export async function withClient<T>(
  fn: (c: pg.Client) => Promise<T>,
  url = TEST_DATABASE_URL,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * A second database, for a second server beside the first (B4.8b: a live server and a test
 * one). `<test database>_live` unless LIVE_TEST_DATABASE_URL says another (that one gets the
 * worker's suffix like TEST_DATABASE_URL does).
 */
export function liveDatabaseUrl(
  env: Record<string, string | undefined>,
  testUrl: string,
  poolId: string | undefined,
  suffix?: string,
): string {
  // One named by the environment gets the worker's suffix too: parallel workers never share it.
  if (env.LIVE_TEST_DATABASE_URL) {
    return workerDatabaseUrl(env.LIVE_TEST_DATABASE_URL, poolId, suffix);
  }
  const url = new URL(testUrl);
  url.pathname = `${url.pathname}_live`;
  return url.toString();
}

export const LIVE_DATABASE_URL = liveDatabaseUrl(
  process.env,
  TEST_DATABASE_URL,
  process.env.VITEST_POOL_ID,
  process.env.TEST_DB_SUFFIX,
);

/** Creates the database a URL names when it is missing (CI makes only the first one). */
export async function ensureDatabase(url: string): Promise<void> {
  const name = new URL(url).pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount === 0) await client.query(`CREATE DATABASE "${name.replace(/"/g, '')}"`);
  } finally {
    await client.end();
  }
}

/**
 * Makes the worker's databases when missing, and says nothing when Postgres is not there: a
 * test file that needs no database (render-core, shared math) must not fail for want of one;
 * one that does fails on its own connection.
 */
export async function ensureDatabasesQuietly(urls: string[]): Promise<void> {
  for (const url of urls) {
    try {
      await ensureDatabase(url);
    } catch {
      // No Postgres (or no rights): the files that use the database say so themselves.
    }
  }
}

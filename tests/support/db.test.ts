import { describe, expect, it } from 'vitest';
import {
  ensureDatabase,
  ensureDatabasesQuietly,
  LIVE_DATABASE_URL,
  liveDatabaseUrl,
  resetDatabase,
  TEST_DATABASE_URL,
  withClient,
} from './db.js';

/**
 * Each vitest worker has its own test database (T1), so test files can run side by side:
 * the base name from TEST_DATABASE_URL (or .test-database-url) plus the worker's pool id.
 */

const poolId = process.env.VITEST_POOL_ID;
const name = (url: string) => new URL(url).pathname.slice(1);

describe('the test database of a worker', () => {
  it('is named after the worker', () => {
    expect(poolId).toBeTruthy();
    expect(name(TEST_DATABASE_URL)).toMatch(new RegExp(`_w${poolId}$`));
    expect(name(LIVE_DATABASE_URL)).toMatch(new RegExp(`_w${poolId}_live$`));
  });

  it('exists when a test starts, and resets without error', async () => {
    await resetDatabase();
    const current = await withClient((c) => c.query('SELECT current_database() AS db'));
    expect(current.rows[0].db).toBe(name(TEST_DATABASE_URL));
  });

  it('was made by the setup, and ensureDatabase leaves an existing one alone', async () => {
    // No database is created and dropped here: that waits on cluster-wide work under load.
    await ensureDatabase(TEST_DATABASE_URL);
    const found = await withClient(
      (c) => c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name(TEST_DATABASE_URL)]),
      new URL('/postgres', TEST_DATABASE_URL).toString(),
    );
    expect(found.rowCount).toBe(1);
  });

  it('a live database named by LIVE_TEST_DATABASE_URL gets the worker suffix too', () => {
    const named = { LIVE_TEST_DATABASE_URL: 'postgres://u:p@h:5432/mine' };
    expect(name(liveDatabaseUrl(named, 'postgres://u:p@h:5432/t_w2', '2'))).toBe('mine_w2');
    expect(name(liveDatabaseUrl(named, 'postgres://u:p@h:5432/t_w2', '2', 'serial'))).toBe(
      'mine_serial',
    );
    expect(name(liveDatabaseUrl({}, 'postgres://u:p@h:5432/t_w2', '2'))).toBe('t_w2_live');
  });

  it('without a Postgres the setup says nothing, so files that use no database still run', async () => {
    await expect(
      ensureDatabasesQuietly(['postgres://u:p@127.0.0.1:1/none']),
    ).resolves.toBeUndefined();
  });
});

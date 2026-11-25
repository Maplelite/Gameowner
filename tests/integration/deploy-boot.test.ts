import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../support/db.js';
import { freePort, spawnLikeImage } from '../support/image.js';
import { until } from '../support/wait.js';

/**
 * How the image's start ends (B9.0b), as Railway runs it: a bad variable stops it with code
 * 1 and a `boot failed` line that says why, before anything is served; a stop asked for
 * while it boots (a newer push) waits for the boot, then saves and stops cleanly. The web
 * apps are not built for these (CLIENT_DIR and EDITOR_DIR are emptied).
 */

const SECRETS_KEY = randomBytes(32).toString('base64');
const NO_DATABASE = 'postgres://postgres:postgres@127.0.0.1:1/none';

const env = async (extra: Record<string, string> = {}) => ({
  DATABASE_URL: TEST_DATABASE_URL,
  SECRETS_KEY,
  PORT: String(await freePort()),
  CLIENT_DIR: '',
  EDITOR_DIR: '',
  ...extra,
});

describe('the image start (B9.0b)', () => {
  it.each([
    ['SECRETS_KEY', { SECRETS_KEY: 'not-a-key' }, /SECRETS_KEY/],
    ['PUBLIC_URL', { PUBLIC_URL: 'play.example.com' }, /PUBLIC_URL must be an address/],
    ['RAILWAY_PUBLIC_DOMAIN', { RAILWAY_PUBLIC_DOMAIN: 'not a domain' }, /PUBLIC_URL must be/],
    ['SECOND_PASSWORD', { SECOND_PASSWORD: 'sometimes' }, /SECOND_PASSWORD must be/],
    ['SEED_EMPTY', { SEED_EMPTY: 'maybe' }, /SEED_EMPTY must be 1 or 0/],
    ['DATABASE_URL', { DATABASE_URL: NO_DATABASE }, /cannot reach the database/],
    [
      'RESET_DATABASE with no database',
      { DATABASE_URL: NO_DATABASE, RESET_DATABASE: 'monday' },
      /cannot reset the database/,
    ],
  ])('stops with code 1 for a bad %s and says why', { timeout: 60_000 }, async (_, bad, why) => {
    const run = spawnLikeImage(await env(bad));
    expect(await run.exit).toBe(1);
    const failed = run.lines.filter((l) => l.includes('boot failed'));
    expect(failed.join('\n')).toMatch(why);
    expect(run.records().some((r) => r.msg === 'server started')).toBe(false);
  });

  it(
    'a stop asked for while it boots waits for the boot, then stops cleanly',
    { timeout: 180_000 },
    async () => {
      await resetDatabase();
      const run = spawnLikeImage(await env());
      // Booting: the first migrations of an empty database; the seed comes after them.
      await until(
        () => run.records().some((r) => r.msg === 'migration applied'),
        120_000,
        'the boot to begin',
      );
      expect(run.records().some((r) => r.msg === 'server started')).toBe(false);
      run.child.kill('SIGTERM');
      expect(await run.exit).toBe(0);
      const said = run.records().map((r) => r.msg);
      // The boot went through (seeded and published), then the stop.
      expect(said).toContain('new game seeded');
      expect(said.indexOf('server started')).toBeGreaterThan(-1);
      expect(said.indexOf('server stopped')).toBeGreaterThan(said.indexOf('server started'));
      const versions = await withClient(
        async (c) => (await c.query('SELECT id FROM core_content_versions WHERE id <> 0')).rows,
      );
      expect(versions).toHaveLength(1);
    },
  );
});

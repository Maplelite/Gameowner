import { describe, expect, it } from 'vitest';
import { lockSeconds, type ModuleContext } from '@mmorpg/sdk';
import { AccountService } from '../src/service.js';
import type { AccountSettings } from '../src/settings.js';
import { withClient } from '../../../tests/support/db.js';

// The module computes the login delay in SQL (accounts_login_attempts); the hub uses the
// same rule from auth-kit in code. This drives the module's own recordFailure and lockedFor
// against a table of the same shape, so a change to that SQL fails here.
describe('login lockout rule (auth-kit)', () => {
  it('gives the delay the accounts SQL gives, for every count', async () => {
    await withClient(async (client) => {
      await client.query(
        `CREATE TEMP TABLE accounts_login_attempts (
           key text PRIMARY KEY, failures int NOT NULL, locked_until timestamptz,
           updated_at timestamptz NOT NULL DEFAULT now())`,
      );
      const ctx = {
        db: {
          query: async (sql: string, params: unknown[]) =>
            (await client.query(sql, params as never[])).rows,
        },
      } as unknown as ModuleContext;
      const service = new AccountService(ctx);
      for (const [free, max] of [
        [3, 3600],
        [5, 60],
        [0, 900],
        [1, 900],
      ] as const) {
        const key = `test:${free}:${max}`;
        const s = { freeFailures: free, maxLockSeconds: max } as AccountSettings;
        for (let failures = 1; failures <= 20; failures++) {
          await service.recordFailure([key], s);
          expect(await service.lockedFor([key]), `free ${free}, failure ${failures}`).toBe(
            lockSeconds(failures, free, max),
          );
        }
      }
    });
  });
});

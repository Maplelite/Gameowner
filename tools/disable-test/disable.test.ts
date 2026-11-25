import { beforeAll, describe, expect, it } from 'vitest';
import { defineModule } from '@mmorpg/sdk';
import { resetDatabase, TEST_DATABASE_URL } from '../../tests/support/db.js';
import { runDisableTest } from './run.js';

beforeAll(async () => {
  await resetDatabase();
});

describe('disable test', () => {
  it('accepts degrading and fail-fast dependents, and rejects other failures', async () => {
    const base = defineModule({ manifest: { id: 'base', version: '1.0.0', layer: 'foundation' } });
    const needs = defineModule({
      manifest: {
        id: 'needs-base',
        version: '1.0.0',
        layer: 'gameplay',
        requires: { base: '^1.0.0' },
      },
    });
    const likes = defineModule({
      manifest: {
        id: 'likes-base',
        version: '1.0.0',
        layer: 'gameplay',
        optional: { base: '^1.0.0' },
      },
      // Wrong: crashes instead of degrading when its optional dependency is missing.
      start: (ctx) => {
        if (!ctx.modules.has('base')) throw new Error('base is gone');
      },
    });
    const results = await runDisableTest([base, needs, likes], { databaseUrl: TEST_DATABASE_URL });
    expect(results.map((r) => [r.disabled, r.outcome])).toEqual([
      [null, 'booted'],
      ['base', 'refused'],
      ['needs-base', 'booted'],
      ['likes-base', 'booted'],
    ]);
    expect(results[1]!.detail).toBe('needs-base requires module base, which is not enabled');

    const onlyLikes = await runDisableTest([base, likes], { databaseUrl: TEST_DATABASE_URL });
    expect(onlyLikes.find((r) => r.disabled === 'base')).toMatchObject({ outcome: 'failed' });
  });
});

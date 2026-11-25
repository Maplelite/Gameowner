import { describe, expect, it } from 'vitest';
import { FatalWait, pollUntil, startBudgetMs, testLimit } from './support/live-app.js';

/** The waits of the slow server app tests (T1): their limits follow the start budget. */

describe('the slow tests’ waits', () => {
  it('a test limit is the rest of the test plus four start budgets per wait, so a widened budget is not cut short', () => {
    const was = process.env.TEST_GAME_START_SECONDS;
    try {
      delete process.env.TEST_GAME_START_SECONDS;
      expect(startBudgetMs()).toBe(30_000);
      expect(testLimit(60_000)).toBe(180_000);
      process.env.TEST_GAME_START_SECONDS = '120';
      expect(startBudgetMs()).toBe(120_000);
      expect(testLimit(60_000)).toBe(540_000);
      expect(testLimit(100_000, 2)).toBe(1_060_000);
    } finally {
      if (was === undefined) delete process.env.TEST_GAME_START_SECONDS;
      else process.env.TEST_GAME_START_SECONDS = was;
    }
  });

  it('a fatal answer stops the wait at once, with its own text; other throws keep polling', async () => {
    let calls = 0;
    await expect(
      pollUntil(
        'status running',
        async () => {
          calls++;
          throw new FatalWait('the app reports an error: Postgres failed to start');
        },
        { log: () => '', timeoutMs: 20_000 },
      ),
    ).rejects.toThrow(/Postgres failed to start/);
    expect(calls).toBe(1);

    let tries = 0;
    const v = await pollUntil(
      'a value',
      async () => {
        if (++tries < 2) throw new Error('not yet');
        return 'ok';
      },
      { log: () => '', timeoutMs: 5_000 },
    );
    expect(v).toBe('ok');
  });

  it('a spent budget fails with the log tail', async () => {
    await expect(
      pollUntil('nothing', async () => undefined, { log: () => 'last line', timeoutMs: 300 }),
    ).rejects.toThrow(/timed out waiting for nothing\nlast line/);
  });
});

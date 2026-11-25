import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL, withClient } from '../../../tests/support/db.js';
import { gameEnv, spawnGame } from '../src/game.js';
import { freePort, requireBuilt, testLimit, waitForHealth } from './support/live-app.js';

/**
 * The real game process, started as the app starts it, when the app goes away: it must still
 * save everyone and stop cleanly. (Slow, about 10 s: it boots the game on the test database.)
 */

const root = resolve(import.meta.dirname, '../../..');

describe('the game when the app that started it goes away (slow)', () => {
  it(
    'stops with code 0 even though nobody reads its log any more',
    async () => {
      requireBuilt(root, { postgres: false });
      await resetDatabase();
      const port = await freePort();
      const lines: string[] = [];
      const game = spawnGame({
        appDir: root,
        onLine: (l) => lines.push(l),
        env: gameEnv({
          databaseUrl: TEST_DATABASE_URL,
          port,
          secretsKey: Buffer.alloc(32, 7).toString('base64'),
          staffEmail: '',
          publicUrl: '',
          adminToken: 't'.repeat(30),
          clientDir: 'packages/client-web/dist',
          editorDir: 'packages/editor/dist',
        }),
      });
      const exited = game.exited;
      try {
        await waitForHealth(`http://127.0.0.1:${port}`, {
          log: () => lines.join('\n'),
          child: game.child,
        });
        // What a killed manager leaves: the pipes have no reader, the channel closes.
        game.child.stdout!.destroy();
        game.child.stderr!.destroy();
        // The game writes a line (a reset of the database asks it to stop), then goes on to save
        // everyone: the write fails with EPIPE, which must not end the process half way.
        await withClient(
          (c) => c.query(`SELECT pg_notify('mmorpg_reset', 'test')`),
          TEST_DATABASE_URL,
        );
        const code = await Promise.race([
          exited,
          new Promise<string>((r) => setTimeout(() => r('timeout'), 60_000)),
        ]);
        expect(code).toBe(0);
      } finally {
        if (game.child.exitCode === null) game.child.kill('SIGKILL');
      }
    },
    testLimit(60_000),
  );
});

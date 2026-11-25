import { spawn, type ChildProcess } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  freePort,
  requireBuilt,
  testLimit,
  waitForHealth,
  waitForLog,
} from './support/live-app.js';

/**
 * SLOW (about 35 s): Ctrl+C (SIGINT) on the real app must do what Shutdown does: save and stop the game, a
 * last backup, stop the database. The embedded Postgres package hooks SIGINT and SIGTERM when
 * it is loaded and used to end the app at once with code 130.
 */

const root = resolve(import.meta.dirname, '../../..');
let home = '';
let app: ChildProcess | undefined;

afterAll(async () => {
  if (app && app.exitCode === null) app.kill('SIGKILL');
  if (home) {
    // A database left running by a failed test.
    await readFile(join(home, 'data', 'postgres', 'postmaster.pid'), 'utf8')
      .then((t) => process.kill(Number(t.split('\n')[0]), 'SIGKILL'))
      .catch(() => undefined);
    await rm(home, { recursive: true, force: true });
  }
}, 30_000);

describe('Ctrl+C on the server app (slow)', () => {
  it(
    'saves and stops the game and the database, then exits with code 0',
    async () => {
      requireBuilt(root);
      home = await mkdtemp(join(tmpdir(), 'server-app-sig-'));
      await chmod(home, 0o755);
      const gamePort = await freePort();
      await mkdir(join(home, 'data'), { recursive: true });
      await writeFile(join(home, 'data', 'app.json'), JSON.stringify({ gamePort }));
      let output = '';
      app = spawn(
        process.execPath,
        [
          '--import',
          'tsx',
          'packages/server-app/src/main.ts',
          '--home',
          home,
          '--no-open',
          '--panel-port',
          '0',
          '--launch',
        ],
        {
          cwd: root,
          env: { ...process.env, MMORPG_PANEL_PORT: '' },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      for (const s of [app.stdout!, app.stderr!]) s.on('data', (d: Buffer) => (output += d));
      const exited = new Promise<number | null>((r) => app!.once('exit', r));

      // The game's own health answer (30 s at most, the app's log in the failure), then the
      // app's line that says it is running.
      await waitForHealth(`http://127.0.0.1:${gamePort}`, { log: () => output, child: app });
      await waitForLog('The game is running at', { log: () => output, child: app });
      app.kill('SIGINT');
      const code = await Promise.race([
        exited,
        new Promise<string>((r) => setTimeout(() => r('timeout'), 90_000)),
      ]);
      expect(code, output.slice(-2000)).toBe(0);
      expect(output).toContain('Everything is stopped.');
      await expect(fetch(`http://127.0.0.1:${gamePort}/healthz`)).rejects.toThrow();
      await expect(readFile(join(home, 'data', 'postgres', 'postmaster.pid'))).rejects.toThrow();
      await expect(readFile(join(home, 'data', 'app.lock'))).rejects.toThrow();
    },
    testLimit(100_000, 2),
  );
});

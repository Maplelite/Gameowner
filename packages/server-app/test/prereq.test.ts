import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  freePort,
  missingPieces,
  requireBuilt,
  waitForHealth,
  waitForLog,
} from './support/live-app.js';

/**
 * The prerequisites of the slow server app tests (T1): they fail in seconds, with a plain
 * message that names the command to run, and they wait on the game's own health answer.
 */

let dirs: string[] = [];
let servers: Server[] = [];
afterEach(async () => {
  for (const s of servers) s.close();
  servers = [];
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  dirs = [];
});

async function fakeRoot(built: { client?: boolean; editor?: boolean }): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'prereq-'));
  dirs.push(root);
  for (const [name, on] of [
    ['client-web', built.client],
    ['editor', built.editor],
  ] as const) {
    if (!on) continue;
    await mkdir(join(root, 'packages', name, 'dist'), { recursive: true });
    await writeFile(join(root, 'packages', name, 'dist', 'index.html'), '<html></html>');
  }
  return root;
}

describe('requireBuilt', () => {
  it('names each missing build and the command that makes it', async () => {
    const root = await fakeRoot({});
    const missing = missingPieces(root);
    expect(missing.join('\n')).toContain('pnpm --filter @mmorpg/client-web build');
    expect(missing.join('\n')).toContain('pnpm --filter @mmorpg/editor build');
  });

  it('names only the editor when the game client is built', async () => {
    const root = await fakeRoot({ client: true });
    const missing = missingPieces(root);
    expect(missing.join('\n')).not.toContain('@mmorpg/client-web');
    expect(missing.join('\n')).toContain('@mmorpg/editor');
  });

  it('is quiet when both are built (the Postgres files come with the install)', async () => {
    const root = await fakeRoot({ client: true, editor: true });
    expect(missingPieces(root)).toEqual([]);
    expect(() => requireBuilt(root)).not.toThrow();
  });

  it('throws at once, in a few milliseconds, with the plain message', async () => {
    const root = await fakeRoot({});
    const started = performance.now();
    expect(() => requireBuilt(root)).toThrow(
      /Build first.*pnpm --filter @mmorpg\/client-web build/s,
    );
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('waitForHealth', () => {
  it('returns as soon as the game answers ok', async () => {
    const port = await freePort();
    const server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(req.url === '/healthz' ? '{"status":"ok"}' : '{}');
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
    await waitForHealth(`http://127.0.0.1:${port}`, { log: () => '', timeoutMs: 5000 });
  });

  it('fails within the budget with the last lines of the log when nothing answers', async () => {
    const port = await freePort();
    const lines = Array.from({ length: 60 }, (_, i) => `log line ${i}`).join('\n');
    const started = performance.now();
    const error = await waitForHealth(`http://127.0.0.1:${port}`, {
      log: () => lines,
      timeoutMs: 1500,
    }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain('log has been silent for 1.5 s');
    expect(message).toContain('log line 59');
    expect(message).not.toContain('log line 0\n');
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('keeps waiting while the log grows past the stall budget, and answers when the game does', async () => {
    const port = await freePort();
    let log = '';
    const ticker = setInterval(() => (log += 'applying migration\n'), 200);
    const server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end('{"status":"ok"}');
    });
    servers.push(server);
    // The game starts answering only after 2.5 s, longer than the 1 s stall budget.
    setTimeout(() => server.listen(port, '127.0.0.1'), 2500);
    try {
      await waitForHealth(`http://127.0.0.1:${port}`, { log: () => log, timeoutMs: 1000 });
    } finally {
      clearInterval(ticker);
    }
  });

  it('stops at the overall ceiling even when the log keeps growing', async () => {
    const port = await freePort();
    let log = '';
    const ticker = setInterval(() => (log += 'still going\n'), 100);
    const error = await waitForHealth(`http://127.0.0.1:${port}`, {
      log: () => log,
      timeoutMs: 1000,
      ceilingMs: 2000,
    }).catch((e: Error) => e);
    clearInterval(ticker);
    expect((error as Error).message).toContain('within 2 s');
  });

  it('fails at once when the process has already exited, not after the budget', async () => {
    const port = await freePort();
    const child = spawn(process.execPath, ['-e', 'console.error("boom"); process.exit(3)']);
    let log = '';
    child.stderr.on('data', (d: Buffer) => (log += d.toString()));
    const started = performance.now();
    const error = await waitForHealth(`http://127.0.0.1:${port}`, {
      log: () => log,
      child,
      timeoutMs: 20_000,
    }).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/exited with code 3/);
    expect((error as Error).message).toContain('boom');
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('waitForLog', () => {
  it('returns when the log has the text, and fails with the last lines when it never does', async () => {
    let log = 'starting';
    setTimeout(() => (log += '\nThe game is running at x'), 200);
    await waitForLog('is running at', { log: () => log, timeoutMs: 3000 });
    const error = await waitForLog('never', { log: () => log, timeoutMs: 300 }).catch(
      (e: Error) => e,
    );
    expect((error as Error).message).toContain('did not say "never" within 0.3 s');
    expect((error as Error).message).toContain('The game is running at x');
  });
});

describe('freePort', () => {
  it('gives a port nothing listens on, a different one each time it is asked at once', async () => {
    const ports = await Promise.all([freePort(), freePort(), freePort()]);
    expect(new Set(ports).size).toBe(3);
  });
});

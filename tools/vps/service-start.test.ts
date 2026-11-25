import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * Update and Go back under the service (B1). systemd starts the launcher with no terminal, no
 * browser and a bare environment, and keeps it; the launcher's supervisor swaps the program folders
 * when the app ends with code 75 and starts it again. Here the real supervisor (launcher-core.cjs,
 * the code inside the launcher) runs the way systemd runs it: its own session, no stdin, a
 * minimal environment, the service's arguments. A small stand-in for the app serves /healthz with
 * its version and, when asked, writes the plan and ends with 75 as the real app does. The real
 * Manager side of Update and Go back is tested in packages/server-app/test/update-flow.test.ts.
 */
const CORE = resolve(import.meta.dirname, '../server-app/launcher-core.cjs');

const APP_MAIN = (version: string) => `
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const here = ${JSON.stringify('')} || path.resolve(__dirname, '..');
const port = Number(process.env.GAME_PORT);
const args = process.argv.slice(2).join(' ');
fs.appendFileSync(path.join(here, 'starts.log'), '${version} ' + args + ' tty=' + process.stdin.isTTY + '\\n');
const server = http.createServer((req, res) => {
  if (req.url === '/healthz') return res.end(JSON.stringify({ version: '${version}' }));
  const m = /^\\/swap\\/(update|exchange)$/.exec(req.url);
  if (m) {
    fs.mkdirSync(path.join(here, 'update'), { recursive: true });
    fs.writeFileSync(path.join(here, 'update', 'plan.json'), JSON.stringify({ action: m[1], after: 'swapped' }));
    res.end('ok');
    return setTimeout(() => process.exit(75), 100);
  }
  res.statusCode = 404; res.end();
});
server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));
`;

// The launcher's own glue (its arguments, its environment, what ends it with 0) comes from
// launcher-core.cjs, the code launcher.cjs runs; only the Node with tsx is swapped for this one.
const DRIVER = (here: string) => `
const { spawn } = require('node:child_process');
const path = require('node:path');
const { supervise, startSpec, exitFor } = require(${JSON.stringify(CORE)});
const here = ${JSON.stringify(here)};
let child;
process.on('SIGTERM', () => child && child.kill('SIGTERM'));
const start = () => new Promise((resolve) => {
  const spec = startSpec({ node: process.execPath, entry: path.join(here, 'app', 'main.js'), here, appDir: path.join(here, 'app'), argv: process.argv.slice(2), env: process.env, loaderArgs: [] });
  child = spawn(spec.command, spec.args, spec.options);
  child.on('exit', (code, signal) => resolve({ code, signal }));
});
supervise({ here, start, log: (t) => console.log('[launcher] ' + t) }).then(({ code, signal }) => {
  process.exit(exitFor({ code, signal }) === 0 ? 0 : code || 1);
});
`;

let here: string;
let service: ChildProcess | undefined;
afterEach(() => {
  service?.kill('SIGKILL');
  service = undefined;
  if (here) rmSync(here, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  return new Promise((ok) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => ok(port));
    });
  });
}
async function version(port: number): Promise<string | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/healthz`, {
      signal: AbortSignal.timeout(1000),
    });
    return ((await r.json()) as { version: string }).version;
  } catch {
    return null;
  }
}
async function until(port: number, want: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if ((await version(port)) === want) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`the service never answered with ${want} (last: ${await version(port)})`);
}
const put = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

describe('the service start command, the way systemd runs it', () => {
  it('Update and Go back leave the service running the new, then the old, version with no step by hand', async () => {
    here = mkdtempSync(join(tmpdir(), 'vps-service-'));
    put(join(here, 'app', 'main.js'), APP_MAIN('v1'));
    put(join(here, 'node', 'node'), '');
    put(join(here, 'update', 'next', 'app', 'main.js'), APP_MAIN('v2'));
    put(join(here, 'update', 'next', 'node', 'node'), '');
    put(join(here, 'data', 'keep.txt'), 'data');
    put(join(here, 'backups', 'keep.dump'), 'backup');
    put(join(here, 'driver.cjs'), DRIVER(here));
    const port = await freePort();
    service = spawn(process.execPath, [join(here, 'driver.cjs'), '--no-open', '--launch'], {
      detached: true, // its own session, as a service has: no terminal
      stdio: ['ignore', 'ignore', 'ignore'],
      env: { PATH: process.env.PATH ?? '', HOME: here, GAME_PORT: String(port) },
    });

    await until(port, 'v1');
    // Update: the app asks for the swap and ends with 75; the supervisor swaps and starts again.
    await fetch(`http://127.0.0.1:${port}/swap/update`);
    await until(port, 'v2');
    // Go back: the same, the other way.
    await fetch(`http://127.0.0.1:${port}/swap/exchange`);
    await until(port, 'v1');

    const starts = readFileSync(join(here, 'starts.log'), 'utf8').trim().split('\n');
    expect(starts.map((l) => l.split(' ')[0])).toEqual(['v1', 'v2', 'v1']);
    for (const line of starts) {
      expect(line).toContain('--no-open --launch'); // the service's arguments reach every start
      expect(line).toContain('tty=undefined'); // no terminal, so nothing waits for a key
    }
    expect(readFileSync(join(here, 'data', 'keep.txt'), 'utf8')).toBe('data');
    expect(readFileSync(join(here, 'backups', 'keep.dump'), 'utf8')).toBe('backup');
    expect(service.exitCode).toBeNull(); // the service process itself never ended

    // systemctl stop: SIGTERM ends the supervisor with 0 (so Restart=on-failure leaves it stopped).
    const ended = new Promise<number | null>((ok) => service!.on('exit', (c) => ok(c)));
    service.kill('SIGTERM');
    expect(await ended).toBe(0);
    expect(await version(port)).toBeNull();
  }, 40_000);
});

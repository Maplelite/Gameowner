import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL } from '../../../tests/support/db.js';
import { gameEnv } from '../src/game.js';
import { Manager } from '../src/manager.js';
import { startPanel, type Panel } from '../src/panel.js';

/**
 * The panel's Save to GitHub and zip buttons (H4b): they call the game's local door with the
 * app's admin token and show what it answers. The door here is a small fake; the real one is
 * tested with the editor (modules/editor/test/save-github.test.ts).
 */

let home: string;
let door: Server;
let manager: Manager;
let panel: Panel | undefined;
const seen: { path: string; auth: string; body: unknown }[] = [];
let answer: (path: string) => { status: number; type: string; body: string | Buffer } = () => ({
  status: 404,
  type: 'application/json',
  body: '{}',
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inside = (m: Manager) => m as any;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'save-game-'));
  seen.length = 0;
  door = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      seen.push({
        path: req.url ?? '',
        auth: String(req.headers.authorization ?? ''),
        body: text ? JSON.parse(text) : {},
      });
      const r = answer(req.url ?? '');
      res.writeHead(r.status, {
        'content-type': r.type,
        ...(r.type === 'application/zip' && {
          'content-disposition': 'attachment; filename="game-opening-2026-11-08.zip"',
        }),
      });
      res.end(r.body);
    });
  });
  await new Promise<void>((r) => door.listen(0, '127.0.0.1', r));
  manager = new Manager({ home, appDir: home });
  await manager.init();
  inside(manager).db = { running: true, url: TEST_DATABASE_URL };
  inside(manager).status = 'running';
  inside(manager).adminToken = 'door-token-door-token-door-token';
  inside(manager).settings = {
    ...inside(manager).settings,
    gamePort: (door.address() as AddressInfo).port,
    releaseToken: '',
    releaseRepo: 'owner/releases',
  };
});

afterEach(async () => {
  await panel?.close();
  panel = undefined;
  door.closeAllConnections();
  await new Promise((r) => door.close(r));
  await rm(home, { recursive: true, force: true });
});

const call = (path: string, body: unknown = {}) =>
  fetch(`${panel!.url}${path}`, {
    method: 'POST',
    headers: { 'x-panel-token': panel!.token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('Save to GitHub in the panel', () => {
  it('sends the message to the local door with the app token, and remembers the commit', async () => {
    answer = () => ({
      status: 200,
      type: 'application/json',
      body: JSON.stringify({
        changed: true,
        branch: 'content/game-edits',
        url: 'https://github.com/o/r/commit/abc',
        files: { added: 2, changed: 1, removed: 0 },
      }),
    });
    panel = await startPanel(manager, { port: 0 });
    const res = await call('api/save-game', { message: 'Glade map' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      changed: true,
      url: 'https://github.com/o/r/commit/abc',
    });
    expect(seen).toEqual([
      {
        path: '/local-admin/save-game',
        auth: 'Bearer door-token-door-token-door-token',
        body: { message: 'Glade map' },
      },
    ]);
    const info = (await (
      await fetch(`${panel.url}api/status`, { headers: { 'x-panel-token': panel.token } })
    ).json()) as { lastSave: { url: string; files: number } | null };
    expect(info.lastSave).toMatchObject({ url: 'https://github.com/o/r/commit/abc', files: 3 });
  });

  it('shows the game’s refusal as a sentence, and refuses when the server is not running', async () => {
    answer = () => ({
      status: 422,
      type: 'application/json',
      body: JSON.stringify({
        error: 'refused',
        message: 'The Save token can only read this repository.',
      }),
    });
    panel = await startPanel(manager, { port: 0 });
    const refused = await call('api/save-game', { message: '' });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: 'The Save token can only read this repository.',
    });
    inside(manager).status = 'stopped';
    seen.length = 0;
    const stopped = await call('api/save-game', {});
    expect((await stopped.json()) as unknown).toEqual({ error: 'The server is not running.' });
    expect(seen).toEqual([]);
  });

  it('hands the zip to the page as a download, and needs the panel token', async () => {
    answer = () => ({ status: 200, type: 'application/zip', body: Buffer.from('PK-zip-bytes') });
    panel = await startPanel(manager, { port: 0 });
    const res = await call('api/game-zip');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="game-opening-2026-11-08.zip"',
    );
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('PK-zip-bytes');
    const noToken = await fetch(`${panel.url}api/game-zip`, { method: 'POST', body: '{}' });
    expect(noToken.status).toBe(403);
    // The page has both buttons and its script still compiles.
    const html = await (await fetch(panel.url)).text();
    expect(html).toContain('id="save-game"');
    expect(html).toContain('id="download-game"');
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
    expect(() => new Function(script)).not.toThrow();
  });
});

describe('what the game is told for Save to GitHub', () => {
  const input = {
    databaseUrl: 'postgres://x',
    port: 3000,
    secretsKey: 'k',
    staffEmail: '',
    publicUrl: '',
    adminToken: 'a'.repeat(32),
    clientDir: 'c',
    editorDir: 'e',
  };
  it('starts the editor’s repository as the release source', () => {
    const env = gameEnv(
      { ...input, releaseRepo: 'owner/releases', engineVersion: 'server-v3' },
      {},
    );
    expect(env.RELEASE_REPO).toBe('owner/releases');
    expect(env.ENGINE_VERSION).toBe('server-v3');
    // A value from the shell the app was started in does not leak through.
    const bare = gameEnv(input, { RELEASE_REPO: 'from/shell', ENGINE_VERSION: 'shell' });
    expect(bare.RELEASE_REPO).toBeUndefined();
    expect(bare.ENGINE_VERSION).toBeUndefined();
  });
});

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineModule } from '@mmorpg/sdk';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/** The built web apps on the server's own port (B9.0b): the game at /, the editor at /editor/. */

let root: string;
let ts: TestServer;
const BUNDLE = `console.log(${JSON.stringify('the game '.repeat(400))});`;

/** A module route under /api, which the apps' pages must never shadow. */
const probe = defineModule({
  manifest: { id: 'probe', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    ctx.http.route({
      method: 'GET',
      path: '/hello',
      handler: async () => ({ status: 200, body: { hello: true } }),
    });
  },
});

async function write(path: string, text: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, text);
}

beforeAll(async () => {
  await resetDatabase();
  root = await mkdtemp(join(tmpdir(), 'web-apps-'));
  const client = join(root, 'client');
  const editor = join(root, 'editor');
  await write(join(client, 'index.html'), '<title>game</title>');
  await write(join(client, 'bundle/index-abc.js'), BUNDLE);
  await write(join(client, 'assets/lpc/manifest.json'), '{"sheets":[]}');
  await write(join(client, 'fonts/a b.ttf'), 'font');
  await write(join(client, '.env'), 'SECRET=1');
  await write(join(root, 'outside.txt'), 'not served');
  await write(join(editor, 'index.html'), '<title>editor</title>');
  await write(join(editor, 'bundle/index-def.js'), 'editor()');
  ts = testServer([probe], { clientDir: client, editorDir: editor });
  await ts.server.start();
});

afterAll(async () => {
  await ts?.server.stop();
  await rm(root, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(ts.server.url(path), { headers, redirect: 'manual' });

describe('the web apps on the server port', () => {
  it('serves the game at / and its page paths, the editor at /editor/', async () => {
    for (const path of ['/', '/account/verify', '/account/reset?token=x']) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(await res.text()).toBe('<title>game</title>');
    }
    for (const path of ['/editor/', '/editor/maps']) {
      expect(await (await get(path)).text(), path).toBe('<title>editor</title>');
    }
    const bare = await get('/editor?x=1');
    expect(bare.status).toBe(301);
    expect(bare.headers.get('location')).toBe('/editor/?x=1');
    expect(await (await get('/editor/bundle/index-def.js')).text()).toBe('editor()');
  });

  it('keeps the server routes: API, content assets, health, metrics', async () => {
    expect(await (await get('/api/probe/hello')).json()).toEqual({ hello: true });
    for (const path of ['/api', '/api/probe/missing', '/api/nothing/here']) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('content-type')).toMatch(/application\/json/);
    }
    // Content assets by hash stay the kernel's.
    const hash = await get(`/assets/${'a'.repeat(64)}.png`);
    expect([hash.status, await hash.json()]).toEqual([404, { error: 'not_found' }]);
    expect(((await (await get('/healthz')).json()) as { status: string }).status).toBe('ok');
    expect((await get('/metrics')).headers.get('content-type')).toMatch(/text\/plain/);
    // A plain GET of the socket's path is not a page.
    expect((await get('/ws')).status).toBe(404);
  });

  it('serves the art under /assets/, and names the bundle files for keeps', async () => {
    const art = await get('/assets/lpc/manifest.json');
    expect([art.status, await art.json()]).toEqual([200, { sheets: [] }]);
    expect(art.headers.get('cache-control')).toBe('no-cache');
    expect(art.headers.get('x-content-type-options')).toBe('nosniff');
    // No other site may frame the apps (security audit, 19 November).
    expect(art.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(await (await get('/fonts/a%20b.ttf')).text()).toBe('font');
    const js = await get('/bundle/index-abc.js');
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(js.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('gzips text for browsers that take it, and answers 304 to a known version', async () => {
    const node = await import('node:http');
    const raw = await new Promise<{ headers: Record<string, unknown>; body: Buffer }>(
      (done, fail) => {
        node
          .get(ts.server.url('/bundle/index-abc.js'), { headers: { 'accept-encoding': 'gzip' } })
          .on('response', (res) => {
            const parts: Buffer[] = [];
            res.on('data', (d: Buffer) => parts.push(d));
            res.on('end', () => done({ headers: res.headers, body: Buffer.concat(parts) }));
          })
          .on('error', fail);
      },
    );
    expect(raw.headers['content-encoding']).toBe('gzip');
    expect(raw.body.length).toBeLessThan(BUNDLE.length / 4);
    expect(gunzipSync(raw.body).toString()).toBe(BUNDLE);

    // A q of 0 refuses gzip; another q takes it.
    const refused = await get('/bundle/index-abc.js', { 'accept-encoding': 'gzip;q=0, br' });
    expect(refused.headers.get('content-encoding')).toBeNull();
    expect(await refused.text()).toBe(BUNDLE);
    const low = await get('/bundle/index-abc.js', { 'accept-encoding': 'gzip;q=0.5' });
    expect(low.headers.get('content-encoding')).toBe('gzip');

    const first = await get('/assets/lpc/manifest.json');
    const etag = first.headers.get('etag')!;
    expect(etag).toMatch(/^W\/"/);
    expect((await get('/assets/lpc/manifest.json', { 'if-none-match': etag })).status).toBe(304);
  });

  it('answers HEAD without a body', async () => {
    const res = await fetch(ts.server.url('/bundle/index-abc.js'), {
      method: 'HEAD',
      headers: { 'accept-encoding': 'identity' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe(String(BUNDLE.length));
    expect(await res.text()).toBe('');
  });

  it('refuses paths out of the folder, hidden files and missing files', async () => {
    for (const path of [
      '/..%2foutside.txt',
      '/assets/..%2f..%2foutside.txt',
      '/%2e%2e/outside.txt',
      '/.env',
      '/bundle/missing.js',
      '/assets/lpc/missing.png',
      '/editor/bundle/missing.js',
      '/a%00b.js',
    ]) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(await res.text(), path).not.toMatch(/not served|SECRET|<title>/);
    }
    expect((await get('/%E0%A4%A')).status).toBe(400);
    // Other methods are not served.
    expect((await fetch(ts.server.url('/'), { method: 'POST' })).status).toBe(404);
  });
});

describe('a missing build', () => {
  it('stops the start and names the folder', async () => {
    const missing = join(root, 'nothing');
    const bad = testServer([], { clientDir: missing });
    await expect(bad.server.start()).rejects.toThrow(/nothing has no index.html/);
    expect(bad.server.isRunning()).toBe(false);
  });
});

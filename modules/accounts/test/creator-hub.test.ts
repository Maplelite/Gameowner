import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import accounts from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * Painter at /painter/ on the game's own server (W0x), with the game's own website on and off: its
 * own files only, a generated config naming this game, and its spellings. (The old website's creator
 * hub, "My games" and the game's page in it, went with the old website: the game's own website shows
 * the team the Editor and Painter instead, packages/core/test/site.test.ts.)
 */

const ORIGIN = 'https://play.example.com';

let root: string;
let ts: TestServer;
let noPainter: TestServer;
let alone: TestServer;

const get = (server: TestServer, path: string) =>
  fetch(server.server.url(path), { redirect: 'manual' });
const json = async (res: Response) => (await res.json()) as Record<string, any>; // eslint-disable-line

beforeAll(async () => {
  await resetDatabase();
  root = await mkdtemp(join(tmpdir(), 'painter-'));
  await mkdir(join(root, 'client'), { recursive: true });
  await mkdir(join(root, 'editor'), { recursive: true });
  await writeFile(join(root, 'client/index.html'), '<title>game</title>');
  await writeFile(join(root, 'editor/index.html'), '<title>editor</title>');
  const base = { clientDir: join(root, 'client') };
  ts = testServer([accounts], { ...base, editorDir: join(root, 'editor'), website: true });
  noPainter = testServer([accounts], {
    ...base,
    editorDir: join(root, 'editor'),
    website: true,
    painter: false,
  });
  alone = testServer([accounts], { ...base, editorDir: join(root, 'editor') });
  await ts.server.start();
  await noPainter.server.start();
  await alone.server.start();
  await ts.server.settings.set('accounts', {
    publicUrl: ORIGIN,
    legal: { gameName: 'Mossgate Test Realm' },
  });
}, 120_000);

afterAll(async () => {
  await ts?.server.stop();
  await noPainter?.server.stop();
  await alone?.server.stop();
  await rm(root, { recursive: true, force: true });
});

describe('Painter at /painter/', () => {
  it('is served with its own files and none of the hub, docs or tools', async () => {
    const index = await get(ts, '/painter/');
    expect(index.status).toBe(200);
    expect(await index.text()).toContain('<html');
    expect((await get(ts, '/painter/src/app/main.js')).status).toBe(200);
    expect((await get(ts, '/painter/sw.js')).status).toBe(200);
    expect((await get(ts, '/painter/manifest.webmanifest')).status).toBe(200);
    for (const hidden of ['hub/index.html', 'docs/kichicreator-integration.md', 'tools/x.js']) {
      expect((await get(ts, `/painter/${hidden}`)).status).toBe(404);
    }
  });

  it('is served with the website off too, and /Painter and /painter go to /painter/', async () => {
    expect((await get(alone, '/painter/')).status).toBe(200);
    const up = await get(alone, '/Painter');
    expect(up.status).toBe(301);
    expect(up.headers.get('location')).toBe('/painter/');
    const lower = await get(alone, '/painter');
    expect(lower.headers.get('location')).toBe('/painter/');
  });

  it('is not served where it is switched off', async () => {
    expect((await get(noPainter, '/painter/')).status).toBe(404);
  });

  it("has a generated config naming this game's KichiCreator", async () => {
    const res = await get(ts, '/painter/pixel-studio.config.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const cfg = await json(res);
    expect(cfg.kichicreator).toEqual({
      api: '/api',
      assets: '/assets',
      lpc: '/assets/lpc',
      editor: '/editor/',
      label: 'Mossgate Test Realm',
    });
    expect(cfg.github).toBe(true);
  });

  it('keeps its service worker to /painter/', async () => {
    const sw = await (await get(ts, '/painter/sw.js')).text();
    expect(sw).toContain('self.registration.scope');
    // The worker file lives at /painter/, so a browser limits it to that folder.
    expect((await get(ts, '/sw.js')).status).not.toBe(200);
  });
});

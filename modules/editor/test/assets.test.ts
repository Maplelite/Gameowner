import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import accounts from '@mmorpg/module-accounts';
import world, { mapObjects, maps, objectSets, tilesets } from '@mmorpg/module-core-world';
import editor, { pngSize, sniff } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let cookie: string;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, world, editor]);
  await ts.server.start();
  cookie = await signUp(ts, 'dee@example.com');
  await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role: 'designer' });
});

afterEach(async () => {
  await ts.server.stop();
});

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(ts.server.url(`/api/editor${path}`), {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const ASSETS = resolve(import.meta.dirname, '../../../packages/client-web/public/assets');
/** The game's LPC tiles (B2.11): 8x8 cells of 32 pixels, the stone wall at tile 14. */
const sheet = (): Buffer => readFileSync(resolve(ASSETS, 'lpc-tiles/demo.png'));
/** The game's LPC object atlas (B2.13), 1024x556. */
const objectSheet = (): Buffer => readFileSync(resolve(ASSETS, 'lpc-objects/demo-objects.png'));

describe('asset library (B4.5)', () => {
  it('knows files by their first bytes, and a PNG’s size from its header', () => {
    const png = new Uint8Array(sheet());
    expect(sniff(png)).toEqual({ kind: 'image', mime: 'image/png' });
    expect(pngSize(png)).toEqual({ width: 256, height: 256 });
    expect(sniff(new TextEncoder().encode('OggS....'))).toEqual({
      kind: 'audio',
      mime: 'audio/ogg',
    });
    expect(sniff(new TextEncoder().encode('<script>alert(1)</script>'))).toBeUndefined();
    expect(sniff(new TextEncoder().encode('#!/bin/sh\nrm -rf /'))).toBeUndefined();
  });

  it('uploads an image once by hash, lists it by tag, and serves it', async () => {
    const data = sheet().toString('base64');
    const up = await call('POST', '/assets', { name: 'Forest tiles', tags: ['tiles'], data });
    expect(up.status).toBe(200);
    expect(up.body.asset).toMatchObject({
      name: 'Forest tiles',
      kind: 'image',
      mime: 'image/png',
      width: 256,
      height: 256,
      tags: ['tiles'],
      uploadedBy: 'dee@example.com',
      seeded: false,
    });
    const again = await call('POST', '/assets', { name: 'Forest tiles v2', tags: ['tiles'], data });
    expect(again.body.asset.hash).toBe(up.body.asset.hash);
    expect((await call('GET', '/assets')).body.assets).toHaveLength(1);
    expect((await call('GET', '/assets?tag=tiles')).body.assets[0].name).toBe('Forest tiles v2');
    expect((await call('GET', '/assets?tag=sounds')).body.assets).toEqual([]);
    expect((await call('GET', '/assets?q=forest')).body.assets).toHaveLength(1);

    const served = await fetch(ts.server.url(up.body.asset.url));
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await served.arrayBuffer()).equals(sheet())).toBe(true);

    const renamed = await call('PUT', `/assets/${up.body.asset.hash}`, {
      tags: ['tiles', 'forest'],
    });
    expect(renamed.body.asset.tags).toEqual(['tiles', 'forest']);
    expect((await call('DELETE', `/assets/${up.body.asset.hash}`)).body).toEqual({ ok: true });
    expect((await call('GET', '/assets')).body.assets).toEqual([]);
    // The bytes stay: published content may still name them.
    expect((await fetch(ts.server.url(up.body.asset.url))).status).toBe(200);
  });

  it('lists a file a module put in the store with a name, beside the uploads (E15)', async () => {
    const png = new Uint8Array(sheet());
    await ts.server.assets.put(png, 'image/png', { name: 'Seeded tiles', tags: ['seed', 'tiles'] });
    // The first label stays; an unnamed copy of the same bytes changes nothing.
    await ts.server.assets.put(png, 'image/png', { name: 'Other name', tags: [] });
    await ts.server.assets.put(new Uint8Array(objectSheet()), 'image/png');
    const all = (await call('GET', '/assets')).body.assets;
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      name: 'Seeded tiles',
      kind: 'image',
      width: 256,
      height: 256,
      tags: ['seed', 'tiles'],
      uploadedBy: 'seed',
      seeded: true,
    });
    expect((await fetch(ts.server.url(all[0].url))).status).toBe(200);
    expect((await call('GET', '/assets?tag=seed')).body.assets).toHaveLength(1);
    expect((await call('GET', '/assets?tag=sounds')).body.assets).toEqual([]);
    expect((await call('GET', '/assets?q=SEEDED')).body.assets).toHaveLength(1);
    expect((await call('GET', '/assets?kind=audio')).body.assets).toEqual([]);
    // Uploading the same bytes makes it the library's own, listed once.
    const up = await call('POST', '/assets', {
      name: 'Mine',
      data: Buffer.from(png).toString('base64'),
    });
    const after = (await call('GET', '/assets')).body.assets;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ name: 'Mine', hash: up.body.asset.hash });
  });

  it('refuses files that are not images or sounds', async () => {
    const page = Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
    expect(await call('POST', '/assets', { name: 'x.png', data: page })).toMatchObject({
      status: 415,
      body: { error: 'unsupported_file' },
    });
  });
});

describe('tilesets (B4.5)', () => {
  it('checks tile flags against the image and maps against their tileset', async () => {
    const a = { author: 'test' };
    const c = ts.server.content;
    const image = (await ts.server.assets.put(new Uint8Array(sheet()), 'image/png')).hash;
    const forest = tilesets.schema.parse({
      key: 'forest',
      image,
      columns: 8,
      rows: 8,
      cell_px: 32,
      tiles: [{ id: 14, name: 'stone', solid: true, height: 48 }],
    });
    await c.saveDraft(tilesets, forest, a);
    await c.saveDraft(
      maps,
      maps.schema.parse({ id: 1, width: 4, height: 4, tilesets: ['forest'] }),
      a,
    );
    await c.saveDraft(
      maps,
      maps.schema.parse({ id: 2, width: 4, height: 4, tilesets: ['jungle'] }),
      a,
    );
    await c.saveDraft(
      tilesets,
      tilesets.schema.parse({
        key: 'broken',
        image,
        columns: 8,
        rows: 8,
        cell_px: 32,
        tiles: [
          { id: 64, frames: 2 },
          { id: 1, wall: 65 },
        ],
      }),
      a,
    );
    const issues = (await c.validate()).map((i) => `${i.key}: ${i.message}`).sort();
    expect(issues).toEqual([
      '2: unknown tileset jungle',
      'broken: tile 1 names tile 65, outside the image',
      'broken: tile 64 is outside the image',
    ]);
    await c.deleteDraft(maps, 2, 'test');
    await c.deleteDraft(tilesets, 'broken', 'test');
    expect((await c.publish(a)).issues).toEqual([]);

    // The client gets the map's tileset with its image URL.
    const res = await fetch(ts.server.url('/api/core-world/maps/1'));
    const body = (await res.json()) as {
      tilesets: ({ key: string; url: string; tiles: unknown[] } | null)[];
    };
    expect(body.tilesets[0]).toMatchObject({ key: 'forest', url: `/assets/${image}.png` });
    expect(body.tilesets[0]!.tiles).toEqual([
      expect.objectContaining({ id: 14, solid: true, height: 48 }),
    ]);
  });
});

describe('object sets (B4.5b)', () => {
  it('checks objects against their image, placed objects against sets and maps', async () => {
    const a = { author: 'test' };
    const c = ts.server.content;
    const image = (await ts.server.assets.put(new Uint8Array(objectSheet()), 'image/png')).hash;
    // The LPC oak as the atlas has it, and one cut past the image's right edge.
    const oak = { sprite: { x: 430, y: 0, w: 170, h: 187 }, foot: { x: 110, y: 187 } };
    const trees = objectSets.schema.parse({
      key: 'trees',
      image,
      width: 1024,
      height: 556,
      objects: [
        { id: 'oak', kind: 'tree', ...oak },
        { id: 'bad', sprite: { x: 900, y: 0, w: 170, h: 187 }, foot: { x: 110, y: 187 } },
      ],
    });
    await c.saveDraft(objectSets, trees, a);
    await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 4, height: 4 }), a);
    const placed = (id: number, x: number, object = 'oak', set = 'trees') =>
      c.saveDraft(mapObjects, mapObjects.schema.parse({ id, map: 1, set, object, x, y: 40 }), a);
    await placed(1, 40);
    await placed(2, 500);
    await placed(3, 40, 'pine');
    await placed(4, 40, 'oak', 'rocks');
    expect((await c.validate()).map((i) => `${i.key}: ${i.message}`).sort()).toEqual([
      '2: the object is outside its map',
      '3: object set trees has no object pine',
      '4: unknown object set rocks',
      'trees: object bad reaches outside the image',
    ]);
    for (const id of [2, 3, 4]) await c.deleteDraft(mapObjects, id, 'test');
    await c.saveDraft(objectSets, { ...trees, objects: trees.objects.slice(0, 1) }, a);
    expect((await c.publish(a)).issues).toEqual([]);

    const body = (await (await fetch(ts.server.url('/api/core-world/maps/1'))).json()) as {
      objects: unknown[];
      objectSets: { key: string; url: string }[];
    };
    expect(body.objects).toEqual([{ set: 'trees', object: 'oak', x: 40, y: 40 }]);
    expect(body.objectSets).toEqual([
      expect.objectContaining({ key: 'trees', url: `/assets/${image}.png` }),
    ]);
  });
});

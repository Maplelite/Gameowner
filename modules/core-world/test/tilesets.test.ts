import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decodeChunks,
  MapGrid,
  tileCellOf,
  tileRef,
  tileSetOf,
  type ContentRow,
} from '@mmorpg/sdk';
import { readTiledTerrains } from '@mmorpg/shared';
import world, { chunkRows, mapChunks, maps, tilesets } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
const a = { author: 'test' };

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([world]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

const tileset = (key: string, hash: string, columns = 4, rows = 4) =>
  tilesets.schema.parse({ key, image: hash.repeat(64), columns, rows, cell_px: 32 });

const grid = (paint: (g: MapGrid) => void) => {
  const g = new MapGrid({ width: 4, height: 4, tileSize: 32 });
  paint(g);
  return g;
};

async function publishMap(g: MapGrid, extra: Partial<ContentRow<typeof maps>> = {}) {
  await ts.server.content.saveDraft(tilesets, tileset('forest', 'a'), a);
  await ts.server.content.saveDraft(tilesets, tileset('town', 'b', 2, 2), a);
  await ts.server.content.saveDraft(
    maps,
    maps.schema.parse({ id: 1, width: 4, height: 4, ...extra }),
    a,
  );
  for (const row of chunkRows(1, g)) await ts.server.content.saveDraft(mapChunks, row, a);
  return ts.server.content.publish(a);
}

const errors = (r: { issues: { key?: string; message: string; severity: string }[] }) =>
  r.issues.filter((i) => i.severity === 'error').map((i) => `${i.key}: ${i.message}`);

describe('a tile says which of the map tilesets it is from', () => {
  it('packs the set above the cell, so one tileset keeps its plain cell numbers', () => {
    expect(tileRef(0, 14)).toBe(14);
    expect(tileSetOf(tileRef(2, 9))).toBe(2);
    expect(tileCellOf(tileRef(2, 9))).toBe(9);
  });

  it('moves the single tileset of an old map to the first of its list', () => {
    const migrate = maps.migrations![2]!;
    const old = { id: 5, name: '', width: 4, height: 4, tile_size: 32, tileset: 'forest' };
    expect(maps.schema.parse(migrate(old)).tilesets).toEqual(['forest']);
    expect(maps.schema.parse(migrate({ ...old, tileset: '' })).tilesets).toEqual(['']);
    // A row the database migration already filled keeps its list.
    expect(maps.schema.parse(migrate({ ...old, tilesets: ['forest'] })).tilesets).toEqual([
      'forest',
    ]);
    expect(migrate(old)).not.toHaveProperty('tileset');
  });

  it('keeps the tiles of an old map: their ids are cells of its one tileset', () => {
    const g = grid((m) => {
      m.setTile('ground0', 1, 1, 14);
      m.setWall(2, 2, 3);
    });
    const loaded = decodeChunks(
      g.size,
      chunkRows(1, g).map((r) => ({
        layer: r.layer as never,
        cx: r.cx,
        cy: r.cy,
        data: Uint8Array.from(Buffer.from(r.data)),
      })),
    );
    expect(loaded.tile('ground0', 1, 1)).toBe(14);
    expect(tileSetOf(14)).toBe(0);
    expect(loaded.wallAt(2, 2)).toBe(3);
  });
});

describe('a map with two tilesets (server)', () => {
  it('publishes and is served with both, in order', async () => {
    const g = grid((m) => {
      m.setTile('ground0', 0, 0, tileRef(0, 14));
      m.setTile('ground0', 1, 0, tileRef(1, 4));
      m.setTile('ground1', 1, 0, tileRef(2, 16));
    });
    const result = await publishMap(g, { tilesets: ['', 'town', 'forest'] });
    expect(errors(result)).toEqual([]);
    const body = (await (await fetch(ts.server.url('/api/core-world/maps/1'))).json()) as {
      hash: string;
      map: { tilesets: string[] };
      tilesets: ({ key: string } | null)[];
    };
    expect(body.map.tilesets).toEqual(['', 'town', 'forest']);
    expect(body.tilesets.map((t) => t && t.key)).toEqual([null, 'town', 'forest']);

    // The hash covers every tileset: changing the second one changes it.
    await ts.server.content.saveDraft(tilesets, { ...tileset('town', 'c', 2, 2) }, a);
    await ts.server.content.publish(a);
    const again = (await (await fetch(ts.server.url('/api/core-world/maps/1'))).json()) as {
      hash: string;
    };
    expect(again.hash).not.toBe(body.hash);
  });

  it('refuses a tile from a tileset the map does not list', async () => {
    const g = grid((m) => {
      m.setTile('ground0', 2, 1, tileRef(1, 2));
      m.setWall(0, 3, tileRef(3, 1));
    });
    expect(errors(await publishMap(g, { tilesets: ['forest'] }))).toEqual([
      '1: tile 2,1: ground0 tile 4098 is from tileset 1, which the map does not list',
      '1: tile 0,3: wall tile 12289 is from tileset 3, which the map does not list',
    ]);
  });

  it('checks a tile against the size of its own tileset', async () => {
    const g = grid((m) => m.setTile('ground0', 0, 0, tileRef(1, 5)));
    expect(errors(await publishMap(g, { tilesets: ['forest', 'town'] }))).toEqual([
      '1: tile 0,0: ground0 tile 4101 is outside the tileset (4 tiles)',
    ]);
  });

  it('refuses a tileset listed twice', async () => {
    expect(
      errors(
        await publishMap(
          grid(() => {}),
          { tilesets: ['forest', 'forest'] },
        ),
      ),
    ).toEqual(['1: tileset forest is listed twice']);
  });
});

describe('tileset terrains (E14)', () => {
  const v7 = () =>
    readFileSync(
      new URL('../../../assets/lpc-packs/lpc-terrains/terrain-v7.tsx', import.meta.url),
      'utf8',
    );
  const warnings = (r: { issues: { key?: string; message: string; severity: string }[] }) =>
    r.issues.filter((i) => i.severity === 'warning').map((i) => `${i.key}: ${i.message}`);

  it('is empty on a tileset that has none', () => {
    expect(tileset('plain', 'a').terrains).toEqual([]);
  });

  it('stores and serves a tileset with the 34 terrains of terrain-v7, and publishes it', async () => {
    const { terrains } = readTiledTerrains(v7());
    expect(terrains).toHaveLength(34);
    const row = tilesets.schema.parse({
      key: 'terrain-v7',
      image: 'c'.repeat(64),
      columns: 32,
      rows: 64,
      cell_px: 32,
      terrains,
    });
    await ts.server.content.saveDraft(tilesets, row, a);
    const result = await ts.server.content.publish(a);
    expect(errors(result)).toEqual([]);
    // Only the three terrains the sheet draws as a fill alone have gaps worth a word.
    expect(warnings(result)).toHaveLength(3);
    const stored = (await ts.server.content.draft(tilesets, 'terrain-v7'))!.row;
    expect(stored.terrains).toEqual(terrains);
    expect(stored.terrains[0]).toMatchObject({ name: 'Dirt_Tan' });
  });

  it('refuses a terrain with no fill, a repeated name and a tile outside the image', async () => {
    const row = tilesets.schema.parse({
      key: 'bad',
      image: 'd'.repeat(64),
      columns: 2,
      rows: 2,
      cell_px: 32,
      terrains: [
        { name: 'Sand', fill: [], tiles: [{ id: 2, corners: 3 }] },
        { name: 'Grass', fill: [1, 9], tiles: [] },
        { name: 'Grass', fill: [1], tiles: [] },
      ],
    });
    await ts.server.content.saveDraft(tilesets, row, a);
    expect(errors(await ts.server.content.publish(a))).toEqual([
      'bad: terrain Sand has no fill tile',
      'bad: terrain Grass names tile 9, outside the image',
      'bad: terrain Grass is listed twice',
    ]);
  });

  it('says the fallback for a corner set a terrain has no tile for', async () => {
    const row = tilesets.schema.parse({
      key: 'gappy',
      image: 'e'.repeat(64),
      columns: 3,
      rows: 3,
      cell_px: 32,
      terrains: [{ name: 'Sand', fill: [1], tiles: [{ id: 2, corners: 8 }] }],
    });
    await ts.server.content.saveDraft(tilesets, row, a);
    const result = await ts.server.content.publish(a);
    expect(errors(result)).toEqual([]);
    expect(warnings(result)[0]).toMatch(
      /^gappy: terrain Sand has no tile for TL.*the tile with the most/,
    );
  });

  it('refuses a corner set that is all or none of the corners', () => {
    const bad = (corners: number) =>
      tilesets.schema.safeParse({
        key: 'x',
        image: 'a'.repeat(64),
        columns: 2,
        rows: 2,
        cell_px: 32,
        terrains: [{ name: 'T', fill: [1], tiles: [{ id: 2, corners }] }],
      }).success;
    expect([bad(0), bad(15), bad(1), bad(14)]).toEqual([false, false, true, true]);
  });
});

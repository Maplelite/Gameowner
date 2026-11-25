import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MapGrid, planRoof, unpackRoof, type ContentRow, type RoofPlan } from '@mmorpg/sdk';
import world, { chunkRows, mapChunks, maps, portals, tilesets } from '../src/index.js';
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

const EAVE = 112;

/**
 * A street of 16 x 12 tiles at ground 16 with a house on tiles 5..7 x 3..5: walls raised to
 * the eave and solid, a door at the foot of the middle of its front, a hip roof in red roof
 * tiles (the starter tileset's 24).
 */
function street(plan: Partial<RoofPlan> = {}): MapGrid {
  const g = new MapGrid({ width: 16, height: 12, tileSize: 32 });
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 16; x++) {
      g.setHeight(x, y, 16);
      g.setTile('ground0', x, y, 1);
    }
  planRoof(
    {
      x0: 5,
      y0: 3,
      x1: 7,
      y1: 5,
      shape: 'hip',
      ridge: 'x',
      eave: EAVE,
      pitch: 32,
      height: 32,
      ...plan,
    },
    (tx, ty, packed) => {
      g.setHeight(tx, ty, EAVE);
      g.setTile('ground0', tx, ty, 28);
      g.setRoof(tx, ty, packed);
      g.setTile('overhead', tx, ty, 24);
      for (let cy = ty * 2; cy < ty * 2 + 2; cy++)
        for (let cx = tx * 2; cx < tx * 2 + 2; cx++) g.setSolidCell(cx, cy, true);
    },
  );
  g.setWall(6, 5, 30);
  return g;
}

const map = (id: number, extra: Partial<ContentRow<typeof maps>> = {}) =>
  maps.schema.parse({ id, width: 16, height: 12, ...extra });

async function publishMap(g: MapGrid, extra: Partial<ContentRow<typeof maps>> = {}) {
  await ts.server.content.saveDraft(maps, map(1, extra), a);
  for (const row of chunkRows(1, g)) await ts.server.content.saveDraft(mapChunks, row, a);
  return ts.server.content.publish(a);
}

const messages = (r: { issues: { key?: string; message: string; severity: string }[] }) =>
  r.issues.map((i) => `${i.severity} ${i.key}: ${i.message}`);

describe('buildings (B2.18)', () => {
  it('publishes a house and serves its wall and roof layers with the map', async () => {
    expect((await publishMap(street())).issues).toEqual([]);
    const res = await fetch(ts.server.url('/api/core-world/maps/1'));
    const body = (await res.json()) as { chunks: { layer: string; data: string }[] };
    const layers = new Set(body.chunks.map((c) => c.layer));
    expect(layers.has('wall')).toBe(true);
    expect(layers.has('roof')).toBe(true);
    const roof = (await ts.server.content.draft(mapChunks, '1.roof.0.0'))!.row;
    expect(roof.data.length).toBeGreaterThan(4);
  });

  it('refuses a roof that rises past the highest height', async () => {
    const result = await publishMap(street({ eave: 240 }));
    expect(messages(result)).toContain(
      'error 1: tile 5,3: the roof rises to 272, past the highest height (255)',
    );
  });

  it('refuses a roof of an unknown shape', async () => {
    const g = street();
    g.setRoof(6, 4, g.roofAt(6, 4) | (3 << 14));
    expect(messages(await publishMap(g))).toEqual([
      'error 1: tile 6,4: the roof has an unknown shape (gable 3)',
    ]);
  });

  it('warns about a roof with no roof tile on the overhead layer', async () => {
    const g = street();
    g.setTile('overhead', 6, 4, 0);
    expect(messages(await publishMap(g))).toEqual([
      'warning 1: tile 6,4: a roof has no roof tile on the overhead layer here, so it does not show',
    ]);
  });

  it('refuses tiles outside the tileset, walls and roofs included', async () => {
    const g = street();
    g.setWall(5, 5, 65);
    g.setTile('overhead', 7, 3, 99);
    const result = messages(await publishMap(g));
    expect(result).toEqual(
      expect.arrayContaining([
        'error 1: tile 5,5: wall tile 65 is outside the tileset (64 tiles)',
        'error 1: tile 7,3: overhead tile 99 is outside the tileset (64 tiles)',
      ]),
    );
    // A map's own tileset sets the limit.
    await ts.server.content.saveDraft(
      tilesets,
      tilesets.schema.parse({
        key: 'town',
        image: 'a'.repeat(64),
        columns: 10,
        rows: 10,
        cell_px: 32,
      }),
      a,
    );
    expect(messages(await publishMap(g, { tilesets: ['town'] }))).toEqual([]);
  });

  it('refuses a door portal no one can reach, and takes one on the street in front', async () => {
    const g = street();
    const door = (id: number, x: number, y: number, radius = 12) =>
      portals.schema.parse({
        id,
        map: 1,
        x,
        y,
        radius,
        target_map: 1,
        target_x: 40,
        target_y: 40,
      });
    // Inside the house, every cell around it is wall.
    await ts.server.content.saveDraft(portals, door(1, 6 * 32 + 16, 4 * 32 + 16), a);
    // In the door's own tile: open ground is 16 pixels away, but a body (8 pixels round)
    // keeps its centre 24 away, past the radius.
    await ts.server.content.saveDraft(portals, door(3, 6 * 32 + 16, 5 * 32 + 16, 20), a);
    // On the street in front of the door, where a body fits.
    await ts.server.content.saveDraft(portals, door(2, 6 * 32 + 16, 6 * 32 + 8), a);
    expect(messages(await publishMap(g))).toEqual([
      'error 1: no one can reach the portal: no player fits within its radius',
      'error 3: no one can reach the portal: no player fits within its radius',
    ]);
  });

  it('stacks wall tiles in a tileset: the tile above, inside the image', async () => {
    const parse = (above?: number | null) =>
      tilesets.schema.parse({
        key: 'town',
        image: 'a'.repeat(64),
        columns: 4,
        rows: 4,
        cell_px: 32,
        tiles: [{ id: 3, ...(above === undefined ? {} : { above }) }],
      });
    // Tilesets saved before buildings have no stacks.
    expect(parse().tiles[0]!.above).toBeNull();
    expect(parse(7).tiles[0]!.above).toBe(7);
    await ts.server.content.saveDraft(tilesets, parse(17), a);
    expect((await ts.server.content.validate()).map((i) => i.message)).toEqual([
      'tile 3 names tile 17, outside the image',
    ]);
  });

  it('keeps roofs out of the ground: the house stands, the roof is only drawn', () => {
    const g = street();
    expect(unpackRoof(g.roofAt(6, 4))).toEqual({ eave: EAVE, rise: 32, gable: 0 });
    expect(g.heightAt(6, 4)).toBe(EAVE);
  });
});

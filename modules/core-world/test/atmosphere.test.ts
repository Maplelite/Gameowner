import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MapGrid, type ContentRow } from '@mmorpg/sdk';
import world, { chunkRows, mapChunks, maps, objectSets, regions, tilesets } from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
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

const grid = () => new MapGrid({ width: 8, height: 8, tileSize: 32 });
const map = (id: number, extra: Partial<ContentRow<typeof maps>> = {}) =>
  maps.schema.parse({ id, width: 8, height: 8, ...extra });

/** The garden of the owner's shots: low sun from the south-south-east, pale mist, glow. */
const GARDEN = {
  sun: { azimuth: 165, elevation: 42, shadows: 0.45, shading: 0.5 },
  fog: { color: '#d4d6ce', density: 0.7, start: 3, height: 2 },
  depth_of_field: { blur: 5 },
  shafts: { intensity: 0.6 },
  glow: { bloom: 1, lights: 0.4 },
  particles: [{ kind: 'motes' }, { kind: 'petals', count: 12 }],
};

async function mapBody(id: number) {
  const res = await fetch(ts.server.url(`/api/core-world/maps/${id}`));
  return ((await res.json()) as { map: ContentRow<typeof maps> }).map;
}

describe('map atmosphere (B2.17)', () => {
  it('has every effect off by default, so a map without settings looks as before', () => {
    const { atmosphere } = map(1);
    expect(atmosphere.sun).toMatchObject({ shadows: 0, shading: 0 });
    expect(atmosphere.fog).toMatchObject({ density: 0, ground: 0 });
    expect(atmosphere.depth_of_field.blur).toBe(0);
    expect(atmosphere.shafts.intensity).toBe(0);
    expect(atmosphere.glow).toMatchObject({ bloom: 0, lights: 0 });
    expect(atmosphere.particles).toEqual([]);
  });

  it('fills the defaults into maps stored before schema version 2', () => {
    const v1 = maps.migrations![1]!({ id: 4, width: 8, height: 8, atmosphere: null });
    expect(maps.schema.parse(v1).atmosphere).toEqual(map(1).atmosphere);
  });

  it('serves the settings with the map; maps stored before them load with every effect off', async () => {
    await ts.server.content.saveDraft(maps, map(1, { atmosphere: GARDEN } as never), a);
    await ts.server.content.saveDraft(maps, map(2), a);
    for (const id of [1, 2])
      for (const row of chunkRows(id, grid())) await ts.server.content.saveDraft(mapChunks, row, a);
    expect((await ts.server.content.publish(a)).issues).toEqual([]);

    const garden = await mapBody(1);
    expect(garden.atmosphere.sun).toMatchObject({ azimuth: 165, elevation: 42, shadows: 0.45 });
    expect(garden.atmosphere.fog).toMatchObject({ color: '#d4d6ce', density: 0.7, max: 0.9 });
    expect(garden.atmosphere.particles).toEqual([
      { kind: 'motes', count: 40, color: '', size: 1, speed: 1, region: 0 },
      { kind: 'petals', count: 12, color: '', size: 1, speed: 1, region: 0 },
    ]);
    expect((await mapBody(2)).atmosphere).toEqual(map(2).atmosphere);

    // A version published before the column existed: schema version 1, the column's default.
    await withClient((db) =>
      db.query(`UPDATE core_world_maps SET schema_version = 1, atmosphere = DEFAULT WHERE id = 1`),
    );
    await ts.server.content.loadActive();
    expect((await mapBody(1)).atmosphere).toEqual(map(1).atmosphere);
  });

  it('refuses colours that are not #rrggbb and values out of range', async () => {
    const save = (atmosphere: unknown) =>
      ts.server.content.saveDraft(maps, { ...map(1), atmosphere } as never, a);
    await expect(save({ fog: { color: 'grey' } })).rejects.toThrow(/colour like #d4d6ce/);
    await expect(save({ depth_of_field: { blur: 40 } })).rejects.toThrow();
    await expect(save({ sun: { elevation: 0 } })).rejects.toThrow();
    await expect(save({ particles: [{ kind: 'snow' }] })).rejects.toThrow();
    await expect(save({ particles: Array(5).fill({ kind: 'motes' }) })).rejects.toThrow();
    await expect(save({ particles: [{ kind: 'motes', color: '#fff6dc' }] })).resolves.toBeTruthy();
  });

  it('lets particles drift in one region of the map, a region the map has', async () => {
    const square = new MapGrid({ width: 8, height: 8, tileSize: 32 });
    for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) square.setRegion(x, y, 3);
    const fireflies = (region: number) => ({ particles: [{ kind: 'fireflies', region }] });
    await ts.server.content.saveDraft(maps, map(1, { atmosphere: fireflies(3) } as never), a);
    await ts.server.content.saveDraft(maps, map(2, { atmosphere: fireflies(9) } as never), a);
    for (const row of chunkRows(1, square)) await ts.server.content.saveDraft(mapChunks, row, a);
    for (const row of chunkRows(2, grid())) await ts.server.content.saveDraft(mapChunks, row, a);
    await ts.server.content.saveDraft(
      regions,
      regions.schema.parse({ id: 3, map: 1, kind: 'grove' }),
      a,
    );
    const issues = (await ts.server.content.validate()).map((i) => `${i.key}: ${i.message}`);
    expect(issues).toEqual(['2: fireflies drift in region 9, which is not a region of this map']);
  });

  it('keeps an object glow inside its sprite and starts a shaft from a glow', async () => {
    const lamp = {
      label: 'Lamp',
      sprite: { x: 0, y: 0, w: 32, h: 96 },
      foot: { x: 16, y: 96 },
      glow: { x: 4, y: 2, w: 24, h: 18 },
      light: { radius: 80 },
    };
    await ts.server.content.saveDraft(
      objectSets,
      objectSets.schema.parse({
        key: 'lamps',
        image: 'a'.repeat(64),
        width: 64,
        height: 96,
        objects: [
          { id: 'lamp', ...lamp, shaft: {} },
          { id: 'wide', ...lamp, glow: { x: 20, y: 2, w: 24, h: 18 } },
          { id: 'dark', ...lamp, glow: null, shaft: {} },
        ],
      }),
      a,
    );
    const issues = (await ts.server.content.validate()).map((i) => `${i.key}: ${i.message}`);
    expect(issues.sort()).toEqual([
      'lamps: object dark: a light shaft needs a glow to start from',
      'lamps: object wide: its glow is outside its sprite',
    ]);
    const lampRow = objectSets.schema.parse({
      key: 'x',
      image: 'a'.repeat(64),
      width: 64,
      height: 96,
      objects: [{ id: 'lamp', ...lamp }],
    }).objects[0]!;
    expect(lampRow.glow).toEqual({ x: 4, y: 2, w: 24, h: 18, strength: 1.5 });
    expect(lampRow.light).toEqual({ radius: 80, color: '#ffd8b0', intensity: 1 });
    expect(lampRow.shaft).toBeNull();
  });

  it('marks emissive tiles in a tileset', () => {
    const row = (emissive?: number) =>
      tilesets.schema.parse({
        key: 'glass',
        image: 'a'.repeat(64),
        columns: 4,
        rows: 4,
        cell_px: 32,
        tiles: [{ id: 3, ...(emissive === undefined ? {} : { emissive }) }],
      }).tiles[0]!.emissive;
    expect(row()).toBe(0);
    expect(row(2)).toBe(2);
    expect(() => row(9)).toThrow();
  });
});

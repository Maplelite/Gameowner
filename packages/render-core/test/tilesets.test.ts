import { describe, expect, it } from 'vitest';
import { MapGrid, tileRef } from '@mmorpg/shared';
import { buildCliffs, buildTileLayer, mergeTilesets, tileUv, type Tileset } from '../src/index.js';

/** Two small tilesets: 4 x 2 cells of 16 pixels, and 2 x 2 cells of 32 pixels. */
const forest: Tileset = {
  columns: 4,
  rows: 2,
  cellPx: 16,
  wallTile: 8,
  walls: { 1: 7 },
  animated: {},
};
const town: Tileset = {
  columns: 2,
  rows: 2,
  cellPx: 32,
  wallTile: 4,
  animated: { 1: { frames: 2, frameMs: 100 } },
  emissive: { 3: 1 },
};

describe('tilesets of one map in one atlas', () => {
  const { tileset, places } = mergeTilesets([forest, town]);

  it('stacks the images, scaled to the largest cell', () => {
    expect(tileset).toMatchObject({ columns: 4, rows: 4, cellPx: 32 });
    expect(places).toEqual([
      { x: 0, y: 0, width: 128, height: 64 },
      { x: 0, y: 64, width: 64, height: 64 },
    ]);
  });

  it('finds a tile of each set in its own image', () => {
    const half = 0.5 / 128;
    // Forest cell 5 is column 0, row 1 of the first image: the second row of four.
    const f = tileUv(tileset, tileRef(0, 5));
    expect(f.u0).toBeCloseTo(half, 9);
    expect(f.v1).toBeCloseTo(1 - 0.25 - half, 9);
    // Town cell 3 is column 0, row 1 of the second image, the fourth row of the atlas.
    const t = tileUv(tileset, tileRef(1, 3));
    expect(t.u0).toBeCloseTo(half, 9);
    expect(t.v1).toBeCloseTo(1 - 0.75 - half, 9);
    expect(t.v0).toBeCloseTo(0 + half, 9);
    // A cell past a set's own size is not borrowed from the next set.
    expect(() => tileUv(tileset, tileRef(0, 9))).toThrow(RangeError);
    expect(() => tileUv(tileset, tileRef(2, 1))).toThrow(RangeError);
  });

  it('keeps each tile its own set flags', () => {
    expect(tileset.animated).toEqual({ [tileRef(1, 1)]: { frames: 2, frameMs: 100 } });
    expect(tileset.emissive).toEqual({ [tileRef(1, 3)]: 1 });
    expect(tileset.walls).toEqual({ [tileRef(0, 1)]: tileRef(0, 7) });
  });

  it('draws each tile of a map from the right cell, and walls from the set of the ground', () => {
    const g = new MapGrid({ width: 4, height: 4, tileSize: 32 });
    g.setTile('ground0', 0, 0, tileRef(0, 6));
    g.setTile('ground0', 1, 0, tileRef(1, 4));
    const quads = buildTileLayer(g, tileset, 'ground0', 0, 0);
    expect(quads.indices.length).toBe(12);
    const first = tileUv(tileset, tileRef(0, 6));
    const second = tileUv(tileset, tileRef(1, 4));
    expect(quads.uvs.slice(0, 2)).toEqual([first.u0, first.v0]);
    expect(quads.uvs.slice(8, 10)).toEqual([second.u0, second.v0]);

    // Raised town ground shows the town's wall face, raised forest ground the forest's.
    g.setHeight(1, 0, 32);
    g.setHeight(0, 0, 32);
    const walls = buildCliffs(g, tileset, 0, 0);
    const uvs = new Set<string>();
    for (let i = 0; i < walls.uvs.length; i += 2) uvs.add(`${walls.uvs[i]},${walls.uvs[i + 1]}`);
    const forestWall = tileUv(tileset, tileRef(0, 8));
    const townWall = tileUv(tileset, tileRef(1, 4));
    expect(uvs.has(`${forestWall.u0},${forestWall.v0}`)).toBe(true);
    expect(uvs.has(`${townWall.u0},${townWall.v0}`)).toBe(true);
  });

  it('lists the terrains of each tileset with the ids of its place in the map', () => {
    const block = { name: 'Sand', fill: [3], tiles: [{ id: 2, corners: 8 }] };
    const merged = mergeTilesets([
      { ...forest, terrains: [block] },
      { ...town, terrains: [block] },
    ]).tileset;
    expect(merged.terrains).toEqual([
      { name: 'Sand', fill: [3], tiles: [{ id: 2, corners: 8 }] },
      { name: 'Sand', fill: [tileRef(1, 3)], tiles: [{ id: tileRef(1, 2), corners: 8 }] },
    ]);
  });

  it('leaves a single tileset as it was', () => {
    const one = mergeTilesets([forest]);
    expect(one.tileset).toBe(forest);
    expect(tileUv(forest, 5)).toEqual(tileUv(one.tileset, tileRef(0, 5)));
  });
});

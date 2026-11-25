import { describe, expect, it } from 'vitest';
import {
  decodeChunk,
  decodeChunks,
  encodeChunks,
  LAYERS,
  MapFormatError,
  MapGrid,
  rleDecode,
  rleEncode,
  TILE_LAYERS,
} from '../src/index.js';

/** Deterministic pseudo-random numbers so failures reproduce. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

function randomGrid(width: number, height: number, tileSize: number, seed: number): MapGrid {
  const g = new MapGrid({ width, height, tileSize });
  const r = rng(seed);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Mostly runs, some noise, like painted maps.
      for (const layer of TILE_LAYERS)
        if (r() < 0.3) g.setTile(layer, x, y, 1 + Math.floor(r() * 4000));
      g.setHeight(x, y, r() < 0.2 ? Math.floor(r() * 255) : 0);
      g.setRamp(x, y, r() < 0.05);
      g.setRegion(x, y, r() < 0.1 ? 1 + Math.floor(r() * 50) : 0);
      g.setWall(x, y, r() < 0.05 ? 1 + Math.floor(r() * 4000) : 0);
      g.setRoof(x, y, r() < 0.1 ? 1 + Math.floor(r() * 65000) : 0);
    }
  }
  for (let cy = 0; cy < g.cellHeight; cy++)
    for (let cx = 0; cx < g.cellWidth; cx++) g.setSolidCell(cx, cy, r() < 0.15);
  return g;
}

function expectSame(a: MapGrid, b: MapGrid) {
  for (const layer of TILE_LAYERS) expect(b.tiles[layer]).toEqual(a.tiles[layer]);
  expect(b.height).toEqual(a.height);
  expect(b.ramp).toEqual(a.ramp);
  expect(b.region).toEqual(a.region);
  expect(b.collision).toEqual(a.collision);
  expect(b.wall).toEqual(a.wall);
  expect(b.roof).toEqual(a.roof);
}

describe('run-length encoding', () => {
  it('round-trips runs and noise', () => {
    const values = new Uint16Array([0, 0, 0, 5, 5, 65535, 1, 1, 1, 1, 0]);
    expect(rleDecode(rleEncode(values), (n) => new Uint16Array(n), 100)).toEqual(values);
    expect(rleDecode(rleEncode(new Uint8Array(0)), (n) => new Uint8Array(n), 10)).toEqual(
      new Uint8Array(0),
    );
  });

  it('compresses a uniform chunk to a few bytes', () => {
    expect(rleEncode(new Uint16Array(256)).length).toBeLessThanOrEqual(5);
  });

  it('rejects corrupt or oversized data', () => {
    expect(() => rleDecode(new Uint8Array([4, 5, 1]), (n) => new Uint8Array(n), 10)).toThrow(
      /corrupt/,
    );
    expect(() => rleDecode(new Uint8Array([4, 0, 1]), (n) => new Uint8Array(n), 10)).toThrow(
      /corrupt/,
    );
    expect(() => rleDecode(rleEncode(new Uint8Array(20)), (n) => new Uint8Array(n), 10)).toThrow(
      /exceeds/,
    );
  });
});

describe('map grid', () => {
  it('reads and writes every layer and treats outside cells as solid', () => {
    const g = new MapGrid({ width: 4, height: 3, tileSize: 32 });
    g.setTile('ground1', 2, 1, 77);
    g.setHeight(1, 1, 300);
    g.setSolidCell(5, 3, true);
    expect(g.tile('ground1', 2, 1)).toBe(77);
    expect(g.tile('ground1', 9, 9)).toBe(0);
    expect(g.heightAt(1, 1)).toBe(255);
    expect(g.cellWidth).toBe(8);
    expect(g.solidAt(5 * 16 + 3, 3 * 16 + 15)).toBe(true);
    expect(g.solidAt(10, 10)).toBe(false);
    expect(g.solidAt(-1, 10)).toBe(true);
    expect(g.solidAt(g.pixelWidth, 10)).toBe(true);
  });

  it('validates its size', () => {
    expect(() => new MapGrid({ width: 257, height: 1, tileSize: 32 })).toThrow(MapFormatError);
    expect(() => new MapGrid({ width: 1, height: 0, tileSize: 32 })).toThrow(MapFormatError);
    expect(() => new MapGrid({ width: 1, height: 1, tileSize: 24 })).toThrow(/multiple of 16/);
  });
});

describe('chunks', () => {
  it('round-trips maps whose size is not a multiple of the chunk size', () => {
    for (const [w, h, ts] of [
      [40, 23, 32],
      [16, 16, 16],
      [17, 1, 48],
    ] as const) {
      const g = randomGrid(w, h, ts, w * h);
      const blobs = encodeChunks(g);
      expect(blobs).toHaveLength(LAYERS.length * g.chunksX * g.chunksY);
      expectSame(g, decodeChunks(g.size, blobs));
    }
  });

  it('stores a full 256x256 map as 16x16-tile chunks per layer', () => {
    const empty = new MapGrid({ width: 256, height: 256, tileSize: 32 });
    const blobs = encodeChunks(empty);
    expect(blobs).toHaveLength(LAYERS.length * 256);
    expect(blobs.reduce((n, b) => n + b.data.length, 0)).toBeLessThan(LAYERS.length * 256 * 6);
    const busy = randomGrid(256, 256, 32, 7);
    expectSame(busy, decodeChunks(busy.size, encodeChunks(busy)));
  });

  it('updates one chunk in place, which is how the editor saves an edit', () => {
    const g = randomGrid(48, 48, 32, 3);
    const copy = decodeChunks(g.size, encodeChunks(g));
    g.setTile('ground0', 20, 20, 999);
    const changed = encodeChunks(g).find((b) => b.layer === 'ground0' && b.cx === 1 && b.cy === 1)!;
    decodeChunk(copy, changed);
    expectSame(g, copy);
  });

  it('rejects chunks that do not fit the map', () => {
    const g = new MapGrid({ width: 20, height: 20, tileSize: 32 });
    const blob = encodeChunks(g)[0]!;
    expect(() => decodeChunk(g, { ...blob, cx: 5 })).toThrow(/outside the map/);
    expect(() => decodeChunk(g, { ...blob, layer: 'sky' as never })).toThrow(/unknown layer/);
    expect(() =>
      decodeChunk(g, { ...blob, cx: 1, data: rleEncode(new Uint16Array(256)) }),
    ).toThrow();
  });
});

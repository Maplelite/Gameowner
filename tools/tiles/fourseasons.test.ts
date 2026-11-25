import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { join } from 'node:path';
import {
  ANIMATIONS,
  buildFourSeasons,
  CELL_PX,
  PACK_DIR,
  PACK_TILE,
  readSheet,
  SCALE,
  SHEETS,
  upscale,
} from './fourseasons.js';

const root = process.cwd();
const pack = join(root, PACK_DIR);

describe('the fourSeasonsPlatformer tileset pack', () => {
  it('is a whole number of 16 px tiles on every sheet', async () => {
    const files = [
      SHEETS.terrain,
      SHEETS.sky,
      SHEETS.foreground,
      ...SHEETS.midground,
      ...SHEETS.objects,
    ];
    for (const file of files) {
      const img = await readSheet(pack, file);
      expect(img.width % PACK_TILE, file).toBe(0);
      expect(img.height % PACK_TILE, file).toBe(0);
      expect(img.width).toBeGreaterThan(0);
    }
  });

  it('reads every sheet, past the stray bytes after the pack files end markers', async () => {
    const files = [
      SHEETS.terrain,
      SHEETS.sky,
      SHEETS.foreground,
      ...SHEETS.midground,
      ...SHEETS.objects,
    ];
    for (const file of files) {
      const img = await readSheet(pack, file);
      expect(img.data.length, file).toBe(img.width * img.height * 4);
    }
  });

  it('has the animations its read-me promises', async () => {
    for (const a of ANIMATIONS) {
      const img = await readSheet(pack, a.sheet);
      const frames = img.width / PACK_TILE;
      const rows = img.height / PACK_TILE;
      expect(frames, a.name).toBe(a.frames);
      // One animation per row of cells.
      expect(rows, a.name).toBe(a.animations);
    }
  });

  it('doubles a tile with nearest-neighbour sampling, pixel for pixel', async () => {
    const img = new PNG({ width: 2, height: 2 });
    img.data.set([10, 20, 30, 255, 40, 50, 60, 0, 70, 80, 90, 255, 100, 110, 120, 255]);
    const big = upscale(img);
    expect([big.width, big.height]).toEqual([2 * SCALE, 2 * SCALE]);
    const at = (x: number, y: number) =>
      Array.from(big.data.subarray((y * big.width + x) << 2, ((y * big.width + x) << 2) + 4));
    // Each source pixel fills its own 2 x 2 block, alpha included.
    expect(at(0, 0)).toEqual([10, 20, 30, 255]);
    expect(at(1, 1)).toEqual([10, 20, 30, 255]);
    expect(at(2, 0)).toEqual([40, 50, 60, 0]);
    expect(at(3, 1)).toEqual([40, 50, 60, 0]);
    expect(at(0, 2)).toEqual([70, 80, 90, 255]);
    expect(at(1, 3)).toEqual([70, 80, 90, 255]);
    expect(at(2, 2)).toEqual([100, 110, 120, 255]);
    expect(at(3, 3)).toEqual([100, 110, 120, 255]);
  });

  it('builds the terrain sheet as tiles the engine can read', async () => {
    const built = await buildFourSeasons(pack);
    const sheet = await readSheet(pack, SHEETS.terrain);
    expect(built.tileset.cellPx).toBe(CELL_PX);
    expect(built.tileset.columns).toBe(sheet.width / PACK_TILE);
    expect(built.tileset.rows).toBe(sheet.height / PACK_TILE);
    expect(built.tileset.used).toBe(built.tileset.columns * built.tileset.rows);
    // Every tile is named, ids start at 1, and the atlas holds them all.
    expect(Object.keys(built.tileset.names)).toHaveLength(built.tileset.used);
    expect(built.tileset.names[1]).toBe('terrain r0 c0');
    const atlas = PNG.sync.read(built.png);
    expect([atlas.width, atlas.height]).toEqual([
      built.tileset.columns * CELL_PX,
      built.tileset.rows * CELL_PX,
    ]);
    // The atlas keeps the pack's transparency: the sheet's clear pixels stay clear.
    const clear = (png: PNG) => {
      let n = 0;
      for (let i = 3; i < png.data.length; i += 4) if (png.data[i] === 0) n++;
      return n;
    };
    expect(clear(atlas)).toBe(clear(sheet) * SCALE * SCALE);
  });
});

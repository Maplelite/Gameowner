import { describe, expect, it } from 'vitest';
import {
  checkRoofs,
  cornerHeight,
  decodeChunks,
  encodeChunks,
  GABLE_EAST_WEST,
  GABLE_NORTH_SOUTH,
  MapGrid,
  packRoof,
  planRoof,
  roofCornerRise,
  roofCornerZ,
  roofTop,
  surfaceZ,
  unpackRoof,
  type RoofPart,
  type RoofPlan,
} from '../src/index.js';

const EAVE = 112;

/** A 12 x 10 map at ground 16 with a roof planned over a footprint; parts by tile. */
function roofed(plan: Partial<RoofPlan> & Pick<RoofPlan, 'x0' | 'y0' | 'x1' | 'y1'>) {
  const g = new MapGrid({ width: 12, height: 10, tileSize: 32 });
  for (let y = 0; y < 10; y++) for (let x = 0; x < 12; x++) g.setHeight(x, y, 16);
  const parts = new Map<string, RoofPart>();
  planRoof(
    { shape: 'hip', ridge: 'x', eave: EAVE, pitch: 32, height: 64, ...plan },
    (tx, ty, packed, part) => {
      g.setRoof(tx, ty, packed);
      g.setTile('overhead', tx, ty, 1);
      parts.set(`${tx},${ty}`, part);
    },
  );
  /** Corner heights of a tile: NW, NE, SW, SE. */
  const corners = (tx: number, ty: number) => [
    roofCornerZ(g, tx, ty, tx, ty),
    roofCornerZ(g, tx, ty, tx + 1, ty),
    roofCornerZ(g, tx, ty, tx, ty + 1),
    roofCornerZ(g, tx, ty, tx + 1, ty + 1),
  ];
  return { g, parts, corners };
}

describe('roofs (B2.18)', () => {
  it('packs the eave, the rise in steps of 4 and the gable ends into one u16', () => {
    const packed = packRoof({ eave: 112, rise: 34, gable: GABLE_NORTH_SOUTH });
    expect(packed).toBeLessThan(65536);
    expect(unpackRoof(packed)).toEqual({ eave: 112, rise: 36, gable: GABLE_NORTH_SOUTH });
    expect(unpackRoof(packRoof({ eave: 300, rise: 999, gable: GABLE_EAST_WEST }))).toEqual({
      eave: 255,
      rise: 252,
      gable: GABLE_EAST_WEST,
    });
    expect(unpackRoof(0)).toBeNull();
  });

  it('builds a 3 x 3 hip with a flat cap one tile wide, the town-square house', () => {
    const { parts, corners } = roofed({ x0: 2, y0: 2, x1: 4, y1: 4, height: 32 });
    // Every outer corner is on the eave; the cap's four corners are 32 above it.
    expect(corners(2, 2)).toEqual([EAVE, EAVE, EAVE, EAVE + 32]);
    expect(corners(3, 2)).toEqual([EAVE, EAVE, EAVE + 32, EAVE + 32]);
    expect(corners(3, 3)).toEqual([EAVE + 32, EAVE + 32, EAVE + 32, EAVE + 32]);
    expect(corners(4, 4)).toEqual([EAVE + 32, EAVE, EAVE, EAVE]);
    expect(parts.get('3,3')).toBe('top');
    expect(parts.get('2,2')).toBe('eave');
    expect(parts.get('3,4')).toBe('eave');
  });

  it('rises to a pointed ridge along the longer side of a hip, capped by the height', () => {
    const { g, parts, corners } = roofed({ x0: 1, y0: 1, x1: 8, y1: 4, height: 252 });
    // Four deep: the ridge runs east-west two tiles from either eave, hips at the ends.
    expect(corners(4, 2)).toEqual([EAVE + 32, EAVE + 32, EAVE + 64, EAVE + 64]);
    expect(corners(1, 2)).toEqual([EAVE, EAVE + 32, EAVE, EAVE + 32]);
    expect(roofTop(g, 4, 2)).toBe(EAVE + 64);
    expect(parts.get('4,2')).toBe('slope');
    expect([...parts.values()].includes('top')).toBe(false);
    // A lower cap leaves a flat deck on top (a truncated hip).
    const deck = roofed({ x0: 0, y0: 0, x1: 7, y1: 7, height: 64 });
    expect(deck.corners(3, 3)).toEqual([EAVE + 64, EAVE + 64, EAVE + 64, EAVE + 64]);
    expect(deck.parts.get('3,3')).toBe('top');
    expect(deck.parts.get('1,3')).toBe('slope');
  });

  it('keeps a gable high at its ends: the ridge runs to the gable walls', () => {
    const { corners, parts } = roofed({
      x0: 2,
      y0: 2,
      x1: 7,
      y1: 5,
      shape: 'gable',
      ridge: 'x',
      height: 252,
    });
    // The west end tile of the ridge row: no hip, the corners follow the slope only.
    expect(corners(2, 3)).toEqual([EAVE + 32, EAVE + 32, EAVE + 64, EAVE + 64]);
    expect(corners(2, 2)).toEqual([EAVE, EAVE, EAVE + 32, EAVE + 32]);
    expect(parts.get('2,2')).toBe('eave');
    expect(parts.get('2,3')).toBe('slope');
    // North-south ridge: the slopes face east and west.
    const ns = roofed({ x0: 2, y0: 1, x1: 5, y1: 6, shape: 'gable', ridge: 'y', height: 252 });
    expect(ns.corners(3, 1)).toEqual([EAVE + 32, EAVE + 64, EAVE + 32, EAVE + 64]);
    expect(ns.corners(2, 6)).toEqual([EAVE, EAVE + 32, EAVE, EAVE + 32]);
  });

  it('never changes the ground: heights, movement and ground z ignore roofs', () => {
    const { g } = roofed({ x0: 2, y0: 2, x1: 4, y1: 4, height: 32 });
    expect(surfaceZ(g, 3.5 * 32, 3.5 * 32)).toBe(16);
    expect(g.heightAt(3, 3)).toBe(16);
  });

  it('round-trips the wall and roof layers through chunks', () => {
    const { g } = roofed({ x0: 2, y0: 2, x1: 4, y1: 4 });
    g.setWall(3, 4, 42);
    const back = decodeChunks(g.size, encodeChunks(g));
    expect(back.roof).toEqual(g.roof);
    expect(back.wallAt(3, 4)).toBe(42);
  });

  it('refuses roofs that rise past 255 and warns about a roof with no roof tile', () => {
    const { g } = roofed({ x0: 2, y0: 2, x1: 4, y1: 4, eave: 240, height: 32 });
    expect(checkRoofs(g)).toEqual([
      expect.objectContaining({
        tx: 2,
        ty: 2,
        error: true,
        message: expect.stringContaining('272'),
      }),
    ]);
    const bare = roofed({ x0: 2, y0: 2, x1: 4, y1: 4, height: 32 }).g;
    bare.setTile('overhead', 3, 3, 0);
    expect(checkRoofs(bare)).toEqual([expect.objectContaining({ tx: 3, ty: 3, error: false })]);
  });

  it('refuses a roof of an unknown shape (gable 3), and reads it as the hip it draws', () => {
    const { g } = roofed({ x0: 2, y0: 2, x1: 4, y1: 4, height: 32 });
    const hip = roofed({ x0: 2, y0: 2, x1: 4, y1: 4, height: 32 }).g;
    g.roof.forEach((v, i) => {
      if (v) g.roof[i] = v | (3 << 14);
    });
    expect(checkRoofs(g)).toEqual([
      expect.objectContaining({
        tx: 2,
        ty: 2,
        error: true,
        message: expect.stringMatching(/unknown shape/),
      }),
    ]);
    expect(unpackRoof(g.roofAt(3, 3))!.gable).toBe(0);
    for (let y = 2; y <= 5; y++)
      for (let x = 2; x <= 5; x++)
        expect(roofCornerRise(g, 3, 3, x, y)).toBe(roofCornerRise(hip, 3, 3, x, y));
  });

  it('keeps a ramp beside a house, or one left under it, off the eave', () => {
    // A ramp at 5,3 up from ground 16 to a terrace at 48 on its east, a house on its west.
    const { g } = roofed({ x0: 2, y0: 2, x1: 4, y1: 4, height: 32 });
    for (let y = 2; y <= 4; y++) for (let x = 2; x <= 4; x++) g.setHeight(x, y, EAVE);
    for (let y = 0; y < 10; y++) for (let x = 6; x < 12; x++) g.setHeight(x, y, 48);
    g.setRamp(5, 3, true);
    g.setHeight(5, 3, 32);
    // Its west corners meet the street: the house does not count (it would pull them to 80).
    expect(cornerHeight(g, 5, 3, 5, 3)).toBe(16);
    expect(cornerHeight(g, 5, 3, 5, 4)).toBe(16);
    expect(cornerHeight(g, 5, 3, 6, 4)).toBeCloseTo((16 + 48 + 48) / 3, 9);
    // A ramp flag left under the house: the house stands at its eave.
    g.setRamp(3, 3, true);
    expect(cornerHeight(g, 3, 3, 3, 3)).toBe(EAVE);
    expect(surfaceZ(g, 3.5 * 32, 3.5 * 32)).toBe(EAVE);
  });
});

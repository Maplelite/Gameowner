import { describe, expect, it } from 'vitest';
import {
  checkHeights,
  crossesCliff,
  isCliffStep,
  mapToWorld,
  MapGrid,
  surfaceZ,
  tileOf,
  worldToMap,
} from '../src/index.js';

/**
 * Low ground at 16, a plateau at 80 from x = 10, and stairs of three ramp tiles at
 * x = 7, 8, 9 on rows 4 to 6 climbing west to east.
 */
function plateau(): MapGrid {
  const g = new MapGrid({ width: 16, height: 12, tileSize: 32 });
  for (let y = 0; y < 12; y++) for (let x = 0; x < 16; x++) g.setHeight(x, y, x >= 10 ? 80 : 16);
  for (let y = 4; y < 7; y++) {
    for (let x = 7; x < 10; x++) {
      g.setHeight(x, y, 32 + (x - 7) * 16);
      g.setRamp(x, y, true);
    }
  }
  return g;
}

describe('P2D heights', () => {
  it('maps between map and world coordinates and finds tiles', () => {
    expect(mapToWorld(10, 20, 5)).toEqual([10, -20, 5]);
    expect(worldToMap(10, -20)).toEqual({ x: 10, y: 20 });
    expect(tileOf(plateau(), 65, 31)).toEqual({ tx: 2, ty: 0 });
  });

  it('is flat on flat tiles and rises smoothly along stairs of ramps', () => {
    const g = plateau();
    expect(surfaceZ(g, 3 * 32 + 5, 5 * 32)).toBe(16);
    expect(surfaceZ(g, 12 * 32, 5 * 32)).toBe(80);
    // Along the middle row of the stairs: from the low ground's edge to the plateau's.
    const along = [7, 7.5, 8, 8.5, 9, 9.5, 10].map((tx) => surfaceZ(g, tx * 32, 5.5 * 32 - 0.001));
    expect(along[0]).toBeCloseTo(16, 1);
    expect(along.at(-1)).toBeCloseTo(80, 1);
    for (let i = 1; i < along.length; i++) expect(along[i]!).toBeGreaterThan(along[i - 1]!);
    expect(surfaceZ(g, -5, 5)).toBe(0);
  });

  it('blocks a cliff, lets the stairs through, and blocks the open side of the stairs', () => {
    const g = plateau();
    const step = isCliffStep(16, 24);
    expect(step).toBe(false);
    expect(isCliffStep(16, 25)).toBe(true);
    // Straight east onto the plateau away from the stairs: a 64-pixel cliff.
    expect(crossesCliff(g, { x: 9 * 32, y: 1 * 32 }, { x: 11 * 32, y: 1 * 32 })).toBe(true);
    // Up the stairs.
    expect(crossesCliff(g, { x: 6 * 32, y: 5.5 * 32 }, { x: 11 * 32, y: 5.5 * 32 })).toBe(false);
    // Off the high end of the stairs to the north, onto low ground: a drop.
    expect(crossesCliff(g, { x: 9.5 * 32, y: 5 * 32 }, { x: 9.5 * 32, y: 3 * 32 })).toBe(true);
  });

  it('reports ramps that lead nowhere', () => {
    const g = plateau();
    expect(checkHeights(g)).toEqual([]);
    g.setRamp(2, 10, true); // a lone ramp on flat ground
    const lonely = new MapGrid({ width: 3, height: 3, tileSize: 32 });
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) lonely.setRamp(x, y, true);
    expect(checkHeights(g)).toEqual([
      { tx: 2, ty: 10, message: 'a ramp joins ground of one height only; it slopes nowhere' },
    ]);
    expect(checkHeights(lonely)).toEqual([
      { tx: 0, ty: 0, message: 'a ramp touches no ground that is not a ramp' },
    ]);
  });
});

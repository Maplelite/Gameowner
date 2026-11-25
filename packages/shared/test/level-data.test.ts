import { describe, expect, it } from 'vitest';
import { levelOf, type LevelData } from '../src/index.js';

const lane = (data: Partial<LevelData>): LevelData => ({
  footholds: [],
  ropes: [],
  ...data,
});

describe('a stored lane', () => {
  it('is null while the map has no foothold, so the caller falls back', () => {
    expect(levelOf(undefined, 960, 640)).toBeNull();
    expect(levelOf(lane({}), 960, 640)).toBeNull();
    // A rope alone is nothing to stand on.
    expect(
      levelOf(lane({ ropes: [{ id: 1, x: 100, z1: 0, z2: 200, kind: 'rope' }] }), 960, 640),
    ).toBeNull();
  });

  it('keeps points inside the map and drops lines with no length', () => {
    const map = levelOf(
      lane({
        footholds: [
          { id: 1, x1: -40, z1: 300, x2: 2000, z2: 900, oneWay: false },
          // No length: it would support nothing.
          { id: 2, x1: 100, z1: 100, x2: 100, z2: 100, oneWay: false },
        ],
        ropes: [{ id: 3, x: 2000, z1: 500, z2: 100, kind: 'ladder' }],
      }),
      960,
      640,
    )!;
    expect(map.width).toBe(960);
    expect(map.height).toBe(640);
    expect(map.footholds).toHaveLength(1);
    expect([map.footholds[0]!.x1, map.footholds[0]!.z1]).toEqual([0, 300]);
    expect([map.footholds[0]!.x2, map.footholds[0]!.z2]).toEqual([960, 640]);
    // A rope is stored low to high, inside the map.
    expect(map.ropes[0]).toEqual({ id: 3, x: 960, z1: 100, z2: 500, kind: 'ladder' });
  });

  it('runs a floor left to right and keeps a wall as it was drawn', () => {
    const map = levelOf(
      lane({
        footholds: [
          { id: 1, x1: 500, z1: 300, x2: 100, z2: 340, oneWay: true },
          { id: 2, x1: 600, z1: 500, x2: 600, z2: 300, oneWay: false },
        ],
      }),
      960,
      640,
    )!;
    expect(map.footholds[0]).toEqual({ id: 1, x1: 100, z1: 340, x2: 500, z2: 300, oneWay: true });
    expect(map.footholds[1]).toEqual({ id: 2, x1: 600, z1: 500, x2: 600, z2: 300, oneWay: false });
  });
});

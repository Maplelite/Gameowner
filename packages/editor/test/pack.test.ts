import { describe, expect, it } from 'vitest';
import { packShelves } from '../src/assets/pack.js';

describe('packShelves (B4.5b)', () => {
  it('packs images without overlap, tallest first, in rows no wider than the limit', () => {
    const sizes = [
      { w: 100, h: 50 },
      { w: 60, h: 120 },
      { w: 80, h: 80 },
      { w: 90, h: 40 },
    ];
    const { placed, width, height } = packShelves(sizes, 200, 2);
    expect(placed.map((p) => p.index)).toEqual([0, 1, 2, 3]);
    for (const [i, a] of placed.entries()) {
      expect(a.x + a.w).toBeLessThanOrEqual(200);
      for (const b of placed.slice(i + 1)) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart).toBe(true);
      }
    }
    // The tallest starts the first row.
    expect(placed[1]).toMatchObject({ x: 0, y: 0 });
    expect(width).toBeLessThanOrEqual(200);
    expect(height).toBe(Math.max(...placed.map((p) => p.y + p.h)));
    expect(() => packShelves([{ w: 300, h: 10 }], 200)).toThrow(/does not fit/);
  });
});

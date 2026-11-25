import { describe, expect, it } from 'vitest';
import { facingAngle, overlaps, reach, type HitShape } from '../src/shapes.js';

const at = { x: 0, y: 0 };
const right = facingAngle(3);

describe('hit shapes (design 9.5)', () => {
  it('turns movement facings into angles, y down', () => {
    expect(
      [0, 1, 2, 3].map((f) => [
        Math.round(Math.cos(facingAngle(f))),
        Math.round(Math.sin(facingAngle(f))),
      ]),
    ).toEqual([
      [0, -1],
      [-1, 0],
      [0, 1],
      [1, 0],
    ]);
  });

  it('an arc hits in front within its angle and reach, and widens for big targets', () => {
    const arc: HitShape = { kind: 'arc', radius: 50, angle: 90 };
    expect(overlaps(arc, at, right, { x: 40, y: 0 })).toBe(true);
    expect(overlaps(arc, at, right, { x: 30, y: 25 })).toBe(true); // 40 degrees off
    expect(overlaps(arc, at, right, { x: 20, y: 30 })).toBe(false); // 56 degrees off
    expect(overlaps(arc, at, right, { x: 20, y: 30 }, 10)).toBe(true);
    expect(overlaps(arc, at, right, { x: -40, y: 0 })).toBe(false); // behind
    expect(overlaps(arc, at, right, { x: 58, y: 0 }, 8)).toBe(true); // its edge touches
    expect(overlaps(arc, at, right, { x: 60, y: 0 }, 8)).toBe(false);
  });

  it('rectangles and lines run forward from the origin; rings leave their middle; unions add up', () => {
    const line: HitShape = { kind: 'line', length: 200, width: 10 };
    expect(overlaps(line, at, right, { x: 190, y: 4 })).toBe(true);
    expect(overlaps(line, at, right, { x: 190, y: 12 })).toBe(false);
    expect(overlaps(line, at, facingAngle(2), { x: 0, y: 150 })).toBe(true);
    expect(overlaps(line, at, right, { x: -20, y: 0 })).toBe(false);
    const ring: HitShape = { kind: 'ring', inner: 40, outer: 60 };
    expect(overlaps(ring, at, right, { x: 0, y: 50 })).toBe(true);
    expect(overlaps(ring, at, right, { x: 10, y: 10 })).toBe(false);
    const union: HitShape = { kind: 'union', shapes: [ring, { kind: 'circle', radius: 10 }] };
    expect(overlaps(union, at, right, { x: 5, y: 5 })).toBe(true);
    expect(reach(union)).toBe(60);
    expect(reach(line)).toBeCloseTo(200.06, 2);
  });

  it('a box (left, top, right, bottom) sits around the origin and turns with the facing', () => {
    const box: HitShape = { kind: 'box', left: -20, top: -30, right: 100, bottom: 10 };
    expect(overlaps(box, at, right, { x: 90, y: -25 })).toBe(true);
    expect(overlaps(box, at, right, { x: -15, y: 5 })).toBe(true); // a little behind
    expect(overlaps(box, at, right, { x: 50, y: 20 })).toBe(false); // below
    expect(overlaps(box, at, right, { x: 50, y: 20 }, 12)).toBe(true);
    // Facing left, ahead is negative x and the facing's left is down.
    expect(overlaps(box, at, facingAngle(1), { x: -90, y: 25 })).toBe(true);
    expect(overlaps(box, at, facingAngle(1), { x: 90, y: 0 })).toBe(false);
    expect(reach(box)).toBeCloseTo(Math.hypot(100, 30), 5);
  });
});

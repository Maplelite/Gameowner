import { describe, expect, it } from 'vitest';
import { circleBlocked, circleHitsObstacle, MapGrid, moveCircle } from '../src/index.js';

/** 20x20 tiles of 32 px; a wall of solid cells down column 10 (x 160 to 176), rows 0 to 19. */
function walled(): MapGrid {
  const g = new MapGrid({ width: 20, height: 20, tileSize: 32 });
  for (let cy = 0; cy < 20; cy++) g.setSolidCell(10, cy, true);
  return g;
}

const flat = { radius: 8, cliffs: false };

describe('collision', () => {
  it('blocks circles that overlap solid cells or the edge of the map', () => {
    const g = walled();
    expect(circleBlocked(g, 150, 50, 8)).toBe(false);
    expect(circleBlocked(g, 154, 50, 8)).toBe(true); // reaches 162, inside the wall
    expect(circleBlocked(g, 5, 50, 8)).toBe(true); // over the west edge
  });

  it('stops at a wall without passing through, even on a long move', () => {
    const g = walled();
    const r = moveCircle(g, { x: 100, y: 50 }, 300, 0, flat);
    expect(r.blocked).toBe(true);
    expect(r.x).toBeLessThanOrEqual(152);
    expect(r.x).toBeGreaterThan(148);
    expect(r.y).toBe(50);
  });

  it('slides along a wall when moving into it at an angle', () => {
    const g = walled();
    const r = moveCircle(g, { x: 148, y: 50 }, 40, 40, flat);
    expect(r.blocked).toBe(true);
    expect(r.x).toBeLessThanOrEqual(152);
    expect(r.y).toBeCloseTo(90, 5);
  });

  it('collides with circle, box and polygon shapes', () => {
    const at = { x: 300, y: 300 };
    expect(
      circleHitsObstacle(300, 315, 8, { ...at, shape: { kind: 'circle', x: 0, y: 0, r: 8 } }),
    ).toBe(true);
    expect(
      circleHitsObstacle(300, 317, 8, { ...at, shape: { kind: 'circle', x: 0, y: 0, r: 8 } }),
    ).toBe(false);
    const box = { ...at, shape: { kind: 'aabb' as const, x: -10, y: -10, w: 20, h: 20 } };
    expect(circleHitsObstacle(317, 300, 8, box)).toBe(true);
    expect(circleHitsObstacle(319, 300, 8, box)).toBe(false);
    const tri = {
      ...at,
      shape: {
        kind: 'polygon' as const,
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 0, y: 40 },
        ],
      },
    };
    expect(circleHitsObstacle(305, 305, 1, tri)).toBe(true); // inside
    expect(circleHitsObstacle(330, 330, 8, tri)).toBe(false); // past the long edge
    expect(circleHitsObstacle(322, 322, 8, tri)).toBe(true); // touching the long edge
    const g = new MapGrid({ width: 20, height: 20, tileSize: 32 });
    const r = moveCircle(g, { x: 250, y: 300 }, 100, 0, { ...flat, obstacles: [box] });
    expect(r.blocked).toBe(true);
    expect(r.x).toBeLessThanOrEqual(282);
  });

  it('stops at cliffs when asked to, and walks up ramps', () => {
    const g = new MapGrid({ width: 20, height: 20, tileSize: 32 });
    for (let y = 0; y < 20; y++) for (let x = 10; x < 20; x++) g.setHeight(x, y, 64);
    // Stairs three rows wide; the middle row slopes cleanly from 0 to 64.
    for (let y = 4; y < 7; y++) {
      for (let x = 8; x < 10; x++) {
        g.setRamp(x, y, true);
        g.setHeight(x, y, 21 + (x - 8) * 22);
      }
    }
    const blockedEast = moveCircle(g, { x: 280, y: 100 }, 100, 0, { radius: 8, cliffs: true });
    expect(blockedEast.blocked).toBe(true);
    expect(blockedEast.x).toBeLessThan(320);
    expect(moveCircle(g, { x: 280, y: 100 }, 100, 0, flat).x).toBeCloseTo(380, 5);
    const ramp = moveCircle(g, { x: 230, y: 5.5 * 32 }, 150, 0, { radius: 8, cliffs: true });
    expect(ramp.blocked).toBe(false);
    expect(ramp.x).toBeCloseTo(380, 5);
  });
});

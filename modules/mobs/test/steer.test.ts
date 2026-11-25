import { describe, expect, it } from 'vitest';
import { COLLISION_CELL_PX, MapGrid, moveCircle } from '@mmorpg/sdk';
import { facingOf, lineClear, steer } from '../src/steer.js';

/** A 20x20-tile map (640 px) with a wall at x 320 from the top down to y 400. */
function walled(): MapGrid {
  const grid = new MapGrid({ width: 20, height: 20, tileSize: 32 });
  for (let cy = 0; cy < 400 / COLLISION_CELL_PX; cy++)
    grid.setSolidCell(320 / COLLISION_CELL_PX, cy, true);
  return grid;
}

/** How far a step along an angle goes along it on the grid, as mobs measures it. */
const freeOn = (grid: MapGrid, at: { x: number; y: number }, step: number) => (angle: number) => {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const r = moveCircle(grid, at, dx * step, dy * step, { radius: 12, cliffs: false });
  return (r.x - at.x) * dx + (r.y - at.y) * dy;
};

describe('steer', () => {
  it('goes straight when the way is open', () => {
    const grid = new MapGrid({ width: 20, height: 20, tileSize: 32 });
    const at = { x: 100, y: 100 };
    expect(steer(at, { x: 300, y: 100 }, 5, 0, true, freeOn(grid, at, 5))).toEqual({
      angle: 0,
      side: 0,
    });
  });

  it('turns to follow a wall in its way and keeps that side until the line is open', () => {
    const grid = walled();
    let at = { x: 306, y: 200 };
    const goal = { x: 400, y: 200 };
    const first = steer(at, goal, 5, 0, false, freeOn(grid, at, 5));
    expect(first.side).not.toBe(0);
    let side = first.side;
    // Walk with it: it gets past the wall's end below and then reaches the goal.
    for (let i = 0; i < 400; i++) {
      const clear = lineClear(grid, at, goal, 4, false);
      const way = steer(at, goal, 5, side, clear, freeOn(grid, at, 5));
      side = way.side;
      const r = moveCircle(grid, at, Math.cos(way.angle) * 5, Math.sin(way.angle) * 5, {
        radius: 12,
        cliffs: false,
      });
      at = { x: r.x, y: r.y };
      if (Math.hypot(at.x - goal.x, at.y - goal.y) < 6) break;
    }
    expect(Math.hypot(at.x - goal.x, at.y - goal.y)).toBeLessThan(6);
  });

  it('lineClear sees walls; facingOf gives movement facings', () => {
    const grid = walled();
    expect(lineClear(grid, { x: 300, y: 200 }, { x: 400, y: 200 }, 4, false)).toBe(false);
    expect(lineClear(grid, { x: 300, y: 500 }, { x: 400, y: 500 }, 4, false)).toBe(true);
    expect([0, Math.PI / 2, Math.PI, -Math.PI / 2].map(facingOf)).toEqual([3, 2, 1, 0]);
  });
});

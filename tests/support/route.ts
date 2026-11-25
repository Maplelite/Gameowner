import { CLIFF_STEP, COLLISION_CELL_PX, type MapGrid } from '@mmorpg/sdk';

type Point = { x: number; y: number };

const C = COLLISION_CELL_PX;

/**
 * A route over the map's collision cells, as a player reads the way round trees and walls:
 * a breadth-first search that keeps a cell's width from anything solid where it can, and
 * walks no cliff without a ramp. Answers cell centres from just after the start to the end.
 */
export function route(grid: MapGrid, from: Point, to: Point): Point[] | undefined {
  const w = grid.cellWidth;
  const h = grid.cellHeight;
  const k = grid.cellsPerTile;
  const solid = (x: number, y: number) =>
    x < 0 || y < 0 || x >= w || y >= h || grid.solidCell(x, y);
  const roomy = (x: number, y: number) =>
    !solid(x, y) && !solid(x + 1, y) && !solid(x - 1, y) && !solid(x, y + 1) && !solid(x, y - 1);
  const cliff = (ax: number, ay: number, bx: number, by: number) => {
    const [tax, tay, tbx, tby] = [ax, ay, bx, by].map((v) => Math.floor(v / k)) as [
      number,
      number,
      number,
      number,
    ];
    return (
      Math.abs(grid.heightAt(tax, tay) - grid.heightAt(tbx, tby)) > CLIFF_STEP &&
      !grid.isRamp(tax, tay) &&
      !grid.isRamp(tbx, tby)
    );
  };
  const sx = Math.floor(from.x / C);
  const sy = Math.floor(from.y / C);
  const gx = Math.floor(to.x / C);
  const gy = Math.floor(to.y / C);
  for (const open of [roomy, (x: number, y: number) => !solid(x, y)]) {
    const back = new Int32Array(w * h).fill(-1);
    const start = sy * w + sx;
    back[start] = start;
    const queue = [start];
    let found = -1;
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i]!;
      const cx = at % w;
      const cy = (at - cx) / w;
      if (Math.abs(cx - gx) <= 1 && Math.abs(cy - gy) <= 1) {
        found = at;
        break;
      }
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = cx + dx;
        const ny = cy + dy;
        const n = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || back[n] !== -1) continue;
        // The goal's own cells may touch something solid (a portal by a gatepost).
        const near = Math.abs(nx - gx) <= 1 && Math.abs(ny - gy) <= 1;
        if (!(near ? !solid(nx, ny) : open(nx, ny)) || cliff(cx, cy, nx, ny)) continue;
        back[n] = at;
        queue.push(n);
      }
    }
    if (found < 0) continue;
    const cells: Point[] = [];
    for (let at = found; at !== start; at = back[at]!) {
      cells.push({ x: ((at % w) + 0.5) * C, y: (Math.floor(at / w) + 0.5) * C });
    }
    return cells.reverse();
  }
  return undefined;
}

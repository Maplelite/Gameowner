import { COLLISION_CELL_PX, type MapGrid, type Shape } from './map.js';
import { crossesCliff, type MapPoint } from './p2d.js';

/**
 * Collision for moving entities (design 3.1, 3.2), shared by the server's movement and
 * the client's prediction so both slide along the same walls. Entities are circles;
 * walls are the 16-pixel collision cells (outside the map is solid) and object shapes.
 */

/** An object's collision shape placed on the map; the shape is relative to (x, y). */
export interface Obstacle {
  x: number;
  y: number;
  shape: Shape;
}

export interface MoveOptions {
  /** The entity's collision radius in pixels. */
  radius: number;
  /** Block cliff steps (p2d). Off, maps are flat for movement. */
  cliffs: boolean;
  obstacles?: readonly Obstacle[];
}

export interface MoveResult {
  x: number;
  y: number;
  /** Something stopped part of the move. */
  blocked: boolean;
}

function circleHitsBox(
  cx: number,
  cy: number,
  r: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  const nx = Math.max(x0, Math.min(cx, x1));
  const ny = Math.max(y0, Math.min(cy, y1));
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
}

function circleHitsPolygon(
  cx: number,
  cy: number,
  r: number,
  points: readonly MapPoint[],
): boolean {
  // Inside the polygon, or within r of one of its edges.
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!;
    const b = points[j]!;
    if (a.y > cy !== b.y > cy && cx < ((b.x - a.x) * (cy - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len2 = ex * ex + ey * ey;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((cx - a.x) * ex + (cy - a.y) * ey) / len2));
    if ((cx - (a.x + ex * t)) ** 2 + (cy - (a.y + ey * t)) ** 2 < r * r) return true;
  }
  return inside;
}

/** Whether a circle at (x, y) overlaps an object's shape. */
export function circleHitsObstacle(x: number, y: number, r: number, o: Obstacle): boolean {
  const s = o.shape;
  if (s.kind === 'circle') {
    return (x - (o.x + s.x)) ** 2 + (y - (o.y + s.y)) ** 2 < (r + s.r) ** 2;
  }
  if (s.kind === 'aabb') {
    return circleHitsBox(x, y, r, o.x + s.x, o.y + s.y, o.x + s.x + s.w, o.y + s.y + s.h);
  }
  return circleHitsPolygon(
    x,
    y,
    r,
    s.points.map((p) => ({ x: o.x + p.x, y: o.y + p.y })),
  );
}

/** Whether a circle at (x, y) overlaps a solid cell, the map's edge or an obstacle. */
export function circleBlocked(
  grid: MapGrid,
  x: number,
  y: number,
  r: number,
  obstacles: readonly Obstacle[] = [],
): boolean {
  const c = COLLISION_CELL_PX;
  for (let cy = Math.floor((y - r) / c); cy <= Math.floor((y + r) / c); cy++) {
    for (let cx = Math.floor((x - r) / c); cx <= Math.floor((x + r) / c); cx++) {
      if (
        grid.solidCell(cx, cy) &&
        circleHitsBox(x, y, r, cx * c, cy * c, cx * c + c, cy * c + c)
      ) {
        return true;
      }
    }
  }
  return obstacles.some((o) => circleHitsObstacle(x, y, r, o));
}

/**
 * Moves a circle by (dx, dy) in steps no longer than its radius (so it cannot pass through
 * a wall), sliding along walls and cliffs: a blocked step tries its x and y parts alone.
 */
export function moveCircle(
  grid: MapGrid,
  from: MapPoint,
  dx: number,
  dy: number,
  options: MoveOptions,
): MoveResult {
  const { radius, cliffs, obstacles = [] } = options;
  const length = Math.hypot(dx, dy);
  const n = Math.max(1, Math.ceil(length / Math.max(1, Math.min(radius, 4))));
  const sx = dx / n;
  const sy = dy / n;
  let x = from.x;
  let y = from.y;
  let blocked = false;
  const free = (nx: number, ny: number) =>
    !circleBlocked(grid, nx, ny, radius, obstacles) &&
    !(cliffs && crossesCliff(grid, { x, y }, { x: nx, y: ny }, 2));
  for (let i = 0; i < n; i++) {
    if (free(x + sx, y + sy)) {
      x += sx;
      y += sy;
      continue;
    }
    blocked = true;
    if (sx !== 0 && free(x + sx, y)) x += sx;
    else if (sy !== 0 && free(x, y + sy)) y += sy;
  }
  return { x, y, blocked };
}

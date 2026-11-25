import { circleBlocked, crossesCliff, type MapGrid, type Obstacle } from '@mmorpg/sdk';

export interface Point {
  x: number;
  y: number;
}

/** Turns tried when the straight way is blocked, in degrees off the goal's direction. */
const TURNS = [45, 90, 135];
const DEG = Math.PI / 180;

/**
 * One step of steering towards a goal (monsters only; no player ever walks on its own):
 * straight when that goes most of a step that way, else turned 45, 90 or 135 degrees to one
 * side. `side` remembers the side it turned to, so it keeps following a wall instead of
 * turning back and forth, until `clear` (the line to the goal is open) lets it go straight
 * again. `free(angle)` says how far a step along an angle
 * would really go along it, with walls and cliffs (sliding along a wall counts only as far
 * as it goes that way).
 */
export function steer(
  at: Point,
  goal: Point,
  step: number,
  side: number,
  clear: boolean,
  free: (angle: number) => number,
): { angle: number; side: number } {
  const direct = Math.atan2(goal.y - at.y, goal.x - at.x);
  const enough = step * 0.6;
  if ((side === 0 || clear) && free(direct) >= enough) return { angle: direct, side: 0 };
  // Following a wall: never straight (that slides along it the other way), only turned,
  // until the line to the goal is open again.
  if (side !== 0) {
    for (const turn of TURNS) {
      const a = direct + side * turn * DEG;
      if (free(a) >= enough) return { angle: a, side };
    }
  }
  // A new obstacle: the side that turns least, left first on a tie.
  for (const turn of TURNS) {
    for (const s of side === 0 ? [1, -1] : [-side]) {
      const a = direct + s * turn * DEG;
      if (free(a) >= enough) return { angle: a, side: s };
    }
  }
  return { angle: direct, side };
}

/**
 * Whether a straight line from `a` to `b` is open for walking: no collision cell or object
 * shape within `radius` of it and, when cliffs block, no cliff step on it. Sampled every 8
 * pixels.
 */
export function lineClear(
  grid: MapGrid,
  a: Point,
  b: Point,
  radius: number,
  cliffs: boolean,
  obstacles: readonly Obstacle[] = [],
): boolean {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(length / 8));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    if (circleBlocked(grid, x, y, radius, obstacles)) return false;
  }
  return !cliffs || !crossesCliff(grid, a, b);
}

/** A movement facing (0 up, 1 left, 2 down, 3 right) for an angle in radians. */
export function facingOf(angle: number): number {
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  if (Math.abs(x) >= Math.abs(y)) return x >= 0 ? 3 : 1;
  return y >= 0 ? 2 : 0;
}

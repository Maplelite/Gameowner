/**
 * Footholds: the physics layer of a side-scrolling map (design 3.1, side view).
 *
 * Tiles draw a map; footholds are what a body stands on. A foothold is one straight
 * segment in the side view: x across, z up (pixels, as everywhere in the engine). Maps are
 * authored as segments, so a platform can be a flat ledge, a slope, a thin one-way plate, or
 * a wall (a vertical segment stops a body walking through it).
 *
 * The physics that reads these lives in `platformer.ts`; both are shared by the server and
 * the client's prediction, so the two agree to the pixel (like `collide.ts`).
 */

/** A straight platform segment, sorted so x1 <= x2 when it is a surface. */
export interface Foothold {
  /** Stable id, unique in the map: a body names it while dropping through it. */
  id: number;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  /**
   * One-way: a body lands on it from above only. A body jumping up passes through it, and a
   * body standing on it drops through with down and jump.
   */
  oneWay: boolean;
}

/** Where a body is while on a rope: a vertical foothold-like line it climbs. */
export interface Rope {
  id: number;
  x: number;
  z1: number;
  z2: number;
  kind: 'rope' | 'ladder';
}

/** A whole map's physics: its size in pixels, its footholds and its ropes. */
export interface PlatformerMap {
  width: number;
  height: number;
  footholds: readonly Foothold[];
  ropes: readonly Rope[];
}

/** Whether a foothold is a wall (a vertical segment) rather than something to stand on. */
export function isWall(f: Foothold): boolean {
  return f.x1 === f.x2;
}

/** A foothold at the furthest extent a body can still be supported on (its two ends). */
export function footholdMin(f: Foothold): number {
  return Math.min(f.x1, f.x2);
}

export function footholdMax(f: Foothold): number {
  return Math.max(f.x1, f.x2);
}

/**
 * The height of a foothold at x, or null when x is off it. Sloped footholds interpolate;
 * walls are not surfaces, so they answer null.
 */
export function surfaceAt(f: Foothold, x: number): number | null {
  if (isWall(f)) return null;
  if (x < footholdMin(f) || x > footholdMax(f)) return null;
  const span = f.x2 - f.x1;
  if (span === 0) return Math.max(f.z1, f.z2);
  return f.z1 + ((f.z2 - f.z1) * (x - f.x1)) / span;
}

/**
 * The surface at x nearest z: the foothold a body at that height is on (or stepping to). A
 * ledge overhead is not the ground a body walks on, so a walker's height is tracked, never
 * guessed from the tallest thing at its x. Null where the lane has no foothold at all.
 */
export function surfaceClosest(level: PlatformerMap, x: number, z: number): number | null {
  let best: number | null = null;
  for (const f of level.footholds) {
    const surface = surfaceAt(f, x);
    if (surface !== null && (best === null || Math.abs(surface - z) < Math.abs(best - z))) {
      best = surface;
    }
  }
  return best;
}

/**
 * The lane's depth: the walkway a side-scrolling map keeps between its near edge (y 0, the
 * front, closest to the camera) and its far edge. Bodies live inside it.
 */
export const LANE_DEPTH = 64;

/**
 * The lowest surface at x: the floor a body under the lane belongs on, or null in a pit
 * (no foothold at that x at all).
 */
export function floorAt(level: PlatformerMap, x: number): number | null {
  let z: number | null = null;
  for (const f of level.footholds) {
    const surface = surfaceAt(f, x);
    if (surface !== null && (z === null || surface < z)) z = surface;
  }
  return z;
}

/**
 * Puts a body on the lane: its feet on the floor at x when they are below it, so a position
 * authored elsewhere (z smaller than the ground) stands on the lane instead of falling
 * through it. The depth is left as it is: it belongs to the map's lane, not to the physics.
 */
export function ontoLane(
  level: PlatformerMap,
  x: number,
  y: number,
  z: number,
): { y: number; z: number } {
  const floor = floorAt(level, x);
  return { y, z: floor === null ? z : Math.max(z, floor) };
}

/** A surface under a body, with the foothold it belongs to. */
export interface Ground {
  z: number;
  foothold: Foothold;
}

/**
 * The highest surface at x that a falling body from `fromZ` to `toZ` lands on: a foothold
 * whose surface it crossed on the way down. One-way footholds are landed on exactly like
 * solid ones (from above); `ignore` skips the one being dropped through. Null means it is
 * falling past everything.
 */
export function groundBetween(
  map: PlatformerMap,
  x: number,
  fromZ: number,
  toZ: number,
  ignore: number | null = null,
): Ground | null {
  let best: Ground | null = null;
  for (const f of map.footholds) {
    if (f.id === ignore) continue;
    const z = surfaceAt(f, x);
    if (z === null) continue;
    // The surface must be at or under the feet where they were, and at or above where the
    // fall took them: a body only lands on what it came down through.
    if (z > fromZ + 0.001) continue;
    if (z < toZ - 0.001) continue;
    if (best === null || z > best.z) best = { z, foothold: f };
  }
  return best;
}

/**
 * What a body standing at (x, z) is supported by: the highest surface at x within `epsilon`
 * of its feet. Null means nothing holds it up (it is falling, or on a rope).
 */
export function supportAt(map: PlatformerMap, x: number, z: number, epsilon = 0.5): Ground | null {
  let best: Ground | null = null;
  for (const f of map.footholds) {
    const surface = surfaceAt(f, x);
    if (surface === null) continue;
    if (surface > z + epsilon || surface < z - epsilon) continue;
    if (best === null || surface > best.z) best = { z: surface, foothold: f };
  }
  return best;
}

/**
 * Whether a body at (x, z) walking to `toX` is stopped by a wall: a vertical foothold that
 * crosses its x on the way and rises through the body's feet, or the edge of the map.
 * Monsters and players are held by the same rule, so a wall reads the same to both.
 */
export function wallBetween(
  map: PlatformerMap,
  x: number,
  toX: number,
  z: number,
  feetHeight = 0,
): boolean {
  const lo = Math.min(x, toX);
  const hi = Math.max(x, toX);
  if (lo < 0 || hi > map.width) return true;
  for (const f of map.footholds) {
    if (!isWall(f)) continue;
    if (f.x1 < lo || f.x1 > hi) continue;
    const top = Math.max(f.z1, f.z2);
    const bottom = Math.min(f.z1, f.z2);
    // The body's feet are inside the wall's span (a step, a cliff face, a map border).
    if (z >= bottom && z <= top + feetHeight) return true;
  }
  return false;
}

/** The rope a body at (x, z) can take hold of: within `range` of its x, and along its length. */
export function ropeNear(map: PlatformerMap, x: number, z: number, range: number): Rope | null {
  let best: Rope | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const rope of map.ropes) {
    const low = Math.min(rope.z1, rope.z2);
    const high = Math.max(rope.z1, rope.z2);
    if (z < low - 1 || z > high + 1) continue;
    const distance = Math.abs(rope.x - x);
    if (distance > range || distance >= bestDistance) continue;
    best = rope;
    bestDistance = distance;
  }
  return best;
}

/** An empty map of the given pixel size, for tests and for a fresh map in the editor. */
export function emptyPlatformerMap(width: number, height: number): PlatformerMap {
  return { width, height, footholds: [], ropes: [] };
}

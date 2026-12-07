/**
 * Terrain model for the game world.
 *
 * A map's walkable ground is a set of sloped line segments. Each segment knows
 * the ids of its neighbours (`prev`/`next`), so walking across a platform
 * follows its slope and can continue onto the adjoining segment instead of
 * stopping at every joint. Maps declare terrain as ordered point chains and
 * `buildTerrain` links them into segment lists.
 *
 * Coordinates are world pixels with y growing downward, matching the renderer.
 */

export type SurfaceKind = 'ground' | 'ledge' | 'roof' | 'stone' | 'wall';

export interface TerrainSegment {
  /** Unique id within the map. */
  id: number;
  /** Layer the segment belongs to; 0 is the base terrain layer. */
  layer: number;
  /** Previous segment in the chain, 0 at a chain start. */
  prev: number;
  /** Next segment in the chain, 0 at a chain end. */
  next: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Styling and behaviour hint. */
  kind: SurfaceKind;
  /** Segments flagged `noDrop` cannot be dropped through with the down key. */
  noDrop?: boolean;
}

export interface SurfaceHit {
  segment: TerrainSegment;
  y: number;
}

/** Left edge of a segment. */
export const leftOf = (s: TerrainSegment): number => Math.min(s.x1, s.x2);
/** Right edge of a segment. */
export const rightOf = (s: TerrainSegment): number => Math.max(s.x1, s.x2);
/** Top edge of a segment. */
export const topOf = (s: TerrainSegment): number => Math.min(s.y1, s.y2);
/** Bottom edge of a segment. */
export const bottomOf = (s: TerrainSegment): number => Math.max(s.y1, s.y2);

/** A segment with no horizontal run is a wall, never walked on. */
export const isVertical = (s: TerrainSegment): boolean => s.x1 === s.x2;
/** A segment with no vertical run is flat. */
export const isFlat = (s: TerrainSegment): boolean => s.y1 === s.y2;

/** Surface height of a segment at x, interpolated along the slope. */
export function yAt(s: TerrainSegment, x: number): number {
  const run = s.x2 - s.x1;
  if (run === 0) return topOf(s);
  const t = (x - s.x1) / run;
  return s.y1 + (s.y2 - s.y1) * t;
}

/** Rise over run, Infinity for a wall. */
export function slopeOf(s: TerrainSegment): number {
  const run = s.x2 - s.x1;
  return run === 0 ? Infinity : (s.y2 - s.y1) / run;
}

export interface ChainSpec {
  points: [number, number][];
  kind?: SurfaceKind;
  layer?: number;
  noDrop?: boolean;
}

/** Turn ordered point chains into segments with prev/next links. */
export function buildTerrain(chains: ChainSpec[]): TerrainSegment[] {
  const out: TerrainSegment[] = [];
  let nextId = 1;

  for (const chain of chains) {
    const start = out.length;
    for (let i = 0; i < chain.points.length - 1; i++) {
      const [x1, y1] = chain.points[i];
      const [x2, y2] = chain.points[i + 1];
      out.push({
        id: nextId++,
        layer: chain.layer ?? 0,
        prev: 0,
        next: 0,
        x1,
        y1,
        x2,
        y2,
        kind: chain.kind ?? 'ledge',
        noDrop: chain.noDrop,
      });
    }
    for (let i = start; i < out.length; i++) {
      out[i].prev = i > start ? out[i - 1].id : 0;
      out[i].next = i < out.length - 1 ? out[i + 1].id : 0;
    }
  }

  return out;
}

/** Index over a map's terrain segments. */
export class TerrainMap {
  readonly all: TerrainSegment[];
  private readonly byId = new Map<number, TerrainSegment>();

  constructor(all: TerrainSegment[]) {
    this.all = all;
    for (const segment of all) this.byId.set(segment.id, segment);
  }

  get(id: number): TerrainSegment | null {
    return this.byId.get(id) ?? null;
  }

  /**
   * Closest surface under `x` between `fromY` and `toY`. Used to catch a
   * character falling through the space it moved across this frame.
   */
  landingAt(x: number, fromY: number, toY = Number.POSITIVE_INFINITY): SurfaceHit | null {
    let best: SurfaceHit | null = null;
    for (const segment of this.all) {
      if (isVertical(segment)) continue;
      if (x < leftOf(segment) || x > rightOf(segment)) continue;
      const surface = yAt(segment, x);
      if (surface < fromY - 0.5 || surface > toY + 0.5) continue;
      if (!best || surface < best.y) best = { segment, y: surface };
    }
    return best;
  }

  /** Surface nearest to the given point, within `tolerance`. */
  surfaceAt(x: number, y: number, tolerance = 4): SurfaceHit | null {
    let best: SurfaceHit | null = null;
    for (const segment of this.all) {
      if (isVertical(segment)) continue;
      if (x < leftOf(segment) - tolerance || x > rightOf(segment) + tolerance) continue;
      const surface = yAt(segment, x);
      const delta = Math.abs(surface - y);
      if (delta > tolerance) continue;
      if (!best || delta < Math.abs(best.y - y)) best = { segment, y: surface };
    }
    return best;
  }

  /**
   * Walking step: from `segment`, follow the chain until the segment covering
   * x is found. Returns null once the chain ends, which lets the caller step off
   * the edge and fall.
   */
  walk(segment: TerrainSegment, x: number): SurfaceHit | null {
    let current = segment;
    for (let guard = 0; guard < 32; guard++) {
      if (x >= leftOf(current) - 0.01 && x <= rightOf(current) + 0.01) {
        return { segment: current, y: yAt(current, x) };
      }
      const nextId = x > rightOf(current) ? current.next : current.prev;
      const adjacent = nextId ? this.byId.get(nextId) : undefined;
      if (!adjacent) return null;
      current = adjacent;
    }
    return null;
  }
}

/** Put a character at rest on the first surface below (x, y). */
export function standOn(terrain: TerrainMap, x: number, y: number): { x: number; y: number; seg: number } {
  const hit = terrain.landingAt(x, y - 80) ?? terrain.landingAt(x, Number.NEGATIVE_INFINITY);
  if (!hit) return { x, y, seg: 0 };
  return { x, y: hit.y, seg: hit.segment.id };
}

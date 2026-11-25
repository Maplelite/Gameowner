import { COLLISION_CELL_PX, type MapGrid } from '@mmorpg/sdk';
import type { Rect } from '../fields/spots.js';
import { TILE, type IsleCanvas } from './canvas.js';
import { fbm, rng, type Pt } from './shape.js';

/** An object on a map: its set, its id in the set, and where its foot stands, in tiles. */
export type IslePlace = readonly [set: string, object: string, x: number, y: number];

/** What a placed object needs from its set: how wide it is, and its kind. */
export interface Footprint {
  kind?: string;
  flat?: boolean;
  sprite: { w: number };
}
export type Atlases = Readonly<Record<string, Readonly<Record<string, Footprint>>>>;

/** One island map as the seed writes it. */
export interface IsleMap {
  id: number;
  name: string;
  grid: MapGrid;
  objects: IslePlace[];
  spawn: { x: number; y: number };
  atmosphere: Record<string, unknown>;
}

/**
 * Makes the ground each object stands on solid, as the map editor does: a band most of the
 * sprite wide, a tree only at its trunk, nothing under a flat one. Objects a set does not
 * have are left out.
 */
export function stand(g: MapGrid, places: readonly IslePlace[], atlases: Atlases): IslePlace[] {
  const cell = COLLISION_CELL_PX;
  const out: IslePlace[] = [];
  for (const p of places) {
    const [set, id, tx, ty] = p;
    const o = atlases[set]?.[id];
    if (!o) continue;
    out.push(p);
    if (o.flat || o.kind === 'flat' || o.kind === 'crop') continue;
    const x = tx * TILE;
    const y = ty * TILE;
    const half = (o.sprite.w * (o.kind === 'tree' ? 0.22 : 0.55)) / 2;
    for (let cx = Math.floor((x - half) / cell); cx <= Math.floor((x + half) / cell); cx++)
      g.setSolidCell(cx, Math.floor((y - 1) / cell), true);
  }
  return out;
}

/** A weighted choice of objects: [set, object, weight]. */
export type Mix = readonly (readonly [string, string, number])[];

/**
 * Places objects on a map's open ground, never on the clear areas (paths, hunting spots,
 * portals), on water or on each other. `place` puts one at an exact spot; `sprinkle` spreads
 * many, thinned or clustered by noise so they gather in groves and thickets as in nature.
 */
export class Scatter {
  readonly places: IslePlace[] = [];
  private readonly taken: Float32Array;
  private readonly rand: () => number;

  constructor(
    private readonly canvas: IsleCanvas,
    /** Ground nothing may stand on, by tile. */
    private readonly clear: (x: number, y: number) => boolean,
    seed: number,
    /** Terrains no object stands on (water, deep mud). */
    private readonly wet: readonly string[] = [],
  ) {
    this.taken = new Float32Array(canvas.width * canvas.height);
    this.rand = rng(seed);
  }

  /** Whether an object of `room` tiles' spacing may stand at a tile point. */
  free(x: number, y: number, room: number): boolean {
    const { width, height } = this.canvas;
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 1 || ty < 1 || tx >= width - 1 || ty >= height - 1) return false;
    if (this.clear(tx, ty)) return false;
    for (const w of this.wet) if (this.canvas.touches(w, tx, ty)) return false;
    const r = Math.ceil(room);
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const other = this.taken[ny * width + nx]!;
        if (other > 0 && Math.hypot(dx, dy) < Math.max(room, other)) return false;
      }
    return true;
  }

  /** Puts one object at a tile point (its foot), whatever is there. */
  place(set: string, object: string, x: number, y: number, room = 1): this {
    this.places.push([set, object, x, y]);
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx >= 0 && ty >= 0 && tx < this.canvas.width && ty < this.canvas.height)
      this.taken[ty * this.canvas.width + tx] = room;
    return this;
  }

  /** Puts one object if its spot is free; answers whether it did. */
  tryPlace(set: string, object: string, x: number, y: number, room = 1): boolean {
    if (!this.free(x, y, room)) return false;
    this.place(set, object, x, y, room);
    return true;
  }

  private choose(mix: Mix): readonly [string, string] {
    const total = mix.reduce((s, m) => s + m[2], 0);
    let r = this.rand() * total;
    for (const m of mix) {
      r -= m[2];
      if (r <= 0) return [m[0], m[1]];
    }
    const last = mix[mix.length - 1]!;
    return [last[0], last[1]];
  }

  /**
   * Spreads up to `count` objects from `mix` over `area` (the whole map when absent), `room`
   * tiles apart. With `cluster`, only where noise of that scale passes `above` (0..1), so
   * they bunch together; `accept` narrows further.
   */
  sprinkle(o: {
    mix: Mix;
    count: number;
    room: number;
    area?: Rect;
    cluster?: { scale: number; above: number; seed: number };
    accept?: (x: number, y: number) => boolean;
  }): number {
    const [x0, y0, x1, y1] = o.area ?? [1, 1, this.canvas.width - 2, this.canvas.height - 2];
    let placed = 0;
    for (let tries = 0; placed < o.count && tries < o.count * 30; tries++) {
      const x = x0 + this.rand() * (x1 - x0 + 1);
      const y = y0 + this.rand() * (y1 - y0 + 1);
      if (o.cluster && fbm(x, y, o.cluster.scale, o.cluster.seed) < o.cluster.above) continue;
      if (o.accept && !o.accept(x, y)) continue;
      const [set, object] = this.choose(o.mix);
      if (this.tryPlace(set, object, Math.floor(x) + 0.5, Math.floor(y) + 0.9, o.room)) placed++;
    }
    return placed;
  }

  /** A line of objects from a to b every `step` tiles (a fence, a crop row, an avenue). */
  row(set: string, object: string, a: Pt, b: Pt, step: number, room = 0.5): void {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.floor(len / step));
    for (let i = 0; i <= n; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / n;
      const y = a[1] + ((b[1] - a[1]) * i) / n;
      this.tryPlace(set, object, x, y, room);
    }
  }
}

/** A rectangle grown by `by` tiles on every side. */
export const grow = (r: Rect, by: number): Rect => [r[0] - by, r[1] - by, r[2] + by, r[3] + by];

/** Whether a tile is inside a rectangle. */
export const inRect = (r: Rect, x: number, y: number): boolean =>
  x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];

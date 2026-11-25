import { hash2 } from './canvas.js';

/**
 * Shapes for the island's maps: smooth value noise for natural edges, curves for paths and
 * shores, and distances to them. Everything is seeded, so a map is built the same each time.
 */

export type Pt = readonly [number, number];

const smooth = (t: number) => t * t * (3 - 2 * t);
const lattice = (x: number, y: number, seed: number) => (hash2(x, y, seed) % 10007) / 10006;

/** Value noise in 0..1 with features about `scale` tiles across. */
export function noise(x: number, y: number, scale: number, seed: number): number {
  const fx = x / scale;
  const fy = y / scale;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = smooth(fx - x0);
  const ty = smooth(fy - y0);
  const a = lattice(x0, y0, seed);
  const b = lattice(x0 + 1, y0, seed);
  const c = lattice(x0, y0 + 1, seed);
  const d = lattice(x0 + 1, y0 + 1, seed);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/** Noise with detail: three octaves, 0..1. */
export function fbm(x: number, y: number, scale: number, seed: number): number {
  return (
    (noise(x, y, scale, seed) * 4 +
      noise(x, y, scale / 2, seed + 1) * 2 +
      noise(x, y, scale / 4, seed + 2)) /
    7
  );
}

/** A Catmull-Rom curve through the points, about one sample a tile. */
export function curve(points: readonly Pt[]): Pt[] {
  if (points.length < 2) return [...points];
  const out: Pt[] = [];
  const p = [points[0]!, ...points, points[points.length - 1]!];
  for (let i = 1; i < p.length - 2; i++) {
    const [p0, p1, p2, p3] = [p[i - 1]!, p[i]!, p[i + 1]!, p[i + 2]!];
    const steps = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * 2));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 *
        (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

/** The distance from a point to a polyline. */
export function distTo(line: readonly Pt[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i]!;
    const [bx, by] = line[i + 1]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len));
    const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    if (d < best) best = d;
  }
  return best;
}

/**
 * A path: a curve through the points, `width` tiles wide, its edges wobbling a little with
 * noise so it never looks ruled. Answers whether a corner is on it.
 */
export function path(
  points: readonly Pt[],
  width: number,
  seed: number,
): (x: number, y: number) => boolean {
  const line = curve(points);
  const half = width / 2;
  return (x, y) => distTo(line, x, y) < half + (noise(x, y, 4, seed) - 0.5) * 1.2;
}

/** A blob: an ellipse whose edge is broken by noise. */
export function blob(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number,
  rough = 0.35,
): (x: number, y: number) => boolean {
  return (x, y) => {
    const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
    return d < 1 + (fbm(x, y, Math.max(3, Math.min(rx, ry)), seed) - 0.5) * 2 * rough;
  };
}

/** A small seeded random generator. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

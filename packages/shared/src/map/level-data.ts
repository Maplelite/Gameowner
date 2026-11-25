import type { Foothold, PlatformerMap, Rope } from './foothold.js';

/**
 * A map's lane as content stores it: the footholds a body stands on and the ropes it climbs,
 * in the map's own pixels (x east, z up). This is what the map editor paints, what a map row
 * keeps, and what both the server's simulation and the client's side view are built from, so
 * the two never disagree about where the ground is.
 */
export interface LevelData {
  footholds: readonly Foothold[];
  ropes: readonly Rope[];
}

/** A map with no lane painted yet. */
export const EMPTY_LEVEL: LevelData = { footholds: [], ropes: [] };

const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));

/**
 * The physics of a map from its stored lane. Points are kept inside the map, a foothold with
 * no length and a rope with no height are dropped (they would support nothing), and ids stay
 * as authored. Null when the lane holds no foothold at all: the map has not been painted in
 * the side view yet, and the caller decides what it stands on in the meantime.
 */
export function levelOf(
  data: LevelData | null | undefined,
  width: number,
  height: number,
): PlatformerMap | null {
  if (!data) return null;
  const footholds: Foothold[] = [];
  for (const f of data.footholds ?? []) {
    const x1 = clamp(f.x1, width);
    const x2 = clamp(f.x2, width);
    const z1 = clamp(f.z1, height);
    const z2 = clamp(f.z2, height);
    if (x1 === x2 && z1 === z2) continue;
    // A floor runs left to right; a wall keeps the direction it was authored in.
    const leftFirst = x1 <= x2;
    footholds.push({
      id: f.id,
      x1: leftFirst ? x1 : x2,
      z1: leftFirst ? z1 : z2,
      x2: leftFirst ? x2 : x1,
      z2: leftFirst ? z2 : z1,
      oneWay: f.oneWay === true,
    });
  }
  if (footholds.length === 0) return null;
  const ropes: Rope[] = [];
  for (const r of data.ropes ?? []) {
    const z1 = clamp(Math.min(r.z1, r.z2), height);
    const z2 = clamp(Math.max(r.z1, r.z2), height);
    if (z1 === z2) continue;
    ropes.push({
      id: r.id,
      x: clamp(r.x, width),
      z1,
      z2,
      kind: r.kind === 'ladder' ? 'ladder' : 'rope',
    });
  }
  return { width, height, footholds, ropes };
}

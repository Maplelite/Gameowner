import type { MapGrid } from '@mmorpg/sdk';
import type { Rect } from '../fields/spots.js';
import { ISLE_OBJECTS } from './art.js';
import { GROUND } from './canvas.js';
import { grow, inRect, type Mix, type Scatter } from './map.js';
import { fbm, type Pt } from './shape.js';

/** The two object sets the island's maps place from. */
export const O = ISLE_OBJECTS;
export const G = 'opening-objects';

export const LEAFY: Mix = [
  [G, 'oak', 3],
  [G, 'round-tree', 3],
  [G, 'leafy-tree', 2],
  [G, 'broadleaf', 2],
  [G, 'tall-tree', 1],
  [O, 'green-tree', 2],
];
export const PINES: Mix = [
  [G, 'fir', 3],
  [G, 'spruce', 2],
  [G, 'fir-small', 2],
  [G, 'fir-young', 2],
];
export const BUSHES: Mix = [
  [G, 'bush-round', 3],
  [G, 'bush-small', 3],
  [G, 'shrub', 2],
  [O, 'fern', 2],
  [O, 'fern-low', 2],
];
export const FLOWERS: Mix = [
  [G, 'flowers-yellow', 3],
  [G, 'flowers-blue', 2],
  [G, 'flowers-purple', 2],
  [G, 'flowers-orange', 2],
  [G, 'tulips-red', 2],
  [G, 'flowers-roses', 1],
];
export const GREY_ROCKS: Mix = [
  [O, 'round-rock', 2],
  [O, 'mossy-boulder', 2],
  [O, 'mossy-boulder-2', 2],
  [O, 'rock-pile-grey', 1],
  [O, 'pebbles', 2],
  [G, 'rock-flat', 2],
];
export const DARK_ROCKS: Mix = [
  [O, 'dark-rocks', 2],
  [O, 'dark-rocks-2', 2],
  [O, 'dark-rocks-3', 2],
  [O, 'dark-stack', 1],
];
export const BARE: Mix = [
  [O, 'bare-tree-a', 2],
  [O, 'bare-tree-b', 2],
  [O, 'bare-tree-c', 1],
  [O, 'bare-tree-d', 2],
  [O, 'dead-tree', 1],
];

/** A way out of a map: where its portal is. */
export type Exit = readonly [number, number];

/**
 * What nothing may stand on: the paths, the hunting spots (mostly: a few objects in a spot
 * make it look lived in), and a ring around each exit.
 */
export function clearOf(o: {
  exits: readonly Exit[];
  spots: readonly Rect[];
  paths?: readonly ((x: number, y: number) => boolean)[];
  /** How much of a spot stays open, 0..1 (default 0.75). */
  open?: number;
  seed: number;
}): (x: number, y: number) => boolean {
  const open = o.open ?? 0.75;
  return (x, y) =>
    (o.paths ?? []).some((p) => p(x + 0.5, y + 0.5)) ||
    o.exits.some(([ex, ey]) => Math.hypot(x - ex, y - ey) < 4.5) ||
    o.spots.some((r) => inRect(grow(r, 1), x, y) && fbm(x, y, 3, o.seed) < open + 0.25);
}

/**
 * Trees thick along a map's edges so it never ends in open ground: a band `depth` tiles
 * deep, wavering, with gaps at the exits.
 */
export function border(
  s: Scatter,
  width: number,
  height: number,
  mix: Mix,
  depth: number,
  seed: number,
  sides: { n?: boolean; s?: boolean; w?: boolean; e?: boolean } = {
    n: true,
    s: true,
    w: true,
    e: true,
  },
): void {
  const near = (x: number, y: number) => {
    const d = depth * (0.6 + fbm(x, y, 8, seed) * 0.8);
    return (
      (sides.n !== false && y < d) ||
      (sides.s !== false && y > height - d) ||
      (sides.w !== false && x < d) ||
      (sides.e !== false && x > width - d)
    );
  };
  s.sprinkle({
    mix,
    count: Math.round(((width + height) * 2 * depth) / 5),
    room: 2.2,
    accept: near,
  });
}

/** Raises the tiles where `test` holds to a height above the ground (cliffs, plateaus, walls). */
export function raise(g: MapGrid, test: (x: number, y: number) => boolean, by: number): void {
  for (let y = 0; y < g.size.height; y++)
    for (let x = 0; x < g.size.width; x++)
      if (test(x + 0.5, y + 0.5)) g.setHeight(x, y, GROUND + by);
}

/** Tiles of a line, for steps and ramps across a raised edge. */
export function ramp(g: MapGrid, cells: readonly Pt[]): void {
  for (const [x, y] of cells) g.setRamp(Math.floor(x), Math.floor(y), true);
}

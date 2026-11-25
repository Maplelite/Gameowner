import { MapGrid } from '@mmorpg/sdk';
import { FIELD_PORTALS, MAPS } from '../ids.js';
import { fill, grass, px, solid, standObjects, T, TILE } from '../tidewick/build.js';
import { TIDEWICK_GATES } from '../tidewick/gates.js';
import { BEACH_EXITS } from '../isle/maps/beach.js';
import { CAVE_EXITS } from '../isle/maps/cave.js';
import { CLIFFS_EXITS } from '../isle/maps/cliffs.js';
import { FARM_EXITS } from '../isle/maps/farm.js';
import { MARSH_EXITS } from '../isle/maps/marsh.js';
import { MEADOW_EXITS } from '../isle/maps/meadow.js';
import { ORCHARD_EXITS } from '../isle/maps/orchard.js';
import { RUINS_EXITS } from '../isle/maps/ruins.js';
import type { Atlas } from '../tidewick/world.js';
import type { Placement } from '../tidewick/build.js';
import { type Rect } from './spots.js';

/**
 * The simple layout builder the level-10 trials and the Orchard Heart use (trials/maps.ts),
 * and the links between the island's fields. The fields themselves are built by isle/maps/
 * (opening.md A4b) from the island's terrains and objects.
 */

export interface FieldMap {
  id: number;
  /** String key of the name. */
  name: string;
  grid: MapGrid;
  objects: Placement[];
  spawn: { x: number; y: number };
  atmosphere: Record<string, unknown>;
}

export interface FieldPortal {
  id: number;
  map: number;
  x: number;
  y: number;
  radius: number;
  target_map: number;
  target_x: number;
  target_y: number;
  label: string;
}

type Point = readonly [number, number];

/** Small seeded generator so a map is the same every time it is built. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a map is made of before it is painted. */
export interface Layout {
  id: number;
  name: string;
  width: number;
  height: number;
  /** Ground for a tile. */
  ground(x: number, y: number): number;
  /** One grass tile in this many carries flowers. */
  flowers: number;
  /** Paths from portal to spot, as tile polylines, three tiles wide. */
  lanes: Point[][];
  /** The tile painted along the lanes. */
  laneTile: number;
  /** Solid blobs: [cx, cy, rx, ry, tile]. */
  blobs: [number, number, number, number, number][];
  /** Solid straight walls: [x0, y0, x1, y1, tile]. */
  walls: [number, number, number, number, number][];
  /** Tiles that are solid ground edges: a test says which. */
  edge?: (x: number, y: number) => number | null;
  /** Objects to scatter: id, how many, tile area (the whole map when absent). */
  scatter: { object: string; count: number; area?: Rect }[];
  /** Rows of objects on a grid: from (x0, y0) to (x1, y1) every dx and dy tiles. */
  grid?: {
    object: string;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    dx: number;
    dy: number;
  }[];
  /** Objects at fixed tiles. */
  fixed?: Placement[];
  /** Tiles painted over the ground after the lanes: [x0, y0, x1, y1, tile]. */
  patches?: [number, number, number, number, number][];
  spawn: Point;
  atmosphere: Record<string, unknown>;
}

/** The tiles a lane covers, three wide. */
function laneTiles(line: Point[]): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i]!;
    const [bx, by] = line[i + 1]!;
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(ax + ((bx - ax) * s) / (steps || 1));
      const y = Math.round(ay + ((by - ay) * s) / (steps || 1));
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) out.add((y + dy) * 1000 + x + dx);
    }
  }
  return out;
}

export function build(layout: Layout, atlas: Atlas['objects']): FieldMap {
  const { width, height } = layout;
  const g = new MapGrid({ width, height, tileSize: TILE });
  grass(g, 29);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const tile = layout.ground(x, y);
      g.setTile('ground0', x, y, tile);
      const green = tile === T.grass || tile === T.grassDark;
      g.setTile('ground1', x, y, green && (x * 31 + y * 17) % layout.flowers === 0 ? T.flowers : 0);
    }
  /** Paints one solid tile (water, rock, wall). */
  const block = (x: number, y: number, tile: number) => {
    g.setTile('ground0', x, y, tile);
    g.setTile('ground1', x, y, 0);
    solid(g, x, y);
  };
  // Lanes.
  const clear = new Set<number>();
  for (const line of layout.lanes) {
    for (const k of laneTiles(line)) {
      const x = k % 1000;
      const y = Math.floor(k / 1000);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      g.setTile('ground0', x, y, layout.laneTile);
      // Nothing is put within two tiles of a lane.
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) clear.add((y + dy) * 1000 + x + dx);
    }
  }
  for (const [x0, y0, x1, y1, tile] of layout.patches ?? []) fill(g, x0, y0, x1, y1, tile);
  // Solid blobs and walls never touch the lanes.
  const free = (x: number, y: number) => !clear.has(y * 1000 + x);
  for (const [cx, cy, rx, ry, tile] of layout.blobs) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        if (x < 0 || y < 0 || x >= width || y >= height || !free(x, y)) continue;
        if (Math.hypot((x - cx) / rx, (y - cy) / ry) > 1) continue;
        block(x, y, tile);
      }
  }
  for (const [x0, y0, x1, y1, tile] of layout.walls) {
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        if (!free(x, y)) continue;
        block(x, y, tile);
      }
  }
  if (layout.edge) {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const tile = layout.edge(x, y);
        if (tile === null || !free(x, y)) continue;
        block(x, y, tile);
      }
  }
  // Scatter trees, rocks and bushes on open ground away from lanes.
  const rand = rng(layout.id * 7919);
  const taken = new Set<number>();
  const places: Placement[] = [...(layout.fixed ?? [])];
  for (const { object, count, area } of layout.scatter) {
    const [x0, y0, x1, y1] = area ?? [3, 3, width - 4, height - 4];
    let placed = 0;
    for (let tries = 0; placed < count && tries < count * 40; tries++) {
      const x = Math.floor(x0 + rand() * (x1 - x0 + 1));
      const y = Math.floor(y0 + rand() * (y1 - y0 + 1));
      const k = y * 1000 + x;
      if (!free(x, y) || taken.has(k) || g.solidCell(x * g.cellsPerTile, y * g.cellsPerTile))
        continue;
      // Not on water or solid ground.
      let open = true;
      for (let dy = -1; dy <= 1 && open; dy++)
        for (let dx = -1; dx <= 1 && open; dx++)
          if (g.solidCell((x + dx) * g.cellsPerTile, (y + dy) * g.cellsPerTile)) open = false;
      if (!open) continue;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) taken.add(k + dy * 1000 + dx);
      places.push([object, x + 0.5, y + 0.9]);
      placed++;
    }
  }
  for (const r of layout.grid ?? [])
    for (let y = r.y0; y <= r.y1; y += r.dy)
      for (let x = r.x0; x <= r.x1; x += r.dx) {
        if (!free(x, y) || g.solidCell(x * g.cellsPerTile, y * g.cellsPerTile)) continue;
        places.push([r.object, x + 0.5, y + 0.9]);
      }
  return {
    id: layout.id,
    name: layout.name,
    grid: g,
    objects: standObjects(g, places, atlas),
    spawn: { x: px(layout.spawn[0]), y: px(layout.spawn[1]) },
    atmosphere: layout.atmosphere,
  };
}

// ------------------------------------------------------------------ portals

const link = (
  id: number,
  map: number,
  at: Point,
  to: number,
  arrive: Point,
  label: string,
  radius = 40,
): FieldPortal => ({
  id,
  map,
  x: px(at[0]),
  y: px(at[1]),
  radius,
  target_map: to,
  target_x: px(arrive[0]),
  target_y: px(arrive[1]),
  label,
});

/** The portal in a field and the one it leads to are listed together as one pair. */
const PAIRS: [FieldPortal, FieldPortal][] = [];
function pair(
  n: number,
  a: { map: number; at: Point; label: string },
  b: { map: number; at: Point; label: string },
  arriveA: Point,
  arriveB: Point,
): void {
  // `arriveA` is where a traveller from b stands in a; `arriveB` where one from a stands in b.
  PAIRS.push([
    link(FIELD_PORTALS + n * 2, a.map, a.at, b.map, arriveB, b.label),
    link(FIELD_PORTALS + n * 2 + 1, b.map, b.at, a.map, arriveA, a.label),
  ]);
}

// Tidewick's south gate and the beach's north edge.
pair(
  0,
  { map: MAPS.tidewick, at: TIDEWICK_GATES.south.at, label: 'opening.map.tidewick' },
  { map: MAPS.beach, at: BEACH_EXITS.north, label: 'opening.map.beach' },
  TIDEWICK_GATES.south.arrive,
  [40.5, 4.5],
);
// Tidewick's north gate and the meadow's south edge.
pair(
  1,
  { map: MAPS.tidewick, at: TIDEWICK_GATES.north.at, label: 'opening.map.tidewick' },
  { map: MAPS.meadow, at: MEADOW_EXITS.south, label: 'opening.map.meadow' },
  TIDEWICK_GATES.north.arrive,
  [48.5, 66.5],
);
// The meadow's east edge and the marsh's west edge.
pair(
  2,
  { map: MAPS.meadow, at: MEADOW_EXITS.east, label: 'opening.map.meadow' },
  { map: MAPS.marsh, at: MARSH_EXITS.west, label: 'opening.map.marsh' },
  [91.5, 36.5],
  [4.5, 36.5],
);
// The meadow's cave mouth and the cave's mouth.
pair(
  3,
  { map: MAPS.meadow, at: MEADOW_EXITS.cave, label: 'opening.map.meadow' },
  { map: MAPS.cave, at: CAVE_EXITS.mouth, label: 'opening.map.cave' },
  [48.5, 8.5],
  [36.5, 59.5],
);
// The marsh's east edge and the Shrine Ruins' west edge.
pair(
  4,
  { map: MAPS.marsh, at: MARSH_EXITS.east, label: 'opening.map.marsh' },
  { map: MAPS.ruins, at: RUINS_EXITS.west, label: 'opening.map.ruins' },
  [91.5, 36.5],
  [4.5, 36.5],
);
// Tidewick's east road and Bramble Farm's west road.
pair(
  5,
  { map: MAPS.tidewick, at: TIDEWICK_GATES.east.at, label: 'opening.map.tidewick' },
  { map: MAPS.farm, at: FARM_EXITS.west, label: 'opening.map.farm' },
  TIDEWICK_GATES.east.arrive,
  [4.5, 40.5],
);
// Bramble Farm's east road and the orchard's west gate.
pair(
  6,
  { map: MAPS.farm, at: FARM_EXITS.east, label: 'opening.map.farm' },
  { map: MAPS.orchard, at: ORCHARD_EXITS.west, label: 'opening.map.orchard' },
  [91.5, 40.5],
  [4.5, 40.5],
);
// Bramble Farm's north lane and the marsh's south edge.
pair(
  7,
  { map: MAPS.farm, at: FARM_EXITS.north, label: 'opening.map.farm' },
  { map: MAPS.marsh, at: MARSH_EXITS.south, label: 'opening.map.marsh' },
  [48.5, 4.5],
  [48.5, 67.5],
);
// The Shrine Ruins' south edge and the orchard's north gate.
pair(
  8,
  { map: MAPS.ruins, at: RUINS_EXITS.south, label: 'opening.map.ruins' },
  { map: MAPS.orchard, at: ORCHARD_EXITS.north, label: 'opening.map.orchard' },
  [48.5, 67.5],
  [30.5, 4.5],
);
// The beach's west end and the foot of Gull Cliffs.
pair(
  9,
  { map: MAPS.beach, at: BEACH_EXITS.west, label: 'opening.map.beach' },
  { map: MAPS.cliffs, at: CLIFFS_EXITS.beach, label: 'opening.map.cliffs' },
  [4.5, 17.5],
  [75.5, 50.5],
);
// The meadow's west road and the top of Gull Cliffs.
pair(
  10,
  { map: MAPS.meadow, at: MEADOW_EXITS.west, label: 'opening.map.meadow' },
  { map: MAPS.cliffs, at: CLIFFS_EXITS.meadow, label: 'opening.map.cliffs' },
  [4.5, 30.5],
  [75.5, 14.5],
);

/** Every portal the fields add, both ways of each link, ids from `FIELD_PORTALS`. */
export const FIELD_LINKS: readonly FieldPortal[] = PAIRS.flat();

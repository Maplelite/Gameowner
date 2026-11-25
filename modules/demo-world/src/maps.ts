import {
  BUILDING_TILES,
  COLLISION_CELL_PX,
  MapGrid,
  planRoof,
  STARTER_TILES,
  type RoofPlan,
} from '@mmorpg/sdk';
import { MAPS } from './ids.js';

const T = STARTER_TILES;
const B = BUILDING_TILES;
/** The garden's paving and cobbles in the LPC demo tileset (`tools/lpc/demo-tiles.json`). */
const PAVING = 16;
const COBBLES = 17;
const TILE = 32;

/** Ground height everywhere, so water and cliffs can sit around it. */
const GROUND = 16;

/** [object id in the demo object set, tile x, tile y]: where each object's foot stands. */
export type Placement = readonly [string, number, number];

/** A tile position's middle, in pixels. */
const px = (tiles: number) => Math.round(tiles * TILE);

/** Paints a rectangle of tiles (inclusive) on ground0 and clears the decoration over it. */
function fill(g: MapGrid, x0: number, y0: number, x1: number, y1: number, tile: number): void {
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      g.setTile('ground0', x, y, tile);
      g.setTile('ground1', x, y, 0);
    }
}

/** Makes a tile solid for walking (every collision cell in it). */
function solid(g: MapGrid, tx: number, ty: number): void {
  const k = g.cellsPerTile;
  for (let cy = ty * k; cy < (ty + 1) * k; cy++)
    for (let cx = tx * k; cx < (tx + 1) * k; cx++) g.setSolidCell(cx, cy, true);
}

/** Grass with darker tufts and a sprinkle of flowers, as the starter field. */
function grass(g: MapGrid, flowers: number): void {
  for (let y = 0; y < g.size.height; y++)
    for (let x = 0; x < g.size.width; x++) {
      g.setHeight(x, y, GROUND);
      g.setTile('ground0', x, y, (x * 7 + y * 13) % 5 === 0 ? T.grassDark : T.grass);
      if ((x * 31 + y * 17) % flowers === 0) g.setTile('ground1', x, y, T.flowers);
    }
}

// ---------------------------------------------------------------- the town

/** The town's houses: walls four tiles high, as in the owner's town-square shot. */
const EAVE = GROUND + 128;

interface House {
  /** Footprint in tiles, inclusive. */
  at: [number, number, number, number];
  roof: Pick<RoofPlan, 'shape' | 'ridge' | 'pitch' | 'height'>;
  /** Roof tiles: slopes, eaves, flat top. */
  tiles: [number, number, number];
  wall: number;
  doors: number[];
  door: number;
  windows: number[];
  window: number;
}

/**
 * The houses of the town square (B2.18's demo, after the owner's shot of 30 October): brick,
 * stone and timber walls, hip and gable roofs in LPC roof tiles, doors and windows.
 */
const HOUSES: House[] = [
  {
    at: [13, 10, 16, 12],
    roof: { shape: 'hip', ridge: 'x', pitch: 32, height: 32 },
    tiles: [B.redRoof, B.redRoof, B.roofCap],
    wall: B.brick,
    doors: [15],
    door: B.door,
    windows: [13, 14, 16],
    window: B.flowerWindow,
  },
  {
    at: [12, 16, 16, 19],
    roof: { shape: 'gable', ridge: 'y', pitch: 32, height: 64 },
    tiles: [B.slateRoof, B.slateEave, B.slateRoof],
    wall: B.timber,
    doors: [14],
    door: B.door,
    windows: [13, 15],
    window: B.flowerWindow,
  },
  {
    at: [24, 9, 26, 14],
    roof: { shape: 'hip', ridge: 'y', pitch: 32, height: 32 },
    tiles: [B.slateRoof, B.slateEave, B.roofCap],
    wall: B.brick,
    doors: [25],
    door: B.door,
    windows: [24, 26],
    window: B.flowerWindow,
  },
  {
    at: [24, 17, 29, 20],
    roof: { shape: 'hip', ridge: 'x', pitch: 32, height: 32 },
    tiles: [B.redRoof, B.redRoof, B.redRoof],
    wall: B.brick,
    doors: [25],
    door: B.door,
    windows: [26, 27, 28],
    window: B.flowerWindow,
  },
  {
    at: [6, 4, 12, 7],
    roof: { shape: 'gable', ridge: 'x', pitch: 32, height: 64 },
    tiles: [B.brownRoof, B.brownRoof, B.brownRoof],
    wall: B.creamStone,
    doors: [9],
    door: B.stoneDoor,
    windows: [7, 8, 10, 11],
    window: B.window,
  },
  {
    at: [27, 4, 32, 7],
    roof: { shape: 'hip', ridge: 'x', pitch: 32, height: 64 },
    tiles: [B.brownRoof, B.brownRoof, B.roofCap],
    wall: B.brick,
    doors: [29],
    door: B.door,
    windows: [28, 30, 31],
    window: B.litWindow,
  },
];

function build(g: MapGrid, h: House): void {
  const [x0, y0, x1, y1] = h.at;
  planRoof({ x0, y0, x1, y1, eave: EAVE, ...h.roof }, (tx, ty, packed, part) => {
    g.setHeight(tx, ty, EAVE);
    g.setRamp(tx, ty, false);
    g.setTile('ground0', tx, ty, h.wall);
    g.setTile('ground1', tx, ty, 0);
    g.setTile('ground2', tx, ty, 0);
    g.setRoof(tx, ty, packed);
    g.setTile(
      'overhead',
      tx,
      ty,
      part === 'top' ? h.tiles[2] : part === 'eave' ? h.tiles[1] : h.tiles[0],
    );
    solid(g, tx, ty);
  });
  for (const x of h.doors) g.setWall(x, y1, h.door);
  for (const x of h.windows) g.setWall(x, y1, h.window);
}

/** Where a new player and anyone who dies wakes: on the street below the square. */
export const TOWN_SPAWN = { x: px(20.5), y: px(12.5) };
/** The portal at the foot of the street, to the meadow, and where it puts you back. */
export const TOWN_GATE = { x: px(20.5), y: px(26.4) };
export const TOWN_ARRIVAL = { x: px(20.5), y: px(24.5) };

/**
 * Brightwater, 40 x 28 tiles: a cobbled street up the middle to a paved square with a
 * statue, six houses, lamp posts, trees and flowers; the street runs south to the portal.
 */
export function townMap(): MapGrid {
  const g = new MapGrid({ width: 40, height: 28, tileSize: TILE });
  grass(g, 13);
  fill(g, 19, 8, 21, 27, COBBLES);
  fill(g, 16, 1, 25, 8, PAVING);
  fill(g, 19, 4, 22, 6, COBBLES);
  for (const h of HOUSES) build(g, h);
  return g;
}

export const TOWN_OBJECTS: readonly Placement[] = [
  ['statue', 21, 5.8],
  ['round-planter', 17, 2.6],
  ['round-planter', 25, 2.6],
  ['lamp-post-twin', 17.5, 8.6],
  ['lamp-post-twin', 24.5, 8.6],
  ['lamp-post', 18.4, 13.8],
  ['lamp-post', 22.6, 13.8],
  ['lamp-post', 18.4, 20],
  ['lamp-post', 22.6, 20],
  ['lamp-post', 18.4, 25.6],
  ['lamp-post', 22.6, 25.6],
  ['garden-bench', 16.8, 7.4],
  ['potion-stall', 9, 12.5],
  ['flower-stall', 32, 12.5],
  ['oak', 4, 12],
  ['round-tree', 35.5, 11],
  ['leafy-tree', 5, 23],
  ['broadleaf', 35, 24.5],
  ['fir', 2, 6],
  ['fir', 37.5, 3],
  ['bush-round', 11, 14.2],
  ['bush-round', 17.4, 15],
  ['bush-small', 23.4, 16],
  ['shrub', 30.6, 15],
  ['red-flower-pot', 23.2, 12.6],
  ['blue-flower-pot', 17.6, 11],
  ['flowers-orange', 9, 21],
  ['flowers-blue', 31, 22.5],
];

// ---------------------------------------------------------------- the meadow

/** The meadow's path runs down the middle, from the town's portal to the ruins' gate. */
export const MEADOW_TOWN_GATE = { x: px(24.5), y: px(1.4) };
export const MEADOW_FROM_TOWN = { x: px(24.5), y: px(4) };
export const MEADOW_RUINS_GATE = { x: px(24.5), y: px(38.4) };
export const MEADOW_FROM_RUINS = { x: px(24.5), y: px(36.4) };
/**
 * Slimes on the grass west of the path, watchers east of it (pixels: x, y, width, height),
 * far enough from the cliff and the river that their drops land where a player can walk.
 */
export const SLIME_FIELD = { x: px(11), y: px(5), width: px(10), height: px(13) };
export const WATCHER_FIELD = { x: px(27), y: px(19), width: px(10), height: px(14) };

/** The plateau along the west side stands this high: a cliff of rock faces. */
const CLIFF = GROUND + 48;

/**
 * Green Meadow, 48 x 40 tiles: a dirt path from the town in the north to the ruins in the
 * south, a grass plateau with cliffs along the west, and a river along the east.
 */
export function meadowMap(): MapGrid {
  const g = new MapGrid({ width: 48, height: 40, tileSize: TILE });
  grass(g, 23);
  fill(g, 23, 0, 25, 39, T.path);
  // The plateau: raised grass, its edge a rock face nobody climbs.
  for (let y = 0; y < 40; y++) for (let x = 0; x <= 6; x++) g.setHeight(x, y, CLIFF);
  // The river: water nobody walks in, a sandy bank on each side.
  for (let y = 0; y < 40; y++) {
    for (const x of [37, 41]) {
      g.setTile('ground0', x, y, T.sand);
      g.setTile('ground1', x, y, 0);
    }
    for (let x = 38; x <= 40; x++) {
      g.setTile('ground0', x, y, T.water);
      g.setTile('ground1', x, y, 0);
      solid(g, x, y);
    }
  }
  return g;
}

export const MEADOW_OBJECTS: readonly Placement[] = [
  ['fir', 2, 4],
  ['fir-huge', 4, 12],
  ['spruce', 2.5, 19],
  ['fir', 5, 26],
  ['fir-young', 3, 32],
  ['spruce', 5, 37],
  ['oak', 12, 21.5],
  ['leafy-tree', 17, 30],
  ['round-tree', 30, 8],
  ['broadleaf', 34.5, 14],
  ['fruit-tree', 9.5, 35],
  ['blossom-tree', 31, 37],
  ['tall-tree', 44, 6],
  ['oak', 45, 17],
  ['round-tree', 44, 28],
  ['purple-tree', 45.5, 36],
  ['bush-round', 21, 3.6],
  ['bush-small', 27, 3.4],
  ['shrub', 27.5, 16.5],
  ['bush-round', 20.5, 24],
  ['boulder', 10, 27.5],
  ['rock-pile', 33, 34.6],
  ['rock-flat', 15, 19],
  ['flowers-yellow', 14, 3],
  ['flowers-purple', 30.5, 26],
  ['tulips-red', 19, 33],
  ['standing-stone', 22.4, 38.7],
  ['standing-stone', 26.6, 38.7],
];

// ---------------------------------------------------------------- the ruins

/** Rows and columns of floor in the ruins, inclusive; everything else is rock. */
const RUIN_ROOMS: [number, number, number, number][] = [
  // The entrance hall in the south, where the meadow's gate leads.
  [12, 36, 17, 42],
  // The corridor north.
  [13, 22, 16, 36],
  // The bats' chamber.
  [8, 14, 21, 22],
  // The corridor to the hall.
  [13, 9, 16, 14],
  // The Bone King's hall.
  [7, 1, 22, 9],
];

export const RUINS_GATE = { x: px(15), y: px(42.4) };
export const RUINS_ARRIVAL = { x: px(15), y: px(40.4) };
export const BAT_CHAMBER = { x: px(8), y: px(14), width: px(14), height: px(9) };
/** Where the Bone King stands, at the far end of his hall. */
export const KING_HOME = { x: px(15), y: px(3.5) };

/** The ruins' rock walls stand this high above the floor. */
const ROCK = GROUND + 96;

/**
 * The Old Ruins, 30 x 44 tiles: stone floor carved through rock, from the entrance hall
 * in the south through a bats' chamber to the Bone King's hall in the north.
 */
export function ruinsMap(): MapGrid {
  const g = new MapGrid({ width: 30, height: 44, tileSize: TILE });
  const floor = (x: number, y: number) =>
    RUIN_ROOMS.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  for (let y = 0; y < 44; y++)
    for (let x = 0; x < 30; x++) {
      if (floor(x, y)) {
        g.setHeight(x, y, GROUND);
        g.setTile('ground0', x, y, T.floor);
      } else {
        g.setHeight(x, y, ROCK);
        g.setTile('ground0', x, y, T.rock);
        solid(g, x, y);
      }
    }
  return g;
}

export const RUINS_OBJECTS: readonly Placement[] = [
  ['headstone', 9.5, 16],
  ['headstone-dark', 10.5, 20.5],
  ['headstone', 19.5, 21],
  ['stone-cross', 19.5, 15.5],
  ['wooden-cross', 11.5, 15.4],
  ['rock-pile', 8.8, 2.6],
  ['boulder', 21, 2.6],
  ['standing-stone', 8.5, 8],
  ['standing-stone', 21.5, 8],
  ['lamp-post', 11, 8.6],
  ['lamp-post', 19, 8.6],
  ['headstone-dark', 12.5, 39],
  ['rock-pile', 17.2, 38.5],
];

/** The demo's maps: id, grid builder and objects. */
export const DEMO_MAPS = [
  { id: MAPS.town, grid: townMap, objects: TOWN_OBJECTS },
  { id: MAPS.meadow, grid: meadowMap, objects: MEADOW_OBJECTS },
  { id: MAPS.ruins, grid: ruinsMap, objects: RUINS_OBJECTS },
] as const;

/** What the seed needs of an object in the atlas: its kind and sprite width. */
export interface AtlasObject {
  kind?: string;
  sprite: { w: number };
}

/**
 * Makes the ground each object stands on solid, as the map editor does when it places one:
 * a band as wide as most of the sprite, a tree only at its trunk. Answers the objects the
 * atlas has (others are left out).
 */
export function standObjects(
  g: MapGrid,
  places: readonly Placement[],
  atlas: Readonly<Record<string, AtlasObject>>,
): Placement[] {
  const cell = COLLISION_CELL_PX;
  const placed: Placement[] = [];
  for (const p of places) {
    const [id, tx, ty] = p;
    const o = atlas[id];
    if (!o) continue;
    const x = tx * TILE;
    const y = ty * TILE;
    const half = (o.sprite.w * (o.kind === 'tree' ? 0.25 : 0.6)) / 2;
    for (let cx = Math.floor((x - half) / cell); cx <= Math.floor((x + half) / cell); cx++)
      g.setSolidCell(cx, Math.floor((y - 1) / cell), true);
    placed.push(p);
  }
  return placed;
}

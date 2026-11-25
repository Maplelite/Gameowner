import type { AtmosphereData, ObjectLayer } from '@mmorpg/render-core';
import {
  BUILDING_TILES,
  COLLISION_CELL_PX,
  MapGrid,
  planRoof,
  STARTER_TILES,
  surfaceZ,
  type RoofPlan,
} from '@mmorpg/shared';
import { GARDEN_ATMOSPHERE } from './garden.js';

const T = STARTER_TILES;
const B = BUILDING_TILES;
/** The garden's paving and cobbles in the LPC demo tileset (`tools/lpc/demo-tiles.json`). */
const PAVING = 16;
const COBBLES = 17;

/**
 * Ground height, and the top of every house's walls: four tiles of wall, so the houses stand
 * about twice a character's height on screen, as in the shot (walls are seen at the camera's
 * slant, characters face it).
 */
const GROUND = 16;
const EAVE = GROUND + 128;

/**
 * Where the player stands in the shot: on the street below the square, the statue whole in
 * the upper middle, the houses at the head of the square in view.
 */
export const TOWN_FOCUS = { x: 20.5 * 32, y: 12.5 * 32 };

interface House {
  /** Footprint in tiles, inclusive. */
  at: [number, number, number, number];
  roof: Pick<RoofPlan, 'shape' | 'ridge' | 'pitch' | 'height'>;
  /** Roof tiles: slopes, eaves, flat top. */
  tiles: [number, number, number];
  wall: number;
  /** Columns of the front (south) wall with a door, and with a window. */
  doors: number[];
  door: number;
  windows: number[];
  window: number;
}

/**
 * The houses of the owner's town-square shot (30 October), built from map data as the map
 * editor's roof tool builds them: walls four tiles high in brick, stone and timber, hip and
 * gable roofs in LPC roof tiles, doors and windows at the foot of the front walls.
 */
const HOUSES: House[] = [
  // Left of the street: brick under a red hip roof with a cap, as in the shot.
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
  // Below it: a timber house under a slate gable whose end faces the street.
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
  // Right of the street: the blue house, its hip running away from the camera.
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
  // Below it: a wide red hip roof with a flat deck.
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
  // At the head of the square: a stone chapel under a gable, and a brown hip.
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
  // Its windows are lit: they glow on a map with bloom (B2.17).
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

/** Builds one house into the grid: walls, collision, roof, doors and windows. */
function build(g: MapGrid, h: House): void {
  const [x0, y0, x1, y1] = h.at;
  const k = g.cellsPerTile;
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
    for (let cy = ty * k; cy < (ty + 1) * k; cy++)
      for (let cx = tx * k; cx < (tx + 1) * k; cx++) g.setSolidCell(cx, cy, true);
  });
  for (const x of h.doors) g.setWall(x, y1, h.door);
  for (const x of h.windows) g.setWall(x, y1, h.window);
}

/**
 * A small town square after the owner's shot, 40 x 28 tiles: a cobbled street up the middle
 * to a paved square with a statue, six houses with hip and gable roofs, lamp posts along the
 * street, trees, bushes and flowers on the grass.
 */
export function createTownMap(): MapGrid {
  const g = new MapGrid({ width: 40, height: 28, tileSize: 32 });
  const fill = (x0: number, y0: number, x1: number, y1: number, tile: number) => {
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        g.setTile('ground0', x, y, tile);
        g.setTile('ground1', x, y, 0);
      }
  };
  for (let y = 0; y < 28; y++)
    for (let x = 0; x < 40; x++) {
      g.setHeight(x, y, GROUND);
      g.setTile('ground0', x, y, (x * 7 + y * 13) % 5 === 0 ? T.grassDark : T.grass);
      if ((x * 31 + y * 17) % 13 === 0) g.setTile('ground1', x, y, T.flowers);
    }
  // The street and the square at its head, cobbles around the statue.
  fill(19, 8, 21, 27, COBBLES);
  fill(16, 1, 25, 8, PAVING);
  fill(19, 4, 22, 6, COBBLES);
  for (const h of HOUSES) build(g, h);
  return g;
}

/** [object id, tile x, tile y]: where each object's foot stands. */
export type Placement = readonly [string, number, number];

/** The square's objects: LPC statue, lamp posts, planters, trees, bushes and flowers. */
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
  ['garden-bench', 16.8, 7.4],
  ['oak', 4, 12],
  ['round-tree', 35.5, 11],
  ['leafy-tree', 5, 23],
  ['broadleaf', 35, 24.5],
  ['fir', 2, 6],
  ['bush-round', 11, 14.2],
  ['bush-round', 17.4, 15],
  ['bush-small', 23.4, 16],
  ['shrub', 30.6, 15],
  ['red-flower-pot', 23.2, 12.6],
  ['blue-flower-pot', 17.6, 11],
  ['flowers-orange', 9, 21],
  ['flowers-blue', 31, 22.5],
];

/**
 * Places the square's LPC objects, each blocking the ground it stands on (a tree only at its
 * trunk); returns how many it placed (objects missing from the atlas are left out).
 */
export function placeTown(layer: ObjectLayer, grid: MapGrid): number {
  return placeAll(layer, grid, TOWN_OBJECTS);
}

function placeAll(layer: ObjectLayer, grid: MapGrid, places: readonly Placement[]): number {
  const ts = grid.size.tileSize;
  const cell = COLLISION_CELL_PX;
  let placed = 0;
  for (const [id, tx, ty] of places) {
    const o = layer.atlas.objects[id];
    if (!o) continue;
    const x = tx * ts;
    const y = ty * ts;
    layer.add(id, x, y, surfaceZ(grid, x, y));
    const tree = o.kind === 'tree';
    const half = (o.sprite.w * (tree ? 0.25 : 0.6)) / 2;
    for (let cx = Math.floor((x - half) / cell); cx <= Math.floor((x + half) / cell); cx++)
      grid.setSolidCell(cx, Math.floor((y - 1) / cell), true);
    placed++;
  }
  return placed;
}

/**
 * The town-square shot's light (docs/design/visual-reference.md): clear daylight, no fog and
 * no blur; a sun from the west-south-west, high enough that houses throw shadows about a tile
 * wide up and to the right, lighting west and south slopes and leaving east slopes in shade
 * (full shading: a slope turned from the sun draws at half its light).
 */
export const TOWN_ATMOSPHERE: AtmosphereData = {
  sun: {
    azimuth: 245,
    elevation: 42,
    shadows: 0.5,
    softness: 0.45,
    shadow_color: '#141b20',
    shading: 1,
  },
};

/**
 * The town square with every effect on (`?demo=town&effects=all`, B2.19): the town's sun,
 * and the garden's fog, depth of field, light shafts, glow, lamp lights and particles. The
 * frame-rate checks run on it: a town map, 100 characters and every effect.
 */
export const TOWN_EVERY_EFFECT: AtmosphereData = {
  ...GARDEN_ATMOSPHERE,
  sun: TOWN_ATMOSPHERE.sun,
};

/** The room's furniture (room.ts builds the room): bookcases, a cupboard, a table, a statue. */
const ROOM: readonly Placement[] = [
  ['bookcase', 3, 1.9],
  ['bookcase', 4, 1.9],
  ['cupboard', 11, 1.9],
  ['table', 7.5, 5.2],
  ['statue', 13, 2.2],
];

/** Places the room's furniture, each blocking the floor it stands on. */
export function placeInterior(layer: ObjectLayer, grid: MapGrid): number {
  return placeAll(layer, grid, ROOM);
}

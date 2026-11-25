import { MapGrid } from './map.js';

/**
 * Tile ids of the starter tileset, the LPC tiles built by `pnpm lpc:tiles` (B2.11). Ids: 1-2 grass,
 * 3 path, 4 sand, 5-8 water frames, 9 plain wall, 10 roof, 11 flowers (decoration layer),
 * 12 stone floor, 13 rock face, 14 stone wall, 15 wooden stairs. 16-23 are the garden's;
 * buildings (B2.18) are `BUILDING_TILES`.
 */
export const STARTER_TILES = {
  grass: 1,
  grassDark: 2,
  path: 3,
  sand: 4,
  water: 5,
  cliff: 9,
  roof: 10,
  flowers: 11,
  floor: 12,
  rock: 13,
  stone: 14,
  stairs: 15,
} as const;

/** Cells in the starter tileset's image (8 x 8): every tile id a map without a tileset may use. */
export const STARTER_TILE_COUNT = 64;

/**
 * Building tiles of the starter tileset (B2.18), ids 24-46: roofs, walls (brick, stone,
 * timber), doors and windows (each two tiles tall: the foot, painted on the wall layer, and
 * the top the tileset stacks on it), and an interior's dark wall top, floor and wall, three
 * tiles tall (a skirting foot on the wall layer, the plain wall, a moulding at the top).
 */
export const BUILDING_TILES = {
  redRoof: 24,
  slateRoof: 25,
  slateEave: 26,
  brownRoof: 27,
  brick: 28,
  creamStone: 29,
  door: 30,
  doorTop: 31,
  flowerWindow: 32,
  flowerWindowTop: 33,
  window: 34,
  windowTop: 35,
  litWindow: 36,
  litWindowTop: 37,
  stoneDoor: 38,
  stoneDoorTop: 39,
  darkTop: 40,
  interiorWall: 41,
  woodFloor: 42,
  roofCap: 43,
  timber: 44,
  interiorWallFoot: 45,
  interiorWallTop: 46,
} as const;

const T = STARTER_TILES;

/** Where new characters appear on the starter field: on the path, west of the plateau. */
export const STARTER_SPAWN = { x: 32 * 32, y: 24.5 * 32 } as const;

/** Ground sits at this height so water can sit below it, as in the reference shots. */
const GROUND = 16;

/**
 * The starter field (64x48 tiles): grass, a lake below ground level behind stone walls, a
 * plateau 2.5 tiles high with a rock face reached by wooden stairs, and a roofed hut. The
 * client's demo draws it, and `pnpm db:seed` publishes it as map 1 so a new game has a
 * world to walk in.
 */
export function createStarterMap(): MapGrid {
  const g = new MapGrid({ width: 64, height: 48, tileSize: 32 });
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 64; x++) {
      g.setHeight(x, y, GROUND);
      g.setTile('ground0', x, y, (x * 7 + y * 13) % 5 === 0 ? T.grassDark : T.grass);
      if ((x * 31 + y * 17) % 23 === 0) g.setTile('ground1', x, y, T.flowers);
    }
  }
  // A path across the field.
  for (let x = 0; x < 64; x++) {
    g.setTile('ground0', x, 24, T.path);
    g.setTile('ground0', x, 25, T.path);
    g.setTile('ground1', x, 24, 0);
    g.setTile('ground1', x, 25, 0);
  }
  // A lake with a sandy shore, solid for movement.
  for (let y = 4; y < 18; y++) {
    for (let x = 6; x < 26; x++) {
      const d = Math.hypot((x - 16) / 10, (y - 11) / 7);
      if (d < 1) {
        g.setTile('ground0', x, y, d < 0.8 ? T.water : T.sand);
        g.setTile('ground1', x, y, 0);
        if (d < 0.8)
          for (let cy = 0; cy < 2; cy++)
            for (let cx = 0; cx < 2; cx++) g.setSolidCell(x * 2 + cx, y * 2 + cy, true);
      }
    }
  }
  // A plateau 80 units high, reached by three tiles of stairs on its west side.
  for (let y = 30; y < 42; y++) {
    for (let x = 40; x < 56; x++) g.setHeight(x, y, 80);
  }
  for (let y = 34; y < 37; y++) {
    for (let x = 37; x < 40; x++) {
      g.setHeight(x, y, 32 + (x - 37) * 16);
      g.setRamp(x, y, true);
      g.setTile('ground0', x, y, T.stairs);
      g.setTile('ground1', x, y, 0);
    }
  }
  // A hut with a stone floor and a roof on the overhead layer.
  for (let y = 30; y < 34; y++) {
    for (let x = 10; x < 15; x++) {
      g.setTile('ground0', x, y, T.floor);
      g.setTile('ground1', x, y, 0);
      g.setTile('overhead', x, y, T.roof);
    }
  }
  return g;
}

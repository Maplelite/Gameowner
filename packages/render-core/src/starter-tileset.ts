import { BUILDING_TILES, STARTER_TILES } from '@mmorpg/shared';
import type { Tileset } from './tileset.js';

const T = STARTER_TILES;
const B = BUILDING_TILES;

/**
 * The starter tileset: 8x8 cells of 32 pixels with the ids of `STARTER_TILES` (shared).
 * Its image is the LPC tiles `pnpm lpc:tiles` builds (B2.11), served at
 * `/assets/lpc-tiles/demo.png`; the art is LPC only (owner, 30 October). The game draws the
 * starter field with it and the editor paints with it when a map names no tileset.
 */
export const starterTileset: Tileset = {
  columns: 8,
  rows: 8,
  cellPx: 32,
  wallTile: T.cliff,
  // As in the reference shots: rock faces under grass, stone walls down into water.
  walls: {
    [T.grass]: T.rock,
    [T.grassDark]: T.rock,
    [T.sand]: T.stone,
    [T.path]: T.stone,
    // Buildings (B2.18): a wall tile on top of a raised building makes its walls; an
    // interior's dark wall top stands on the interior wall.
    [B.brick]: B.brick,
    [B.creamStone]: B.creamStone,
    [B.timber]: B.timber,
    [B.darkTop]: B.interiorWall,
    // A roof over open ground (a porch, a stall) closes its gables in timber.
    [B.redRoof]: B.timber,
    [B.slateRoof]: B.timber,
    [B.slateEave]: B.timber,
    [B.brownRoof]: B.timber,
    [B.roofCap]: B.timber,
  },
  // Doors and windows are two tiles tall: the top stacks on the foot. An interior wall is
  // three: skirting, plain wall, moulding.
  above: {
    [B.door]: B.doorTop,
    [B.flowerWindow]: B.flowerWindowTop,
    [B.window]: B.windowTop,
    [B.litWindow]: B.litWindowTop,
    [B.stoneDoor]: B.stoneDoorTop,
    [B.interiorWallFoot]: B.interiorWall,
    [B.interiorWall]: B.interiorWallTop,
  },
  // Lit windows glow on maps with bloom (B2.17).
  emissive: { [B.litWindow]: 0.8, [B.litWindowTop]: 0.8 },
  animated: { [T.water]: { frames: 4, frameMs: 300 } },
  used: B.interiorWallTop,
  // Water painted with autotile gets a sandy shore where it meets grass.
  autotile: [{ tile: T.water, border: T.sand, over: [T.grass, T.grassDark] }],
  names: {
    [T.grass]: 'grass',
    [T.grassDark]: 'dark grass',
    [T.path]: 'path',
    [T.sand]: 'sand',
    [T.water]: 'water',
    [T.cliff]: 'wall',
    [T.roof]: 'roof',
    [T.flowers]: 'flowers',
    [T.floor]: 'stone floor',
    [T.rock]: 'rock face',
    [T.stone]: 'stone wall',
    [T.stairs]: 'stairs',
    16: 'grey paving',
    17: 'blue cobbles',
    18: 'gold cobbles',
    19: 'hedge top',
    20: 'hedge side',
    21: 'mansion wall',
    22: 'mansion window',
    23: 'mansion roof',
    [B.redRoof]: 'red roof',
    [B.slateRoof]: 'slate roof',
    [B.slateEave]: 'slate roof eave',
    [B.brownRoof]: 'brown roof',
    [B.brick]: 'brick wall',
    [B.creamStone]: 'cream stone wall',
    [B.door]: 'door',
    [B.doorTop]: 'door top',
    [B.flowerWindow]: 'flower window',
    [B.flowerWindowTop]: 'flower window top',
    [B.window]: 'lattice window',
    [B.windowTop]: 'lattice window top',
    [B.litWindow]: 'lit window',
    [B.litWindowTop]: 'lit window top',
    [B.stoneDoor]: 'stone door',
    [B.stoneDoorTop]: 'stone door top',
    [B.darkTop]: 'dark wall top',
    [B.interiorWall]: 'interior wall',
    [B.woodFloor]: 'wood floor',
    [B.roofCap]: 'roof cap',
    [B.timber]: 'timber wall',
    [B.interiorWallFoot]: 'interior wall foot',
    [B.interiorWallTop]: 'interior wall top',
  },
};

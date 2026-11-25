import { emptyPlatformerMap, type PlatformerMap } from './foothold.js';
import { levelOf, type LevelData } from './level-data.js';

/**
 * The map a new game starts on, as a real map: this is the saved map document itself — its id,
 * size, spawn and the lane drawn in the editor — seeded as map 1 and played as it is. The seed,
 * the client before the server answers and the playground all read this one map instead of
 * making geometry up, so there is exactly one starter map and it is content, not a stand-in.
 * Change the map in the editor once the game is running; change it here only to re-seed.
 */
export interface StarterMap {
  readonly id: number;
  readonly name: string;
  /** The map's size in tiles, as a map row keeps it. */
  readonly width: number;
  readonly height: number;
  readonly tileSize: number;
  /** Where a body starts: on the ground, in the middle of the lane. */
  readonly spawn: { readonly x: number; readonly y: number; readonly z: number };
  readonly level: LevelData;
}

export const STARTER_MAP: StarterMap = {
  id: 1,
  name: 'core-world.map.starter',
  width: 64,
  height: 48,
  tileSize: 32,
  spawn: { x: 160, y: 32, z: 320 },
  level: {
    footholds: [
      { id: 1, x1: 0, z1: 320, x2: 700, z2: 320, oneWay: false },
      { id: 2, x1: 700, z1: 352, x2: 1300, z2: 352, oneWay: false },
      { id: 3, x1: 1240, z1: 352, x2: 1240, z2: 440, oneWay: false },
      { id: 4, x1: 1300, z1: 352, x2: 1500, z2: 288, oneWay: false },
      { id: 5, x1: 1500, z1: 288, x2: 2048, z2: 288, oneWay: false },
      { id: 6, x1: 320, z1: 420, x2: 560, z2: 420, oneWay: false },
      { id: 7, x1: 620, z1: 520, x2: 880, z2: 520, oneWay: true },
      { id: 8, x1: 880, z1: 520, x2: 1040, z2: 400, oneWay: false },
      { id: 9, x1: 1040, z1: 400, x2: 1180, z2: 400, oneWay: false },
      { id: 10, x1: 1620, z1: 600, x2: 1900, z2: 600, oneWay: false },
    ],
    ropes: [
      { id: 1, x: 980, z1: 352, z2: 520, kind: 'ladder' },
      { id: 2, x: 1760, z1: 288, z2: 600, kind: 'rope' },
    ],
  },
};

/** The map's size in pixels: the space its lane is drawn in. */
export const STARTER_MAP_PIXELS = {
  width: STARTER_MAP.width * STARTER_MAP.tileSize,
  height: STARTER_MAP.height * STARTER_MAP.tileSize,
} as const;

/** Where a body starts on the starter map: on its ground, west of centre. */
export const STARTER_LEVEL_SPAWN = STARTER_MAP.spawn;

/** The starter map's lane as physics. */
export function starterPlatformerMap(): PlatformerMap {
  return (
    levelOf(STARTER_MAP.level, STARTER_MAP_PIXELS.width, STARTER_MAP_PIXELS.height) ??
    emptyPlatformerMap(STARTER_MAP_PIXELS.width, STARTER_MAP_PIXELS.height)
  );
}

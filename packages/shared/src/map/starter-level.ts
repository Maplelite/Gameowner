import { emptyPlatformerMap, type Foothold, type PlatformerMap, type Rope } from './foothold.js';

/**
 * The level a platformer map falls back to while its footholds are being authored (and the
 * one the client shows before content loads). It is deliberately small and complete: a flat
 * run, a step up, a ledge you have to jump to, a one-way plate above it, a rope to climb,
 * and a wall that stops a walk — one of each thing the physics does, so a broken step shows
 * up the moment the game starts.
 *
 * Coordinates are pixels: x east, z up from the bottom of the map.
 */
export function starterPlatformerMap(): PlatformerMap {
  const map = emptyPlatformerMap(WIDTH, HEIGHT);
  const footholds: Foothold[] = [
    // The ground: a long flat run at z = 320 with a small step at x = 520.
    { id: 1, x1: 0, z1: 320, x2: 520, z2: 320, oneWay: false },
    { id: 2, x1: 520, z1: 352, x2: 1200, z2: 352, oneWay: false },
    // A ledge within one jump of the ground (the arc reaches about 111 px), and the plate
    // above it that is jumped up through from the ledge.
    { id: 3, x1: 300, z1: 420, x2: 520, z2: 420, oneWay: false },
    { id: 4, x1: 620, z1: 500, x2: 900, z2: 500, oneWay: true },
    // A slope down from the high ledge, so walking is not all steps.
    { id: 5, x1: 900, z1: 500, x2: 1050, z2: 420, oneWay: false },
    // A wall: rising from the ground, stopping a walk east past it.
    { id: 6, x1: 1100, z1: 352, x2: 1100, z2: 520, oneWay: false },
  ];
  const ropes: Rope[] = [{ id: 1, x: 980, z1: 352, z2: 500, kind: 'rope' }];
  return { ...map, footholds, ropes };
}

/** Where a body starts on the starter map: on the ground, left of centre. */
export const STARTER_LEVEL_SPAWN = { x: 120, z: 320 };

const WIDTH = 1200;
const HEIGHT = 700;

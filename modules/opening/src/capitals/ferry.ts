import { MapGrid } from '@mmorpg/sdk';
import { TILE, type Placement } from '../tidewick/build.js';
import { planks, water } from '../tidewick/town.js';

/**
 * The ferry (opening.md B5, E7): a small boat on open water, one for each kingdom. The player
 * rides it once, from the island to the capital's docks. It is a map of its own so the
 * crossing can be watched, and the script on it (E7) sets `left_island` and lands the player.
 */
export const FERRY_SIZE = { width: 24, height: 14 } as const;

/** Where the player stands on the deck, and where the envoy stands beside them (tiles). */
export const FERRY_SPOTS = {
  player: { x: 12.5, y: 7.5 },
  envoy: { x: 14.5, y: 7.5 },
} as const;

export function ferryMap(): MapGrid {
  const g = new MapGrid({ ...FERRY_SIZE, tileSize: TILE });
  for (let y = 0; y < FERRY_SIZE.height; y++)
    for (let x = 0; x < FERRY_SIZE.width; x++) {
      g.setHeight(x, y, 16);
      water(g, x, y);
    }
  // The deck, and the planks of the bow.
  planks(g, 8, 5, 16, 9);
  return g;
}

/** Lamps and crates on the deck. */
export const FERRY_OBJECTS: readonly Placement[] = [
  ['lamp-post', 8.6, 5.6],
  ['lamp-post', 16.4, 5.6],
  ['chest', 9.4, 9],
  ['chest', 15.6, 9.2],
];

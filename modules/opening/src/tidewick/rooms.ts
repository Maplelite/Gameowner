import { MAPS } from '../ids.js';
import type { Placement } from './build.js';

/**
 * The eight rooms of Tidewick (opening.md A4), each a map of its own (room 15, the cellar,
 * is reached by a door in the tavern's back wall). Sizes are the design's, in tiles.
 */
export interface Room {
  map: number;
  /** The text key of its name. */
  name: string;
  width: number;
  height: number;
  /** The tile column of the doorway in the south ledge. */
  doorX: number;
  objects: readonly Placement[];
}

/** Where the cellar door stands in the tavern, in tiles, and where the cellar's lets out. */
export const CELLAR_DOOR = { x: 3.5, y: 1.8 };

export const ROOMS: readonly Room[] = [
  {
    map: MAPS.guardhouse,
    name: 'opening.map.guardhouse',
    width: 16,
    height: 12,
    doorX: 8,
    objects: [
      ['bookcase', 4, 1.9],
      ['cupboard', 12, 1.9],
      ['table', 8, 4.8],
      ['chest', 13.5, 5.2],
      ['chest', 2.5, 6.4],
    ],
  },
  {
    map: MAPS.loft,
    name: 'opening.map.loft',
    width: 16,
    height: 16,
    doorX: 8,
    objects: [
      ['bookcase', 3, 1.9],
      ['bookcase', 6, 1.9],
      ['bookcase', 12, 1.9],
      ['table', 8, 6.2],
      ['chest', 13.5, 8.4],
      ['table', 3, 10.4],
    ],
  },
  {
    map: MAPS.hut,
    name: 'opening.map.hut',
    width: 12,
    height: 10,
    doorX: 6,
    objects: [
      ['cupboard', 3, 1.9],
      ['table', 6, 4.6],
      ['chest', 9.6, 3.2],
    ],
  },
  {
    map: MAPS.tavern,
    name: 'opening.map.tavern',
    width: 20,
    height: 16,
    doorX: 10,
    objects: [
      ['door', CELLAR_DOOR.x, 1.95],
      ['cupboard', 8, 1.9],
      ['cupboard', 12, 1.9],
      ['table', 8, 6.2],
      ['table', 13.5, 6.2],
      ['table', 8, 10.2],
      ['table', 14, 10.4],
      ['chest', 17, 2.8],
    ],
  },
  {
    map: MAPS.cellar,
    name: 'opening.map.cellar',
    width: 16,
    height: 12,
    doorX: 8,
    objects: [
      ['chest', 3, 1.9],
      ['chest', 5, 1.9],
      ['chest', 12, 1.9],
      ['cupboard', 14, 1.9],
      ['table', 8, 5.2],
    ],
  },
  {
    map: MAPS.store,
    name: 'opening.map.store',
    width: 16,
    height: 12,
    doorX: 8,
    objects: [
      ['cupboard', 3, 1.9],
      ['cupboard', 13, 1.9],
      ['bookcase', 6, 1.9],
      ['table', 8, 4.6],
      ['chest', 12.8, 5.6],
      ['potion-stall', 3.2, 6.6],
    ],
  },
  {
    map: MAPS.inn,
    name: 'opening.map.inn',
    width: 16,
    height: 12,
    doorX: 8,
    objects: [
      ['cupboard', 3, 1.9],
      ['cupboard', 13, 1.9],
      ['table', 8, 4.6],
      ['chest', 12.4, 4.6],
      ['table', 3.4, 7],
    ],
  },
  {
    map: MAPS.post,
    name: 'opening.map.post',
    width: 12,
    height: 10,
    doorX: 6,
    objects: [
      ['bookcase', 3, 1.9],
      ['cupboard', 9, 1.9],
      ['table', 6, 4.2],
    ],
  },
];

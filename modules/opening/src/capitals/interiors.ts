import type { Placement } from '../tidewick/build.js';
import type { BuildingKey } from './kingdom.js';

/**
 * The rooms behind the capital's doors (opening.md A5): the showcase (40 x 48), the keep
 * (28 x 20) and eight halls and workshops (24 x 18). Each is a map of its own, built by
 * `roomMap`; `doorX` is the doorway in its south ledge. Objects are LPC props from the
 * object set, by their foot in tiles.
 */
export interface Interior {
  key: BuildingKey;
  /** Text key suffix: `opening.map.<name>` is the room's name for Aurenhold. */
  name: string;
  width: number;
  height: number;
  doorX: number;
  objects: readonly Placement[];
  /** The showcase has stained glass: light shafts and a brighter glow. */
  showcase?: boolean;
}

const row = (id: string, xs: number[], y: number): Placement[] => xs.map((x) => [id, x, y]);

/** Benches in rows, as pews. */
const pews = (xs: number[], ys: number[]): Placement[] =>
  ys.flatMap((y) => row('garden-bench', xs, y));

export const INTERIORS: readonly Interior[] = [
  {
    key: 'showcase',
    name: 'cathedral',
    width: 40,
    height: 48,
    doorX: 20,
    showcase: true,
    objects: [
      // The altar and the dimming shard on it, between two statues.
      ['statue', 16, 3.6],
      ['statue', 24, 3.6],
      ['standing-stone', 20, 4.6],
      ['lamp-post-twin', 17.5, 6.4],
      ['lamp-post-twin', 22.5, 6.4],
      // Pews in two blocks with the aisle between.
      ...pews([9, 12, 15], [14, 18, 22, 26, 30]),
      ...pews([25, 28, 31], [14, 18, 22, 26, 30]),
      // Pillars down both sides, each with a lamp.
      ...row('standing-stone', [5, 35], 10),
      ...row('standing-stone', [5, 35], 18),
      ...row('standing-stone', [5, 35], 26),
      ...row('standing-stone', [5, 35], 34),
      ...row('lamp-post', [7, 33], 12),
      ...row('lamp-post', [7, 33], 24),
      ...row('lamp-post', [7, 33], 36),
      ['bookcase', 3, 1.9],
      ['bookcase', 37, 1.9],
      ['chest', 4, 40],
      ['chest', 36, 40],
      ['topiary-planter', 15, 40],
      ['topiary-planter', 25, 40],
    ],
  },
  {
    key: 'keep',
    name: 'keep',
    width: 28,
    height: 20,
    doorX: 14,
    objects: [
      ['bookcase', 4, 1.9],
      ['bookcase', 8, 1.9],
      ['cupboard', 20, 1.9],
      ['cupboard', 24, 1.9],
      ['table', 14, 6],
      ['table', 8, 10.4],
      ['table', 20, 10.4],
      ['chest', 3, 14],
      ['chest', 25, 14],
      ['lamp-post', 11, 5],
      ['lamp-post', 17, 5],
    ],
  },
  hall('hallShield', 'shieldhall', [
    ['table', 12, 6],
    ['chest', 4, 5],
    ['chest', 20, 5],
    ['cupboard', 7, 1.9],
    ['cupboard', 17, 1.9],
    ['lamp-post', 6, 9],
    ['lamp-post', 18, 9],
  ]),
  hall('hallLibrary', 'library', [
    ['bookcase', 3, 1.9],
    ['bookcase', 6, 1.9],
    ['bookcase', 9, 1.9],
    ['bookcase', 15, 1.9],
    ['bookcase', 18, 1.9],
    ['bookcase', 21, 1.9],
    ['table', 12, 6.4],
    ['table', 6, 10.4],
    ['table', 18, 10.4],
  ]),
  hall('hallBow', 'bow-lodge', [
    ['cupboard', 4, 1.9],
    ['cupboard', 20, 1.9],
    ['table', 12, 5.4],
    ['chest', 4, 10],
    ['chest', 20, 10],
    ['lamp-post', 12, 9.4],
  ]),
  hall('hallQuiet', 'quiet-house', [
    ['bookcase', 4, 1.9],
    ['cupboard', 12, 1.9],
    ['bookcase', 20, 1.9],
    ['table', 8, 6.4],
    ['table', 16, 6.4],
    ['lamp-post', 12, 10],
  ]),
  hall('hallChapel', 'chapel', [
    ['statue', 12, 3.8],
    ['lamp-post-twin', 8, 5],
    ['lamp-post-twin', 16, 5],
    ...pews([7, 10, 13, 16], [8, 11]),
  ]),
  hall('forge', 'forge', [
    ['table', 6, 5],
    ['table', 18, 5],
    ['chest', 4, 10],
    ['chest', 20, 10],
    ['cupboard', 12, 1.9],
    ['lamp-post', 12, 8],
  ]),
  hall('inn', 'inn', [
    ['table', 7, 5],
    ['table', 17, 5],
    ['table', 7, 9.4],
    ['table', 17, 9.4],
    ['cupboard', 4, 1.9],
    ['cupboard', 20, 1.9],
    ['chest', 12, 3],
  ]),
  hall('auction', 'auction', [
    ['table', 12, 5],
    ['bookcase', 4, 1.9],
    ['bookcase', 20, 1.9],
    ['chest', 5, 10],
    ['chest', 19, 10],
    ['lamp-post', 9, 8],
    ['lamp-post', 15, 8],
  ]),
];

function hall(key: BuildingKey, name: string, objects: Placement[]): Interior {
  return { key, name, width: 24, height: 18, doorX: 12, objects };
}

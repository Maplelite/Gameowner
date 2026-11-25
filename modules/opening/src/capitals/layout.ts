import { MapGrid } from '@mmorpg/sdk';
import {
  build,
  COBBLES,
  fill,
  grass,
  PAVING,
  px,
  solid,
  T,
  TILE,
  type House,
  type Placement,
} from '../tidewick/build.js';
import { planks, water } from '../tidewick/town.js';
import type { BuildingKey, Kingdom } from './kingdom.js';

/**
 * The capital's layout (opening.md A5), 64 x 56 tiles, shared by Candlemere and Port Saffron:
 * a lake (or the sea) along the north with the showcase on an island reached by a bridge, the
 * docks on the west arm where the ferry lands, Lamp Square and Lamp Street through the middle,
 * Market Row along the south, the Halls Terrace on the east and the East Gate at the end of
 * Market Row. Positions are in tiles.
 */
export const CAPITAL_SIZE = { width: 64, height: 56 } as const;

/** Where the ferry lands, where a dead player wakes (the showcase steps) and the East Gate. */
export const CAPITAL_SPOTS = {
  docks: { x: 10.5, y: 23.5 },
  steps: { x: 24.5, y: 10.5 },
  gate: { x: 60.5, y: 39.5 },
} as const;

interface Plot {
  key: BuildingKey;
  at: House['at'];
  doorX: number;
  windows: number[];
  roof: House['roof'];
  rise?: number;
}

const gable = (height: number): House['roof'] => ({
  shape: 'gable',
  ridge: 'x',
  pitch: 32,
  height,
});
const hip = (height: number): House['roof'] => ({ shape: 'hip', ridge: 'x', pitch: 32, height });

/** The ten buildings with a door, and the plots they stand on (tiles, inclusive). */
export const PLOTS: readonly Plot[] = [
  {
    key: 'showcase',
    at: [20, 3, 29, 8],
    doorX: 24,
    windows: [21, 22, 27, 28],
    roof: hip(88),
    rise: 144,
  },
  { key: 'keep', at: [36, 17, 45, 21], doorX: 40, windows: [37, 39, 42, 44], roof: hip(40) },
  { key: 'hallShield', at: [47, 17, 52, 21], doorX: 49, windows: [48, 51], roof: gable(48) },
  { key: 'hallLibrary', at: [54, 17, 59, 21], doorX: 56, windows: [55, 58], roof: hip(48) },
  { key: 'hallBow', at: [36, 24, 41, 28], doorX: 38, windows: [37, 40], roof: gable(40) },
  { key: 'hallQuiet', at: [43, 24, 48, 28], doorX: 45, windows: [44, 47], roof: hip(40) },
  { key: 'hallChapel', at: [50, 24, 55, 28], doorX: 52, windows: [51, 54], roof: gable(56) },
  { key: 'forge', at: [10, 30, 16, 35], doorX: 13, windows: [11, 15], roof: hip(32) },
  { key: 'auction', at: [18, 30, 22, 35], doorX: 20, windows: [19, 21], roof: gable(40) },
  { key: 'inn', at: [28, 30, 34, 35], doorX: 31, windows: [29, 33], roof: gable(48) },
];

/** A plot as a house in a kingdom's style. */
export function houseOf(plot: Plot, k: Kingdom): House {
  return {
    at: plot.at,
    roof: plot.roof,
    tiles: [...k.style.roof],
    wall: k.style.wall,
    doors: [plot.doorX],
    door: k.style.door,
    windows: plot.windows,
    window: k.style.window,
    ...(plot.rise ? { rise: plot.rise } : {}),
  };
}

/** The capital's ground, water, streets and buildings. */
export function capitalMap(k: Kingdom): MapGrid {
  const g = new MapGrid({ ...CAPITAL_SIZE, tileSize: TILE });
  grass(g, 19);
  const wet = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) water(g, x, y);
  };
  // The west cliffs with the falls pouring down them into the lake.
  for (let y = 0; y <= 13; y++)
    for (let x = 0; x <= 2; x++) {
      g.setHeight(x, y, 112);
      g.setTile('ground0', x, y, T.cliff);
      g.setTile('ground1', x, y, 0);
      solid(g, x, y);
    }
  wet(3, 0, 4, 13);
  // The lake along the north, the west arm down to the docks.
  wet(5, 0, 44, 15);
  wet(0, 14, 8, 36);
  // The island, its steps and the bridge to the square.
  fill(g, 17, 2, 32, 11, PAVING);
  for (let y = 2; y <= 11; y++)
    for (let x = 17; x <= 32; x++) {
      g.setTile('ground0', x, y, PAVING);
      solid(g, x, y, false);
    }
  fill(g, 22, 9, 27, 10, T.stone);
  planks(g, 23, 12, 26, 15);
  // The square, Lamp Street, the dock road, the terrace and its way down, Market Row.
  fill(g, 18, 16, 31, 26, PAVING);
  fill(g, 23, 27, 26, 42, COBBLES);
  planks(g, 2, 22, 9, 24);
  fill(g, 9, 22, 17, 24, COBBLES);
  fill(g, 27, 22, 34, 24, COBBLES);
  fill(g, 35, 16, 59, 33, PAVING);
  fill(g, 44, 29, 46, 37, COBBLES);
  fill(g, 9, 38, 63, 41, COBBLES);
  // Aprons in front of the doors, then the buildings.
  for (const p of PLOTS) {
    const y1 = p.at[3];
    fill(g, p.doorX - 1, y1 + 1, p.doorX + 1, y1 + 2, COBBLES);
  }
  for (const p of PLOTS) build(g, houseOf(p, k));
  return g;
}

/** Fir and spruce on the banks, lamps along the streets, the fountain, stalls and the gate. */
export const CAPITAL_OBJECTS: readonly Placement[] = [
  // The island: pillars and statues at the foot of the showcase, lamps on the steps.
  ['lamp-post-twin', 21.5, 10.6],
  ['lamp-post-twin', 27.5, 10.6],
  ['statue', 19, 6],
  ['statue', 31, 6],
  ['topiary-planter', 18.4, 9.8],
  ['topiary-planter', 31.6, 9.8],
  // The square: the fountain, benches, lamps.
  ['tall-fountain', 24.5, 21.4],
  ['garden-bench', 20.5, 19.6],
  ['garden-bench', 29.5, 19.6],
  ['garden-bench', 20.5, 24.4],
  ['garden-bench', 29.5, 24.4],
  ['lamp-post', 19, 17.4],
  ['lamp-post', 30, 17.4],
  ['lamp-post', 19, 25.6],
  ['lamp-post', 30, 25.6],
  // Lamp Street.
  ['lamp-post', 22.4, 29],
  ['lamp-post', 27.6, 29],
  ['lamp-post', 22.4, 33],
  ['lamp-post', 27.6, 36],
  ['lamp-post', 27.6, 26.8],
  // The docks.
  ['lamp-post', 11.6, 21.4],
  ['lamp-post', 16.4, 25.6],
  ['chest', 8, 21.4],
  ['chest', 9, 25.4],
  // The terrace.
  ['lamp-post-twin', 46, 22.8],
  ['lamp-post-twin', 46, 32],
  ['round-planter', 35.6, 33],
  ['round-planter', 58.4, 33],
  ['statue', 46.4, 20.6],
  // Market Row: stalls and lamps.
  ['potion-stall', 14, 38.6],
  ['flower-stall', 31, 38.6],
  ['potion-stall', 44, 38.6],
  ['flower-stall', 52, 38.6],
  ['lamp-post', 18, 41.6],
  ['lamp-post', 36, 41.6],
  ['lamp-post', 54, 41.6],
  // The East Gate.
  ['standing-stone', 61, 37.4],
  ['standing-stone', 61, 42.6],
  // Trees on the banks and the cliffs.
  ['fir', 6, 4],
  ['fir-small', 8, 11],
  ['spruce', 45.5, 3],
  ['fir', 50, 6],
  ['spruce', 55, 4],
  ['fir-huge', 60, 9],
  ['spruce', 62, 14],
  ['fir', 39, 12.5],
  ['spruce', 5, 40],
  ['fir', 3, 46],
  ['fir-young', 12, 48],
  ['spruce', 22, 47],
  ['fir', 30, 49],
  ['spruce', 40, 47],
  ['fir-small', 48, 50],
  ['fir', 57, 47],
  ['bush-round', 8, 44],
  ['bush-small', 36, 44],
  ['shrub', 52, 44],
  ['flowers-blue', 16, 45],
  ['flowers-purple', 34, 46],
  ['flowers-yellow', 49, 45],
];

/** A tile in pixels. */
export const at = (x: number, y: number) => ({ x: px(x), y: px(y) });

import { MAPS } from '../ids.js';

/** A rectangle of tiles, inclusive: left, top, right, bottom. */
export type Rect = readonly [number, number, number, number];

/**
 * The three hunting spots of each island field (opening.md A1, A4), in tiles. The levels
 * rise about one a spot and the strongest spot is the furthest from town. Spawners fill
 * these areas; the maps keep them open.
 */
export const SPOTS: Record<number, Record<string, Rect>> = {
  [MAPS.beach]: {
    crate_cove: [52, 10, 72, 24],
    tide_pools: [8, 18, 32, 32],
    wreck_point: [28, 38, 56, 47],
  },
  [MAPS.meadow]: {
    blossom_path: [28, 50, 66, 64],
    clover_hill: [62, 22, 90, 46],
    old_windbreak: [8, 12, 38, 36],
  },
  [MAPS.marsh]: {
    reedbeds: [8, 20, 34, 50],
    boardwalk: [38, 14, 64, 34],
    watchtower_pools: [62, 38, 88, 62],
  },
  [MAPS.cave]: {
    the_mouth: [14, 44, 58, 57],
    glowpool: [10, 22, 34, 40],
    gnawers_den: [38, 6, 64, 24],
  },
  [MAPS.cliffs]: {
    windy_heath: [40, 6, 66, 24],
    gull_rookery: [10, 10, 34, 30],
    tide_shelf: [20, 46, 60, 58],
  },
  [MAPS.farm]: {
    cabbage_rows: [8, 44, 42, 64],
    corn_patch: [54, 44, 86, 64],
    barn_yard: [58, 8, 88, 28],
  },
  [MAPS.ruins]: {
    broken_columns: [8, 40, 40, 62],
    ash_field: [44, 32, 82, 56],
    the_altar: [56, 4, 88, 24],
  },
  [MAPS.cove]: { cove_sand: [8, 12, 40, 28] },
  [MAPS.grotto]: { glow_floor: [8, 12, 40, 32] },
  [MAPS.orchard]: {
    apple_rows: [12, 50, 50, 72],
    grey_furrows: [48, 28, 88, 52],
    the_hollow: [56, 6, 92, 26],
  },
};

/** The spots' names, by key (`opening.spot.<key>`). */
export const SPOT_NAMES: Record<string, string> = {
  crate_cove: 'Crate Cove',
  tide_pools: 'Tide Pools',
  wreck_point: 'Wreck Point',
  blossom_path: 'Blossom Path',
  clover_hill: 'Clover Hill',
  old_windbreak: 'Old Windbreak',
  reedbeds: 'Reedbeds',
  boardwalk: 'Boardwalk',
  watchtower_pools: 'Watchtower Pools',
  the_mouth: 'The Mouth',
  glowpool: 'Glowpool',
  gnawers_den: 'Gnawers’ Den',
  apple_rows: 'Apple Rows',
  grey_furrows: 'Grey Furrows',
  the_hollow: 'The Hollow',
  windy_heath: 'Windy Heath',
  gull_rookery: 'Gull Rookery',
  tide_shelf: 'Tide Shelf',
  cabbage_rows: 'Cabbage Rows',
  corn_patch: 'Corn Patch',
  barn_yard: 'Barn Yard',
  broken_columns: 'Broken Columns',
  ash_field: 'Ash Field',
  the_altar: 'The Altar',
  cove_sand: 'Cove Sand',
  glow_floor: 'Glowmoss Floor',
};

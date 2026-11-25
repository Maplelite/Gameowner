import type * as THREE from 'three';
import type { Cell, SideMapArt } from './side-map-view.js';

/**
 * The art a lane is drawn with: which cells of a tile sheet are its ground, the plates it can
 * jump up through, the earth under a platform and the face of a wall. A map is drawn from one
 * sheet, so the four cells are all from the same atlas and are picked once, by name.
 */

/** The cells of a lane, as tile ids in its sheet (1 is the sheet's top-left tile). */
export interface LaneCells {
  /** A platform's walking surface. */
  surface: number;
  /** A one-way plate's surface. */
  plate: number;
  /** The earth under a platform. */
  under: number;
  /** A wall's face. */
  wall: number;
}

/** The tile sheet art comes off: its texture and how it is cut into cells. */
export interface LaneAtlas {
  texture: THREE.Texture;
  columns: number;
  rows: number;
}

/** One cell's place in the atlas, in texture coordinates (v up, as the shader reads it). */
export function cellOf(atlas: LaneAtlas, id: number): Cell {
  const index = Math.max(0, Math.round(id) - 1);
  const col = index % atlas.columns;
  const row = Math.floor(index / atlas.columns);
  return {
    u0: col / atlas.columns,
    v0: 1 - (row + 1) / atlas.rows,
    u1: (col + 1) / atlas.columns,
    v1: 1 - row / atlas.rows,
  };
}

/** The lane's art from a tile sheet and the cells a lane is made of. */
export function laneArt(atlas: LaneAtlas, cells: LaneCells): SideMapArt {
  return {
    texture: atlas.texture,
    surface: cellOf(atlas, cells.surface),
    plate: cellOf(atlas, cells.plate),
    under: cellOf(atlas, cells.under),
    wall: cellOf(atlas, cells.wall),
  };
}

/**
 * The fourSeasonsPlatformer terrain sheet (8 columns of 32 px), as the lane uses it: its
 * brown grass block for ground, the thin brown edge strip for one-way plates, the darker
 * brown block under a platform, and the grey stone block for walls. The sheet is cut into
 * five four-row themes (brown, two stones, dark stone, rust); these are the first theme's
 * rows 2 to 3 and the grey theme's row 2.
 */
export const FOURSEASONS_CELLS: LaneCells = {
  surface: 17,
  plate: 2,
  under: 25,
  wall: 57,
};

/** The fourSeasons terrain sheet's shape, for `loadLaneArt`. */
export const FOURSEASONS_ATLAS = { columns: 8, rows: 20 } as const;

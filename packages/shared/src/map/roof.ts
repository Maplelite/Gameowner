import { MAX_HEIGHT, type MapGrid } from './map.js';

/**
 * Roofs (B2.18). A roof is map data, not a sprite: the roof layer holds the shape of the roof
 * over each tile and the overhead layer its art (a roof tile). From them the renderer builds
 * sloped roof faces inside the chunk meshes: gables with a ridge, hips with four slopes, flat
 * tops (a ridge cap or a deck) and eaves that overhang the walls.
 *
 * One u16 per tile, 0 for no roof:
 * - bits 0 to 7: the eave, the height the roof starts at (pixels, like ground height);
 * - bits 8 to 13: the rise, how high the roof over this tile may climb above the eave, in
 *   steps of 4 pixels (0 to 252);
 * - bits 14 and 15: the gable ends: none (a hip, every edge is an eave), or the ridge runs
 *   east to west (gable walls at the east and west ends), or north to south. The fourth
 *   value is not a shape: publish refuses it, and it draws as a hip.
 *
 * A tile corner is as high as the lowest roof tile touching it, and a corner touching a tile
 * with no roof lies on the eave. Along a gable's ridge only the tiles across the slope count,
 * so the gable ends stay high. A 3-tile-wide hip with every tile at one rise is a hip roof
 * with a flat cap a tile wide, as in the owner's town-square shot; `planRoof` gives a rise per
 * tile for any footprint. Roofs never change the ground: movement, ground height and cliffs
 * read the height and collision layers only.
 */

export const ROOF_RISE_STEP = 4;
export const MAX_ROOF_RISE = 63 * ROOF_RISE_STEP;

export const GABLE_NONE = 0;
/** The ridge runs east to west: the slopes face north and south, gable walls east and west. */
export const GABLE_EAST_WEST = 1;
/** The ridge runs north to south: the slopes face east and west, gable walls north and south. */
export const GABLE_NORTH_SOUTH = 2;

export type Gable = typeof GABLE_NONE | typeof GABLE_EAST_WEST | typeof GABLE_NORTH_SOUTH;

export interface RoofShape {
  /** Pixels, 0 to 255. */
  eave: number;
  /** Pixels above the eave, 0 to 252, in steps of 4. */
  rise: number;
  gable: Gable;
}

/** Packs a roof shape into the roof layer's u16; values are clamped and rounded. */
export function packRoof(shape: RoofShape): number {
  const eave = Math.max(0, Math.min(MAX_HEIGHT, Math.round(shape.eave)));
  const rise = Math.max(0, Math.min(63, Math.round(shape.rise / ROOF_RISE_STEP)));
  return eave | (rise << 8) | ((shape.gable & 3) << 14);
}

export function unpackRoof(packed: number): RoofShape | null {
  if (packed === 0) return null;
  return {
    eave: packed & 0xff,
    rise: ((packed >> 8) & 63) * ROOF_RISE_STEP,
    gable: roofGable(packed),
  };
}

const riseOf = (packed: number) => ((packed >> 8) & 63) * ROOF_RISE_STEP;

/** A packed roof's gable ends; the undefined fourth value reads as a hip, as it draws. */
export function roofGable(packed: number): Gable {
  const gable = (packed >> 14) & 3;
  return gable === GABLE_EAST_WEST || gable === GABLE_NORTH_SOUTH ? gable : GABLE_NONE;
}

/**
 * Whether a tile is a building: under a roof and raised to its eave (the roof tool's walls).
 * A ramp beside one is not pulled up its walls (p2d's corner rule skips it).
 */
export function isBuilding(grid: MapGrid, tx: number, ty: number): boolean {
  const v = grid.roofAt(tx, ty);
  return v !== 0 && grid.heightAt(tx, ty) >= (v & 0xff);
}

/** Whether a tile has a roof over it. */
export function hasRoof(grid: MapGrid, tx: number, ty: number): boolean {
  return grid.roofAt(tx, ty) !== 0;
}

/**
 * How far above its eave a roof tile's corner rises: the lowest rise of the roof tiles
 * touching the corner, 0 where it touches a tile without a roof (the eave). A gable tile
 * looks only across its slope, so its ends keep the height of the ridge.
 */
export function roofCornerRise(
  grid: MapGrid,
  tx: number,
  ty: number,
  cornerX: number,
  cornerY: number,
): number {
  const gable = roofGable(grid.roofAt(tx, ty));
  let min = Infinity;
  for (let ny = cornerY - 1; ny <= cornerY; ny++) {
    for (let nx = cornerX - 1; nx <= cornerX; nx++) {
      if (gable === GABLE_EAST_WEST && nx !== tx) continue;
      if (gable === GABLE_NORTH_SOUTH && ny !== ty) continue;
      const v = grid.roofAt(nx, ny);
      min = Math.min(min, v === 0 ? 0 : riseOf(v));
    }
  }
  return min === Infinity ? 0 : min;
}

/** The height of a roof tile's corner (its eave plus the corner's rise). */
export function roofCornerZ(
  grid: MapGrid,
  tx: number,
  ty: number,
  cornerX: number,
  cornerY: number,
): number {
  return (grid.roofAt(tx, ty) & 0xff) + roofCornerRise(grid, tx, ty, cornerX, cornerY);
}

/** The highest point of the roof over a tile; 0 for a tile without one. Allocates nothing. */
export function roofTop(grid: MapGrid, tx: number, ty: number): number {
  const v = grid.roofAt(tx, ty);
  if (v === 0) return 0;
  let top = 0;
  for (let k = 0; k < 4; k++) {
    top = Math.max(top, roofCornerRise(grid, tx, ty, tx + (k & 1), ty + (k >> 1)));
  }
  return (v & 0xff) + top;
}

/** A roof the editor's roof tool or a demo puts over a footprint. */
export interface RoofPlan {
  /** Footprint corners in tiles, inclusive, in any order. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** A hip slopes on all four sides; a gable on two, with gable walls at the ridge's ends. */
  shape: 'hip' | 'gable';
  /** Which way a gable's ridge runs: along x (east-west) or along y (north-south). */
  ridge: 'x' | 'y';
  /** Where the roof starts (pixels): the top of the walls. */
  eave: number;
  /** Pixels the roof climbs per tile it runs in (32 on 32-pixel tiles is 45 degrees). */
  pitch: number;
  /** The most it climbs above the eave (pixels); a lower cap leaves a flat top (a deck). */
  height: number;
}

/** Which roof tile a footprint tile takes: along an eave, on a slope, or on the flat top. */
export type RoofPart = 'eave' | 'slope' | 'top';

/**
 * The roof layer values of a roof over a footprint, tile by tile, with the part each tile is
 * (so the roof tool can give eaves and the flat top their own tiles).
 */
export function planRoof(
  plan: RoofPlan,
  each: (tx: number, ty: number, packed: number, part: RoofPart) => void,
): void {
  const x0 = Math.min(plan.x0, plan.x1);
  const x1 = Math.max(plan.x0, plan.x1);
  const y0 = Math.min(plan.y0, plan.y1);
  const y1 = Math.max(plan.y0, plan.y1);
  const gable =
    plan.shape === 'hip' ? GABLE_NONE : plan.ridge === 'x' ? GABLE_EAST_WEST : GABLE_NORTH_SOUTH;
  // Rises are stored in steps of 4 pixels; plan with what will be stored.
  const step = (v: number) => Math.round(Math.max(0, v) / ROOF_RISE_STEP) * ROOF_RISE_STEP;
  const cap = Math.min(MAX_ROOF_RISE, step(plan.height));
  const pitch = step(plan.pitch);
  // Tiles from a point to the nearest eave: across the slope only, for a gable. For a tile
  // corner this gives what the corner rule finds, so the parts below match the mesh.
  const dist = (x: number, y: number, last: number) => {
    const across = Math.min(y - y0, y1 + last - y);
    const along = Math.min(x - x0, x1 + last - x);
    if (gable === GABLE_EAST_WEST) return across;
    if (gable === GABLE_NORTH_SOUTH) return along;
    return Math.min(across, along);
  };
  const corner = (cx: number, cy: number) => Math.min(cap, pitch * dist(cx, cy, 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const ring = dist(x, y, 0);
      const packed = packRoof({ eave: plan.eave, rise: Math.min(cap, pitch * (ring + 1)), gable });
      const a = corner(x, y);
      const flat = a === corner(x + 1, y) && a === corner(x, y + 1) && a === corner(x + 1, y + 1);
      each(x, y, packed, flat ? 'top' : ring === 0 ? 'eave' : 'slope');
    }
  }
}

export interface RoofIssue {
  tx: number;
  ty: number;
  message: string;
  /** Errors stop a publish; warnings only show. */
  error: boolean;
}

/**
 * Checks a map's roofs (core-world runs it at publish): a roof must have a known shape and
 * stay within the height range (walls and roof together up to 255), and a roof shape with no
 * roof tile on the overhead layer draws nothing.
 */
export function checkRoofs(grid: MapGrid): RoofIssue[] {
  const issues: RoofIssue[] = [];
  const { width, height } = grid.size;
  // Each problem once per map, at the first tile it shows.
  let bare = 0;
  let high = 0;
  let odd = 0;
  for (let ty = 0; ty < height; ty++) {
    for (let tx = 0; tx < width; tx++) {
      if (!hasRoof(grid, tx, ty)) continue;
      if (grid.roofAt(tx, ty) >> 14 === 3 && odd++ === 0) {
        issues.push({ tx, ty, message: 'the roof has an unknown shape (gable 3)', error: true });
      }
      if (roofTop(grid, tx, ty) > MAX_HEIGHT && high++ === 0) {
        issues.push({
          tx,
          ty,
          message: `the roof rises to ${roofTop(grid, tx, ty)}, past the highest height (${MAX_HEIGHT})`,
          error: true,
        });
      }
      if (grid.tile('overhead', tx, ty) === 0 && bare++ === 0) {
        issues.push({
          tx,
          ty,
          message: 'a roof has no roof tile on the overhead layer here, so it does not show',
          error: false,
        });
      }
    }
  }
  return issues;
}

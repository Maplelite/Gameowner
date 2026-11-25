import { tileRef } from './map.js';

/**
 * Terrains (E14). An LPC terrain sheet draws each terrain as a block of edge, corner and
 * fill tiles whose outside is transparent, laid over the ground below. Which tile a cell
 * needs depends on which of its four corners are the terrain, so the brush works on the
 * corner grid, not the cells: painting marks corners, and every cell touched takes the tile
 * whose corner set matches its own four corners.
 *
 * Corners sit between cells: a map `width` x `height` has (width + 1) x (height + 1) of
 * them, and cell (x, y) has its top left at corner (x, y). A corner set is a bit mask.
 */

/** The corner bits of a cell, in Tiled's order (top left, top right, bottom left, bottom right). */
export const CORNER_TL = 1;
export const CORNER_TR = 2;
export const CORNER_BL = 4;
export const CORNER_BR = 8;
export const CORNERS_ALL = 15;

/** A cell's corners with where each lies from the cell's top left corner. */
const CORNER_AT: readonly (readonly [number, number, number])[] = [
  [CORNER_TL, 0, 0],
  [CORNER_TR, 1, 0],
  [CORNER_BL, 0, 1],
  [CORNER_BR, 1, 1],
];

/** A tile of a terrain: its cell and the corners of it that are the terrain (1 to 14). */
export interface TerrainTile {
  id: number;
  corners: number;
}

/**
 * One terrain of a tileset (a core-world.tileset row's `terrains`): a name, its fill tiles
 * (all four corners; variants are picked by position) and its edge and corner tiles.
 */
export interface Terrain {
  name: string;
  fill: number[];
  tiles: TerrainTile[];
}

/** The terrain with its tile ids made map tile ids, for the map's `set`th tileset. */
export function terrainInSet(terrain: Terrain, set: number): Terrain {
  return {
    name: terrain.name,
    fill: terrain.fill.map((id) => tileRef(set, id)),
    tiles: terrain.tiles.map((t) => ({ id: tileRef(set, t.id), corners: t.corners })),
  };
}

const bits = (mask: number): number =>
  (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + ((mask >> 3) & 1);

/** The corner sets (1 to 14) a terrain has no edge or corner tile for. */
export function missingCorners(terrain: Terrain): number[] {
  const have = new Set(terrain.tiles.map((t) => t.corners));
  const out: number[] = [];
  for (let mask = 1; mask < CORNERS_ALL; mask++) if (!have.has(mask)) out.push(mask);
  return out;
}

/** The corner set as letters, such as `TL+BR`, for messages. */
export function cornersText(mask: number): string {
  const names = [
    [CORNER_TL, 'TL'],
    [CORNER_TR, 'TR'],
    [CORNER_BL, 'BL'],
    [CORNER_BR, 'BR'],
  ] as const;
  return names
    .filter(([bit]) => (mask & bit) !== 0)
    .map(([, name]) => name)
    .join('+');
}

/** What a terrain does when it has no tile for a corner set (README, "Terrains"). */
export const TERRAIN_FALLBACK =
  'the tile with the most of those corners that are all among them (a diagonal pair shows one corner), none if there is no such tile';

/** The map layer a terrain is painted on: tile ids by cell, row by row. */
export interface TerrainGrid {
  width: number;
  height: number;
  tiles: ArrayLike<number>;
}

/** A cell's new tile. */
export interface TerrainChange {
  x: number;
  y: number;
  tile: number;
}

export interface TerrainOp {
  /** Which of the given terrains. */
  terrain: number;
  /** Corners to mark, as (x, y) on the corner grid; corners off the map are ignored. */
  corners: readonly (readonly [number, number])[];
  /** Unmarks the terrain's corners instead. */
  erase?: boolean;
  /**
   * Keeps a plain tile (one in no terrain) wherever the terrain would show only an edge or
   * corner of it there. Those tiles are mostly see-through, so on the bottom ground layer,
   * with nothing under them, they would leave holes. Only a fill tile replaces a plain one.
   */
  keepPlain?: boolean;
}

interface Lookup {
  /** A terrain tile: its terrain and corner set. */
  byTile: Map<number, { terrain: number; corners: number }>;
  /** Per terrain: the tile ids with each corner set (15 for fill), in listed order. */
  byCorners: Map<number, number[]>[];
}

function lookupOf(terrains: readonly Terrain[]): Lookup {
  const byTile = new Map<number, { terrain: number; corners: number }>();
  const byCorners = terrains.map((t, terrain) => {
    const m = new Map<number, number[]>();
    const add = (id: number, corners: number) => {
      if (!byTile.has(id)) byTile.set(id, { terrain, corners });
      const list = m.get(corners);
      if (list) list.push(id);
      else m.set(corners, [id]);
    };
    for (const id of t.fill) add(id, CORNERS_ALL);
    for (const tile of t.tiles) add(tile.id, tile.corners);
    return m;
  });
  return { byTile, byCorners };
}

/** A number from a cell's place that is the same on every run, so a saved map never shifts. */
const cellHash = (x: number, y: number): number =>
  Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663);

function pickTile(
  look: Lookup,
  terrain: number,
  corners: number,
  x: number,
  y: number,
  current: number,
): number | null {
  const own = look.byTile.get(current);
  // A tile that already shows these corners stays: re-painting never reshuffles variants.
  if (own && own.terrain === terrain && own.corners === corners) return current;
  const byCorners = look.byCorners[terrain]!;
  let list = byCorners.get(corners);
  if (!list) {
    // The stated fallback: the most corners among the wanted ones; ties take the lowest set.
    let best = 0;
    for (const mask of [...byCorners.keys()].sort((a, b) => a - b)) {
      if ((mask & ~corners) !== 0 || byCorners.get(mask)!.length === 0) continue;
      if (bits(mask) > bits(best)) best = mask;
    }
    list = best === 0 ? undefined : byCorners.get(best);
  }
  if (!list || list.length === 0) return null;
  return list[(cellHash(x, y) >>> 0) % list.length]!;
}

/**
 * Paints or erases terrain corners on one layer and says which cells change. The layer is
 * read, never written; apply the changes in the caller's own way (the editor sets them as
 * one undo step, a module's map builder writes them to its grid).
 *
 * The corners a terrain holds are read from the tiles already on the layer, so it works on
 * a saved map with no extra data. A corner holds one terrain on a layer: painting takes it
 * from another terrain there, and a cell that two terrains meet in shows the one with more
 * of its corners. Terrains on other layers do not matter: each layer is its own world, drawn
 * over the one below.
 */
export function paintTerrain(
  grid: TerrainGrid,
  terrains: readonly Terrain[],
  op: TerrainOp,
): TerrainChange[] {
  const { width, height, tiles } = grid;
  if (!terrains[op.terrain]) return [];
  const look = lookupOf(terrains);
  const at = (x: number, y: number): number =>
    x >= 0 && y >= 0 && x < width && y < height ? tiles[y * width + x]! : 0;

  /** The terrain a corner holds on the layer as it is now, or -1. */
  const derive = (cx: number, cy: number): number => {
    let found = -1;
    for (const [bit, dx, dy] of CORNER_AT) {
      const info = look.byTile.get(at(cx - dx, cy - dy));
      if (info && (info.corners & bit) !== 0 && (found === -1 || info.terrain < found))
        found = info.terrain;
    }
    return found;
  };
  const key = (cx: number, cy: number) => cy * (width + 1) + cx;
  const marked = new Map<number, number>();
  const owner = (cx: number, cy: number): number => marked.get(key(cx, cy)) ?? derive(cx, cy);

  const cells = new Set<number>();
  /** Cells where the stroke changed one of the four corners. */
  const touched = new Set<number>();
  for (const [cx, cy] of op.corners) {
    if (cx < 0 || cy < 0 || cx > width || cy > height) continue;
    const before = owner(cx, cy);
    if (op.erase) {
      if (before === op.terrain) marked.set(key(cx, cy), -1);
    } else marked.set(key(cx, cy), op.terrain);
    const changed = owner(cx, cy) !== before;
    for (const [, dx, dy] of CORNER_AT) {
      const x = cx - dx;
      const y = cy - dy;
      if (x >= 0 && y >= 0 && x < width && y < height) {
        cells.add(y * width + x);
        if (changed) touched.add(y * width + x);
      }
    }
  }

  const changes: TerrainChange[] = [];
  for (const index of [...cells].sort((a, b) => a - b)) {
    const x = index % width;
    const y = Math.floor(index / width);
    const held = new Map<number, number>();
    for (const [bit, dx, dy] of CORNER_AT) {
      const t = owner(x + dx, y + dy);
      if (t >= 0) held.set(t, (held.get(t) ?? 0) | bit);
    }
    const current = at(x, y);
    const isTerrain = look.byTile.has(current);
    let next: number | null = null;
    if (held.size > 0) {
      let most = 0;
      for (const mask of held.values()) most = Math.max(most, bits(mask));
      const tied = [...held.keys()].filter((t) => bits(held.get(t)!) === most);
      // A tie goes to the terrain painted when the stroke changed a corner of this cell;
      // otherwise the terrain the cell already shows keeps it, so re-painting moves nothing.
      const shown = look.byTile.get(current)?.terrain ?? -1;
      let win: number;
      if (tied.includes(op.terrain) && (touched.has(index) || !tied.includes(shown)))
        win = op.terrain;
      else if (tied.includes(shown)) win = shown;
      else win = Math.min(...tied);
      next = pickTile(look, win, held.get(win)!, x, y, current);
    }
    // A cell holding a plain tile that no terrain shows in keeps it; a terrain tile with
    // nothing left to show is cleared.
    if (next === null) {
      if (!isTerrain) continue;
      next = 0;
    }
    if (op.keepPlain && current !== 0 && !isTerrain && next !== 0) {
      const info = look.byTile.get(next);
      if (!info || info.corners !== 15) continue;
    }
    if (next !== current) changes.push({ x, y, tile: next });
  }
  return changes;
}

/** The corners of a set of cells: each cell's four. */
export function cornersOfCells(cells: readonly (readonly [number, number])[]): [number, number][] {
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (const [x, y] of cells) {
    for (const [, dx, dy] of CORNER_AT) {
      const k = `${x + dx},${y + dy}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push([x + dx, y + dy]);
    }
  }
  return out;
}

/** The cells under a square brush of `size` centred on a cell, as the map editor's brush. */
export function brushCells(x: number, y: number, size: number): [number, number][] {
  const out: [number, number][] = [];
  const r0 = Math.floor((size - 1) / 2);
  for (let dy = 0; dy < size; dy++)
    for (let dx = 0; dx < size; dx++) out.push([x - r0 + dx, y - r0 + dy]);
  return out;
}

/**
 * The brush: paints (or erases) a terrain under a square brush of `size` cells centred on a
 * cell. Cells at the map's edge are cut off; their corners on the edge are still marked.
 */
export function paintTerrainBrush(
  grid: TerrainGrid,
  terrains: readonly Terrain[],
  terrain: number,
  x: number,
  y: number,
  size = 1,
  erase = false,
  keepPlain = false,
): TerrainChange[] {
  const inside = brushCells(x, y, size).filter(
    ([cx, cy]) => cx >= 0 && cy >= 0 && cx < grid.width && cy < grid.height,
  );
  return paintTerrain(grid, terrains, {
    terrain,
    corners: cornersOfCells(inside),
    erase,
    keepPlain,
  });
}

/** Writes changes into a layer array of the same grid (a map builder's own layer). */
export function applyTerrainChanges(
  grid: { width: number; tiles: { [index: number]: number } },
  changes: readonly TerrainChange[],
): void {
  for (const c of changes) grid.tiles[c.y * grid.width + c.x] = c.tile;
}

// ---------------------------------------------------------------- reading terrains

/**
 * The 3 x 6 LPC terrain block: each cell's corner set, by column and row from the block's
 * top left cell. The fill tiles are the middle of row 3 and all of row 5. The sheet
 * terrain-v7 draws every terrain this way (its 34 blocks, confirmed against its Tiled
 * terrain data); the cell at the block's top left is empty.
 */
export const LPC_BLOCK_COLUMNS = 3;
export const LPC_BLOCK_ROWS = 6;
const LPC_BLOCK: readonly (readonly [number, number, number])[] = [
  [1, 0, CORNER_TL | CORNER_TR | CORNER_BL],
  [2, 0, CORNER_TL | CORNER_TR | CORNER_BR],
  [1, 1, CORNER_TL | CORNER_BL | CORNER_BR],
  [2, 1, CORNER_TR | CORNER_BL | CORNER_BR],
  [0, 2, CORNER_BR],
  [1, 2, CORNER_BL | CORNER_BR],
  [2, 2, CORNER_BL],
  [0, 3, CORNER_TR | CORNER_BR],
  [2, 3, CORNER_TL | CORNER_BL],
  [0, 4, CORNER_TR],
  [1, 4, CORNER_TL | CORNER_TR],
  [2, 4, CORNER_TL],
];
const LPC_BLOCK_FILL: readonly (readonly [number, number])[] = [
  [1, 3],
  [0, 5],
  [1, 5],
  [2, 5],
];

/**
 * A terrain from the 3 x 6 LPC block whose top left cell is (`column`, `row`) of a sheet
 * `columns` cells wide: tile ids count from 1, left to right, top to bottom. Null if the
 * block does not fit in the sheet.
 */
export function terrainFromBlock(
  name: string,
  sheet: { columns: number; rows: number },
  column: number,
  row: number,
): Terrain | null {
  if (
    column < 0 ||
    row < 0 ||
    column + LPC_BLOCK_COLUMNS > sheet.columns ||
    row + LPC_BLOCK_ROWS > sheet.rows
  )
    return null;
  const id = (c: number, r: number) => (row + r) * sheet.columns + column + c + 1;
  return {
    name,
    fill: LPC_BLOCK_FILL.map(([c, r]) => id(c, r)),
    tiles: LPC_BLOCK.map(([c, r, corners]) => ({ id: id(c, r), corners })),
  };
}

/** What reading a Tiled file found. */
export interface TiledTerrains {
  terrains: Terrain[];
  /** Tiles left out because they draw two terrains (an opaque transition, not a layer). */
  skipped: number;
  /** Cells across the sheet the file says it has, and its tile count. */
  columns: number;
  tileCount: number;
}

const attrs = (tag: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([A-Za-z_:][-\w:.]*)\s*=\s*"([^"]*)"/g)) out[m[1]!] = m[2]!;
  return out;
};

/**
 * The terrains of a Tiled tileset file (`.tsx`): the older `terrain="tl,tr,bl,br"` per tile
 * with a `<terraintypes>` list, and the newer wangsets of type corner or mixed (a colour is
 * a terrain; only the corners count). A tile counts for a terrain when its other corners are
 * empty, as the packs draw them; a tile of two terrains is skipped and counted. Tile ids
 * are Tiled's, from 0; the result's ids count from 1 as a tileset's do.
 */
export function readTiledTerrains(xml: string): TiledTerrains {
  const head = attrs(/<tileset\b[^>]*>/.exec(xml)?.[0] ?? '');
  const columns = Number(head.columns ?? 0);
  const tileCount = Number(head.tilecount ?? 0);
  const terrains: Terrain[] = [];
  let skipped = 0;
  const fresh = (name: string): number => {
    terrains.push({ name, fill: [], tiles: [] });
    return terrains.length - 1;
  };
  const take = (list: (number | null)[], id: number, into: (n: number) => Terrain | undefined) => {
    const used = new Set(list.filter((v): v is number => v !== null));
    if (used.size === 0) return;
    if (used.size > 1) {
      skipped++;
      return;
    }
    const t = into([...used][0]!);
    if (!t) return;
    let corners = 0;
    list.forEach((v, i) => {
      if (v !== null) corners |= 1 << i;
    });
    if (corners === CORNERS_ALL) t.fill.push(id + 1);
    else t.tiles.push({ id: id + 1, corners });
  };

  const types = [...xml.matchAll(/<terrain\b([^>]*)\/?>/g)]
    .map((m) => attrs(m[1]!))
    .filter((a) => a.name !== undefined && a.tile !== undefined);
  // `<terraintypes>` holds `<terrain name tile/>`; wangcolors are another tag.
  const typed = xml.includes('<terraintypes') ? types : [];
  if (typed.length > 0) {
    typed.forEach((a) => fresh(a.name!));
    for (const m of xml.matchAll(/<tile\b([^>]*)>/g)) {
      const a = attrs(m[1]!);
      if (a.terrain === undefined || a.id === undefined) continue;
      const parts = a.terrain.split(',');
      if (parts.length !== 4) continue;
      take(
        parts.map((p) => (p.trim() === '' ? null : Number(p))),
        Number(a.id),
        (n) => terrains[n],
      );
    }
  }

  for (const set of xml.matchAll(/<wangset\b([^>]*)>([\s\S]*?)<\/wangset>/g)) {
    const a = attrs(set[1]!);
    if (a.type !== 'corner' && a.type !== 'mixed') continue;
    const colors = [...set[2]!.matchAll(/<wangcolor\b([^>]*)\/?>/g)].map((m) => attrs(m[1]!));
    const base = terrains.length;
    colors.forEach((c, i) => {
      const name = c.name || `Terrain ${i + 1}`;
      fresh(terrains.some((t) => t.name === name) ? `${name} (${a.name ?? 'wangset'})` : name);
    });
    for (const m of set[2]!.matchAll(/<wangtile\b([^>]*)\/?>/g)) {
      const w = attrs(m[1]!);
      const ids = (w.wangid ?? '').split(',').map(Number);
      if (w.tileid === undefined || ids.length !== 8) continue;
      // Tiled's order is top, top right, right, bottom right, bottom, bottom left, left, top left.
      const corner = [ids[7], ids[1], ids[5], ids[3]].map((v) => (v ? v : null));
      take(corner as (number | null)[], Number(w.tileid), (n) =>
        n >= 1 && n <= colors.length ? terrains[base + n - 1] : undefined,
      );
    }
  }
  return { terrains, skipped, columns, tileCount };
}

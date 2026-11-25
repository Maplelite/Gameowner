import { terrainInSet, tileCellOf, tileRef, tileSetOf, type Terrain } from '@mmorpg/shared';

/**
 * A tileset atlas: tile ids map to cells of one texture, left to right, top to bottom,
 * starting at id 1 (0 is empty). Animated tiles (water) keep their frames in the
 * cells to the right of the first one.
 */
export interface Tileset {
  /** Cells across and down the atlas. */
  columns: number;
  rows: number;
  /** Pixels per cell in the atlas image, for half-texel insets that stop edge bleeding. */
  cellPx: number;
  /** Default tile id for walls (design 3.1). */
  wallTile: number;
  /**
   * Wall tile by the tile on top of the wall: grass over a rock face, sand over stone.
   * Tiles not listed use wallTile.
   */
  walls?: Record<number, number>;
  /**
   * Wall stacks (B2.18): the tile shown in the band above this one on a wall face, so a door
   * or a window two tiles tall is painted once, at its foot (the map's wall layer).
   */
  above?: Record<number, number>;
  /** Animated tiles by first frame id: frame count and milliseconds per frame. */
  animated: Record<number, { frames: number; frameMs: number }>;
  /**
   * Autotile rules for the map editor: painting `tile` with autotile on also paints
   * `border` on the neighbouring tiles that are one of `over` (a shore around water).
   */
  autotile?: { tile: number; border: number; over: number[] }[];
  /**
   * Terrains for the editor's terrain brush (E14), their tile ids as map tile ids; a merged
   * tileset lists those of each part in turn.
   */
  terrains?: Terrain[];
  /** Names shown in the editor's palette. */
  names?: Record<number, string>;
  /** How strongly tiles glow, by id (B2.17): their bright pixels light up, with bloom. */
  emissive?: Record<number, number>;
  /** Cells in use, from id 1; the palette stops there. Defaults to every cell. */
  used?: number;
  /**
   * Set when several tilesets of a map share one atlas (`mergeTilesets`): where each one's
   * cells are, by the tileset's place in the map's list. Tile ids are then map tile ids
   * (shared/map `tileRef`), and every table above is keyed by them.
   */
  parts?: TilesetPart[];
}

/** One tileset's place in a shared atlas: its first row, size and wall face (a map tile id). */
export interface TilesetPart {
  row: number;
  columns: number;
  rows: number;
  wallTile: number;
  /** Cells in use, as `Tileset.used`. */
  used?: number;
}

export interface UvRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/**
 * UV rectangle of a tile id. Texture v runs bottom to top, rows run top to bottom. The
 * rectangle is inset by half a texel so nearest sampling never picks up a neighbouring
 * cell at a tile's edge.
 */
export function tileUv(tileset: Tileset, id: number): UvRect {
  const at = tileCell(tileset, id);
  if (!at) throw new RangeError(`tile ${id} is outside the atlas`);
  const { col, row } = at;
  const w = 1 / tileset.columns;
  const h = 1 / tileset.rows;
  const iu = 0.5 / (tileset.columns * tileset.cellPx);
  const iv = 0.5 / (tileset.rows * tileset.cellPx);
  return {
    u0: col * w + iu,
    u1: (col + 1) * w - iu,
    v0: 1 - (row + 1) * h + iv,
    v1: 1 - row * h - iv,
  };
}

/**
 * The column and row (from 0) in the atlas image of a map tile id; null for a tile outside
 * its tileset or from a tileset the atlas does not have.
 */
export function tileCell(tileset: Tileset, id: number): { col: number; row: number } | null {
  const set = tileSetOf(id);
  const index = tileCellOf(id) - 1;
  const part = tileset.parts ? tileset.parts[set] : set === 0 ? tileset : undefined;
  if (!part || index < 0 || index >= part.columns * part.rows) {
    return null;
  }
  return {
    col: index % part.columns,
    row: (tileset.parts ? tileset.parts[set]!.row : 0) + Math.floor(index / part.columns),
  };
}

export function wallTileFor(tileset: Tileset, topTile: number): number {
  return (
    tileset.walls?.[topTile] ??
    (tileset.parts
      ? (tileset.parts[tileSetOf(topTile)]?.wallTile ?? tileset.wallTile)
      : tileset.wallTile)
  );
}

/** Where a tileset's image goes in a shared atlas: pixels, from the top left. */
export interface AtlasPlace {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * One atlas for all the tilesets of a map, drawn with one material: the images stack top
 * to bottom, each scaled up to the largest cell size, with tile ids made map tile ids.
 * `places` says where to draw each image; the tileset is for `MapView`. With one tileset
 * the result is that tileset unchanged.
 */
export function mergeTilesets(sets: readonly Tileset[]): {
  tileset: Tileset;
  places: AtlasPlace[];
} {
  if (sets.length === 1) {
    const [only] = sets as [Tileset];
    return {
      tileset: only,
      places: [{ x: 0, y: 0, width: only.columns * only.cellPx, height: only.rows * only.cellPx }],
    };
  }
  const columns = Math.max(...sets.map((t) => t.columns));
  const cellPx = Math.max(...sets.map((t) => t.cellPx));
  const parts: TilesetPart[] = [];
  const places: AtlasPlace[] = [];
  const out: Tileset = {
    columns,
    rows: 0,
    cellPx,
    wallTile: 0,
    walls: {},
    above: {},
    animated: {},
    autotile: [],
    terrains: [],
    names: {},
    emissive: {},
    parts,
  };
  sets.forEach((t, set) => {
    const id = (cell: number) => tileRef(set, cell);
    const row = out.rows;
    parts.push({ row, columns: t.columns, rows: t.rows, wallTile: id(t.wallTile), used: t.used });
    places.push({
      x: 0,
      y: row * cellPx,
      width: t.columns * cellPx,
      height: t.rows * cellPx,
    });
    out.rows += t.rows;
    for (const [k, v] of Object.entries(t.walls ?? {})) out.walls![id(Number(k))] = id(v);
    for (const [k, v] of Object.entries(t.above ?? {})) out.above![id(Number(k))] = id(v);
    for (const [k, v] of Object.entries(t.animated)) out.animated[id(Number(k))] = v;
    for (const [k, v] of Object.entries(t.names ?? {})) out.names![id(Number(k))] = v;
    for (const [k, v] of Object.entries(t.emissive ?? {})) out.emissive![id(Number(k))] = v;
    for (const r of t.autotile ?? []) {
      out.autotile!.push({ tile: id(r.tile), border: id(r.border), over: r.over.map(id) });
    }
    for (const terrain of t.terrains ?? []) out.terrains!.push(terrainInSet(terrain, set));
  });
  out.wallTile = parts[0]!.wallTile;
  return { tileset: out, places };
}

/** A tileset as content stores it (core-world.tileset), as far as drawing needs it. */
export interface TilesetData {
  columns: number;
  rows: number;
  cell_px: number;
  wall_tile: number;
  tiles: {
    id: number;
    name: string;
    wall: number | null;
    frames: number;
    frame_ms: number;
    autotile_border: number | null;
    autotile_over: number[];
    /** Missing in tilesets saved before B2.17. */
    emissive?: number;
    /** The tile above this one on a wall face; missing before B2.18. */
    above?: number | null;
  }[];
  /** Missing in tilesets saved before E14. */
  terrains?: Terrain[];
}

/** The renderer's tileset for a content tileset. */
export function tilesetFromData(data: TilesetData): Tileset {
  const tiles = data.tiles;
  return {
    columns: data.columns,
    rows: data.rows,
    cellPx: data.cell_px,
    // A tileset without a wall face uses its first cell, so raised ground still has sides.
    wallTile: data.wall_tile || 1,
    walls: Object.fromEntries(tiles.filter((t) => t.wall !== null).map((t) => [t.id, t.wall!])),
    above: Object.fromEntries(
      tiles.filter((t) => (t.above ?? null) !== null).map((t) => [t.id, t.above!]),
    ),
    animated: Object.fromEntries(
      tiles
        .filter((t) => t.frames > 1)
        .map((t) => [t.id, { frames: t.frames, frameMs: t.frame_ms }]),
    ),
    autotile: tiles
      .filter((t) => t.autotile_border !== null)
      .map((t) => ({ tile: t.id, border: t.autotile_border!, over: t.autotile_over })),
    terrains: data.terrains ?? [],
    names: Object.fromEntries(tiles.filter((t) => t.name).map((t) => [t.id, t.name])),
    emissive: Object.fromEntries(
      tiles.filter((t) => (t.emissive ?? 0) > 0).map((t) => [t.id, t.emissive!]),
    ),
  };
}

import { rleDecode, rleEncode } from './rle.js';

/**
 * P2D map data (design 3.1). Gameplay data is 2D; the renderer projects it.
 * World units are pixels. Per-tile layers and the collision grid live here and are
 * stored as 16x16-tile chunks, one compressed blob per layer per chunk (2.5). Objects,
 * portals, spawners and other placements are rows owned by their modules.
 */

export const CHUNK_TILES = 16;
export const MAX_MAP_TILES = 256;
/** Collision cells are 16x16 pixels (design 3.1). */
export const COLLISION_CELL_PX = 16;
export const MAX_HEIGHT = 255;
/** Height steps above this are cliffs unless the tile is a ramp (design 3.2). */
export const CLIFF_STEP = 8;

/** Tile id 0 is empty in every tile layer. */
export const EMPTY_TILE = 0;

/**
 * A tile id (tile layers and the wall layer) says which of the map's tilesets the tile is
 * from and which cell of it: `set << 12 | cell`. Cells count from 1 as in a tileset, so a
 * map with one tileset (set 0) has the plain cell numbers it always had, and a chunk with
 * one tileset stays as small as before.
 */
export const TILE_CELL_BITS = 12;
/** The most cells one tileset can have on a map. */
export const MAX_TILESET_CELLS = (1 << TILE_CELL_BITS) - 1;
/** The most tilesets one map can list. */
export const MAX_MAP_TILESETS = 16;

/** The tile id of a cell (from 1) of the map's `set`th tileset. */
export const tileRef = (set: number, cell: number): number => (set << TILE_CELL_BITS) | cell;
/** Which of the map's tilesets (its index in the list) a tile id is from. */
export const tileSetOf = (id: number): number => id >> TILE_CELL_BITS;
/** The cell of its tileset a tile id is, from 1. */
export const tileCellOf = (id: number): number => id & MAX_TILESET_CELLS;

export type TileLayerName = 'ground0' | 'ground1' | 'ground2' | 'overhead';
export type LayerName =
  TileLayerName | 'height' | 'ramp' | 'region' | 'collision' | 'wall' | 'roof';

export const TILE_LAYERS: readonly TileLayerName[] = ['ground0', 'ground1', 'ground2', 'overhead'];
export const LAYERS: readonly LayerName[] = [
  ...TILE_LAYERS,
  'height',
  'ramp',
  'region',
  'collision',
  'wall',
  'roof',
];

export interface MapSize {
  /** In tiles, 1 to 256. */
  width: number;
  height: number;
  /** Pixels per tile, from the game config (default 32). A multiple of 16. */
  tileSize: number;
}

/** Collision shapes for objects (design 3.1), in pixels relative to the object's position. */
export type Shape =
  | { kind: 'circle'; x: number; y: number; r: number }
  | { kind: 'aabb'; x: number; y: number; w: number; h: number }
  | { kind: 'polygon'; points: { x: number; y: number }[] };

export class MapFormatError extends Error {}

function assertSize(size: MapSize): void {
  const { width, height, tileSize } = size;
  for (const [name, v] of [
    ['width', width],
    ['height', height],
  ] as const) {
    if (!Number.isInteger(v) || v < 1 || v > MAX_MAP_TILES) {
      throw new MapFormatError(`${name} must be 1 to ${MAX_MAP_TILES} tiles`);
    }
  }
  if (
    !Number.isInteger(tileSize) ||
    tileSize < COLLISION_CELL_PX ||
    tileSize % COLLISION_CELL_PX !== 0
  ) {
    throw new MapFormatError(`tile size must be a multiple of ${COLLISION_CELL_PX}`);
  }
}

/**
 * A whole map in memory. Tile layers hold u16 tile ids; height holds 0 to 255 pixel
 * units; ramp marks tiles where height changes smoothly; region holds u16 region ids
 * (0 = none); collision holds one bit per 16-pixel cell. Buildings (B2.18): wall holds
 * the tile at the foot of a tile's wall faces (a door, a window; 0 for the plain wall) and
 * roof the shape of the roof over a tile (roof.ts; its art is the overhead tile).
 */
export class MapGrid {
  readonly tiles: Record<TileLayerName, Uint16Array>;
  readonly height: Uint8Array;
  readonly ramp: Uint8Array;
  readonly region: Uint16Array;
  readonly collision: Uint8Array;
  readonly wall: Uint16Array;
  readonly roof: Uint16Array;
  readonly cellsPerTile: number;
  readonly cellWidth: number;
  readonly cellHeight: number;

  constructor(readonly size: MapSize) {
    assertSize(size);
    const n = size.width * size.height;
    this.tiles = {
      ground0: new Uint16Array(n),
      ground1: new Uint16Array(n),
      ground2: new Uint16Array(n),
      overhead: new Uint16Array(n),
    };
    this.height = new Uint8Array(n);
    this.ramp = new Uint8Array(n);
    this.region = new Uint16Array(n);
    this.wall = new Uint16Array(n);
    this.roof = new Uint16Array(n);
    this.cellsPerTile = size.tileSize / COLLISION_CELL_PX;
    this.cellWidth = size.width * this.cellsPerTile;
    this.cellHeight = size.height * this.cellsPerTile;
    this.collision = new Uint8Array(this.cellWidth * this.cellHeight);
  }

  get pixelWidth(): number {
    return this.size.width * this.size.tileSize;
  }

  get pixelHeight(): number {
    return this.size.height * this.size.tileSize;
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.size.width && ty < this.size.height;
  }

  index(tx: number, ty: number): number {
    return ty * this.size.width + tx;
  }

  tile(layer: TileLayerName, tx: number, ty: number): number {
    return this.inBounds(tx, ty) ? this.tiles[layer][this.index(tx, ty)]! : EMPTY_TILE;
  }

  setTile(layer: TileLayerName, tx: number, ty: number, id: number): void {
    if (this.inBounds(tx, ty)) this.tiles[layer][this.index(tx, ty)] = id;
  }

  heightAt(tx: number, ty: number): number {
    return this.inBounds(tx, ty) ? this.height[this.index(tx, ty)]! : 0;
  }

  setHeight(tx: number, ty: number, h: number): void {
    if (this.inBounds(tx, ty))
      this.height[this.index(tx, ty)] = Math.max(0, Math.min(MAX_HEIGHT, Math.round(h)));
  }

  isRamp(tx: number, ty: number): boolean {
    return this.inBounds(tx, ty) && this.ramp[this.index(tx, ty)] === 1;
  }

  setRamp(tx: number, ty: number, on: boolean): void {
    if (this.inBounds(tx, ty)) this.ramp[this.index(tx, ty)] = on ? 1 : 0;
  }

  regionAt(tx: number, ty: number): number {
    return this.inBounds(tx, ty) ? this.region[this.index(tx, ty)]! : 0;
  }

  setRegion(tx: number, ty: number, id: number): void {
    if (this.inBounds(tx, ty)) this.region[this.index(tx, ty)] = id;
  }

  /** The tile at the foot of this tile's wall faces; 0 for the plain wall. */
  wallAt(tx: number, ty: number): number {
    return this.inBounds(tx, ty) ? this.wall[this.index(tx, ty)]! : 0;
  }

  setWall(tx: number, ty: number, id: number): void {
    if (this.inBounds(tx, ty)) this.wall[this.index(tx, ty)] = id;
  }

  /** The roof over a tile, packed (roof.ts); 0 for none. */
  roofAt(tx: number, ty: number): number {
    return this.inBounds(tx, ty) ? this.roof[this.index(tx, ty)]! : 0;
  }

  setRoof(tx: number, ty: number, packed: number): void {
    if (this.inBounds(tx, ty)) this.roof[this.index(tx, ty)] = packed;
  }

  /** Cells outside the map are solid. */
  solidCell(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= this.cellWidth || cy >= this.cellHeight) return true;
    return this.collision[cy * this.cellWidth + cx] === 1;
  }

  setSolidCell(cx: number, cy: number, solid: boolean): void {
    if (cx >= 0 && cy >= 0 && cx < this.cellWidth && cy < this.cellHeight) {
      this.collision[cy * this.cellWidth + cx] = solid ? 1 : 0;
    }
  }

  /** Is the pixel position inside a solid collision cell? */
  solidAt(px: number, py: number): boolean {
    return this.solidCell(Math.floor(px / COLLISION_CELL_PX), Math.floor(py / COLLISION_CELL_PX));
  }

  get chunksX(): number {
    return Math.ceil(this.size.width / CHUNK_TILES);
  }

  get chunksY(): number {
    return Math.ceil(this.size.height / CHUNK_TILES);
  }
}

export interface ChunkBlob {
  layer: LayerName;
  cx: number;
  cy: number;
  /** RLE-compressed layer data for this chunk. */
  data: Uint8Array;
}

/** Copies a chunk-sized window out of a full layer (edges are clipped). */
function slice(
  src: Uint8Array | Uint16Array,
  stride: number,
  rows: number,
  x0: number,
  y0: number,
  side: number,
  make: (n: number) => Uint8Array | Uint16Array,
): Uint8Array | Uint16Array {
  const w = Math.min(side, stride - x0);
  const h = Math.min(side, rows - y0);
  const out = make(w * h);
  for (let y = 0; y < h; y++)
    out.set(src.subarray((y0 + y) * stride + x0, (y0 + y) * stride + x0 + w), y * w);
  return out;
}

type AnyLayer = Uint8Array | Uint16Array;

interface LayerInfo {
  src: AnyLayer;
  stride: number;
  rows: number;
  side: number;
  make: (n: number) => AnyLayer;
}

function layerInfo(grid: MapGrid, layer: LayerName): LayerInfo {
  if (layer === 'collision') {
    return {
      src: grid.collision,
      stride: grid.cellWidth,
      rows: grid.cellHeight,
      side: CHUNK_TILES * grid.cellsPerTile,
      make: (n: number) => new Uint8Array(n),
    };
  }
  const src =
    layer === 'height'
      ? grid.height
      : layer === 'ramp'
        ? grid.ramp
        : layer === 'region'
          ? grid.region
          : layer === 'wall'
            ? grid.wall
            : layer === 'roof'
              ? grid.roof
              : grid.tiles[layer];
  const make =
    src instanceof Uint16Array
      ? (n: number) => new Uint16Array(n)
      : (n: number) => new Uint8Array(n);
  return { src, stride: grid.size.width, rows: grid.size.height, side: CHUNK_TILES, make };
}

/** Splits a map into compressed chunk blobs: one per layer per 16x16-tile chunk. */
export function encodeChunks(grid: MapGrid): ChunkBlob[] {
  const out: ChunkBlob[] = [];
  for (const layer of LAYERS) {
    const info = layerInfo(grid, layer);
    for (let cy = 0; cy < grid.chunksY; cy++) {
      for (let cx = 0; cx < grid.chunksX; cx++) {
        const part = slice(
          info.src,
          info.stride,
          info.rows,
          cx * info.side,
          cy * info.side,
          info.side,
          info.make,
        );
        out.push({ layer, cx, cy, data: rleEncode(part) });
      }
    }
  }
  return out;
}

/** Rebuilds one chunk of one layer into the grid. */
export function decodeChunk(grid: MapGrid, blob: ChunkBlob): void {
  if (!LAYERS.includes(blob.layer)) throw new MapFormatError(`unknown layer ${blob.layer}`);
  if (blob.cx < 0 || blob.cy < 0 || blob.cx >= grid.chunksX || blob.cy >= grid.chunksY) {
    throw new MapFormatError(`chunk ${blob.cx},${blob.cy} is outside the map`);
  }
  const info = layerInfo(grid, blob.layer);
  const x0 = blob.cx * info.side;
  const y0 = blob.cy * info.side;
  const w = Math.min(info.side, info.stride - x0);
  const h = Math.min(info.side, info.rows - y0);
  const values = rleDecode<AnyLayer>(blob.data, info.make, w * h);
  if (values.length !== w * h)
    throw new MapFormatError(`chunk ${blob.layer} ${blob.cx},${blob.cy} has the wrong size`);
  for (let y = 0; y < h; y++)
    info.src.set(values.subarray(y * w, y * w + w), (y0 + y) * info.stride + x0);
}

export function decodeChunks(size: MapSize, blobs: Iterable<ChunkBlob>): MapGrid {
  const grid = new MapGrid(size);
  for (const b of blobs) decodeChunk(grid, b);
  return grid;
}

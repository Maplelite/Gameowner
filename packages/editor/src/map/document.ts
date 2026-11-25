import {
  decodeChunks,
  encodeChunks,
  MAX_HEIGHT,
  paintTerrainBrush,
  planRoof,
  rleDecode,
  tileCellOf,
  tileRef,
  tileSetOf,
  TILE_LAYERS,
  type ChunkBlob,
  type LayerName,
  type MapGrid,
  type MapSize,
  type RoofPlan,
  type Terrain,
  type TileLayerName,
} from '@mmorpg/shared';
import { LevelDocument } from './level.js';

/** Layers painted per tile; collision is painted per 16-pixel cell. */
export type TileLayer = Exclude<LayerName, 'collision'>;

interface Change {
  layer: LayerName;
  index: number;
  before: number;
  after: number;
}

/** A copied rectangle of every layer, pasted as a stamp. */
export interface Clipboard {
  width: number;
  height: number;
  layers: Record<TileLayer, number[]>;
  /** Collision cells of the rectangle, cellsPerTile times wider and taller. */
  collision: number[];
}

/** What painting a tile also does (a tileset's per-tile flags). */
export interface TileFlags {
  solid?: boolean;
  /** Ground height painted with the tile; null leaves the height. */
  height?: number | null;
  ramp?: boolean;
}

/**
 * What the roof tool builds over a footprint (B2.18): the roof's shape and its tiles, and,
 * for a solid building, the walls under it.
 */
export interface Building extends RoofPlan {
  /** Roof tiles (overhead layer): the slopes, the row along the eaves, the flat top. */
  slopeTile: number;
  eaveTile: number;
  topTile: number;
  /**
   * The tile on top of the walls, whose wall face (a tileset flag) the walls show. Not 0: a
   * solid building, raised to the eave and blocking movement. 0: a roof on its own over open
   * ground (a porch, a market stall) that players walk under.
   */
  wallTile: number;
}

/** Tile layers whose flags apply; overhead tiles (roofs) never block. */
const GROUND_LAYERS: readonly string[] = ['ground0', 'ground1', 'ground2'];

export interface AutotileRule {
  tile: number;
  border: number;
  over: number[];
}

const ALL_TILE_LAYERS: TileLayer[] = [...TILE_LAYERS, 'height', 'ramp', 'region', 'wall', 'roof'];

/** The chunk row key core-world uses: `<map>.<layer>.<cx>.<cy>`. */
export const chunkKey = (mapId: number, c: Pick<ChunkBlob, 'layer' | 'cx' | 'cy'>) =>
  `${mapId}.${c.layer}.${c.cx}.${c.cy}`;

const same = (a: Uint8Array, b: Uint8Array | undefined) =>
  b !== undefined && a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * A map being edited (design 21): the grid, the edit tools, undo and redo by stroke, and
 * which chunks differ from what was loaded or last saved. No DOM, so it is unit tested.
 */
export class MapDocument {
  readonly grid: MapGrid;
  /** The map's lane: its footholds and ropes, the physics of the side view. */
  readonly level: LevelDocument;
  private readonly saved = new Map<string, Uint8Array>();
  private readonly undoStack: Change[][] = [];
  private readonly redoStack: Change[][] = [];
  private stroke: Map<string, Change> | null = null;
  private readonly listeners = new Set<(tx: number, ty: number) => void>();
  /** Edits since load or the last save; the exact test is changedChunks(). */
  edits = 0;
  /** Tile flags of the map's tileset: painting a solid tile blocks its cells, and so on. */
  flags = new Map<number, TileFlags>();

  constructor(
    readonly mapId: number,
    size: MapSize,
    chunks: readonly ChunkBlob[] = [],
  ) {
    this.grid = decodeChunks(size, chunks);
    for (const c of chunks) this.saved.set(chunkKey(mapId, c), c.data);
    this.level = new LevelDocument(this.grid.pixelWidth, this.grid.pixelHeight);
    // A lane edit leaves the map unsaved, like a tile painted.
    this.level.onChange(() => void this.edits++);
  }

  /** Called with the tile of every change (collision cells report their tile). */
  onChange(fn: (tx: number, ty: number) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private layerArray(layer: LayerName): { arr: Uint8Array | Uint16Array; w: number; h: number } {
    const g = this.grid;
    if (layer === 'collision') return { arr: g.collision, w: g.cellWidth, h: g.cellHeight };
    const w = g.size.width;
    const h = g.size.height;
    if (layer === 'height') return { arr: g.height, w, h };
    if (layer === 'ramp') return { arr: g.ramp, w, h };
    if (layer === 'region') return { arr: g.region, w, h };
    if (layer === 'wall') return { arr: g.wall, w, h };
    if (layer === 'roof') return { arr: g.roof, w, h };
    return { arr: g.tiles[layer], w, h };
  }

  /** A value at tile (or, for collision, cell) coordinates; 0 outside the map. */
  get(layer: LayerName, x: number, y: number): number {
    const { arr, w, h } = this.layerArray(layer);
    return x >= 0 && y >= 0 && x < w && y < h ? arr[y * w + x]! : 0;
  }

  private set(layer: LayerName, x: number, y: number, value: number): void {
    const { arr, w, h } = this.layerArray(layer);
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const index = y * w + x;
    const v = layer === 'height' ? Math.max(0, Math.min(MAX_HEIGHT, Math.round(value))) : value;
    const before = arr[index]!;
    if (before === v) return;
    const single = this.stroke === null;
    if (single) this.begin();
    const key = `${layer}:${index}`;
    const change = this.stroke!.get(key);
    if (change) change.after = v;
    else this.stroke!.set(key, { layer, index, before, after: v });
    arr[index] = v;
    this.edits++;
    this.emit(layer, x, y);
    if (GROUND_LAYERS.includes(layer)) this.applyFlags(x, y, before, v);
    if (single) this.end();
  }

  /**
   * After a ground tile changes: its cells are solid while any ground tile there is solid,
   * a tile with a height sets the ground, and ramps follow ramp tiles. Only tiles with flags
   * change anything, so painting plain tiles leaves hand-painted collision alone.
   */
  private applyFlags(tx: number, ty: number, before: number, after: number): void {
    const was = this.flags.get(before);
    const now = this.flags.get(after);
    if (!was && !now) return;
    if (was?.solid || now?.solid) {
      const solid = GROUND_LAYERS.some(
        (l) => this.flags.get(this.get(l as TileLayer, tx, ty))?.solid,
      );
      const k = this.grid.cellsPerTile;
      for (let cy = ty * k; cy < (ty + 1) * k; cy++) {
        for (let cx = tx * k; cx < (tx + 1) * k; cx++) this.set('collision', cx, cy, solid ? 1 : 0);
      }
    }
    if (now?.height !== undefined && now.height !== null) this.set('height', tx, ty, now.height);
    if (was?.ramp || now?.ramp) this.set('ramp', tx, ty, now?.ramp ? 1 : 0);
  }

  private emit(layer: LayerName, x: number, y: number): void {
    const k = layer === 'collision' ? this.grid.cellsPerTile : 1;
    for (const fn of this.listeners) fn(Math.floor(x / k), Math.floor(y / k));
  }

  /** Starts a stroke: everything until end() undoes as one step. */
  begin(): void {
    if (!this.stroke) this.stroke = new Map();
  }

  end(): void {
    const stroke = this.stroke;
    this.stroke = null;
    const changes = [...(stroke?.values() ?? [])].filter((c) => c.before !== c.after);
    if (changes.length === 0) return;
    this.undoStack.push(changes);
    if (this.undoStack.length > 500) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): boolean {
    return this.replay(this.undoStack, this.redoStack, 'before');
  }

  redo(): boolean {
    return this.replay(this.redoStack, this.undoStack, 'after');
  }

  private replay(from: Change[][], to: Change[][], side: 'before' | 'after'): boolean {
    const changes = from.pop();
    if (!changes) return false;
    for (const c of side === 'before' ? [...changes].reverse() : changes) {
      const { arr, w } = this.layerArray(c.layer);
      arr[c.index] = c[side];
      this.edits++;
      this.emit(c.layer, c.index % w, Math.floor(c.index / w));
    }
    to.push(changes);
    return true;
  }

  // ------------------------------------------------------------------ tools

  /** Runs a tool as one undo step, or as part of the stroke in progress. */
  private batch(fn: () => void): void {
    const own = this.stroke === null;
    if (own) this.begin();
    try {
      fn();
    } finally {
      if (own) this.end();
    }
  }

  /** The tiles under a square brush of `size` centred on a tile. */
  private brush(x: number, y: number, size: number): [number, number][] {
    const out: [number, number][] = [];
    const r0 = Math.floor((size - 1) / 2);
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) out.push([x - r0 + dx, y - r0 + dy]);
    }
    return out;
  }

  /**
   * Moves every tile of a region by a step (owner, 19 November: move a quest marker by dragging
   * it); what it moves onto takes its id, and where it was is cleared. Off the map is dropped.
   */
  moveRegion(id: number, dx: number, dy: number): void {
    const { arr, w, h } = this.layerArray('region');
    const cells: [number, number][] = [];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) if (arr[y * w + x] === id) cells.push([x, y]);
    this.batch(() => {
      for (const [x, y] of cells) this.set('region', x, y, 0);
      for (const [x, y] of cells) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h) this.set('region', nx, ny, id);
      }
    });
  }

  /** Paints tiles, a region id, or an eraser (0) with a square brush. */
  paint(layer: TileLayer, x: number, y: number, value: number, size = 1): void {
    this.batch(() => {
      for (const [tx, ty] of this.brush(x, y, size)) this.set(layer, tx, ty, value);
    });
  }

  /** Fills a rectangle between two corners (inclusive, in any order). */
  rect(layer: TileLayer, x0: number, y0: number, x1: number, y1: number, value: number): void {
    this.batch(() => {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
        for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) this.set(layer, x, y, value);
      }
    });
  }

  /** Flood-fills the connected area (4-way) that has the start tile's value. */
  fill(layer: TileLayer, x: number, y: number, value: number): void {
    const { w, h } = this.layerArray(layer);
    const target = this.get(layer, x, y);
    if (target === value || x < 0 || y < 0 || x >= w || y >= h) return;
    const stack: [number, number][] = [[x, y]];
    const seen = new Uint8Array(w * h);
    this.batch(() => {
      while (stack.length > 0) {
        const [cx, cy] = stack.pop()!;
        if (cx < 0 || cy < 0 || cx >= w || cy >= h || seen[cy * w + cx]) continue;
        seen[cy * w + cx] = 1;
        if (this.get(layer, cx, cy) !== target) continue;
        this.set(layer, cx, cy, value);
        stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
      }
    });
  }

  /**
   * Paints a tile with its autotile rule: the neighbours (8-way) of the painted tiles that
   * are one of the rule's `over` tiles get its border tile, such as a shore around water.
   */
  autotile(layer: TileLayerName, x: number, y: number, rule: AutotileRule, size = 1): void {
    const painted = this.brush(x, y, size);
    this.batch(() => {
      for (const [tx, ty] of painted) this.set(layer, tx, ty, rule.tile);
      for (const [tx, ty] of painted) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (rule.over.includes(this.get(layer, tx + dx, ty + dy))) {
              this.set(layer, tx + dx, ty + dy, rule.border);
            }
          }
        }
      }
    });
  }

  /**
   * The terrain brush (E14): paints (or erases) the corners of the cells under the brush on
   * a ground layer, and every cell they touch takes the edge, corner or fill tile that fits
   * (shared `paintTerrain`). One undo step, like any stroke.
   */
  terrain(
    layer: TileLayerName,
    terrains: readonly Terrain[],
    terrain: number,
    x: number,
    y: number,
    size = 1,
    erase = false,
  ): void {
    const { width, height } = this.grid.size;
    const changes = paintTerrainBrush(
      { width, height, tiles: this.grid.tiles[layer] },
      terrains,
      terrain,
      x,
      y,
      size,
      erase,
      // The bottom layer has nothing under it: see-through edges would leave holes in plain ground.
      layer === 'ground0',
    );
    this.batch(() => {
      for (const c of changes) this.set(layer, c.x, c.y, c.tile);
    });
  }

  /** Raises, lowers or sets ground height (0 to 255 units) under a brush. */
  height(mode: 'raise' | 'lower' | 'set', x: number, y: number, amount: number, size = 1): void {
    this.batch(() => {
      for (const [tx, ty] of this.brush(x, y, size)) {
        const h = this.get('height', tx, ty);
        const next = mode === 'set' ? amount : mode === 'raise' ? h + amount : h - amount;
        this.set('height', tx, ty, next);
      }
    });
  }

  ramp(x: number, y: number, on: boolean, size = 1): void {
    this.batch(() => {
      for (const [tx, ty] of this.brush(x, y, size)) this.set('ramp', tx, ty, on ? 1 : 0);
    });
  }

  /** Marks collision cells (16 pixels; a 32-pixel tile has 2x2) solid or open. */
  collision(cx: number, cy: number, solid: boolean, size = 1): void {
    this.batch(() => {
      for (const [x, y] of this.brush(cx, cy, size)) this.set('collision', x, y, solid ? 1 : 0);
    });
  }

  /**
   * Builds a roof over a footprint (the roof tool, B2.18) as one undo step: the roof layer's
   * shape and the overhead layer's roof tiles, and for a solid building its walls: the
   * footprint raised to the eave, topped with the wall tile, its cells blocking movement, and
   * no ramp, decoration or upper tile left on it. A footprint reaching past the map is cut
   * at its edge, so the roof is planned on the tiles that exist.
   */
  roof(b: Building): void {
    const { width, height } = this.grid.size;
    const clampX = (x: number) => Math.max(0, Math.min(width - 1, x));
    const clampY = (y: number) => Math.max(0, Math.min(height - 1, y));
    const x0 = Math.min(b.x0, b.x1);
    const x1 = Math.max(b.x0, b.x1);
    const y0 = Math.min(b.y0, b.y1);
    const y1 = Math.max(b.y0, b.y1);
    if (x1 < 0 || y1 < 0 || x0 >= width || y0 >= height) return;
    const plan = { ...b, x0: clampX(x0), y0: clampY(y0), x1: clampX(x1), y1: clampY(y1) };
    this.batch(() => {
      const k = this.grid.cellsPerTile;
      planRoof(plan, (tx, ty, packed, part) => {
        if (b.wallTile) {
          this.set('ground0', tx, ty, b.wallTile);
          this.set('ground1', tx, ty, 0);
          this.set('ground2', tx, ty, 0);
          this.set('ramp', tx, ty, 0);
          this.set('height', tx, ty, b.eave);
          for (let cy = ty * k; cy < (ty + 1) * k; cy++)
            for (let cx = tx * k; cx < (tx + 1) * k; cx++) this.set('collision', cx, cy, 1);
        }
        this.set('roof', tx, ty, packed);
        const tile = part === 'top' ? b.topTile : part === 'eave' ? b.eaveTile : b.slopeTile;
        this.set('overhead', tx, ty, tile || b.slopeTile);
      });
    });
  }

  /**
   * The Build tool's cliff (owner, 19 November: "a simplified way to create walls/cliffs/
   * slopes"): a rectangle raised (or, with a negative amount, lowered) as one undo step. Its
   * edges become cliffs where the height changes; slopes on it are cleared.
   */
  cliff(x0: number, y0: number, x1: number, y1: number, amount: number): void {
    this.batch(() => {
      for (const [x, y] of this.rectTiles(x0, y0, x1, y1)) {
        this.set('height', x, y, this.get('height', x, y) + amount);
        this.set('ramp', x, y, 0);
      }
    });
  }

  /**
   * The Build tool's slope: a straight run from (ax, ay) to (bx, by), `width` tiles across,
   * whose height goes evenly from the start's height to the end's, marked as a ramp so it can
   * be walked. Drag from the low ground up onto the cliff.
   */
  slope(ax: number, ay: number, bx: number, by: number, width = 1): void {
    const [ex, ey] = straight(ax, ay, bx, by);
    const from = this.get('height', ax, ay);
    const to = this.get('height', ex, ey);
    const along = ex !== ax ? 'x' : 'y';
    const steps = Math.max(Math.abs(ex - ax), Math.abs(ey - ay));
    this.batch(() => {
      for (let i = 0; i <= steps; i++) {
        const t = steps === 0 ? 1 : i / steps;
        const h = Math.round(from + (to - from) * t);
        const cx = along === 'x' ? ax + Math.sign(ex - ax) * i : ax;
        const cy = along === 'y' ? ay + Math.sign(ey - ay) * i : ay;
        for (let w = 0; w < width; w++) {
          const off = w - Math.floor((width - 1) / 2);
          const x = along === 'x' ? cx : cx + off;
          const y = along === 'y' ? cy : cy + off;
          if (!this.grid.inBounds(x, y)) continue;
          this.set('height', x, y, h);
          this.set('ramp', x, y, 1);
        }
      }
    });
  }

  /**
   * The Build tool's wall: a straight line from (ax, ay) toward (bx, by), `width` tiles thick,
   * raised by `amount` above the ground and blocking movement. Its ends and corners need no
   * care: where two walls meet they are simply both raised.
   */
  wallLine(ax: number, ay: number, bx: number, by: number, amount: number, width = 1): void {
    const [ex, ey] = straight(ax, ay, bx, by);
    const off = Math.floor((width - 1) / 2);
    const horizontal = ey === ay;
    const x0 = horizontal ? Math.min(ax, ex) : ax - off;
    const x1 = horizontal ? Math.max(ax, ex) : ax - off + width - 1;
    const y0 = horizontal ? ay - off : Math.min(ay, ey);
    const y1 = horizontal ? ay - off + width - 1 : Math.max(ay, ey);
    const k = this.grid.cellsPerTile;
    this.batch(() => {
      for (const [x, y] of this.rectTiles(x0, y0, x1, y1)) {
        this.set('height', x, y, this.get('height', x, y) + amount);
        this.set('ramp', x, y, 0);
        for (let cy = y * k; cy < (y + 1) * k; cy++)
          for (let cx = x * k; cx < (x + 1) * k; cx++) this.set('collision', cx, cy, 1);
      }
    });
  }

  /**
   * The Build tool's arch: an opening through a wall or a cliff at one tile, down to the
   * lowest ground beside it and open to walk through. With `roof` (a roof with no walls, as the
   * Roof tool makes over a porch), the opening gets a roof players walk under: an arch.
   */
  arch(x: number, y: number, roof?: Building): void {
    if (!this.grid.inBounds(x, y)) return;
    const around = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ].filter(([nx, ny]) => this.grid.inBounds(nx!, ny!));
    const ground = Math.min(...around.map(([nx, ny]) => this.get('height', nx!, ny!)));
    const k = this.grid.cellsPerTile;
    this.batch(() => {
      this.set('height', x, y, ground);
      this.set('ramp', x, y, 0);
      for (let cy = y * k; cy < (y + 1) * k; cy++)
        for (let cx = x * k; cx < (x + 1) * k; cx++) this.set('collision', cx, cy, 0);
      if (roof) this.roof({ ...roof, x0: x, y0: y, x1: x, y1: y, wallTile: 0 });
    });
  }

  /** The tiles of a rectangle (either corner first) that are on the map. */
  private rectTiles(x0: number, y0: number, x1: number, y1: number): [number, number][] {
    const out: [number, number][] = [];
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++)
        if (this.grid.inBounds(x, y)) out.push([x, y]);
    return out;
  }

  /** Takes the roof off a rectangle (its shape and its roof tiles); walls stay. */
  clearRoof(x0: number, y0: number, x1: number, y1: number): void {
    this.batch(() => {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
        for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
          if (this.get('roof', x, y) === 0) continue;
          this.set('roof', x, y, 0);
          this.set('overhead', x, y, 0);
        }
      }
    });
  }

  /** Copies every layer of a rectangle of tiles. */
  copy(x0: number, y0: number, x1: number, y1: number): Clipboard {
    const left = Math.max(0, Math.min(x0, x1));
    const top = Math.max(0, Math.min(y0, y1));
    const right = Math.min(this.grid.size.width - 1, Math.max(x0, x1));
    const bottom = Math.min(this.grid.size.height - 1, Math.max(y0, y1));
    const width = right - left + 1;
    const height = bottom - top + 1;
    const layers = {} as Record<TileLayer, number[]>;
    for (const layer of ALL_TILE_LAYERS) {
      const values: number[] = [];
      for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) values.push(this.get(layer, x, y));
      }
      layers[layer] = values;
    }
    const k = this.grid.cellsPerTile;
    const collision: number[] = [];
    for (let y = top * k; y < (bottom + 1) * k; y++) {
      for (let x = left * k; x < (right + 1) * k; x++) collision.push(this.get('collision', x, y));
    }
    return { width, height, layers, collision };
  }

  /** Stamps a copied rectangle with its top-left at a tile; edges past the map are cut. */
  paste(clip: Clipboard, x: number, y: number): void {
    this.batch(() => this.stamp(clip, x, y));
  }

  private stamp(clip: Clipboard, x: number, y: number): void {
    for (const layer of ALL_TILE_LAYERS) {
      const values = clip.layers[layer];
      for (let dy = 0; dy < clip.height; dy++) {
        for (let dx = 0; dx < clip.width; dx++) {
          this.set(layer, x + dx, y + dy, values[dy * clip.width + dx]!);
        }
      }
    }
    const k = this.grid.cellsPerTile;
    const cw = clip.width * k;
    for (let dy = 0; dy < clip.height * k; dy++) {
      for (let dx = 0; dx < cw; dx++) {
        this.set('collision', x * k + dx, y * k + dy, clip.collision[dy * cw + dx]!);
      }
    }
  }

  // ------------------------------------------------------------------ tilesets

  /** Whether any tile or wall tile on the map is from the map's `index`th tileset. */
  tilesetUsed(index: number): boolean {
    const layers: ArrayLike<number>[] = [
      ...TILE_LAYERS.map((l) => this.grid.tiles[l]),
      this.grid.wall,
    ];
    return layers.some((ids) => Array.from(ids).some((id) => id !== 0 && tileSetOf(id) === index));
  }

  /**
   * Takes the `index`th tileset out of the map's list: tiles from later tilesets move down
   * one place so they keep their art. History is cleared, as old steps name the old places.
   * Call it only when `tilesetUsed(index)` is false.
   */
  dropTileset(index: number): void {
    this.batch(() => {
      const layers: (TileLayerName | 'wall')[] = [...TILE_LAYERS, 'wall'];
      for (const layer of layers) {
        const { w, h } = this.layerArray(layer);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const id = this.get(layer, x, y);
            if (id !== 0 && tileSetOf(id) > index) {
              this.set(layer, x, y, tileRef(tileSetOf(id) - 1, tileCellOf(id)));
            }
          }
        }
      }
    });
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }

  // ------------------------------------------------------------------ saving

  /**
   * The chunks whose data differs from what was loaded or last saved. An empty chunk the
   * server has no row for is unchanged (maps saved before a layer existed have none).
   */
  changedChunks(): ChunkBlob[] {
    return encodeChunks(this.grid).filter((c) => {
      const saved = this.saved.get(chunkKey(this.mapId, c));
      if (saved) return !same(c.data, saved);
      return rleDecode(c.data, (n) => new Uint16Array(n), 1 << 16).some((v) => v !== 0);
    });
  }

  /** Records chunks as saved. */
  markSaved(chunks: readonly ChunkBlob[]): void {
    for (const c of chunks) this.saved.set(chunkKey(this.mapId, c), c.data);
    if (this.changedChunks().length === 0) this.edits = 0;
  }
}

/**
 * The end of a straight line from (ax, ay) toward (bx, by): along whichever of across and down
 * the drag went further, so a wall or a slope drawn by hand comes out straight.
 */
export function straight(ax: number, ay: number, bx: number, by: number): [number, number] {
  return Math.abs(bx - ax) >= Math.abs(by - ay) ? [bx, ay] : [ax, by];
}

/**
 * A copied rectangle turned a quarter clockwise (Stamp, owner, 19 November): every layer's
 * tiles and the collision cells. Tiles keep their own look, so a roof's slopes stay as drawn.
 */
export function rotateClip(c: Clipboard, cellsPerTile: number): Clipboard {
  const turn = (values: number[], w: number, h: number) => {
    const out = new Array<number>(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) out[x * h + (h - 1 - y)] = values[y * w + x]!;
    return out;
  };
  const layers = {} as Clipboard['layers'];
  for (const [k, v] of Object.entries(c.layers))
    layers[k as TileLayer] = turn(v, c.width, c.height);
  return {
    width: c.height,
    height: c.width,
    layers,
    collision: turn(c.collision, c.width * cellsPerTile, c.height * cellsPerTile),
  };
}

/** A copied rectangle mirrored left to right (Stamp). */
export function mirrorClip(c: Clipboard, cellsPerTile: number): Clipboard {
  const flip = (values: number[], w: number, h: number) => {
    const out = new Array<number>(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) out[y * w + (w - 1 - x)] = values[y * w + x]!;
    return out;
  };
  const layers = {} as Clipboard['layers'];
  for (const [k, v] of Object.entries(c.layers))
    layers[k as TileLayer] = flip(v, c.width, c.height);
  return {
    ...c,
    layers,
    collision: flip(c.collision, c.width * cellsPerTile, c.height * cellsPerTile),
  };
}

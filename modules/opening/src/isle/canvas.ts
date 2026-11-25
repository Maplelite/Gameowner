import { MapGrid, tileRef, type Terrain, type TileLayerName } from '@mmorpg/sdk';

/** Pixels in a tile, and the island's ground height (water and walls sit around it). */
export const TILE = 32;
export const GROUND = 16;

/** A deterministic hash of a place, so a map is the same every time it is built. */
export const hash2 = (x: number, y: number, seed = 0): number => {
  let h = Math.imul(x + 0x9e37, 0x85ebca6b) ^ Math.imul(y + 0x7f4a, 0xc2b2ae35) ^ seed;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 13), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
};

interface Lookup {
  fill: number[];
  byCorners: Map<number, number[]>;
}

const bits = (m: number) => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);

/**
 * A map painted by terrains (opening.md A4b, "Map polish rules"): every terrain marks the
 * corners it covers, and each cell takes the LPC tile whose four corners match, so grass
 * blends into dirt, sand, mud and water with drawn edges instead of square ones. The base
 * terrain fills the bottom layer; the others are drawn over it on the layers they are given,
 * in the order they are used. Tiles come from the map's tileset `set` (its place in the
 * map's tileset list).
 */
export class IsleCanvas {
  readonly grid: MapGrid;
  /** Corners across and down: one more than the cells. */
  readonly cw: number;
  readonly ch: number;
  private readonly lookups = new Map<string, Lookup>();
  private readonly marks = new Map<string, Uint8Array>();
  private readonly layers: { name: string; layer: TileLayerName }[] = [];
  private readonly solids = new Set<string>();

  constructor(
    readonly width: number,
    readonly height: number,
    terrains: readonly Terrain[],
    readonly base: string,
    private readonly set = 1,
  ) {
    this.grid = new MapGrid({ width, height, tileSize: TILE });
    this.cw = width + 1;
    this.ch = height + 1;
    for (const t of terrains) {
      const byCorners = new Map<number, number[]>();
      for (const tile of t.tiles) {
        const list = byCorners.get(tile.corners) ?? [];
        list.push(tile.id);
        byCorners.set(tile.corners, list);
      }
      this.lookups.set(t.name, { fill: [...t.fill], byCorners });
    }
    if (!this.lookups.has(base)) throw new Error(`no terrain ${base}`);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) this.grid.setHeight(x, y, GROUND);
  }

  /** Draws a terrain on a layer, over those used before it; `solid` blocks walking on it. */
  use(name: string, layer: TileLayerName, solid = false): this {
    if (!this.lookups.has(name)) throw new Error(`no terrain ${name}`);
    if (!this.marks.has(name)) {
      this.marks.set(name, new Uint8Array(this.cw * this.ch));
      this.layers.push({ name, layer });
    }
    if (solid) this.solids.add(name);
    return this;
  }

  /** Marks (or with `on` false, clears) every corner where `test` holds; x and y are corner places in tiles. */
  mark(name: string, test: (x: number, y: number) => boolean, on = true): this {
    const m = this.marks.get(name);
    if (!m) throw new Error(`terrain ${name} is not used on this map`);
    for (let y = 0; y < this.ch; y++)
      for (let x = 0; x < this.cw; x++) if (test(x, y)) m[y * this.cw + x] = on ? 1 : 0;
    return this;
  }

  /** Whether a terrain holds a corner. */
  has(name: string, x: number, y: number): boolean {
    const m = this.marks.get(name);
    if (!m || x < 0 || y < 0 || x >= this.cw || y >= this.ch) return false;
    return m[Math.round(y) * this.cw + Math.round(x)] === 1;
  }

  /** Whether any of a cell's corners is a terrain. */
  touches(name: string, x: number, y: number): boolean {
    return (
      this.has(name, x, y) ||
      this.has(name, x + 1, y) ||
      this.has(name, x, y + 1) ||
      this.has(name, x + 1, y + 1)
    );
  }

  private cornersOf(m: Uint8Array, x: number, y: number): number {
    const at = (cx: number, cy: number) => m[cy * this.cw + cx]!;
    return at(x, y) | (at(x + 1, y) << 1) | (at(x, y + 1) << 2) | (at(x + 1, y + 1) << 3);
  }

  private pick(name: string, corners: number, x: number, y: number): number {
    const look = this.lookups.get(name)!;
    const h = hash2(x, y, name.length * 977);
    if (corners === 15) {
      // The plain fill most of the time; its variants (tufts, pebbles) now and then.
      const f = look.fill;
      if (f.length === 0) return 0;
      return h % 5 < 3 || f.length === 1 ? f[0]! : f[1 + (h % (f.length - 1))]!;
    }
    let list = look.byCorners.get(corners);
    if (!list) {
      let best = 0;
      for (const mask of [...look.byCorners.keys()].sort((a, b) => a - b))
        if ((mask & ~corners) === 0 && bits(mask) > bits(best)) best = mask;
      list = best === 0 ? undefined : look.byCorners.get(best);
    }
    if (!list || list.length === 0) return 0;
    return list[h % list.length]!;
  }

  /** Writes the tiles of every layer and blocks the solid terrains. */
  paint(): MapGrid {
    const g = this.grid;
    for (let y = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++) {
        g.setTile('ground0', x, y, tileRef(this.set, this.pick(this.base, 15, x, y)));
      }
    const byLayer = new Map<TileLayerName, string[]>();
    for (const { name, layer } of this.layers)
      byLayer.set(layer, [...(byLayer.get(layer) ?? []), name]);
    for (const [layer, names] of byLayer) {
      for (let y = 0; y < this.height; y++)
        for (let x = 0; x < this.width; x++) {
          let best = '';
          let bestCorners = 0;
          for (const name of names) {
            const c = this.cornersOf(this.marks.get(name)!, x, y);
            if (c !== 0 && bits(c) >= bits(bestCorners)) {
              best = name;
              bestCorners = c;
            }
          }
          if (!best) continue;
          const id = this.pick(best, bestCorners, x, y);
          if (id === 0) continue;
          if (layer === 'ground0') g.setTile('ground0', x, y, tileRef(this.set, id));
          else g.setTile(layer, x, y, tileRef(this.set, id));
        }
    }
    // A collision cell is solid when the corner nearest it is a solid terrain's.
    const k = g.cellsPerTile;
    for (const name of this.solids) {
      const m = this.marks.get(name)!;
      for (let cy = 0; cy < this.height * k; cy++)
        for (let cx = 0; cx < this.width * k; cx++) {
          const x = Math.round((cx + 0.5) / k);
          const y = Math.round((cy + 0.5) / k);
          if (m[y * this.cw + x] === 1) g.setSolidCell(cx, cy, true);
        }
    }
    return g;
  }
}

import type { UvRect } from '../tileset.js';
import type { Raster } from '../sprites/raster.js';

/** Receives baked pixels; the Three.js implementation writes into texture pages. */
export interface AtlasUploader {
  createPage(index: number, size: number): void;
  write(page: number, x: number, y: number, frame: Raster): void;
}

export interface AtlasEntry {
  key: string;
  page: number;
  cells: number[];
  lastUsed: number;
  /**
   * Characters drawing it or waiting for it. An entry in use is never evicted: its cells
   * stay its own while anything can draw them.
   */
  users: number;
}

export interface AtlasPoolOptions {
  /** Page edge in pixels (square pages). */
  pageSize: number;
  /** Cell edge in pixels: the frame size this pool holds. */
  cell: number;
  /** Most bytes of RGBA pages this pool may hold (design 4: 128 MB for the whole atlas). */
  budgetBytes: number;
  uploader: AtlasUploader;
}

/**
 * Atlas pages split into equal frame cells. An entry (one look, animation and direction
 * set) keeps all its cells on one page so it draws from one texture. When the budget is
 * full, the least recently used entries that nothing draws are evicted (design 4); entries
 * in use stay, and an allocation that would need one of them waits (returns undefined).
 */
export class AtlasPool {
  private readonly pages: { free: number[] }[] = [];
  private readonly entries = new Map<string, AtlasEntry>();
  private clock = 0;
  readonly cellsPerRow: number;
  readonly cellsPerPage: number;
  evictions = 0;
  /** Told about each evicted entry, so whoever cached it forgets it. */
  onEvict?: (entry: AtlasEntry) => void;

  constructor(readonly options: AtlasPoolOptions) {
    this.cellsPerRow = Math.floor(options.pageSize / options.cell);
    this.cellsPerPage = this.cellsPerRow * this.cellsPerRow;
    if (this.cellsPerPage === 0) throw new Error('atlas cell is larger than the page');
  }

  get pageBytes(): number {
    return this.options.pageSize * this.options.pageSize * 4;
  }

  get maxPages(): number {
    return Math.max(1, Math.floor(this.options.budgetBytes / this.pageBytes));
  }

  get pageCount(): number {
    return this.pages.length;
  }

  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** Returns the entry and marks it used. */
  get(key: string): AtlasEntry | undefined {
    const e = this.entries.get(key);
    if (e) e.lastUsed = ++this.clock;
    return e;
  }

  /** Something draws the entry (or waits for it): it cannot be evicted until released. */
  retain(entry: AtlasEntry): void {
    entry.users++;
    entry.lastUsed = ++this.clock;
  }

  /** One user less; the entry stays baked, to be evicted when its room is needed. */
  release(entry: AtlasEntry): void {
    if (entry.users <= 0) throw new Error(`atlas entry ${entry.key} is not in use`);
    entry.users--;
    entry.lastUsed = ++this.clock;
  }

  /** Gives the entry's cells back at once (a bake given up before it was finished). */
  free(entry: AtlasEntry): void {
    if (this.entries.get(entry.key) !== entry) return;
    this.entries.delete(entry.key);
    this.pages[entry.page]!.free.push(...entry.cells);
  }

  /**
   * Room for `cellCount` cells on one page: free cells, a new page within the budget, or
   * the page where the entries to evict were used least recently. Undefined when every
   * page would have to evict an entry in use.
   */
  allocate(key: string, cellCount: number): AtlasEntry | undefined {
    if (cellCount > this.cellsPerPage) throw new Error(`${cellCount} cells do not fit on one page`);
    if (this.entries.has(key)) throw new Error(`atlas entry ${key} already exists`);
    let page = this.pages.findIndex((p) => p.free.length >= cellCount);
    if (page < 0 && this.pages.length < this.maxPages) page = this.addPage();
    if (page < 0) page = this.evictFor(cellCount);
    if (page < 0) return undefined;
    const cells = this.pages[page]!.free.splice(0, cellCount);
    const entry: AtlasEntry = { key, page, cells, lastUsed: ++this.clock, users: 0 };
    this.entries.set(key, entry);
    return entry;
  }

  private addPage(): number {
    const index = this.pages.length;
    this.pages.push({ free: Array.from({ length: this.cellsPerPage }, (_, i) => i) });
    this.options.uploader.createPage(index, this.options.pageSize);
    return index;
  }

  /**
   * Frees room on one page by evicting entries nothing uses, oldest first. Of the pages
   * that can make room, the one whose newest evicted entry is the oldest wins, so entries
   * on other pages are never evicted for nothing. Returns the page, or -1.
   */
  private evictFor(cellCount: number): number {
    let best = -1;
    let bestAge = Infinity;
    for (let page = 0; page < this.pages.length; page++) {
      let free = this.pages[page]!.free.length;
      let age = -Infinity;
      for (const e of this.idleByAge(page)) {
        if (free >= cellCount) break;
        free += e.cells.length;
        age = e.lastUsed;
      }
      if (free >= cellCount && age < bestAge) {
        best = page;
        bestAge = age;
      }
    }
    if (best < 0) return -1;
    const page = this.pages[best]!;
    for (const e of this.idleByAge(best)) {
      if (page.free.length >= cellCount) break;
      this.entries.delete(e.key);
      page.free.push(...e.cells);
      this.evictions++;
      this.onEvict?.(e);
    }
    return best;
  }

  /** Entries on a page that nothing uses, least recently used first. */
  private idleByAge(page: number): AtlasEntry[] {
    const idle: AtlasEntry[] = [];
    for (const e of this.entries.values()) if (e.page === page && e.users === 0) idle.push(e);
    return idle.sort((a, b) => a.lastUsed - b.lastUsed);
  }

  cellOrigin(cell: number): { x: number; y: number } {
    return {
      x: (cell % this.cellsPerRow) * this.options.cell,
      y: Math.floor(cell / this.cellsPerRow) * this.options.cell,
    };
  }

  write(entry: AtlasEntry, index: number, frame: Raster): void {
    const o = this.cellOrigin(entry.cells[index]!);
    this.options.uploader.write(entry.page, o.x, o.y, frame);
  }

  /** Sprite UVs of one cell (v0 at the feet), inset by half a texel. */
  uv(entry: AtlasEntry, index: number): UvRect {
    return this.uvInto(entry, index, { u0: 0, v0: 0, u1: 0, v1: 0 });
  }

  /** The same, written into `out`: drawing calls it every frame, so it allocates nothing. */
  uvInto(entry: AtlasEntry, index: number, out: UvRect): UvRect {
    const { pageSize, cell } = this.options;
    const c = entry.cells[index]!;
    const x = (c % this.cellsPerRow) * cell;
    const y = Math.floor(c / this.cellsPerRow) * cell;
    const t = 0.5 / pageSize;
    out.u0 = x / pageSize + t;
    out.u1 = (x + cell) / pageSize - t;
    out.v0 = (y + cell) / pageSize - t;
    out.v1 = y / pageSize + t;
    return out;
  }
}

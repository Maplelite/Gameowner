/** The block size of the object creator, in pixels. */
export const BLOCK = 32;
/** The largest object, in blocks on a side. */
export const MAX_BLOCKS = 8;

/** One block of a source image: its asset hash and its place in the 32 px grid. */
export interface Block {
  source: string;
  bx: number;
  by: number;
}

/** The object grid: cells row by row, each empty or holding a block. */
export interface Composition {
  cols: number;
  rows: number;
  cells: (Block | null)[];
}

/** The saved form of a composition (the object-set row's `composition`). */
export interface SavedComposition {
  cols: number;
  rows: number;
  cells: { x: number; y: number; source: string; bx: number; by: number }[];
}

export const emptyComposition = (cols: number, rows: number): Composition => ({
  cols,
  rows,
  cells: Array.from({ length: cols * rows }, () => null),
});

const inside = (c: Composition, x: number, y: number) =>
  Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < c.cols && y < c.rows;

/** Puts a block in a cell, replacing what was there. */
export function place(c: Composition, x: number, y: number, block: Block): Composition {
  if (!inside(c, x, y)) return c;
  const cells = [...c.cells];
  cells[y * c.cols + x] = { ...block };
  return { ...c, cells };
}

/** Empties a cell. */
export function erase(c: Composition, x: number, y: number): Composition {
  if (!inside(c, x, y) || !c.cells[y * c.cols + x]) return c;
  const cells = [...c.cells];
  cells[y * c.cols + x] = null;
  return { ...c, cells };
}

/** Moves the block in one cell to another cell; whatever was there is replaced. */
export function move(
  c: Composition,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Composition {
  if (!inside(c, from.x, from.y) || !inside(c, to.x, to.y)) return c;
  const block = c.cells[from.y * c.cols + from.x];
  if (!block || (from.x === to.x && from.y === to.y)) return c;
  const cells = [...c.cells];
  cells[from.y * c.cols + from.x] = null;
  cells[to.y * c.cols + to.x] = block;
  return { ...c, cells };
}

/** A new size; blocks that still fit stay in their cells. */
export function resize(c: Composition, cols: number, rows: number): Composition {
  const out = emptyComposition(cols, rows);
  for (let y = 0; y < Math.min(rows, c.rows); y++)
    for (let x = 0; x < Math.min(cols, c.cols); x++)
      out.cells[y * cols + x] = c.cells[y * c.cols + x] ?? null;
  return out;
}

export const blockCount = (c: Composition) => c.cells.filter(Boolean).length;

export function toSaved(c: Composition): SavedComposition {
  const cells: SavedComposition['cells'] = [];
  c.cells.forEach((b, i) => {
    if (b) cells.push({ x: i % c.cols, y: Math.floor(i / c.cols), ...b });
  });
  return { cols: c.cols, rows: c.rows, cells };
}

export function fromSaved(s: SavedComposition): Composition {
  const c = emptyComposition(s.cols, s.rows);
  for (const cell of s.cells)
    if (inside(c, cell.x, cell.y))
      c.cells[cell.y * s.cols + cell.x] = { source: cell.source, bx: cell.bx, by: cell.by };
  return c;
}

/** The hashes of the images a composition uses. */
export const sourcesOf = (c: Composition): string[] => [
  ...new Set(c.cells.flatMap((b) => (b ? [b.source] : []))),
];

/** Undo and redo: every change goes through `commit`. */
export interface History {
  past: Composition[];
  present: Composition;
  future: Composition[];
}

export const startHistory = (present: Composition): History => ({ past: [], present, future: [] });

export function commit(h: History, next: Composition): History {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-100), present: next, future: [] };
}

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  const [next, ...rest] = h.future;
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: rest };
}

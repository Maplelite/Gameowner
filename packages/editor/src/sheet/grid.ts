import type { FieldSpec } from '@mmorpg/module-editor';

/** A column of the spreadsheet view (B4.2b), as GET /sheets/:type gives it. */
export interface SheetColumn {
  path: string;
  spec: FieldSpec;
  json: boolean;
}

export interface SheetView {
  id: string;
  key: string;
  schemaVersion: number;
  leased: boolean;
  columns: SheetColumn[];
  rows: { key: string; revision: number; status: 'added' | 'changed' | 'same'; cells: string[] }[];
  removed: string[];
}

/** One row of the grid: saved rows have a key, rows added in the grid do not yet. */
export interface GridRow {
  /** Stable while the grid is open: the key, or `new-<n>` for an added row. */
  id: string;
  key: string | null;
  revision: number;
  status: 'added' | 'changed' | 'same' | 'new';
  cells: string[];
  /** The cells as saved; null for a row added in the grid. */
  saved: string[] | null;
}

export function gridOf(view: SheetView): GridRow[] {
  return view.rows.map((r) => ({
    id: `row-${r.key}`,
    key: r.key,
    revision: r.revision,
    status: r.status,
    cells: [...r.cells],
    saved: [...r.cells],
  }));
}

/** Whether a row differs from what is saved (an added row always does). */
export const isDirty = (row: GridRow): boolean =>
  row.saved === null || row.cells.some((c, i) => c !== row.saved![i]);

export function setCell(rows: GridRow[], id: string, column: number, text: string): GridRow[] {
  return rows.map((r) =>
    r.id === id ? { ...r, cells: r.cells.map((c, i) => (i === column ? text : c)) } : r,
  );
}

/** A saved row's key is what it is: only a row added in the grid takes one. */
const fixed = (row: GridRow, column: number, keyColumn: number) =>
  column === keyColumn && row.saved !== null;

/**
 * Fill-down (design 9.2, 9.11): the cell's text goes into the same column of every row
 * below it among `ids` (the rows shown, in order), except the keys of saved rows.
 */
export function fillDown(
  rows: GridRow[],
  ids: string[],
  from: string,
  column: number,
  keyColumn: number,
): GridRow[] {
  const start = ids.indexOf(from);
  const source = rows.find((r) => r.id === from);
  if (start < 0 || !source) return rows;
  const below = new Set(ids.slice(start + 1));
  const text = source.cells[column] ?? '';
  return rows.map((r) =>
    below.has(r.id) && !fixed(r, column, keyColumn)
      ? { ...r, cells: r.cells.map((c, i) => (i === column ? text : c)) }
      : r,
  );
}

/** Ctrl+D as spreadsheets have it: the cell takes the text of the cell above it. */
export function fromAbove(
  rows: GridRow[],
  ids: string[],
  id: string,
  column: number,
  keyColumn: number,
): GridRow[] {
  const at = ids.indexOf(id);
  const row = rows.find((r) => r.id === id);
  const above = at > 0 ? rows.find((r) => r.id === ids[at - 1]) : undefined;
  if (!row || !above || fixed(row, column, keyColumn)) return rows;
  return setCell(rows, id, column, above.cells[column] ?? '');
}

let added = 0;

/** A blank row: blank cells take the field's default when saved. */
export function blankRow(columns: SheetColumn[]): GridRow {
  added++;
  return {
    id: `new-${added}`,
    key: null,
    revision: 0,
    status: 'new',
    cells: columns.map(() => ''),
    saved: null,
  };
}

/** Rows that match the search in any cell (or their key). */
export function matches(row: GridRow, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return row.cells.some((c) => c.toLowerCase().includes(q));
}

/**
 * The changed rows as a sheet for POST /sheets/:type/check and /import: the columns, the
 * key and revision each row was read at (the server refuses a saved row whose key changed),
 * and the row's place in the grid as its line.
 */
export function sheetOf(
  columns: SheetColumn[],
  rows: GridRow[],
): { header: string[]; rows: { line: number; cells: string[] }[]; ids: string[] } {
  const header = [...columns.map((c) => c.path), '#key', '#revision'];
  const out: { line: number; cells: string[] }[] = [];
  const ids: string[] = [];
  rows.forEach((r, i) => {
    if (!isDirty(r)) return;
    const read = r.saved === null ? ['', ''] : [r.key ?? '', String(r.revision)];
    out.push({ line: i + 1, cells: [...r.cells, ...read] });
    ids.push(r.id);
  });
  return { header, rows: out, ids };
}

/** What a blank cell means for a column, to show as its placeholder. */
export function placeholderOf(spec: FieldSpec): string {
  if (spec.default !== undefined) {
    const d = spec.default;
    if (typeof d === 'string') return d === '' ? '' : d;
    return JSON.stringify(d);
  }
  if (spec.optional || spec.nullable) return 'none';
  return '';
}

/** Kinds that read best as short cells. */
export const isWide = (c: SheetColumn): boolean =>
  c.json || (c.spec.kind === 'string' && (c.spec.formula !== undefined || c.spec.text === true));

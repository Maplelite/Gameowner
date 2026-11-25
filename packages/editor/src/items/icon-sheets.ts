/**
 * The icon sheets the game ships (E15): `assets/icon-sheets.json` lists every image under
 * `assets/` that holds item icons in a grid, so the icon picker offers each of them. A sheet
 * is `assets/<folder>/<file>.png` (credited in that folder), with a name and its cell size.
 */
export interface IconSheet {
  /** The icon text's image: `assets/<folder>/<file>.png`. */
  file: string;
  name: string;
  cell: number;
}

/** The game item sheet, which is always there. */
export const ITEM_SHEET: IconSheet = {
  file: 'assets/lpc-items/items.png',
  name: 'Game item sheet',
  cell: 32,
};

/** The sheets of an `icon-sheets.json`; entries that are not a sheet are left out. */
export function parseIconSheets(json: unknown): IconSheet[] {
  const list = (json as { sheets?: unknown } | null)?.sheets;
  if (!Array.isArray(list)) return [ITEM_SHEET];
  const out: IconSheet[] = [];
  for (const s of list as Partial<IconSheet>[]) {
    if (typeof s?.file !== 'string' || !/^assets\/[^#]+\.png$/.test(s.file)) continue;
    if (out.some((o) => o.file === s.file)) continue;
    out.push({
      file: s.file,
      name: typeof s.name === 'string' && s.name !== '' ? s.name : s.file,
      cell: Number.isInteger(s.cell) && s.cell! > 0 ? s.cell! : 32,
    });
  }
  return out.length > 0 ? out : [ITEM_SHEET];
}

let sheets: Promise<IconSheet[]> | undefined;
/** Loaded once; the game item sheet alone if the index cannot be read. */
export const loadIconSheets = (): Promise<IconSheet[]> =>
  (sheets ??= fetch('/assets/icon-sheets.json')
    .then((r) => (r.ok ? (r.json() as Promise<unknown>) : null))
    .then(parseIconSheets)
    .catch(() => [ITEM_SHEET]));

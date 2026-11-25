import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { DIRS, readPng, type Dir, type DirFrames, type Rect, type Recolour } from './build.js';
import type { SheetSpec, VariantSpec } from './build.js';

/**
 * A monster sheet written as data (E15): a JSON file in `game/monsters/`, read by
 * `pnpm monsters:build` beside the sheets of specs.ts. It describes a grid of equal cells:
 * which row faces which way and which columns are the idle, walk, attack and hurt frames.
 * The format is explained in tools/monsters/README.md.
 */

/** Columns of a row: a list, or `count` columns from column `from`. */
export type Columns = number[] | { from: number; count: number };

export interface MonsterRecipe {
  /** The name used in `sheet:<name>`. */
  key: string;
  /** The source image under `assets/`. */
  file: string;
  /** The folder under `assets/` whose pack.json credits the art (`monster-packs/<slug>`). */
  pack: string;
  /** Written as the credit line when the pack has no title. */
  note?: string;
  /** Cell width and height in the source image (the grid form; not with `dirs`). */
  frame?: [number, number];
  /** Where the grid starts in the image (default 0, 0). */
  origin?: [number, number];
  /** The row of each facing (the grid form). */
  rows?: Partial<Record<Dir, number>>;
  /**
   * Instead of the grid: the frames of each facing as rectangles `[x, y, width, height]` in the
   * image, exactly as a SheetSpec has them (a pack whose facings are laid out differently). A
   * facing is `{ idle, walk, attack?, hurt? }` or `{ "from": "left", "flip": true }`.
   */
  dirs?: SheetSpec['dirs'];
  /** The side that has the art: `right` draws left as the right row flipped, `left` the other way. */
  mirror?: 'left' | 'right';
  walk?: Columns;
  /** Default: the first walk column. */
  idle?: Columns;
  /** `rows` default to the facing rows. */
  attack?: { columns: Columns; rows?: Partial<Record<Dir, number>> };
  hurt?: { columns: Columns; rows?: Partial<Record<Dir, number>> };
  /** Another source image the attack frames come from. */
  attackFile?: string;
  death?: {
    file: string;
    /** The grid form: cells of `frame` from `origin`, on `row`, at `columns`. */
    frame?: [number, number];
    origin?: [number, number];
    row?: number;
    columns?: Columns;
    /** Or the rectangles of the fall. */
    frames?: Rect[];
    frameMs?: number;
  };
  keyOut?: [number, number, number];
  scale?: number;
  walkMs?: number;
  idleMs?: number;
  /** Recoloured or bigger copies made from this sheet. */
  variants?: { key: string; recolour?: Recolour; scale?: number; pack?: string }[];
}

export interface RecipeSpecs {
  sheets: SheetSpec[];
  variants: VariantSpec[];
}

function cols(c: Columns): number[] {
  if (Array.isArray(c)) return c;
  return Array.from({ length: c.count }, (_, i) => c.from + i);
}

function fail(r: { key?: string }, what: string): never {
  throw new Error(`monster recipe ${r.key ?? '?'}: ${what}`);
}

function cell(
  _r: MonsterRecipe,
  size: [number, number],
  origin: [number, number],
  row: number,
  col: number,
): Rect {
  return [origin[0] + col * size[0], origin[1] + row * size[1], size[0], size[1]];
}

const isInt = (n: unknown, min: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= min;

/** An image under `assets/`, inside the recipe's pack folder. */
function packFile(r: MonsterRecipe, assets: string, file: unknown, what: string) {
  if (typeof file !== 'string' || file === '') fail(r, `${what} is missing`);
  const path = normalize(file).replace(/\\/g, '/');
  if (path.startsWith('..') || !path.startsWith(`${normalize(r.pack)}/`)) {
    fail(r, `${what} "${file}" is not inside the pack folder "${r.pack}"`);
  }
  if (!existsSync(join(assets, path))) fail(r, `${what} "${file}" does not exist`);
  return readPng(join(assets, path));
}

function checkRects(
  r: MonsterRecipe,
  rects: unknown,
  img: { width: number; height: number },
  what: string,
): void {
  if (!Array.isArray(rects) || rects.length === 0) fail(r, `${what} has no frames`);
  for (const q of rects as unknown[]) {
    const ok =
      Array.isArray(q) &&
      q.length === 4 &&
      isInt(q[0], 0) &&
      isInt(q[1], 0) &&
      isInt(q[2], 1) &&
      isInt(q[3], 1);
    if (!ok) fail(r, `${what} has a frame that is not [x, y, width, height] in whole pixels`);
    const [x, y, w, h] = q as number[];
    if (x! + w! > img.width || y! + h! > img.height) {
      fail(
        r,
        `${what}: the frame [${q.join(', ')}] is outside the ${img.width}x${img.height} image`,
      );
    }
  }
}

function checkPair(r: MonsterRecipe, v: unknown, min: number, what: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || !isInt(v[0], min) || !isInt(v[1], min)) {
    fail(r, `"${what}" is two whole numbers [x, y]${min > 0 ? ' above 0' : ''}`);
  }
  return v as [number, number];
}

function checkCols(r: MonsterRecipe, c: Columns | undefined, what: string): number[] {
  if (c === undefined) fail(r, `"${what}" is missing`);
  const list = cols(c);
  if (list.length === 0 || !list.every((n) => isInt(n, 0))) {
    fail(r, `"${what}" is whole column numbers from 0, at least one`);
  }
  return list;
}

/**
 * The sheet specs a recipe stands for. `assets` is the art packs folder: the recipe is refused if
 * its pack has no pack.json (no credit), a file lies outside the pack, or a frame is not whole
 * pixels inside its image.
 */
export function recipeSpecs(r: MonsterRecipe, assets: string): RecipeSpecs {
  for (const f of ['key', 'file', 'pack'] as const) {
    if (typeof r[f] !== 'string' || r[f] === '') fail(r, `"${f}" is missing`);
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(r.key)) fail(r, 'the key is letters, numbers and dashes');
  if (!existsSync(join(assets, r.pack, 'pack.json'))) {
    fail(r, `the pack "${r.pack}" has no pack.json to credit`);
  }
  const src = packFile(r, assets, r.file, '"file"');
  const atk = r.attackFile !== undefined ? packFile(r, assets, r.attackFile, '"attackFile"') : src;
  let dirs = {} as SheetSpec['dirs'];
  if (r.dirs) {
    if (r.frame || r.rows || r.walk) fail(r, '"dirs" replaces "frame", "rows" and "walk": use one');
    dirs = r.dirs;
    for (const d of DIRS) {
      const v = dirs[d] as DirFrames | { from: Dir; flip: true } | undefined;
      if (!v) fail(r, `no frames for "${d}"`);
      if ('from' in v) {
        if (!DIRS.includes(v.from) || v.from === d || 'from' in (dirs[v.from] ?? {})) {
          fail(r, `"${d}" mirrors "${v.from}", which must be a facing with frames of its own`);
        }
        continue;
      }
      checkRects(r, v.idle, src, `${d} idle`);
      checkRects(r, v.walk, src, `${d} walk`);
      if (v.attack) checkRects(r, v.attack, atk, `${d} attack`);
      if (v.hurt) checkRects(r, v.hurt, src, `${d} hurt`);
    }
  } else {
    const frame = checkPair(r, r.frame, 1, 'frame');
    const origin = checkPair(r, r.origin ?? [0, 0], 0, 'origin');
    const walk = checkCols(r, r.walk, 'walk');
    const idle = r.idle ? checkCols(r, r.idle, 'idle') : [walk[0]!];
    const rows = r.rows ?? {};
    const mirrored = r.mirror ? (r.mirror === 'left' ? 'right' : 'left') : undefined;
    for (const d of DIRS) {
      if (d === mirrored) {
        dirs[d] = { from: r.mirror!, flip: true };
        continue;
      }
      const row = rows[d];
      if (row === undefined) fail(r, `no row for "${d}" (give "rows.${d}" or "mirror")`);
      const rowOf = (v: unknown, what: string) => {
        if (!isInt(v, 0)) fail(r, `"${what}" is a row number from 0`);
        return v;
      };
      const f: DirFrames = {
        idle: idle.map((c) => cell(r, frame, origin, rowOf(row, `rows.${d}`), c)),
        walk: walk.map((c) => cell(r, frame, origin, row, c)),
      };
      checkRects(r, f.idle, src, `${d} idle`);
      checkRects(r, f.walk, src, `${d} walk`);
      for (const k of ['attack', 'hurt'] as const) {
        const part = r[k];
        if (!part) continue;
        const pr = rowOf(part.rows?.[d] ?? row, `${k}.rows.${d}`);
        f[k] = checkCols(r, part.columns, `${k}.columns`).map((c) => cell(r, frame, origin, pr, c));
        checkRects(r, f[k], k === 'attack' ? atk : src, `${d} ${k}`);
      }
      dirs[d] = f;
    }
  }
  const sheet: SheetSpec = { key: r.key, file: r.file, pack: r.pack, dirs };
  if (r.note !== undefined) sheet.note = r.note;
  if (r.attackFile !== undefined) sheet.attackFile = r.attackFile;
  if (r.keyOut) sheet.keyOut = r.keyOut;
  if (r.scale !== undefined) sheet.scale = r.scale;
  if (r.walkMs !== undefined) sheet.walkMs = r.walkMs;
  if (r.idleMs !== undefined) sheet.idleMs = r.idleMs;
  if (r.death) {
    const dimg = packFile(r, assets, r.death.file, '"death.file"');
    let frames: Rect[];
    if (r.death.frames) {
      frames = r.death.frames;
    } else {
      const dsize = checkPair(r, r.death.frame, 1, 'death.frame');
      const row = r.death.row;
      if (!isInt(row, 0)) fail(r, '"death.row" is a row number from 0');
      const origin = checkPair(r, r.death.origin ?? [0, 0], 0, 'death.origin');
      frames = checkCols(r, r.death.columns, 'death.columns').map((c) =>
        cell(r, dsize, origin, row, c),
      );
    }
    checkRects(r, frames, dimg, 'death');
    sheet.death = {
      file: r.death.file,
      frames,
      ...(r.death.frameMs !== undefined ? { frameMs: r.death.frameMs } : {}),
    };
  }
  const variants = (r.variants ?? []).map((v) => {
    if (typeof v.key !== 'string' || v.key === '') fail(r, 'a variant has no "key"');
    const out: VariantSpec = { key: v.key, from: r.key };
    if (v.recolour) out.recolour = v.recolour;
    if (v.scale !== undefined) out.scale = v.scale;
    if (v.pack !== undefined) {
      if (!existsSync(join(assets, v.pack, 'pack.json'))) {
        fail(r, `the pack "${v.pack}" has no pack.json to credit`);
      }
      out.pack = v.pack;
    }
    return out;
  });
  return { sheets: [sheet], variants };
}

/** Every `*.json` recipe of a folder, by file name; none if the folder is missing. */
export function readRecipes(dir: string): MonsterRecipe[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), 'utf8')) as MonsterRecipe;
      } catch (e) {
        throw new Error(`${f}: ${(e as Error).message}`);
      }
    });
}

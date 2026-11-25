import type { FieldSpec } from './schema.js';

type Row = Record<string, unknown>;
type Spec = FieldSpec;

/**
 * A spreadsheet column (B4.2b): one field, by its dotted path. Objects spread into a column
 * per field (`atmosphere.sun.azimuth`); lists, records, unions and objects that may be
 * none are one cell of JSON text.
 */
export interface Column {
  path: string;
  spec: Spec;
  json: boolean;
}

/**
 * The sheet's own columns, after the fields: the key and revision each row was read at (so a
 * saved row's key cannot change by mistake), and the schema version it was written with.
 */
export const READ_KEY = '#key';
export const REVISION = '#revision';
export const SCHEMA = '#schema';

/** Fields a sheet cannot hold: map layers (bytes) and secrets. */
export function unsheetable(spec: Spec, path = ''): string[] {
  if (spec.kind === 'bytes' || (spec.kind === 'string' && spec.secret)) return [path];
  if (spec.kind === 'object') {
    return Object.entries(spec.fields).flatMap(([k, f]) =>
      unsheetable(f, path ? `${path}.${k}` : k),
    );
  }
  if (spec.kind === 'array') return unsheetable(spec.item, `${path}[]`);
  if (spec.kind === 'record') return unsheetable(spec.value, `${path}.*`);
  return [];
}

/** A type's columns: the key first, then every field in schema order. */
export function sheetColumns(schema: Extract<Spec, { kind: 'object' }>, key: string): Column[] {
  const out: Column[] = [];
  const walk = (fields: Record<string, Spec>, prefix: string) => {
    for (const [name, spec] of Object.entries(fields)) {
      const path = prefix ? `${prefix}.${name}` : name;
      if (spec.kind === 'object' && !spec.nullable && !spec.optional) walk(spec.fields, path);
      else out.push({ path, spec, json: isJson(spec) });
    }
  };
  walk(schema.fields, '');
  const k = out.findIndex((c) => c.path === key);
  if (k > 0) out.unshift(...out.splice(k, 1));
  return out;
}

function isJson(spec: Spec): boolean {
  return ['array', 'record', 'json', 'object'].includes(spec.kind);
}

const isText = (c: Column) => c.spec.kind === 'string' || c.spec.kind === 'enum';

/** What a blank cell means for a field: its default, none, null, empty text, or nothing it can be. */
export function blankOf(spec: Spec): { value: unknown } | { absent: true } | { missing: true } {
  if (spec.default !== undefined) return { value: structuredClone(spec.default) };
  if (spec.optional) return { absent: true };
  if (spec.nullable) return { value: null };
  if (spec.kind === 'string') return { value: '' };
  return { missing: true };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Spreadsheet programs run a cell that starts with = + - or @ as a formula. Text that does is
 * written with a leading apostrophe, which they show as text and drop when they save; text
 * that starts with an apostrophe gets one more, so reading it back gives the same text.
 */
const RISKY = /^[=+\-@\t\r']/;
export const guardCell = (text: string): string => (RISKY.test(text) ? `'${text}` : text);
export const unguardCell = (text: string): string =>
  text.startsWith("'") && RISKY.test(text.slice(1)) ? text.slice(1) : text;

/**
 * In a text cell `""` is empty text and `null` is none. Text that is one of those words
 * itself, after any apostrophes, is written with one apostrophe more, and read with one less.
 */
const SPECIAL = /^'*(""|null)$/;

/** Whether `null` in this text column reads as none. */
const nullWord = (spec: Spec) => {
  const blank = blankOf(spec);
  return Boolean(spec.nullable) && !('value' in blank && blank.value === null);
};

/** A value as cell text: what reading it back turns into the same value. */
export function cellOf(value: unknown, column: Column): string {
  const blank = blankOf(column.spec);
  if (value === undefined) return '';
  if (column.json) {
    // An empty default (an empty list, no object) reads better blank.
    const empty = value === null || same(value, []) || same(value, {});
    return empty && 'value' in blank && same(blank.value, value) ? '' : JSON.stringify(value);
  }
  if (value === null) return 'value' in blank && blank.value === null ? '' : 'null';
  if (typeof value === 'string' && isText(column)) {
    if (value === '') return 'value' in blank && blank.value === '' ? '' : '""';
    if (column.spec.kind === 'string' && SPECIAL.test(value)) {
      return value === 'null' && !nullWord(column.spec) ? value : `'${value}`;
    }
    return value;
  }
  return String(value);
}

/** Numbers as people type them; one way to match each, so a long cell costs its length. */
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;
/** Longer number cells are not numbers anyone typed. */
const NUMBER_CHARS = 64;
const TRUE = new Set(['true', 'yes', '1']);
const FALSE = new Set(['false', 'no', '0']);

/** Cell text as a field's value; `absent` leaves the field out, so its default fills in. */
export function valueOf(
  text: string,
  column: Column,
): { value: unknown } | { absent: true } | { error: string } {
  const { spec } = column;
  if (text === '') {
    const blank = blankOf(spec);
    return 'missing' in blank ? { error: 'needs a value' } : blank;
  }
  if (column.json) {
    try {
      return { value: JSON.parse(text) };
    } catch {
      return { error: 'is not valid JSON' };
    }
  }
  if (spec.kind === 'string') {
    if (text === '""') return { value: '' };
    // Where blank is not already none, `null` is (cellOf writes it so).
    if (text === 'null' && nullWord(spec)) return { value: null };
    return { value: text.startsWith("'") && SPECIAL.test(text) ? text.slice(1) : text };
  }
  const t = text.trim();
  if (t === 'null' && spec.nullable) return { value: null };
  switch (spec.kind) {
    case 'number': {
      if (t.length > NUMBER_CHARS) return { error: 'is not a number' };
      if (!NUMBER.test(t)) {
        if (/^[+-]?\d{1,3}([,.' ]\d{3})+([.,]\d+)?$/.test(t)) {
          return { error: 'write numbers without thousands separators, like 12000' };
        }
        if (/^[+-]?\d+,\d+$/.test(t)) return { error: 'use a dot for decimals, like 1.5' };
        return { error: 'is not a number' };
      }
      const n = Number(t);
      if (!Number.isFinite(n)) return { error: 'is not a number' };
      if (spec.int && Number.isInteger(n) && !Number.isSafeInteger(n)) {
        return { error: 'is too large' };
      }
      return { value: n };
    }
    case 'boolean': {
      const lower = t.toLowerCase();
      if (TRUE.has(lower)) return { value: true };
      if (FALSE.has(lower)) return { value: false };
      return { error: 'must be true or false' };
    }
    case 'enum':
      return { value: t };
    case 'literal':
      if (typeof spec.value === 'number') return { value: Number(t) };
      if (typeof spec.value === 'boolean') return { value: TRUE.has(t.toLowerCase()) };
      return { value: t };
    default:
      return { value: t };
  }
}

/**
 * Cell text with no field to read it by (a field of an older schema version): a number,
 * true or false, null, JSON for a list or an object, or else the text itself.
 */
export function looseValueOf(text: string): unknown {
  const t = text.trim();
  const lower = t.toLowerCase();
  if (lower === 'true' || lower === 'false') return lower === 'true';
  if (t === 'null') return null;
  if (t.length <= NUMBER_CHARS && NUMBER.test(t)) return Number(t);
  if (/^[[{"]/.test(t)) {
    try {
      return JSON.parse(t) as unknown;
    } catch {
      // Text after all.
    }
  }
  return text;
}

/** Reads a dotted path out of a row. */
export function getPath(row: unknown, path: string): unknown {
  let at: unknown = row;
  for (const part of path.split('.')) {
    if (at === null || typeof at !== 'object') return undefined;
    at = (at as Row)[part];
  }
  return at;
}

/**
 * Sets (or with `absent`, removes) a dotted path in a row, making objects on the way; a
 * number names a place in a list (`levels.0.mp`).
 */
export function setPath(row: Row, path: string, value: unknown, absent = false): void {
  const parts = path.split('.');
  let at: Row = row;
  for (const [i, part] of parts.slice(0, -1).entries()) {
    const next = at[part];
    if (next === null || typeof next !== 'object') {
      at[part] = /^\d+$/.test(parts[i + 1]!) ? [] : {};
    }
    at = at[part] as Row;
  }
  const last = parts[parts.length - 1]!;
  if (absent) delete at[last];
  else at[last] = value;
}

/** A row as cells, one per column. */
export function cellsOf(row: Row, columns: Column[]): string[] {
  return columns.map((c) => cellOf(getPath(row, c.path), c));
}

/** The field spec at a dotted path (list items by position), or undefined. */
export function specAt(spec: Spec, path: string): Spec | undefined {
  let at: Spec | undefined = spec;
  for (const part of path.split('.')) {
    if (!at) return undefined;
    if (at.kind === 'object') at = at.fields[part];
    else if (at.kind === 'array' && /^\d+$/.test(part)) at = at.item;
    else if (at.kind === 'record') at = at.value;
    else return undefined;
  }
  return at;
}

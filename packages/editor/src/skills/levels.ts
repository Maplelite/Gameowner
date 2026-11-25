import {
  COLUMN_FIELDS,
  effectColumn,
  inSeconds,
  WHOLE_COLUMNS,
  type CastColumn,
  type EffectColumnKind,
} from '@mmorpg/module-skills/columns';

/**
 * The Skills tab's level table (E19), as plain functions: a skill's `levels` is one row per
 * level of the columns that level sets; a column a row leaves out keeps the value of the row
 * above (fill-down), and level 1's comes from the skill's own fields. Only set cells are kept.
 */

export type LevelRow = Record<string, number>;

/** The effect types the editor binds to level columns. */
export const APPLY = 'status-effects.apply';
export const HEAL = 'combat.heal';
export const SHIELD = 'combat.shield';

/** Status categories that harm (status-effects' HARMFUL): their columns are debuff columns. */
const HARMFUL = new Set(['crowd_control', 'damage_over_time', 'debuff']);

/** The skill as the level table reads it (the editor's row, loosely typed). */
export interface SkillLike {
  max_level: number;
  levels: LevelRow[];
  effects: { type: string; params: Record<string, unknown> }[];
  [field: string]: unknown;
}

/** What the table needs of a status a skill puts on. */
export interface StatusLike {
  category: string;
  duration_ms: number;
  modifiers: unknown[];
}

/** A level's values with fill-down, as the server reads the table. */
export function levelRow(levels: readonly LevelRow[], level: number): LevelRow {
  const out: LevelRow = {};
  for (let i = 0; i < Math.min(level, levels.length); i++) Object.assign(out, levels[i]);
  return out;
}

/** The value a level gets for a column: its own, else the level above's, else `base`. */
export function valueAt(
  levels: readonly LevelRow[],
  key: string,
  level: number,
  base: number,
): number {
  return levelRow(levels, level)[key] ?? base;
}

/** Drops the empty rows at the end: they set nothing. */
function trimmed(levels: LevelRow[]): LevelRow[] {
  let end = levels.length;
  while (end > 0 && Object.keys(levels[end - 1]!).length === 0) end--;
  return levels.slice(0, end);
}

/** Sets one cell (undefined clears it). */
export function setCell(
  levels: readonly LevelRow[],
  level: number,
  key: string,
  value: number | undefined,
): LevelRow[] {
  const out = levels.map((r) => ({ ...r }));
  while (out.length < level) out.push({});
  const row = out[level - 1]!;
  if (value === undefined) delete row[key];
  else row[key] = value;
  return trimmed(out);
}

/** Takes a column out of every level. */
export function clearColumn(levels: readonly LevelRow[], key: string): LevelRow[] {
  return trimmed(
    levels.map((r) => {
      const { [key]: _gone, ...rest } = r;
      return rest;
    }),
  );
}

/** The table as saved: at most `max` rows (the skill's levels), no empty rows at the end. */
export function fitLevels(levels: readonly LevelRow[], max: number): LevelRow[] {
  return trimmed(levels.slice(0, Math.max(1, max)).map((r) => ({ ...r })));
}

/** Whether any level sets the column. */
export const hasColumn = (levels: readonly LevelRow[], key: string): boolean =>
  levels.some((r) => r[key] !== undefined);

/**
 * How a column's numbers are rounded when filled: milliseconds and the columns a cast counts
 * in whole numbers (hits, monsters hit) to whole numbers, the rest to two decimals.
 */
export function roundFor(key: string): (v: number) => number {
  if (inSeconds(key) || WHOLE_COLUMNS.has(key)) return (v) => Math.round(v);
  return (v) => Math.round(v * 100) / 100;
}

/** A stored number as the table shows it (milliseconds as seconds). */
export const toShown = (key: string, value: number): number =>
  inSeconds(key) ? value / 1000 : value;

/** A typed number as the table stores it (seconds as whole milliseconds). */
export const fromShown = (key: string, value: number): number =>
  inSeconds(key) ? Math.round(value * 1000) : value;

/** The "Fill" helper: level 1's value and a change for each level after it. */
export interface Fill {
  start: number;
  change: number;
  /** `add` adds the change; `percent` adds that percent of the level above. */
  how: 'add' | 'percent';
  /** The values never go past this (a top when rising, a bottom when falling). */
  stop?: number | undefined;
}

/** A fill's value at each level, 1 to `levels`, in stored units, rounded for the column. */
export function fillValues(key: string, fill: Fill, levels: number): number[] {
  const round = roundFor(key);
  const out: number[] = [];
  let exact = fill.start;
  for (let level = 1; level <= levels; level++) {
    if (level > 1) {
      exact = fill.how === 'add' ? exact + fill.change : exact * (1 + fill.change / 100);
    }
    let v = exact;
    if (fill.stop !== undefined) {
      v = fill.change >= 0 ? Math.min(v, fill.stop) : Math.max(v, fill.stop);
    }
    out.push(round(v));
  }
  return out;
}

/**
 * Writes a fill into a column: level 1 always, then only the levels whose value differs from
 * the level above (fill-down keeps the rest), so the rows stay small.
 */
export function fillColumn(
  levels: readonly LevelRow[],
  key: string,
  values: readonly number[],
): LevelRow[] {
  let out = clearColumn(levels, key);
  for (const [i, v] of values.entries()) {
    if (i === 0 || v !== values[i - 1]) out = setCell(out, i + 1, key, v);
  }
  return out;
}

/** A value at a dotted path of a row, if it is a number. */
function at(row: Record<string, unknown>, path: string): number | undefined {
  let v: unknown = row;
  for (const part of path.split('.')) {
    v = v && typeof v === 'object' ? (v as Record<string, unknown>)[part] : undefined;
  }
  return typeof v === 'number' ? v : undefined;
}

/**
 * The value a cast column has when no level sets it: the skill's own field, as the server's
 * `castValues` reads it (100 damage percent unset, 0 for an ally or party skill).
 */
export function castBase(row: Record<string, unknown>, key: CastColumn): number {
  if (key === 'damage_percent') {
    const own = at(row, 'damage.percent');
    if (own !== undefined) return own;
    const filter = (row.targeting as { filter?: string } | undefined)?.filter ?? 'enemy';
    return filter === 'ally' || filter === 'party' ? 0 : 100;
  }
  const path = COLUMN_FIELDS[key];
  return path === null ? 0 : (at(row, path) ?? 0);
}

const COLUMN_REF = /^@([a-z][a-z0-9_]*)$/;

/** The level columns a value names with `@column`, at any depth. */
export function columnsOf(value: unknown): string[] {
  if (typeof value === 'string') {
    const m = COLUMN_REF.exec(value);
    return m ? [m[1]!] : [];
  }
  if (Array.isArray(value)) return value.flatMap(columnsOf);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(columnsOf);
  return [];
}

/** Every `@column` the skill names: its effects, triggers, costs, damage bonuses and passives. */
export function referencedColumns(row: SkillLike): string[] {
  const groups = [
    row.effects.map((e) => e.params),
    (row.trigger as { effects?: unknown } | undefined)?.effects,
    (row.cost as { extra?: unknown } | undefined)?.extra,
    (row.damage as { bonuses?: unknown } | undefined)?.bonuses,
    (row.passive as { modifiers?: unknown } | undefined)?.modifiers,
  ];
  return [...new Set(groups.flatMap(columnsOf))];
}

/**
 * One number of a skill's effects the table can set per level: a status's length
 * (`duration_ms`) or amount (`potency`, the percent of its stat bonuses), or a heal's or a
 * shield's amount.
 */
export interface Slot {
  /** The effect's place in `effects`. */
  effect: number;
  param: 'duration_ms' | 'potency' | 'amount';
  part: 'length' | 'amount';
  kind: EffectColumnKind;
  /** The status it puts on, for a length or an amount of a status. */
  status?: string;
  /** The column: the one the param names now, else the one the editor makes. */
  column: string;
  /** The param names a column now (`@column`). */
  bound: boolean;
  /** Level 1's value when no level sets one: the param's number, or its default. */
  base: number;
}

/**
 * The slots of a skill's effects, in the order of its effects. A param already written
 * `@column` keeps that column; the others get the editor's names (`buff_ms`, `buff_percent`,
 * `heal_amount`; `buff2_ms` for the second buff), skipping names something else uses.
 */
export function effectSlots(
  row: SkillLike,
  statusOf: (key: string) => StatusLike | undefined,
): Slot[] {
  const used = new Set(referencedColumns(row));
  const raw: (Omit<Slot, 'column'> & { named?: string })[] = [];
  for (const [i, e] of row.effects.entries()) {
    const add = (
      param: Slot['param'],
      part: Slot['part'],
      kind: EffectColumnKind,
      fallback: number,
      status?: string,
    ) => {
      const value = e.params[param];
      const m = typeof value === 'string' ? COLUMN_REF.exec(value) : null;
      raw.push({
        effect: i,
        param,
        part,
        kind,
        ...(status === undefined ? {} : { status }),
        bound: m !== null,
        base: typeof value === 'number' ? value : fallback,
        ...(m ? { named: m[1]! } : {}),
      });
    };
    if (e.type === APPLY && typeof e.params.status === 'string') {
      const s = statusOf(e.params.status);
      if (!s) continue;
      const kind = HARMFUL.has(s.category) ? 'debuff' : 'buff';
      add('duration_ms', 'length', kind, s.duration_ms, e.params.status);
      if (s.modifiers.length > 0) add('potency', 'amount', kind, 100, e.params.status);
    } else if (e.type === HEAL || e.type === SHIELD) {
      add('amount', 'amount', e.type === HEAL ? 'heal' : 'shield', 0);
    }
  }
  const taken = new Set<string>();
  return raw.map(({ named, ...s }) => {
    if (named !== undefined) {
      taken.add(named);
      return { ...s, column: named };
    }
    const piece = s.param === 'duration_ms' ? 'ms' : s.param === 'potency' ? 'percent' : 'amount';
    let n = 1;
    while (used.has(effectColumn(s.kind, n, piece)) || taken.has(effectColumn(s.kind, n, piece))) {
      n++;
    }
    const column = effectColumn(s.kind, n, piece);
    taken.add(column);
    return { ...s, column };
  });
}

/**
 * The skill as it is saved (and previewed): a slot whose column some level sets reads that
 * column (`@column`), with level 1 given the slot's base when it has none (what its grey cell
 * showed); a slot bound to a column no level sets any more goes back to its base.
 */
export function bindSlots<T extends SkillLike>(row: T, slots: readonly Slot[]): T {
  const effects = row.effects.map((e) => ({ ...e, params: { ...e.params } }));
  let levels = row.levels.map((r) => ({ ...r }));
  for (const slot of slots) {
    const params = effects[slot.effect]?.params;
    if (!params) continue;
    if (hasColumn(levels, slot.column)) {
      params[slot.param] = `@${slot.column}`;
      if (levels[0]?.[slot.column] === undefined)
        levels = setCell(levels, 1, slot.column, slot.base);
    } else if (slot.bound) {
      if (slot.param === 'amount') params.amount = slot.base;
      else delete params[slot.param];
    }
  }
  return { ...row, effects, levels };
}

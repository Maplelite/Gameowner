import type { CompiledExpression, ExpressionEngine } from '@mmorpg/sdk';

/**
 * The stat engine (design 5.2.3). Stats are content rows: base stats hold a number,
 * derived stats come from a formula over other stats, and rating stats change only
 * through modifiers. The same definitions serve characters, monsters, summons and pets.
 */

export type StatKind = 'base' | 'derived' | 'rating';
export type StatValueType = 'integer' | 'decimal';
export type ModifierStage = 'flat' | 'percent' | 'multiplier';

/** The formula context of derived stats: `stat(key)` reads another stat; `level` is there. */
export const STAT_CONTEXT = 'characters.stat';

export interface StatDef {
  key: string;
  kind: StatKind;
  value_type: StatValueType;
  default_value: number;
  min: number | null;
  max: number | null;
  formula: string;
}

export interface Modifier {
  /** Who added it, for removal and the breakdown: `equip:12`, `buff:haste`. */
  source: string;
  stat: string;
  stage: ModifierStage;
  value: number;
  /** Server time in milliseconds after which it no longer applies. */
  expiresAt?: number;
}

/** Stat definitions compiled for evaluation: derived stats in dependency order. */
export interface StatSheet {
  readonly defs: ReadonlyMap<string, StatDef>;
  /** Base and rating stats first, then derived stats so each comes after what it reads. */
  readonly order: readonly string[];
  readonly formulas: ReadonlyMap<string, CompiledExpression>;
}

export interface StatProblem {
  key: string;
  message: string;
}

/**
 * Compiles stat definitions, or lists what is wrong with them: formulas that do not
 * compile, unknown stat keys, formulas on stats that are not derived, and cycles.
 */
export function compileStats(
  rows: readonly StatDef[],
  expressions: ExpressionEngine,
): { sheet?: StatSheet; problems: StatProblem[] } {
  const problems: StatProblem[] = [];
  const defs = new Map(rows.map((r) => [r.key, r]));
  const formulas = new Map<string, CompiledExpression>();
  const reads = new Map<string, string[]>();
  for (const r of rows) {
    if (r.kind !== 'derived') {
      if (r.formula.trim() !== '') {
        problems.push({ key: r.key, message: `a ${r.kind} stat has no formula` });
      }
      continue;
    }
    if (r.formula.trim() === '') {
      problems.push({ key: r.key, message: 'a derived stat needs a formula' });
      continue;
    }
    let compiled: CompiledExpression;
    try {
      compiled = expressions.compile(r.formula, STAT_CONTEXT);
    } catch (err) {
      problems.push({ key: r.key, message: `formula: ${(err as Error).message}` });
      continue;
    }
    const used = [...(compiled.keys.stat ?? [])];
    for (const k of used) {
      if (!defs.has(k)) problems.push({ key: r.key, message: `formula reads unknown stat ${k}` });
    }
    formulas.set(r.key, compiled);
    reads.set(
      r.key,
      used.filter((k) => defs.get(k)?.kind === 'derived'),
    );
  }
  // Derived stats in dependency order; a stat met again while being placed is a cycle.
  const order = rows.filter((r) => r.kind !== 'derived').map((r) => r.key);
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (key: string, path: string[]): void => {
    if (state.get(key) === 'done') return;
    if (state.get(key) === 'visiting') {
      const cycle = [...path.slice(path.indexOf(key)), key];
      problems.push({ key, message: `formulas form a cycle: ${cycle.join(' -> ')}` });
      return;
    }
    state.set(key, 'visiting');
    for (const dep of reads.get(key) ?? []) visit(dep, [...path, key]);
    state.set(key, 'done');
    order.push(key);
  };
  for (const key of reads.keys()) visit(key, []);
  if (problems.length > 0) return { problems };
  return { sheet: { defs, order, formulas }, problems };
}

/** How a stat's value came about, for the stats window tooltip. */
export interface StatBreakdown {
  /** The stored base value, or the formula's result for a derived stat. */
  base: number;
  modifiers: { source: string; stage: ModifierStage; value: number }[];
  value: number;
}

/**
 * The stats of one entity: base values, a level and modifiers. Values are recomputed
 * when read after anything changed (design 5.2.3: base values, each base stat's
 * modifiers, derived stats in dependency order with their modifiers; each stat is clamped
 * to its min and max as it is computed, so stats that read it see the clamped value).
 */
export class StatBlock {
  private readonly base = new Map<string, number>();
  private modifiers: Modifier[] = [];
  private values = new Map<string, number>();
  private preModifier = new Map<string, number>();
  private dirty = true;
  /** Earliest expiry among the modifiers, so reads know when to drop them. */
  private nextExpiry = Infinity;
  /** Derived stats that take their base value instead of their formula. */
  private readonly fixed: ReadonlySet<string>;

  constructor(
    private sheet: StatSheet,
    base: Readonly<Record<string, number>> = {},
    private level = 1,
    fixed: Iterable<string> = [],
  ) {
    for (const [k, v] of Object.entries(base)) this.base.set(k, v);
    this.fixed = new Set(fixed);
  }

  /** Uses new definitions (a content publish): new stats appear at their default. */
  rebind(sheet: StatSheet): void {
    this.sheet = sheet;
    this.dirty = true;
  }

  getLevel(): number {
    return this.level;
  }

  setLevel(level: number): void {
    this.level = level;
    this.dirty = true;
  }

  /** The stored base value; the default when none is stored. */
  getBase(key: string): number {
    return this.base.get(key) ?? this.sheet.defs.get(key)?.default_value ?? 0;
  }

  setBase(key: string, value: number): void {
    this.base.set(key, value);
    this.dirty = true;
  }

  addModifier(m: Modifier): void {
    this.modifiers.push(m);
    this.nextExpiry = Math.min(this.nextExpiry, m.expiresAt ?? Infinity);
    this.dirty = true;
  }

  /** Removes every modifier from a source; returns how many there were. */
  removeBySource(source: string): number {
    const before = this.modifiers.length;
    this.modifiers = this.modifiers.filter((m) => m.source !== source);
    if (this.modifiers.length !== before) this.dirty = true;
    return before - this.modifiers.length;
  }

  /** One stat's value at time `now` (server milliseconds); 0 for an unknown key. */
  value(key: string, now = Date.now()): number {
    this.refresh(now);
    return this.values.get(key) ?? 0;
  }

  /** Every stat's value. */
  all(now = Date.now()): Record<string, number> {
    this.refresh(now);
    return Object.fromEntries(this.values);
  }

  breakdown(key: string, now = Date.now()): StatBreakdown {
    this.refresh(now);
    return {
      base: this.preModifier.get(key) ?? 0,
      modifiers: this.modifiers
        .filter((m) => m.stat === key)
        .map(({ source, stage, value }) => ({ source, stage, value })),
      value: this.values.get(key) ?? 0,
    };
  }

  private refresh(now: number): void {
    if (now >= this.nextExpiry) {
      this.modifiers = this.modifiers.filter((m) => (m.expiresAt ?? Infinity) > now);
      this.nextExpiry = Math.min(Infinity, ...this.modifiers.map((m) => m.expiresAt ?? Infinity));
      this.dirty = true;
    }
    if (!this.dirty) return;
    const byStat = new Map<string, Modifier[]>();
    for (const m of this.modifiers) {
      if (!byStat.has(m.stat)) byStat.set(m.stat, []);
      byStat.get(m.stat)!.push(m);
    }
    const values = new Map<string, number>();
    const pre = new Map<string, number>();
    const env = {
      variables: { level: this.level },
      functions: { stat: (k: unknown) => values.get(k as string) ?? 0 },
    };
    for (const key of this.sheet.order) {
      const def = this.sheet.defs.get(key)!;
      const formula = this.sheet.formulas.get(key);
      const raw = formula && !this.fixed.has(key) ? formula.evaluateNumber(env) : this.getBase(key);
      pre.set(key, raw);
      values.set(key, finish(def, raw, byStat.get(key) ?? []));
    }
    this.values = values;
    this.preModifier = pre;
    this.dirty = false;
  }
}

/** Applies modifiers in three stages, clamps, and rounds integer stats down. */
function finish(def: StatDef, raw: number, mods: readonly Modifier[]): number {
  let flat = 0;
  let percent = 0;
  let multiplier = 1;
  for (const m of mods) {
    if (m.stage === 'flat') flat += m.value;
    else if (m.stage === 'percent') percent += m.value;
    else multiplier *= m.value;
  }
  let v = (raw + flat) * (1 + percent / 100) * multiplier;
  if (def.min !== null) v = Math.max(def.min, v);
  if (def.max !== null) v = Math.min(def.max, v);
  return def.value_type === 'integer' ? Math.floor(v + 1e-9) : v;
}

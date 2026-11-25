import { defineContentType, formula, ref, textKey, z } from '@mmorpg/sdk';
import { STAT_CONTEXT } from './stat-engine.js';

const KEY = /^[a-z][a-z0-9_]*$/;

/**
 * Stat definitions (design 5.2.2): one row per stat. The engine ships none; a game adds
 * STR, max_hp and the rest as rows, and a new stat needs no code and no migration.
 * Formulas are checked at publish with the module's validator (compile, unknown stats,
 * cycles), which needs the formula engine.
 */
export const statDefs = defineContentType({
  id: 'characters.stat-def',
  table: 'characters_stat_defs',
  key: 'key',
  schemaVersion: 2,
  migrations: {
    // Version 1 rows roll no dice at creation.
    1: (row) => ({ ...row, roll_min: row.roll_min ?? null, roll_max: row.roll_max ?? null }),
  },
  schema: z.object({
    key: z.string().regex(KEY, 'lowercase letters, digits and _, starting with a letter'),
    /** String keys shown in the stats window. */
    label: textKey().default(''),
    abbreviation: textKey().default(''),
    description: textKey().default(''),
    kind: z.enum(['base', 'derived', 'rating']),
    value_type: z.enum(['integer', 'decimal']).default('integer'),
    default_value: z.number().default(0),
    min: z.number().nullable().default(null),
    max: z.number().nullable().default(null),
    /** For derived stats: `stat(str) * 2 + level`. */
    formula: formula(STAT_CONTEXT).default(''),
    /** AP spent per point; 0 means not allocatable. Only base stats can be allocatable. */
    ap_cost: z.number().int().nonnegative().default(0),
    /** Added to the base value per point, unless a class overrides it (classes_ap_gains). */
    ap_gain: z.number().default(1),
    /** Whether scrolls can raise it (items). */
    scrollable: z.boolean().default(false),
    display_group: z.string().default(''),
    tooltip_order: z.number().int().default(0),
    /**
     * The dice range of a base stat at creation (B3.3b, owner: rolled stats, re-roll as
     * often as you like). Unset, the stat starts at its default. The `rollTotal` setting
     * can make the rolled stats add up to one total, as in classic MapleStory.
     */
    roll_min: z.number().nullable().default(null),
    roll_max: z.number().nullable().default(null),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.min !== null && r.max !== null && r.min > r.max) {
        ctx.error('min is greater than max', r.key);
      }
      if (r.ap_cost > 0 && r.kind !== 'base') ctx.error('only base stats are allocatable', r.key);
      if ((r.roll_min === null) !== (r.roll_max === null)) {
        ctx.error('a dice range needs both roll_min and roll_max', r.key);
      } else if (r.roll_min !== null && r.roll_max !== null) {
        if (r.kind !== 'base') ctx.error('only base stats are rolled', r.key);
        if (r.roll_min > r.roll_max) ctx.error('roll_min is greater than roll_max', r.key);
      }
    }
  },
});

/** What fills (or drains) a class bar (B5.12); skills runs these rules. */
export const BAR_EVENTS = [
  /** The holder's hit damages an enemy. */
  'hit',
  /** The holder's hit landed in its skill's tip ring (B5.11). */
  'tip_hit',
  /** The holder's hit was critical. */
  'crit',
  /** The holder killed something. */
  'kill',
  /** A hit damaged the holder. */
  'hurt',
  /** A hit on the holder missed it (a dodge). */
  'dodge',
  /** The holder started a skill (`skills` narrows it). */
  'skill',
  /** The holder walked: `amount` for every `per` pixels. */
  'moved',
  /** The holder stands still: `amount` a second. */
  'still',
  /** Always: `amount` a second. */
  'timer',
] as const;

const barRule = z.object({
  on: z.enum(BAR_EVENTS),
  /** Added each time it happens (or a second, or `per` pixels); negative takes away. */
  amount: z.number(),
  /** For `moved`: the pixels one `amount` is worth. */
  per: z.number().positive().default(100),
  /** For `skill`: only these skills count; empty for any. */
  skills: z.array(ref('skills.skill', z.number().int().positive())).default([]),
  /** The least time between two firings of this rule, in milliseconds (0: every time). */
  cooldown_ms: z.number().int().nonnegative().default(0),
});

/**
 * Resources (design 5.2.2): HP and MP are built in (rows `hp` and `mp`, stored in the
 * characters table), and a game can add more (rage, energy). Each names the stat that
 * is its maximum and, optionally, its regeneration stat.
 *
 * Class bars (B5.12, owner: "each class has their own") are resources that belong to jobs:
 * `jobs` lists who has the bar (the job and every job that grew from it; empty for all), so
 * only they see it. It starts empty or full, may skip the level-up refill, and skills
 * reads it (conditions, damage) and spends it (a skill's cost). Its fill rules (`rules`),
 * decay and swing are run by skills; the bar's style on the HUD is its colour, `icon` (a
 * content asset) and `display` (a bar, or one pip for each point of the maximum).
 */
export const resourceDefs = defineContentType({
  id: 'characters.resource-def',
  table: 'characters_resource_defs',
  key: 'key',
  schemaVersion: 2,
  migrations: {
    // Version 1 resources are for everyone, start full, refill on a level and have no rules.
    1: (row) => ({
      ...row,
      jobs: row.jobs ?? [],
      icon: row.icon ?? '',
      start: row.start ?? 'full',
      level_refill: row.level_refill ?? true,
      display: row.display ?? 'bar',
      rules: row.rules ?? [],
      decay: row.decay ?? {},
      swing: row.swing ?? {},
    }),
  },
  schema: z.object({
    key: z.string().regex(KEY, 'lowercase letters, digits and _, starting with a letter'),
    /** String key shown on the HUD bar. */
    label: textKey().default(''),
    max_stat: ref('characters.stat-def', z.string().min(1)),
    regen_stat: ref('characters.stat-def', z.string()).default(''),
    color: z.string().default('#ffffff'),
    hud_slot: z.number().int().default(0),
    /** The jobs whose characters have this bar, with the jobs that grew from them; empty for everyone. */
    jobs: z.array(ref('classes.job', z.number().int().nonnegative())).default([]),
    /** The bar's icon: a content asset (its hash). Empty: a plain swatch in the colour. */
    icon: z.string().default(''),
    /** Where a character's bar stands before it has ever changed it. */
    start: z.enum(['full', 'empty']).default('full'),
    /** Whether a level gained fills it (HP and MP do; most class bars do not). */
    level_refill: z.boolean().default(true),
    /** A bar, or a row of pips (one for each point of the maximum, when the maximum is 20 or less). */
    display: z.enum(['bar', 'pips']).default('bar'),
    /** What fills it (skills, B5.12). */
    rules: z.array(barRule).default([]),
    /**
     * It drains by `per_second` (or all at once with `all`) once `after_ms` has passed since
     * the holder last fought (`out_of_combat`: a hit given or taken), last moved (`still`) or
     * last gained on the bar (`no_gain`).
     */
    decay: z
      .object({
        when: z.enum(['out_of_combat', 'still', 'no_gain']).default('out_of_combat'),
        after_ms: z.number().int().nonnegative().default(0),
        per_second: z.number().nonnegative().default(0),
        all: z.boolean().default(false),
      })
      .prefault({}),
    /**
     * A bar that swings on a timer (a tide): it runs from empty to full and back in
     * `period_ms`, and a skill may turn it round (`skills.bar-flip`). 0 for none.
     */
    swing: z.object({ period_ms: z.number().int().nonnegative().default(0) }).prefault({}),
  }),
});

export type StatDefRow = z.output<typeof statDefs.schema>;
export type ResourceDefRow = z.output<typeof resourceDefs.schema>;

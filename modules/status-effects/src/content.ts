import { defineContentType, effectArt, formula, ref, textKey, z } from '@mmorpg/sdk';

/**
 * The formulas of ticks (B5.13, Tick power): `tick_power` is the caster's stat that
 * settings.tickPowerStat (or the skill) names, `skill_level` the level of the skill that
 * applied the status, `level` the caster's level, and `c.stat(key)` any caster stat. Read
 * when the status is applied, not on each tick.
 */
export const TICK_CONTEXT = 'status-effects.tick';

const KEY = /^[a-z][a-z0-9_]*$/;

export const ACTIONS = ['move', 'cast', 'attack', 'items'] as const;
export type Action = (typeof ACTIONS)[number];

/**
 * Special states (design 9.6, B5.4c), which combat asks through the condition
 * `status-effects.state`: `stealth` (enemies' attacks and searches pass the holder by),
 * `invincible` (nothing hurts it: hits do nothing, and damage that is not a hit takes no HP)
 * and `taunted` (whoever gave the status comes first on the holder's threat list while it
 * lasts; as crowd control it meets resistance, diminishing returns and immunity) and
 * `free_cast` (B5.11b: the holder's next skill costs no MP and ignores shared waits, and that
 * cast uses one status in the state up; skills reads it when a cast begins).
 */
export const STATES = ['stealth', 'invincible', 'taunted', 'free_cast'] as const;
export type State = (typeof STATES)[number];

/** What ends a status early (B5.4c): the holder's hit damages someone, or a hit damages it. */
export const ENDS_ON = ['hitting', 'hit'] as const;

/** Harmful categories: cleanse removes them; the rest are beneficial and dispel removes them. */
export const HARMFUL = new Set(['crowd_control', 'damage_over_time', 'debuff']);

/** Status categories: immunities and cleanses name one (or a status key). */
export const CATEGORIES = [
  'crowd_control',
  'damage_over_time',
  'heal_over_time',
  'buff',
  'debuff',
  'special',
] as const;

/**
 * Status effects (design 9.6): one row per effect. Durations, ticks, stacking, what it
 * blocks, the stat modifiers it adds per stack, damage or healing per tick, and an aura
 * that keeps another status on whoever is near.
 */
export const statusDefs = defineContentType({
  id: 'status-effects.status',
  table: 'status_effects_defs',
  key: 'key',
  schemaVersion: 5,
  migrations: {
    // Version 1 statuses have no element: their damage resists by kind only.
    1: (row) => ({ ...row, damage_element: row.damage_element ?? '' }),
    // Version 2 statuses have no special states and end only by their own rules.
    2: (row) => ({ ...row, states: row.states ?? [], ends_on: row.ends_on ?? [] }),
    // Version 3 statuses have no look of their own: clients draw their category's.
    3: (row) => ({ ...row, look: row.look ?? {} }),
    // Version 4 statuses have fixed ticks only.
    4: (row) => ({
      ...row,
      tick_damage_formula: row.tick_damage_formula ?? '',
      tick_heal_formula: row.tick_heal_formula ?? '',
    }),
  },
  schema: z.object({
    key: z.string().regex(KEY, 'lowercase letters, digits and _, starting with a letter'),
    name: textKey().default(''),
    description: textKey().default(''),
    icon: z.string().default(''),
    category: z.enum(CATEGORIES),
    duration_ms: z.number().int().positive().default(5000),
    /** Milliseconds between ticks of damage or healing; 0 for none. */
    tick_ms: z.number().int().nonnegative().default(0),
    /** refresh: one instance, duration restarts; stack: adds stacks up to max_stacks;
     *  replace_stronger: a stronger one replaces it, a weaker one is ignored;
     *  independent: every application runs on its own. */
    stacking: z.enum(['refresh', 'stack', 'replace_stronger', 'independent']).default('refresh'),
    max_stacks: z.number().int().positive().default(1),
    /** Dispel category (magic, poison, curse...); empty means nothing removes it early. */
    dispel: z.string().default(''),
    /** The player can cancel it from the buff bar. */
    cancellable: z.boolean().default(false),
    blocks: z.array(z.enum(ACTIONS)).default([]),
    /** Stat modifiers per stack, on players. */
    modifiers: z
      .array(
        z.object({
          stat: ref('characters.stat-def', z.string().min(1)),
          stage: z.enum(['flat', 'percent', 'multiplier']),
          value: z.number(),
        }),
      )
      .default([]),
    /** Per stack and tick: damage (asks combat) and healing. */
    tick_damage: z.number().nonnegative().default(0),
    tick_heal: z.number().nonnegative().default(0),
    /**
     * Tick power (B5.13): formulas added to `tick_damage` and `tick_heal`, per stack, for
     * example `2 + skill_level * 1.5` for a bleed or `tick_power * 0.4` for a heal. They
     * are worked out when the status is applied (the caster's stat then), so a later change
     * does not change ticks already running; applying again takes the new value.
     */
    tick_damage_formula: formula(TICK_CONTEXT).default(''),
    tick_heal_formula: formula(TICK_CONTEXT).default(''),
    damage_kind: z.enum(['physical', 'magic', 'true']).default('true'),
    /** A `combat.element` key (fire for a burn, say): the target's resistance to it applies. */
    damage_element: ref('combat.element', z.string()).default(''),
    expire_on_death: z.boolean().default(true),
    /** While it lasts, `aura_status` is kept on whoever is within `aura_radius`. */
    aura_radius: z.number().nonnegative().default(0),
    aura_status: ref('status-effects.status', z.string()).default(''),
    /** party: the holder's party members (characters.groups); friendly or enemy by relation. */
    aura_targets: z.enum(['party', 'friendly', 'enemy']).default('party'),
    /**
     * Special states while it lasts (B5.4c): `stealth`, `invincible` and `taunted`, which
     * combat asks.
     */
    states: z.array(z.enum(STATES)).default([]),
    /**
     * Ends early (B5.4c): `hitting` when a hit of the holder damages someone (stealth that
     * breaks on attacking), `hit` when a hit damages the holder (sleep). Damage over time
     * and damage effects are not hits.
     */
    ends_on: z.array(z.enum(ENDS_ON)).default([]),
    /**
     * How the holder looks while it lasts (B5.9b), to everyone who sees it: a colour laid
     * over the holder (`#rrggbb`; empty: its category's colour) and one of the client's
     * looping effects (`poison`, `burn`, `stun`, `sleep`, `curse`, `shield`; empty: none).
     * A stealthed holder is drawn faded, never hidden.
     */
    look: z
      .object({
        tint: z
          .string()
          .regex(/^(#[0-9a-fA-F]{6})?$/, 'a colour like #44cc66, or empty')
          .default(''),
        effect: z.string().default(''),
      })
      .prefault({}),
  }),
  validate(rows, ctx) {
    const keys = new Set(rows.map((r) => r.key));
    for (const r of rows) {
      // Its look's effect is the client's looping effect art (B5.9b).
      const art = r.look.effect ? effectArt(r.look.effect) : { loop: true };
      if (!art) ctx.warning(`look: ${r.look.effect} is not effect art the client has`, r.key);
      else if (!art.loop)
        ctx.warning(`look: ${r.look.effect} plays once, so it cannot last`, r.key);
      if (r.stacking === 'stack' && r.max_stacks < 2) {
        ctx.error('stack needs max_stacks of 2 or more', r.key);
      }
      if (
        (r.tick_damage > 0 ||
          r.tick_heal > 0 ||
          r.tick_damage_formula.trim() ||
          r.tick_heal_formula.trim()) &&
        r.tick_ms === 0
      ) {
        ctx.error('damage or healing over time needs tick_ms', r.key);
      }
      if (r.aura_radius > 0 && !keys.has(r.aura_status)) {
        ctx.error(`aura_status ${r.aura_status || '(empty)'} is not a status`, r.key);
      }
      if (r.aura_status === r.key) ctx.error('an aura cannot apply itself', r.key);
    }
  },
});

export type StatusDef = z.output<typeof statusDefs.schema>;

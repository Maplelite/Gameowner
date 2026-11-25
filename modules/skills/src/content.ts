import {
  conditionNodeSchema,
  defineContentType,
  effectArt,
  ref,
  textKey,
  z,
  type EffectEntry,
  type StatBonus,
} from '@mmorpg/sdk';
import type { CastColumn } from './columns.js';

const ms = z.number().int().nonnegative();

/** An effect or cost registry entry (design 2.19.3). A param written `@column` takes that level column's value. */
const entry = z.object({
  type: z.string().min(1),
  params: z.record(z.string(), z.unknown()).prefault({}),
});

const shapeKind = z.enum(['arc', 'circle', 'rectangle', 'line', 'ring', 'box']);

/** Filters that hit only friends: they never deal damage. */
const FRIENDLY = new Set(['ally', 'party']);

/** Cast data (design 9.2): times are milliseconds from the start of the cast. */
const castSchema = z.object({
  /** Before the first active frame, the release (level column `windup_ms`). */
  windup_ms: ms.default(0),
  /** Active frames: when the skill hits (or applies its effects), in ms after the windup. */
  active_ms: z.array(ms).default([0]),
  /** After the last active frame, before another skill can start (level column `recovery_ms`). */
  recovery_ms: ms.default(0),
  /** The cancel window: from this many ms after the start another skill may cut the cast short. Unset: not before it ends. */
  cancel_ms: ms.optional(),
  /** Moving while casting cancels the cast when this is off. */
  move_allowed: z.boolean().default(true),
  /** Taking damage before the release cancels the cast. Stuns, death and leaving the map always do. */
  interrupted_by_damage: z.boolean().default(false),
  /** Percent of the MP (or other resource) cost given back when the cast is cancelled before the release. */
  refund_percent: z.number().min(0).max(100).default(0),
  /** Cast times scale with attack speed: combat's `attackTime` (weapon type and attack speed buffs) against the `baseAttackMs` setting. */
  attack_speed_scales: z.boolean().default(false),
  /** Weapon types (keys) the skill needs; empty for any. */
  weapons: z.array(ref('combat.weapon-type', z.string())).default([]),
  /** The animation clients play (presentation). */
  animation: z.string().default(''),
  /**
   * A different animation for some weapon types (B5.11), by weapon type key: a spear thrusts
   * where a sword slashes. A weapon not listed plays `animation`. When the weapon type's art
   * lacks the animation (combat's `animations`), the cast plays the weapon's own attack
   * animation instead (`animationFor`).
   */
  weapon_animations: z.record(z.string(), z.string().min(1)).prefault({}),
});

/** Cost data (design 9.2): paid when the cast starts; nothing is paid when one part is short. */
const costSchema = z.object({
  /** MP, or `resource`, per cast (level column `mp_cost`). */
  mp: z.number().nonnegative().default(0),
  /** Percent of the resource's maximum, added to `mp` (level column `mp_percent`). */
  mp_percent: z.number().min(0).max(100).default(0),
  /** The resource MP costs are paid from: `mp`, or a class resource. */
  resource: z.string().min(1).default('mp'),
  /** HP per cast, paid through combat; refused when it would kill (level column `hp_cost`). */
  hp: z.number().nonnegative().default(0),
  /** Percent of maximum HP, added to `hp` (level column `hp_percent`). */
  hp_percent: z.number().min(0).max(100).default(0),
  /** Cost registry entries such as ammo (design 2.16), checked first and spent when the cast starts. */
  extra: z.array(entry).default([]),
  /**
   * Spends the whole of `resource` instead (a class bar, B5.12): the cast needs at least
   * `mp` (level column `mp_cost`) of it, and the damage can read what was spent
   * (`damage.bar`).
   */
  all: z.boolean().default(false),
});

/** Timing (design 9.2): cooldowns start when the cast starts. */
const timingSchema = z.object({
  /** Level column `cooldown_ms`. With charges, the least time between two casts. */
  cooldown_ms: ms.default(0),
  /** A shared cooldown group: casting puts every skill of the group on cooldown. */
  group: z.string().default(''),
  /** How long a cast locks its group; 0 for the skill's own cooldown. */
  group_ms: ms.default(0),
  /** Stored uses (level column `charges`); above 1, each cast uses one. */
  charges: z.number().int().positive().default(1),
  /** Milliseconds for one charge to come back (level column `recharge_ms`). */
  recharge_ms: ms.default(0),
});

/**
 * A box (design 2.18): pixels from the caster as if it faced right; it turns with the
 * facing. `left` to `right` runs along the facing (negative is behind), `top` to `bottom`
 * across it (negative is up when facing right). Level columns `left`, `top`, `right` and
 * `bottom` override the main shape's box.
 */
const boxSchema = z.object({
  left: z.number().default(0),
  top: z.number().default(-20),
  right: z.number().default(60),
  bottom: z.number().default(20),
});

const shapeSchema = z.object({
  shape: shapeKind.default('arc'),
  /** Pixels: a circle's or arc's radius, a rectangle's or line's length, a ring's outer radius. */
  range: z.number().positive().default(60),
  /** Degrees across an arc, pixels across a rectangle or line, a ring's inner radius. */
  width: z.number().nonnegative().default(120),
  /** The rectangle of shape `box`. */
  box: boxSchema.prefault({}),
});

/** Targeting (design 9.2, 9.9). */
const targetingSchema = shapeSchema.extend({
  /**
   * Who it hits: enemies, allies (one friend: the caster unless a friend is selected),
   * the party (the caster and the party members within its distance), anyone, or only the
   * caster (`self`: its effects run on the caster and nothing is attacked).
   */
  filter: z.enum(['enemy', 'ally', 'party', 'any', 'self']).default('enemy'),
  /**
   * The skill is refused, at no cost, when there is no enemy to aim it at (game setting
   * `targeting.requireTarget`). Left out: on for a skill at enemies, off for a ground
   * skill (a zone), a dash or a teleport, and `self`, `ally`, `party` and `any` skills.
   */
  needs_target: z.boolean().optional(),
  /**
   * A skill for one friend (`ally`) may be used on its caster. On (the default): with no
   * friend selected it goes to the caster. Off: with no friend selected it goes to the
   * nearest friend it can hit, and is refused when there is none.
   */
  can_target_self: z.boolean().default(true),
  /** More shapes hit together with the first (a union). */
  union: z.array(shapeSchema).default([]),
  /** Level column `max_targets`. */
  max_targets: z.number().int().positive().default(1),
  /** Percent less damage for each target after the nearest (level column `falloff`). */
  falloff: z.number().min(0).max(100).default(0),
  /** Targets a projectile passes through after the first (level column `pierce`). */
  pierce: z.number().int().nonnegative().default(0),
});

/** What each hit does (level columns `damage_percent` and `hits`). */
const damageSchema = z.object({
  /**
   * Percent of the weapon's damage; 0 deals no damage and only runs the effects (heals,
   * buffs, a stun with no damage). Unset: 100, or 0 for ally and party skills, which never
   * deal damage (friendly fire is off, design 9.9).
   */
  percent: z.number().nonnegative().optional(),
  hits: z.number().int().positive().default(1),
  /** A `combat.element` key, or empty for none. */
  element: ref('combat.element', z.string()).default(''),
  /** physical or magic; `weapon` takes the weapon type's kind. */
  kind: z.enum(['weapon', 'physical', 'magic']).default('weapon'),
  /**
   * Percent of the target's defense its hits ignore (design 9.4 defense pierce), on top of
   * the caster's own (level column `ignore_defense`).
   */
  ignore_defense: z.number().min(0).max(100).default(0),
  /**
   * Stat bonuses for this skill's hits alone (design 9.4): `lifesteal` for a drain,
   * `boss_damage`, `crit_rate` or any stat combat reads. A value written `@column` takes
   * that level column's value.
   */
  bonuses: z
    .array(
      z.object({
        stat: ref('characters.stat-def', z.string().min(1)),
        stage: z.enum(['flat', 'percent', 'multiplier']).default('flat'),
        value: z.union([z.number(), z.string().regex(/^@[a-z][a-z0-9_]*$/, 'a number or @column')]),
      }),
    )
    .default([]),
  /**
   * The tip ring (B5.11): a target `from` pixels or more from the caster takes `percent`
   * more damage, and the hit counts as a tip hit (class bars fill on it). Level columns
   * `tip_from` and `tip_percent`. 0 percent for none.
   */
  tip: z
    .object({
      from: z.number().nonnegative().default(0),
      percent: z.number().nonnegative().default(0),
    })
    .prefault({}),
  /**
   * Reads a class bar (B5.12): the damage percent rises by `percent_per_point` for each
   * point the bar holds when the skill is cast (before the cast spends it; with
   * `cost.all`, what it spent). Level column `bar_percent`.
   */
  bar: z
    .object({
      resource: z.string().default(''),
      percent_per_point: z.number().default(0),
    })
    .prefault({}),
});

/** An instant hit, a projectile or a ground zone (design 9.5); combat makes and steps them. */
const spawnSchema = z.object({
  kind: z.enum(['instant', 'projectile', 'zone']).default('instant'),
  /** Projectiles: pixels a second; they fly `targeting.range`. */
  speed: z.number().positive().default(300),
  /** Projectiles: milliseconds before one ends, whatever the range; 0 for none. */
  lifetime_ms: ms.default(0),
  radius: z.number().positive().default(4),
  bounces: z.number().int().nonnegative().default(0),
  /** Degrees a second of turning towards the nearest target within `homing_range`. */
  homing: z.number().nonnegative().default(0),
  homing_range: z.number().nonnegative().default(0),
  /** A projectile starts, or a zone is placed, this far ahead of the caster. */
  offset: z.number().default(0),
  count: z.number().int().positive().default(1),
  /** Degrees `count` projectiles fan across. */
  spread: z.number().nonnegative().default(0),
  wall: z.enum(['stop', 'bounce', 'pass']).default('stop'),
  /** A blast when a projectile ends; radius 0 for none. */
  explosion_radius: z.number().nonnegative().default(0),
  explosion_percent: z.number().nonnegative().default(0),
  /** Zones: telegraph time before the first hit. */
  delay_ms: ms.default(0),
  /** Zones: how long they keep hitting after the first (level column `duration_ms`). */
  duration_ms: ms.default(0),
  tick_ms: ms.default(0),
  /** Hit rules: how soon the same target can be hit again, and how often in all; 0 for combat's default. */
  repeat_ms: ms.default(0),
  hit_limit: z.number().int().nonnegative().default(0),
});

/**
 * Presentation (design 9.2): what clients play. Sprites and sounds are asset keys; the
 * casting animation is `casting.animation`.
 */
const presentationSchema = z.object({
  /** Effect sprites and where they play: on the caster, the projectile, each target hit, or the ground. */
  sprites: z
    .array(
      z.object({
        sprite: z.string().min(1),
        anchor: z.enum(['cast', 'projectile', 'hit', 'ground']).default('cast'),
        /** Milliseconds after the cast starts (cast and ground) or after the hit. */
        at_ms: ms.default(0),
      }),
    )
    .default([]),
  cast_sound: z.string().default(''),
  hit_sound: z.string().default(''),
  /** Screen shake on a hit, in pixels; 0 for none. */
  screen_shake: z.number().nonnegative().default(0),
  /** Hit-stop: how long the hit freezes the animation. */
  hit_stop_ms: ms.default(0),
  /** The damage number style of its hits; empty for the normal one. */
  damage_style: z.string().default(''),
});

/** Why a schema version 3 row with only some of the fields its master levels need does not upgrade. */
const V3_TOGETHER =
  'a schema version 3 skill needs max_level and master_level together, and book when master_level is above 0 (version 4 changed what they mean)';

/** A toggle (category toggle) keeps `status` on its caster while on and pays its cost every interval. */
const toggleSchema = z.object({
  status: ref('status-effects.status', z.string()).default(''),
  interval_ms: z.number().int().positive().default(1000),
});

/** A number, or `@column` for that level column's value. */
const numberOrColumn = z.union([
  z.number(),
  z.string().regex(/^@[a-z][a-z0-9_]*$/, 'a number or @column'),
]);

/**
 * A passive's stat modifiers (design 9.1, 5.2.3; B5.4c): on the character while the skill is
 * learned, at its level, through characters' modifiers. With `casting.weapons` set they
 * hold only while such a weapon is equipped (weapon mastery). A value written `@column`
 * takes that level column's value.
 */
const passiveSchema = z.object({
  modifiers: z
    .array(
      z.object({
        stat: ref('characters.stat-def', z.string().min(1)),
        stage: z.enum(['flat', 'percent', 'multiplier']).default('flat'),
        value: numberOrColumn,
      }),
    )
    .default([]),
});

/** What sets a trigger off (design 9.4). */
export const TRIGGERS = [
  'none',
  /** A hit of the holder damages an enemy. */
  'hit',
  /** A critical hit of the holder. */
  'critical',
  /** The holder kills something. */
  'kill',
  /** A hit damages the holder (counters). */
  'hurt',
  /** The holder blocks a hit (counters). */
  'block',
  /** A hit on the holder misses (a dodge; counters). */
  'dodge',
  /** The holder's HP falls below `hp_below` percent. */
  'low_hp',
] as const;

/**
 * A trigger (design 9.1, 9.4; B5.4c): procs, counters and low-HP saves. While the skill is
 * learned (any category), when its event happens and `when` holds on the holder, it rolls
 * `chance` and waits `cooldown_ms` (the internal cooldown) before it can fire again. It
 * runs `effects` on the holder (`self`) or on the other side (`other`: the one hit, killed,
 * or the attacker), and casts `skill` at it, free and at once, when one is given. Hits a
 * trigger makes set off no trigger, so procs never loop.
 */
const triggerSchema = z.object({
  on: z.enum(TRIGGERS).default('none'),
  /** A condition on the holder, such as `status-effects.has` a stance; null for always. */
  when: conditionNodeSchema.nullable().default(null),
  /** Percent chance it fires (level column `trigger_chance`). */
  chance: z.number().min(0).max(100).default(100),
  /** The internal cooldown (level column `trigger_cooldown_ms`). */
  cooldown_ms: ms.default(0),
  /** For `low_hp`: the HP percent it fires below, once each time HP falls past it (level column `hp_below`). */
  hp_below: z.number().min(0).max(100).default(30),
  /** Who its effects run on: the holder, or the other side. */
  target: z.enum(['self', 'other']).default('self'),
  /** A skill it casts at the other side, free and at once (its first frame's hit); 0 for none. */
  skill: ref('skills.skill', z.number().int().nonnegative()).default(0),
  /** Effects in order, through the registry; `@column` params take the level's value. */
  effects: z.array(entry).default([]),
});

/**
 * Moving the caster at each active frame, before its hit (design 9.1, B5.4c). A `dash` goes
 * `distance` along the facing, stopped by walls and cliffs, and the frame's hit then covers
 * the path; a `teleport` (blink) puts the caster there at once, crossing entities but not
 * walls or cliffs, or right behind the nearest enemy in the shape with `behind_target`.
 */
const movementSchema = z.object({
  kind: z.enum(['none', 'dash', 'teleport']).default('none'),
  /** Pixels, at most 512 (level column `distance`). */
  distance: z.number().positive().max(512).default(100),
  behind_target: z.boolean().default(false),
});

/**
 * A chain (design 9.1, B5.4c; instant skills): after the nearest target the hit jumps up to
 * `jumps` times to the nearest enemy within `range` of the one before, `falloff` percent
 * weaker per jump (level columns `jumps`, `jump_range` and `jump_falloff`).
 */
const chainSchema = z.object({
  jumps: z.number().int().nonnegative().default(0),
  range: z.number().positive().default(100),
  falloff: z.number().min(0).max(100).default(0),
});

/**
 * A charged skill (design 9.1, B5.4c): held after the cast, it releases on the client's
 * `skills.release` or after `max_ms`; held all the way it deals `bonus_percent` more damage
 * percent, and less in step with the time held (level columns `charge_ms` and
 * `charge_bonus`). 0 for not charged.
 */
const chargeSchema = z.object({
  max_ms: ms.default(0),
  bonus_percent: z.number().nonnegative().default(0),
  /**
   * Stages (B5.11): held at least `ms`, a release is that stage; the highest one reached
   * counts. A stage with a `skill` casts that skill in its place (at the level held, up to
   * its maximum): its numbers, shape and effects. The owner hears each stage as it is
   * reached (`skills.charge-stage`). Stages are ordered by `ms` and none is above `max_ms`.
   */
  stages: z
    .array(
      z.object({
        ms: ms,
        skill: ref('skills.skill', z.number().int().nonnegative()).default(0),
      }),
    )
    .default([]),
});

/**
 * A chain of forms (B5.11): casting the skill starts a window of `window_ms` after the cast
 * ends; casting it again inside the window casts `skill` instead (at the same level), and
 * that skill's own `follow` goes on from there, so Four Winds can run through four forms. The
 * hotbar shows the next form while the window is open (the owner's bar, as in a
 * transformation). Past the window, or at the last form, the first skill is back.
 */
const followSchema = z.object({
  skill: ref('skills.skill', z.number().int().nonnegative()).default(0),
  window_ms: z.number().int().positive().default(3000),
});

/**
 * Healer kit (B5.13). `heal_stat` and `tick_stat` are the caster stats this skill's heals
 * and shields (Heal power, `heal_power` in a `combat.power` formula) and ticks (Tick power,
 * `tick_power` in a tick formula) grow with; empty takes the game's own (combat's
 * `stats.healPower` and status-effects' `tickPowerStat`, Spirit in the opening). The skill's
 * level is `skill_level` in both.
 */
const powerSchema = z.object({
  heal_stat: ref('characters.stat-def', z.string()).default(''),
  tick_stat: ref('characters.stat-def', z.string()).default(''),
});

/**
 * A revive (B5.13): the skill wakes a fallen ally (a dead player waiting to respawn) where
 * it lies, with `hp_percent` of its HP (level column `revive_percent`); 0 is not a revive.
 * The ally is the one the player named (`skills.cast-on`) or else the nearest fallen friend
 * within the skill's `range`. The living, enemies, other maps, anyone out of range and
 * anyone who already woke up are refused.
 */
const reviveSchema = z.object({
  hp_percent: z.number().min(0).max(100).default(0),
});

/**
 * A channelled skill (design 9.1, B5.4c): after the windup it hits every `pulse_ms` while
 * held, for at most `max_ms`, paying its cost again for each pulse after the first; it ends
 * on `skills.release`, at `max_ms` or when the cost cannot be paid (level columns
 * `pulse_ms` and `channel_ms`). 0 for not channelled.
 */
const channelSchema = z.object({
  pulse_ms: ms.default(0),
  max_ms: z.number().int().positive().default(5000),
});

/**
 * A transformation (design 9.1, B5.4c): at its first active frame the caster takes a form
 * for `duration_ms` (level column `transform_ms`), keeping `status` on it (stats, the buff
 * icon). In the form each `skill` of `replaces` casts its `with` instead, at the form's
 * level, and the hotbar shows the swap; with `locked` other skills are refused. Casting the
 * skill again ends the form.
 */
const transformSchema = z.object({
  status: ref('status-effects.status', z.string()).default(''),
  duration_ms: z.number().int().positive().default(30_000),
  replaces: z
    .array(
      z.object({
        skill: ref('skills.skill', z.number().int().positive()),
        with: ref('skills.skill', z.number().int().positive()),
      }),
    )
    .default([]),
  locked: z.boolean().default(false),
});

/** Whether a skill takes a form when cast. */
export const transforms = (skill: SkillDef): boolean =>
  skill.transform.status !== '' || skill.transform.replaces.length > 0;

/**
 * Skills (design 9.2): identity, learning rules and the per-level table. Each table row is a
 * skill level; a column missing from a row takes the row above's value (fill-down). Columns
 * named like a cast field (`mp_cost`, `cooldown_ms`, `damage_percent`...) override it at
 * that level. Schema version 2 adds the cast, cost, timing, targeting, damage, spawn,
 * effect and toggle data (B5.4b); version 4 makes `master_level` the starting cap (B5.4d).
 */
export const skillDefs = defineContentType({
  id: 'skills.skill',
  table: 'skills_defs',
  key: 'id',
  schemaVersion: 9,
  migrations: {
    // Version 1 rows have no cast data: the defaults fill it.
    1: (row) => ({
      ...row,
      casting: row.casting ?? {},
      cost: row.cost ?? {},
      timing: row.timing ?? {},
      targeting: row.targeting ?? {},
      damage: row.damage ?? {},
      spawn: row.spawn ?? {},
      effects: row.effects ?? [],
      toggle: row.toggle ?? {},
    }),
    // Version 2 rows have no presentation.
    2: (row) => ({ ...row, presentation: row.presentation ?? {} }),
    // Version 3's master levels were extra levels past max_level that a book gave for free
    // (Review D33). Now max_level is the true maximum and master_level the cap points stop
    // at until a mastery book raises it: max 10 with 20 master levels becomes max 30 with a
    // cap of 10, so points still buy the same levels. A book skill's book taught all of
    // them, so it gets no cap. No master levels: no cap.
    3: (row) => {
      const { max_level: max, master_level: extra, book } = row;
      // Neither field (a sheet row that leaves both out): the defaults of both versions agree.
      if (max == null && extra == null) return row;
      // The new numbers come from all three, so a sheet row that gives only some of them
      // would get made-up values: it is refused instead of guessed.
      if (
        max == null ||
        extra == null ||
        (typeof extra === 'number' && extra > 0 && book == null)
      ) {
        throw new Error(V3_TOGETHER);
      }
      // A value of the wrong type: the schema refuses it.
      if (typeof max !== 'number' || typeof extra !== 'number') return row;
      if (extra === 0) return { ...row, master_level: null };
      return { ...row, max_level: max + extra, master_level: book === true ? null : max };
    },
    // Version 4 rows have none of the skill kinds of B5.4c.
    4: (row) => ({
      ...row,
      passive: row.passive ?? {},
      trigger: row.trigger ?? {},
      movement: row.movement ?? {},
      chain: row.chain ?? {},
      charge: row.charge ?? {},
      channel: row.channel ?? {},
      transform: row.transform ?? {},
    }),
    // Version 5 rows have no chain of forms (B5.11); their other new fields default inside
    // their groups.
    5: (row) => ({ ...row, follow: row.follow ?? {} }),
    // Version 6 rows have no heal or tick power and are no revive (B5.13).
    6: (row) => ({ ...row, power: row.power ?? {}, revive: row.revive ?? {} }),
    // Version 7 rows are no lend-only skills (B5.4e).
    7: (row) => ({ ...row, lend_only: row.lend_only ?? false }),
    // Version 8 rows are not learned from the start (B5.4f).
    8: (row) => ({ ...row, learned: row.learned ?? false }),
  },
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    description: textKey().default(''),
    icon: z.string().default(''),
    /** The job whose skill window tab it sits in; its tier's points pay for it. */
    job: ref('classes.job', z.number().int().nonnegative()).default(0),
    category: z.enum(['active', 'passive', 'buff', 'toggle']).default('active'),
    tags: z.array(z.string()).default([]),
    /** The highest level the skill has (the true maximum, for example 30). */
    max_level: z.number().int().positive().default(1),
    /**
     * The starting master level: the level points can buy up to until a mastery book or a
     * quest raises it (for example 10 of 30). 0 locks the skill until then. Unset: no cap
     * below max_level.
     */
    master_level: z.number().int().nonnegative().nullable().default(null),
    sp_per_level: z.number().int().nonnegative().default(1),
    required_level: z.number().int().positive().default(1),
    prerequisites: z
      .array(
        z.object({
          skill: ref('skills.skill', z.number().int().positive()),
          level: z.number().int().positive(),
        }),
      )
      .default([]),
    /**
     * Taught by its skill book (an item), one free level a use up to the master level, and
     * never bought with points from the skill window.
     */
    book: z.boolean().default(false),
    /**
     * Only ever lent (a trial kit): no book or points teach it, so the skill window shows it
     * under its job's tab only while the character holds it.
     */
    lend_only: z.boolean().default(false),
    /**
     * Learned from the start (B5.4f; owner, 9 November: "Skill should have learned check box",
     * "Not at level 1, level 0"): every character of the skill's job, or of a job advanced
     * from it, has it learned at level 0 from creation or from reaching the job, in the skill
     * window and ready for points; it is used once a point is in. Learned is not points: a
     * skill is learned by this, or by its book. Never for a book or lend-only skill.
     */
    learned: z.boolean().default(false),
    levels: z.array(z.record(z.string(), z.number())).default([]),
    casting: castSchema.prefault({}),
    cost: costSchema.prefault({}),
    timing: timingSchema.prefault({}),
    targeting: targetingSchema.prefault({}),
    damage: damageSchema.prefault({}),
    spawn: spawnSchema.prefault({}),
    /** Effects in order, run on each target hit (on the caster for `self`), through the registry. */
    effects: z.array(entry).default([]),
    toggle: toggleSchema.prefault({}),
    presentation: presentationSchema.prefault({}),
    // Skill kinds (B5.4c).
    passive: passiveSchema.prefault({}),
    trigger: triggerSchema.prefault({}),
    movement: movementSchema.prefault({}),
    chain: chainSchema.prefault({}),
    charge: chargeSchema.prefault({}),
    channel: channelSchema.prefault({}),
    transform: transformSchema.prefault({}),
    /** The next form of a chain (B5.11). */
    follow: followSchema.prefault({}),
    /** Heal power and tick power (B5.13). */
    power: powerSchema.prefault({}),
    /** A revive (B5.13). */
    revive: reviveSchema.prefault({}),
  }),
  validate(rows, ctx) {
    const ids = new Set(rows.map((r) => r.id));
    for (const r of rows) {
      const key = String(r.id);
      // A book teaches it, and a trial lends it: neither is learned from the start (B5.4f).
      if (r.learned && (r.book || r.lend_only)) {
        ctx.error(
          `learned from the start, but it is ${r.book ? 'taught by its book' : 'only lent'}`,
          key,
        );
      }
      // Effect sprites name the client's effect art (B5.9b); a projectile's must loop, or
      // it would go out of sight in flight.
      for (const p of r.presentation.sprites) {
        const art = effectArt(p.sprite);
        if (!art) ctx.warning(`presentation: ${p.sprite} is not effect art the client has`, key);
        else if (p.anchor === 'projectile' && !art.loop)
          ctx.warning(
            `presentation: ${p.sprite} plays once, so it cannot fly as a projectile`,
            key,
          );
      }
      for (const p of r.prerequisites) {
        if (!ids.has(p.skill)) ctx.error(`prerequisite skill ${p.skill} does not exist`, key);
        if (p.skill === r.id) ctx.error('a skill cannot require itself', key);
      }
      if (r.levels.length > r.max_level) {
        ctx.error(`the level table has more rows than the skill has levels`, key);
      }
      if (r.master_level !== null && r.master_level > r.max_level) {
        ctx.error(
          `master_level (the starting cap, ${r.master_level}) is above max_level (${r.max_level})`,
          key,
        );
      }
      if (r.category === 'toggle' && !r.toggle.status)
        ctx.error('a toggle needs toggle.status', key);
      if ((r.category === 'active' || r.category === 'buff') && r.casting.active_ms.length === 0) {
        ctx.error('casting.active_ms needs at least one active frame', key);
      }
      for (let level = 1; level <= Math.max(1, r.levels.length); level++) {
        const v = castValues(r, level);
        const problem =
          v.charges > 1 && v.rechargeMs <= 0
            ? 'charges need recharge_ms'
            : FRIENDLY.has(r.targeting.filter) && v.damagePercent > 0
              ? `${r.targeting.filter} skills deal no damage (friendly fire is off): set damage.percent to 0`
              : r.targeting.shape === 'box' &&
                  (v.box.left >= v.box.right || v.box.top >= v.box.bottom)
                ? 'the box needs left below right and top below bottom'
                : undefined;
        if (problem) {
          ctx.error(`level ${level}: ${problem}`, key);
          break;
        }
      }
      const valued = [
        ...r.damage.bonuses.map((b) => [`damage bonus ${b.stat}`, b.value] as const),
        ...r.passive.modifiers.map((m) => [`passive ${m.stat}`, m.value] as const),
      ];
      for (const [what, value] of valued) {
        for (let level = 1; level <= Math.max(1, r.levels.length); level++) {
          const row = levelValues(r, level);
          const missing = columnsOf(value).find((c) => row[c] === undefined);
          if (missing) {
            ctx.error(
              `${what}, level ${level}: @${missing} is not a column of the level table`,
              key,
            );
            break;
          }
        }
      }
      for (const problem of kindProblems(r, ids)) ctx.error(problem, key);
    }
  },
});

/**
 * What is wrong with a skill's kinds (B5.4c): combinations that cannot work. Effects and
 * conditions are checked against the registries at publish (index.ts).
 */
function kindProblems(r: SkillDef, ids: ReadonlySet<number>): string[] {
  const out: string[] = [];
  const cast = r.category !== 'passive';
  const t = r.trigger;
  // A kind's numbers may be level columns (`jumps`, `charge_ms`, `pulse_ms`): a skill has the
  // kind when any level has it, as the cast reads them.
  const levels = Array.from({ length: Math.max(1, r.levels.length) }, (_, i) =>
    castValues(r, i + 1),
  );
  const chained = levels.some((v) => v.jumps > 0);
  const charged = levels.some((v) => v.chargeMs > 0);
  const channelled = levels.some((v) => v.pulseMs > 0);
  if (t.on !== 'none') {
    if (t.effects.length === 0 && t.skill === 0) {
      out.push('a trigger needs effects or a skill to cast');
    }
    if (t.skill !== 0 && !ids.has(t.skill)) out.push(`trigger skill ${t.skill} does not exist`);
    if (t.skill === r.id) out.push('a trigger cannot cast its own skill');
  }
  if (!cast) {
    const kinds = [
      r.movement.kind !== 'none' && 'movement',
      chained && 'chain',
      charged && 'charge',
      channelled && 'channel',
      transforms(r) && 'transform',
    ].filter(Boolean);
    if (kinds.length > 0) out.push(`a passive is never cast: it cannot have ${kinds.join(', ')}`);
  }
  if (r.category === 'toggle' && (charged || channelled)) {
    out.push('a toggle cannot be charged or channelled');
  }
  if (charged && channelled) {
    out.push('a skill is charged or channelled, not both');
  }
  if (channelled && r.casting.active_ms.length > 1) {
    out.push('a channel hits every pulse_ms: give it one active frame');
  }
  if (chained && r.spawn.kind !== 'instant') out.push('a chain needs an instant hit');
  if (chained && r.targeting.filter !== 'enemy') out.push('a chain jumps to enemies only');
  if (r.movement.kind !== 'none' && !r.casting.move_allowed) {
    out.push('a dash or teleport moves the caster: casting.move_allowed must be on');
  }
  if (
    r.movement.kind === 'dash' &&
    r.targeting.filter !== 'self' &&
    r.targeting.shape !== 'rectangle' &&
    r.targeting.shape !== 'line'
  ) {
    out.push('a dash hits along its path: targeting.shape must be rectangle or line');
  }
  if (r.movement.behind_target && r.movement.kind !== 'teleport') {
    out.push('behind_target is for a teleport');
  }
  if (r.movement.behind_target && r.targeting.filter !== 'enemy') {
    out.push('a teleport behind the target needs an enemy skill');
  }
  for (const swap of r.transform.replaces) {
    if (!ids.has(swap.skill)) out.push(`transform: skill ${swap.skill} does not exist`);
    if (!ids.has(swap.with)) out.push(`transform: skill ${swap.with} does not exist`);
    if (swap.skill === swap.with || swap.with === r.id) {
      out.push(`transform: skill ${swap.skill} cannot be replaced by ${swap.with}`);
    }
  }
  if (r.transform.locked && r.transform.replaces.length === 0) {
    out.push('a locked transformation needs the skills it replaces');
  }
  // Charge stages, chains of forms, bars and the tip ring (B5.11, B5.12).
  const stages = r.charge.stages;
  if (stages.length > 0 && !charged) out.push('charge stages need a charged skill (charge.max_ms)');
  for (const [i, st] of stages.entries()) {
    if (i > 0 && st.ms <= stages[i - 1]!.ms) out.push('charge stages must rise in ms');
    if (levels.some((v) => v.chargeMs > 0 && st.ms > v.chargeMs)) {
      out.push(`charge stage at ${st.ms} ms is past the longest hold`);
    }
    if (st.skill !== 0 && !ids.has(st.skill))
      out.push(`charge stage skill ${st.skill} does not exist`);
    if (st.skill === r.id) out.push('a charge stage cannot cast its own skill');
  }
  if (r.follow.skill !== 0) {
    if (!ids.has(r.follow.skill)) out.push(`follow skill ${r.follow.skill} does not exist`);
    if (r.follow.skill === r.id) out.push('a skill cannot follow itself');
    if (r.category === 'passive' || r.category === 'toggle') {
      out.push('only an active or buff skill has a next form');
    }
  }
  if (r.cost.all && r.cost.resource === 'mp') {
    out.push('cost.all spends a class bar: name it in cost.resource');
  }
  if (r.damage.bar.percent_per_point !== 0 && !r.damage.bar.resource && !r.cost.all) {
    out.push('damage.bar needs the bar to read in damage.bar.resource');
  }
  if (levels.some((v) => v.tipPercent > 0 && v.tipFrom <= 0)) {
    out.push('a tip ring needs a distance above 0 (damage.tip.from)');
  }
  return out;
}

/** Whether the skill is a revive at some level (B5.13). */
export function revives(skill: SkillDef): boolean {
  return skill.revive.hp_percent > 0 || skill.levels.some((l) => (l.revive_percent ?? 0) > 0);
}

export type SkillDef = z.output<typeof skillDefs.schema>;

/** A level's values with fill-down: columns missing from the row come from the rows above. */
export function levelValues(skill: SkillDef, level: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < Math.min(level, skill.levels.length); i++)
    Object.assign(out, skill.levels[i]);
  return out;
}

/** The numbers a cast uses at one level: the level columns over the skill's own fields. */
export interface CastValues {
  windupMs: number;
  recoveryMs: number;
  mp: number;
  mpPercent: number;
  hp: number;
  hpPercent: number;
  /** Ammo a cast spends when the weapon type names one (design 2.16). */
  ammo: number;
  cooldownMs: number;
  charges: number;
  rechargeMs: number;
  range: number;
  width: number;
  box: { left: number; top: number; right: number; bottom: number };
  maxTargets: number;
  falloff: number;
  pierce: number;
  damagePercent: number;
  hits: number;
  ignoreDefense: number;
  durationMs: number;
  /** Skill kinds (B5.4c): a dash's or teleport's pixels. */
  distance: number;
  jumps: number;
  jumpRange: number;
  jumpFalloff: number;
  /** A charged skill's longest hold and its damage percent bonus held all the way. */
  chargeMs: number;
  chargeBonus: number;
  /** A channel's time between pulses and its longest hold. */
  pulseMs: number;
  channelMs: number;
  transformMs: number;
  /** The tip ring's distance and extra damage percent (B5.11). */
  tipFrom: number;
  tipPercent: number;
  /** Damage percent for each point of the bar the damage reads (B5.12). */
  barPercent: number;
  triggerChance: number;
  triggerCooldownMs: number;
  hpBelow: number;
  /** A revive's share of HP (B5.13); 0 for a skill that is no revive. */
  revivePercent: number;
  /** The whole level row, for `@column` effect params. */
  row: Record<string, number>;
}

/**
 * A cast's numbers at a level. It reads only the columns of `CAST_COLUMNS` (columns.ts), which
 * the editor's Levels table offers and the skill window names.
 */
export function castValues(skill: SkillDef, level: number): CastValues {
  const row = levelValues(skill, level);
  const pick = (column: CastColumn, base: number) => row[column] ?? base;
  return {
    windupMs: pick('windup_ms', skill.casting.windup_ms),
    recoveryMs: pick('recovery_ms', skill.casting.recovery_ms),
    mp: pick('mp_cost', skill.cost.mp),
    mpPercent: pick('mp_percent', skill.cost.mp_percent),
    hp: pick('hp_cost', skill.cost.hp),
    hpPercent: pick('hp_percent', skill.cost.hp_percent),
    ammo: pick('ammo_cost', 0),
    cooldownMs: pick('cooldown_ms', skill.timing.cooldown_ms),
    charges: Math.max(1, Math.floor(pick('charges', skill.timing.charges))),
    rechargeMs: pick('recharge_ms', skill.timing.recharge_ms),
    range: pick('range', skill.targeting.range),
    width: pick('width', skill.targeting.width),
    box: {
      left: pick('left', skill.targeting.box.left),
      top: pick('top', skill.targeting.box.top),
      right: pick('right', skill.targeting.box.right),
      bottom: pick('bottom', skill.targeting.box.bottom),
    },
    maxTargets: Math.max(1, Math.floor(pick('max_targets', skill.targeting.max_targets))),
    falloff: pick('falloff', skill.targeting.falloff),
    pierce: pick('pierce', skill.targeting.pierce),
    damagePercent: pick(
      'damage_percent',
      skill.damage.percent ?? (FRIENDLY.has(skill.targeting.filter) ? 0 : 100),
    ),
    hits: Math.max(1, Math.floor(pick('hits', skill.damage.hits))),
    ignoreDefense: pick('ignore_defense', skill.damage.ignore_defense),
    durationMs: pick('duration_ms', skill.spawn.duration_ms),
    distance: Math.min(512, Math.max(0, pick('distance', skill.movement.distance))),
    jumps: Math.max(0, Math.floor(pick('jumps', skill.chain.jumps))),
    jumpRange: pick('jump_range', skill.chain.range),
    jumpFalloff: pick('jump_falloff', skill.chain.falloff),
    chargeMs: Math.max(0, pick('charge_ms', skill.charge.max_ms)),
    chargeBonus: pick('charge_bonus', skill.charge.bonus_percent),
    pulseMs: Math.max(0, pick('pulse_ms', skill.channel.pulse_ms)),
    channelMs: Math.max(0, pick('channel_ms', skill.channel.max_ms)),
    transformMs: Math.max(1, pick('transform_ms', skill.transform.duration_ms)),
    tipFrom: Math.max(0, pick('tip_from', skill.damage.tip.from)),
    tipPercent: Math.max(0, pick('tip_percent', skill.damage.tip.percent)),
    barPercent: pick('bar_percent', skill.damage.bar.percent_per_point),
    triggerChance: pick('trigger_chance', skill.trigger.chance),
    triggerCooldownMs: Math.max(0, pick('trigger_cooldown_ms', skill.trigger.cooldown_ms)),
    hpBelow: pick('hp_below', skill.trigger.hp_below),
    revivePercent: Math.min(100, Math.max(0, pick('revive_percent', skill.revive.hp_percent))),
    row,
  };
}

const COLUMN = /^@([a-z][a-z0-9_]*)$/;

function bindValue(value: unknown, row: Record<string, number>): unknown {
  if (typeof value === 'string') {
    const m = COLUMN.exec(value);
    // A column the level does not have stays as written: the handler refuses it.
    return m && row[m[1]!] !== undefined ? row[m[1]!] : value;
  }
  if (Array.isArray(value)) return value.map((v) => bindValue(v, row));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, bindValue(v, row)]));
  }
  return value;
}

/** Effect entries with each `@column` param replaced by that column's value at the level. */
export function bindEffects(
  entries: readonly { type: string; params: Record<string, unknown> }[],
  row: Record<string, number>,
): EffectEntry[] {
  return entries.map((e) => ({ type: e.type, params: bindValue(e.params, row) }));
}

/**
 * The skill's own stat bonuses at a level, each `@column` value replaced by that column's
 * value. A column the level does not have counts nothing (publish refuses it).
 */
export function bindBonuses(skill: SkillDef, row: Record<string, number>): StatBonus[] {
  return bindStats(skill.damage.bonuses, row);
}

/** A passive's stat modifiers at a level (B5.4c), each `@column` value bound the same way. */
export function passiveModifiers(skill: SkillDef, level: number): StatBonus[] {
  return bindStats(skill.passive.modifiers, levelValues(skill, level));
}

function bindStats(
  list: readonly { stat: string; stage: StatBonus['stage']; value: number | string }[],
  row: Record<string, number>,
): StatBonus[] {
  return list.flatMap(({ stat, stage, value }) => {
    const bound = bindValue(value, row);
    return typeof bound === 'number' ? [{ stat, stage, value: bound }] : [];
  });
}

/** The level columns an entry's params name with `@column`. */
export function columnsOf(value: unknown): string[] {
  if (typeof value === 'string') {
    const m = COLUMN.exec(value);
    return m ? [m[1]!] : [];
  }
  if (Array.isArray(value)) return value.flatMap(columnsOf);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(columnsOf);
  return [];
}

/**
 * Whether a skill needs a target to be cast (its `needs_target`, else the default above).
 * Only a skill aimed at enemies can ask for one, and not a dash (the player points it); a
 * toggle or a transformation only puts a status on its caster, so it needs none by default.
 */
export function needsTarget(skill: {
  targeting: { filter: string; needs_target?: boolean | undefined };
  spawn: { kind: string };
  movement: { kind: string };
  category?: string;
  transform?: { status: string; replaces: readonly unknown[] };
}): boolean {
  if (skill.targeting.filter !== 'enemy' || skill.movement.kind === 'dash') return false;
  const set = skill.targeting.needs_target;
  if (set !== undefined) return set;
  const form =
    skill.transform !== undefined &&
    (skill.transform.status !== '' || skill.transform.replaces.length > 0);
  return (
    skill.spawn.kind !== 'zone' &&
    skill.movement.kind === 'none' &&
    skill.category !== 'toggle' &&
    !form
  );
}

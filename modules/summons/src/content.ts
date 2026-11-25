import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/**
 * Summon kinds (design 9.7): a turret stands where it was put and attacks; a follower walks
 * after its owner and fights; a decoy draws monsters' threat to itself.
 */
export const KINDS = ['turret', 'follower', 'decoy'] as const;
export type SummonKind = (typeof KINDS)[number];

/**
 * Whom a summon attacks (design 9.7 "targeting rules"): the enemy nearest to it, the enemy
 * nearest to its owner (a guard), or the enemy in range with the least HP left.
 */
export const TARGET_RULES = ['nearest', 'near_owner', 'lowest_hp'] as const;

const px = z.number().nonnegative();
const ms = z.number().int().nonnegative();

/** One skill a summon uses on its own (design 9.7 "a skill list used automatically"). */
const poolEntry = z.object({
  skill: ref('skills.skill', z.number().int().positive()),
  /** The skill's level; 0 uses the summoning skill's level (the effect's `skill_level`). */
  level: z.number().int().nonnegative().default(0),
  /** Chance against the other ready entries and the basic attack (`basic_weight`). */
  weight: z.number().positive().default(1),
  /** Used only with the target this near and this far; `max_range` 0: the skill's own range. */
  min_range: px.default(0),
  max_range: px.default(0),
  /** The summon's own wait before this entry is used again, in milliseconds. */
  cooldown_ms: ms.default(0),
});

export type PoolEntry = z.output<typeof poolEntry>;

/**
 * A summon (design 2.10.3, 9.7): its kind, lifespan, HP or invulnerability, the share of
 * its owner's stats it gets, how it picks targets, the skills it uses on its own, how many
 * one owner may have, and what ends it. Live summons are runtime state only.
 */
export const summonDefs = defineContentType({
  id: 'summons.summon',
  table: 'summons_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    description: textKey().default(''),
    /**
     * The look clients draw (B5.9b), written as a monster's: `sheet:<name>` for a whole LPC
     * monster sheet, or paper-doll `layer=part@palette` words. Empty draws a stand-in. The
     * server only checks how it is written.
     */
    sprite: z.string().default(''),
    kind: z.enum(KINDS).default('turret'),
    /** How long it lasts, in milliseconds; 0 until it is cleaned up. */
    lifespan_ms: ms.default(30_000),
    /** Maximum HP, unless `hp_percent` is set. combat keeps the HP itself. */
    hp: z.number().positive().default(100),
    /** Above 0: its maximum HP is this percent of its owner's at the moment it appears. */
    hp_percent: z.number().min(0).max(1000).default(0),
    /** Nothing hurts or pushes it; it ends with its lifespan or its owner. */
    invulnerable: z.boolean().default(false),
    /** Size for hits and walking, in pixels. */
    radius: z.number().positive().default(12),
    /** A follower's walking speed in pixels per second. */
    speed: px.default(120),
    /** The weapon type of its basic attack; empty: its owner's. */
    weapon: ref('combat.weapon-type', z.string()).default(''),
    /** The percent of its owner's stats it gets, at the moment it appears. */
    inherit_percent: z.number().min(0).max(1000).default(100),
    /**
     * The stats it inherits by `characters.stat-def` key; empty: every stat a player owner
     * has, or every stat the game defines for a monster owner.
     */
    inherit_stats: z.array(ref('characters.stat-def', z.string().min(1))).default([]),
    /** Stat values added on top of what it inherits. */
    stats: z
      .array(z.object({ stat: ref('characters.stat-def', z.string().min(1)), value: z.number() }))
      .default([]),
    target: z.enum(TARGET_RULES).default('nearest'),
    /**
     * How far from it (or from its owner, for `near_owner`) it looks for enemies. A turret
     * or decoy takes only one it can hit from where it stands.
     */
    range: px.default(160),
    /** A follower walks back to its owner when farther than this. */
    follow_distance: px.default(48),
    /** A follower farther than this from its owner is put next to it. */
    leash: px.default(320),
    /**
     * Monsters within this many pixels put it first on their threat table every `taunt_ms`
     * (a decoy, design 9.4 "taunt or add threat"); 0 for none.
     */
    taunt_radius: px.default(0),
    taunt_ms: ms.default(1000),
    /** Threat it takes above whoever was first on the table. */
    taunt_extra: z.number().nonnegative().default(100),
    /** The basic attack's chance against the ready skill entries; 0 for skills only. */
    basic_weight: z.number().min(0).default(1),
    skills: z.array(poolEntry).default([]),
    /** At most this many of this summon per owner; one more replaces the oldest. */
    cap: z.number().int().positive().default(1),
    /** What ends it besides its lifespan and its death (design 9.7 "as configured"). */
    cleanup_logout: z.boolean().default(true),
    cleanup_map_change: z.boolean().default(true),
    cleanup_owner_death: z.boolean().default(true),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      if (r.kind === 'decoy' && r.taunt_radius <= 0) {
        ctx.error('a decoy needs a taunt_radius to draw monsters', key);
      }
      // A follower nothing hurts that never attacks is a companion (a pet, B7.9).
      const companion = r.kind === 'follower' && r.invulnerable;
      if (r.kind !== 'decoy' && !companion && r.basic_weight <= 0 && r.skills.length === 0) {
        ctx.warning('no basic attack and no skills: it never attacks', key);
      }
      if (r.lifespan_ms === 0 && (!r.cleanup_logout || !r.cleanup_map_change)) {
        ctx.error(
          'with no lifespan it must end on logout and on a map change, or it never ends',
          key,
        );
      }
      const seen = new Set<string>();
      for (const s of r.stats) {
        if (seen.has(s.stat)) ctx.error(`stats: ${s.stat} is listed twice`, key);
        seen.add(s.stat);
      }
      for (const e of r.skills) {
        if (e.max_range > 0 && e.min_range > e.max_range) {
          ctx.error(`skill ${e.skill}: min_range is above max_range`, key);
        }
      }
    }
  },
});

export type SummonDef = z.output<typeof summonDefs.schema>;

import { conditionNodeSchema, defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/**
 * Jobs (design 6): a tree of tiers. Characters start at job 0, the base class; each job
 * names the job it branches from, and a character advances one tier at a time at the
 * job's level, automatically or after a quest or trial (its requirement).
 */
export const jobs = defineContentType({
  id: 'classes.job',
  table: 'classes_jobs',
  key: 'id',
  schemaVersion: 3,
  migrations: {
    // Version 1 jobs ask for no stats.
    1: (row) => ({ ...row, stat_minimums: row.stat_minimums ?? {} }),
    // Version 2 jobs give nothing on advancing.
    2: (row) => ({ ...row, advance_stats: row.advance_stats ?? [] }),
  },
  schema: z.object({
    id: z.number().int().nonnegative(),
    /** String keys of the job's name and description. */
    name: textKey().default(''),
    description: textKey().default(''),
    tier: z.number().int().nonnegative(),
    /** The job it branches from; null for a base class. */
    parent: ref('classes.job', z.number().int().nonnegative()).nullable().default(null),
    /** Level to advance into this job; 0 uses the tier's default level (settings). */
    advance_level: z.number().int().nonnegative().default(0),
    advance_mode: z.enum(['auto', 'quest', 'trial']).default('auto'),
    /** For quest and trial: the condition that says it is done, such as a completed quest. */
    requirement: conditionNodeSchema.nullable().default(null),
    /**
     * Base stats a character needs to take the job, by stat key (B3.3b, owner: pick the
     * class at 10 from its teacher if you meet its stat minimum), such as { str: 35 }. Gear
     * and buffs do not count. Checked when the job is taken, never again: the choice is
     * permanent (owner, job-change-later), so a later AP reset does not undo it.
     */
    stat_minimums: z.record(z.string(), z.number()).prefault({}),
    primary_stat: ref('characters.stat-def', z.string()).default(''),
    secondary_stat: ref('characters.stat-def', z.string()).default(''),
    /**
     * Weapon types the job can use (items checks them at equip). Empty: those of the job it
     * branches from; with none listed up the tree, any weapon.
     */
    weapons: z.array(ref('combat.weapon-type', z.string())).default([]),
    /** AP granted each level while in this job. */
    ap_per_level: z.number().int().nonnegative().default(5),
    /** Skill points per level in this tier, and on the advancement itself (skills reads them). */
    sp_per_level: z.number().int().nonnegative().default(3),
    sp_on_advance: z.number().int().nonnegative().default(1),
    /**
     * Stats added to the character's base once, when it takes this job (the Project's
     * hp-mp-and-advancement.md: each advancement adds HP and MP once).
     */
    advance_stats: z
      .array(z.object({ stat: z.string().min(1), amount: z.number().int() }))
      .max(10)
      .default([]),
  }),
  validate(rows, ctx) {
    const byId = new Map(rows.map((r) => [r.id, r]));
    if (rows.length > 0 && !byId.has(0)) {
      ctx.error('job 0 is missing: new characters start as job 0, the base class');
    }
    for (const r of rows) {
      const key = String(r.id);
      if (r.parent === null) {
        if (r.tier !== 0) ctx.error('a job with no parent is a base class, tier 0', key);
        continue;
      }
      const parent = byId.get(r.parent);
      if (!parent) ctx.error(`unknown parent job ${r.parent}`, key);
      else if (r.tier !== parent.tier + 1) ctx.error(`tier must be ${parent.tier + 1}`, key);
      if (r.advance_mode !== 'auto' && r.requirement === null) {
        ctx.error(`a ${r.advance_mode} advancement needs a requirement`, key);
      }
    }
  },
});

const statRange = {
  key: z.string().min(1),
  job: ref('classes.job', z.number().int().nonnegative()),
  stat: ref('characters.stat-def', z.string().min(1)),
  min: z.number(),
  max: z.number(),
};

/** Level-up growth (design 5.1): per job and stat, the range rolled each level. */
export const growth = defineContentType({
  id: 'classes.growth',
  table: 'classes_growth',
  key: 'key',
  schemaVersion: 1,
  schema: z.object(statRange),
  validate(rows, ctx) {
    for (const r of rows) if (r.min > r.max) ctx.error('min is greater than max', r.key);
  },
});

/**
 * What one AP adds to a stat for a job (design 5.1), such as HP per point into hp_base.
 * A job without a row uses its parent's, then the stat's own AP gain.
 */
export const apGains = defineContentType({
  id: 'classes.ap-gain',
  table: 'classes_ap_gains',
  key: 'key',
  schemaVersion: 1,
  schema: z.object(statRange),
  validate(rows, ctx) {
    for (const r of rows) if (r.min > r.max) ctx.error('min is greater than max', r.key);
  },
});

/** The EXP table (design 7): EXP from each level to the next. Levels it lacks use the formula. */
export const expTable = defineContentType({
  id: 'classes.exp',
  table: 'classes_exp',
  key: 'level',
  schemaVersion: 1,
  schema: z.object({
    level: z.number().int().positive(),
    exp: z.number().positive(),
  }),
});

export type Job = z.output<typeof jobs.schema>;
export type GrowthRow = z.output<typeof growth.schema>;
export type ApGainRow = z.output<typeof apGains.schema>;

import { statDefs } from '@mmorpg/module-characters';
import { growth, jobs } from '@mmorpg/module-classes';
import { skillDefs } from '@mmorpg/module-skills';
import { statusDefs } from '@mmorpg/module-status-effects';
import { BASE_JOB_SPECS } from '../jobs/index.js';
import { JOBS } from '../ids.js';
import { rows, type Part, type Row, type Writer } from '../write.js';

/**
 * J1, the five base jobs at 10 (docs/game/jobs.md sections 2.1, 3.1, 4.1, 5.1 and 6.1):
 * Whetborn (Blade), Tollbearer (Heavy), Longhand (Reach), Tracer (Ranged) and Sparkbound
 * (Arcane). Each is a class row from the Beginner with growth, its weapons and its skills;
 * the numbers are in `src/jobs/`. A base takes 3 skill points a level, 60 over levels 10 to
 * 29, which maxes five or six skills and leaves at least four short.
 */

/** Stats the base jobs' statuses and passives use, which the foundations do not define. */
export const KIT_STATS: Row[] = rows(statDefs, [
  {
    key: 'move_speed',
    label: 'opening.stat.move_speed',
    description: 'opening.stat.move_speed.about',
    kind: 'base',
    default_value: 150,
    display_group: 'gear',
  },
  {
    key: 'damage_reduction',
    label: 'opening.stat.damage_reduction',
    description: 'opening.stat.damage_reduction.about',
    kind: 'base',
    max: 80,
    display_group: 'gear',
  },
  {
    key: 'attack_range',
    label: 'opening.stat.attack_range',
    description: 'opening.stat.attack_range.about',
    kind: 'base',
    display_group: 'gear',
  },
]);

/**
 * HP and MP a base gains each level above the Beginner's 12 and 9 (plans/hp-mp-and-advancement.md:
 * Tollbearer and Longhand 21/9, Whetborn 19/10, Tracer 16/13, Sparkbound 12/16).
 */
/** HP and MP each base adds once on advancing (hp-mp-and-advancement.md, "HP / adv."). */
export const ADVANCE_BONUS: Record<string, [number, number]> = {
  tollbearer: [260, 110],
  longhand: [260, 110],
  whetborn: [220, 150],
  tracer: [190, 190],
  sparkbound: [110, 260],
};

export const CLASS_GROWTH: Record<string, [number, number]> = {
  tollbearer: [9, 0],
  longhand: [9, 0],
  whetborn: [7, 1],
  tracer: [4, 4],
  sparkbound: [0, 7],
};

/**
 * Every level a base grows its main stat 1 to 2, its second stat and Vigor 0 to 1, and its
 * class's HP and MP.
 */
export const GROWTH: Row[] = rows(
  growth,
  BASE_JOB_SPECS.flatMap((j) => {
    const stats = [...new Set([j.primary, j.secondary, 'vigor'])];
    const [hp, mp] = CLASS_GROWTH[j.key] ?? [0, 0];
    return [
      ...stats.map((stat, i) => ({
        key: `${j.key}.${stat}`,
        job: j.id,
        stat,
        min: i === 0 ? 1 : 0,
        max: i === 0 ? 2 : 1,
      })),
      ...(hp
        ? [{ key: `${j.key}.hp_growth`, job: j.id, stat: 'hp_growth', min: hp, max: hp }]
        : []),
      ...(mp
        ? [{ key: `${j.key}.mp_growth`, job: j.id, stat: 'mp_growth', min: mp, max: mp }]
        : []),
    ];
  }),
);

/**
 * The five bases branch from the Beginner at level 10. Nothing advances on its own (five
 * ways on): the class pick calls `classes.advance`, and `classes.set-job` decrees one.
 */
export const BASE_JOB_ROWS: Row[] = rows(
  jobs,
  BASE_JOB_SPECS.map((j) => ({
    id: j.id,
    name: `opening.job.${j.key}`,
    description: `opening.job.${j.key}.about`,
    tier: 1,
    parent: JOBS.beginner,
    advance_level: 10,
    advance_mode: 'auto',
    stat_minimums: j.minimums,
    primary_stat: j.primary,
    secondary_stat: j.secondary,
    weapons: [...j.weapons],
    ap_per_level: 5,
    sp_per_level: 3,
    sp_on_advance: 3,
    // The one-time HP and MP of the advancement (hp-mp-and-advancement.md).
    advance_stats: [
      { stat: 'hp_growth', amount: ADVANCE_BONUS[j.key]![0] },
      { stat: 'mp_growth', amount: ADVANCE_BONUS[j.key]![1] },
    ],
  })),
);

export const BASE_STATUSES: Row[] = rows(
  statusDefs,
  BASE_JOB_SPECS.flatMap((j) => j.statuses.map((s) => s.row)) as Record<string, unknown>[],
);

export const BASE_SKILLS_ROWS: Row[] = rows(
  skillDefs,
  BASE_JOB_SPECS.flatMap((j) => j.skills.map((s) => s.row)) as Record<string, unknown>[],
);

export const jobsBase: Part = {
  id: 'jobs-base',
  async write(w: Writer) {
    await w.saveAll([
      ...KIT_STATS,
      ...GROWTH,
      ...BASE_JOB_ROWS,
      ...BASE_STATUSES,
      ...BASE_SKILLS_ROWS,
    ]);
  },
};

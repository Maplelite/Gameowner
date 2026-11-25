import { EXP_TABLE } from '../exp.js';
import { BASE_JOBS, BASE_MINIMUMS, CL, ITEMS, JOBS, MAPS, NPCS, type Base } from '../ids.js';

/**
 * The class-pick quests (CL, opening.md B6): one for each base job. The teacher offers it with
 * a confirmation (the pick is permanent), it sends the player through the door to the trial,
 * and the trial's win sets the job (`classes.set-job`) and counts the quest's one step, which
 * completes it and pays the reward: EXP 20 percent of the level, 1,000 gold, and the arrows
 * of the Tracer. There is no hand-in: the quest completes by itself in the trial.
 */

export interface PickSpec {
  /** The quest, the job and the trial map. */
  quest: number;
  job: number;
  key: keyof typeof BASE_JOBS;
  map: number;
  teacher: number;
  /** The old family's name in the design, for the quest's name. */
  title: string;
  /** What the teacher says, the stat shown in "come back when", and the base's minimums. */
  line: string;
  base: Base;
  /** The trial's dungeon time limit (seconds). */
  seconds: number;
}

export const PICKS: readonly PickSpec[] = [
  {
    quest: CL.tollbearer,
    job: BASE_JOBS.tollbearer,
    key: 'tollbearer',
    map: MAPS.trialTollbearer,
    teacher: NPCS.corwin,
    title: 'The Pier Gate',
    line: "A Tollbearer holds. Hold my gate for three waves, and I'll teach you the rest.",
    base: 'heavy',
    seconds: 180,
  },
  {
    quest: CL.sparkbound,
    job: BASE_JOBS.sparkbound,
    key: 'sparkbound',
    map: MAPS.trialSparkbound,
    teacher: NPCS.ione,
    title: 'The Star Lamps',
    line: 'Five lamps, five stars. Keep them lit and the sky is yours.',
    base: 'arcane',
    seconds: 150,
  },
  {
    quest: CL.tracer,
    job: BASE_JOBS.tracer,
    key: 'tracer',
    map: MAPS.trialTracer,
    teacher: NPCS.rusk,
    title: 'The Fish Racks',
    line: 'Gulls are thieves with wings. Keep them off my fish.',
    base: 'ranged',
    seconds: 150,
  },
  {
    quest: CL.whetborn,
    job: BASE_JOBS.whetborn,
    key: 'whetborn',
    map: MAPS.trialWhetborn,
    teacher: NPCS.mags,
    title: 'The Rat Cellar',
    line: "The rats took my bell, pet. Fetch it before the candle's gone.",
    base: 'blade',
    seconds: 180,
  },
  {
    quest: CL.longhand,
    job: BASE_JOBS.longhand,
    key: 'longhand',
    map: MAPS.trialLonghand,
    teacher: NPCS.aldo,
    title: 'The Shrine Flame',
    line: 'Keep the flame lit and the slimes off it. A long arm helps.',
    base: 'reach',
    seconds: 150,
  },
];

export const pickOfMap = (map: number): PickSpec | undefined => PICKS.find((p) => p.map === map);

/** The main stat and its minimum: the first of the base's two, the one the design names. */
export function mainMinimum(base: Base): { stat: string; min: number } {
  const [stat, min] = Object.entries(BASE_MINIMUMS[base])[0]!;
  return { stat, min };
}

export const questKey = (p: PickSpec) => `opening.quest.cl.${p.key}`;

/** The quest rows (`quests.quest`). With no classes the job condition is left out. */
export function pickQuestRows(hasClasses: boolean): Record<string, unknown>[] {
  return PICKS.map((p) => {
    return {
      id: p.quest,
      name: `${questKey(p)}.name`,
      summary: `${questKey(p)}.summary`,
      level: 10,
      heading: 'main',
      giver: null,
      turn_in: null,
      prerequisites: {
        min_level: 10,
        ...(hasClasses && {
          when: {
            all: [
              { condition: 'classes.job', params: { jobs: [JOBS.beginner], descendants: false } },
              { condition: 'opening.job-ready', params: { job: p.job } },
            ],
          },
        }),
      },
      steps: [
        {
          text: `${questKey(p)}.s1`,
          objectives: [
            {
              kind: 'event',
              key: 'trial-passed',
              // The trial is in either capital: no single place for the arrow.
              point: null,
            },
          ],
        },
      ],
      rewards: {
        exp: Math.round(EXP_TABLE[9]! * 0.2),
        gold: 1000,
        items: p.key === 'tracer' ? [{ item: ITEMS.woodenArrow, quantity: 1000 }] : [],
      },
      repeat: 'once',
      abandonable: true,
    };
  });
}

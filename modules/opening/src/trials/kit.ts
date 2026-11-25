import { BASE_JOBS, JOBS, MAPS, SOLMARA_TRIAL, TRIAL_SKILLS as T } from '../ids.js';

/**
 * The trial kits (opening.md B6, gap 3): two skills for each base job, lent on the trial's map
 * and taken back when the player leaves it. They are `book` and `lend_only` skills under the base
 * job's tab that nobody can learn or buy, so the lend is the only way to hold them; they cost nothing
 * and their numbers suit the trials' foes (level 3 to 9) for a level 10 character. The real
 * skills of the job come with the job (J1).
 */

const HIT = { sprite: 'hit', anchor: 'hit' } as const;
const BOLT = { sprite: 'bolt', anchor: 'projectile' } as const;

interface KitSkill {
  id: number;
  key: string;
  name: string;
  about: string;
  row: Record<string, unknown>;
}

const kitSkill = (k: Omit<KitSkill, 'row'>, row: Record<string, unknown>): KitSkill => ({
  ...k,
  row: {
    id: k.id,
    name: `opening.skill.${k.key}`,
    description: `opening.skill.${k.key}.about`,
    job: JOBS.beginner,
    category: 'active',
    max_level: 1,
    sp_per_level: 0,
    required_level: 1,
    book: true,
    lend_only: true,
    master_level: 0,
    tags: ['trial'],
    levels: [{}],
    ...row,
  },
});

/** A trial map, the base job it hands out, and the two skills it lends, in key order. */
export interface TrialKit {
  job: number;
  /** The base job's key (`opening.job.<key>`). */
  key: string;
  map: number;
  skills: KitSkill[];
}

const KITS: readonly TrialKit[] = [
  {
    job: BASE_JOBS.tollbearer,
    key: 'tollbearer',
    map: MAPS.trialTollbearer,
    skills: [
      kitSkill(
        {
          id: T.tollbearer.arc,
          key: 'trial_hold_arc',
          name: 'Holding Arc',
          about: 'A wide swing that makes the foes turn on you.',
        },
        {
          casting: { windup_ms: 150, recovery_ms: 350, animation: 'slash' },
          timing: { cooldown_ms: 600 },
          targeting: { shape: 'arc', range: 80, width: 140, max_targets: 4 },
          damage: { percent: 90 },
          effects: [{ type: 'combat.taunt', params: { extra: 5 } }],
          presentation: { sprites: [HIT] },
        },
      ),
      kitSkill(
        {
          id: T.tollbearer.dash,
          key: 'trial_gate_dash',
          name: 'Gate Dash',
          about: 'Rush ahead and shove the foes in your way.',
        },
        {
          casting: { windup_ms: 60, recovery_ms: 250, animation: 'slash' },
          timing: { cooldown_ms: 3000 },
          targeting: { shape: 'rectangle', range: 150, width: 50, max_targets: 4 },
          movement: { kind: 'dash', distance: 130 },
          damage: { percent: 120 },
          presentation: { sprites: [HIT] },
        },
      ),
    ],
  },
  {
    job: BASE_JOBS.whetborn,
    key: 'whetborn',
    map: MAPS.trialWhetborn,
    skills: [
      kitSkill(
        {
          id: T.whetborn.stabs,
          key: 'trial_quick_stabs',
          name: 'Quick Stabs',
          about: 'Two fast stabs at what is in front of you.',
        },
        {
          casting: { windup_ms: 80, active_ms: [0, 120], recovery_ms: 250, animation: 'thrust' },
          timing: { cooldown_ms: 350 },
          targeting: { shape: 'arc', range: 64, width: 90, max_targets: 2 },
          damage: { percent: 80 },
          presentation: { sprites: [HIT] },
        },
      ),
      kitSkill(
        {
          id: T.whetborn.step,
          key: 'trial_shadow_step',
          name: 'Shadow Step',
          about: 'Slip away in the dark. Rats lose you for a moment.',
        },
        {
          casting: { windup_ms: 0, recovery_ms: 150, animation: 'slash' },
          timing: { cooldown_ms: 4000 },
          targeting: { filter: 'self' },
          movement: { kind: 'dash', distance: 110 },
          damage: { percent: 0 },
          effects: [{ type: 'combat.blink', params: { duration_ms: 1500 } }],
        },
      ),
    ],
  },
  {
    job: BASE_JOBS.sparkbound,
    key: 'sparkbound',
    map: MAPS.trialSparkbound,
    skills: [
      kitSkill(
        {
          id: T.sparkbound.bolt,
          key: 'trial_spark_bolt',
          name: 'Spark Bolt',
          about: 'A bolt of light that finds the bats.',
        },
        {
          casting: { windup_ms: 150, recovery_ms: 300, animation: 'spellcast' },
          timing: { cooldown_ms: 450 },
          targeting: { shape: 'line', range: 300, width: 14, max_targets: 1 },
          spawn: { kind: 'projectile', speed: 520, radius: 6 },
          damage: { percent: 110, kind: 'magic' },
          presentation: { sprites: [BOLT, HIT] },
        },
      ),
      kitSkill(
        {
          id: T.sparkbound.blink,
          key: 'trial_blink',
          name: 'Blink',
          about: 'Jump a short way, from lamp to lamp.',
        },
        {
          casting: { windup_ms: 0, recovery_ms: 150, animation: 'spellcast' },
          timing: { cooldown_ms: 2500 },
          targeting: { filter: 'self' },
          movement: { kind: 'dash', distance: 220 },
          damage: { percent: 0 },
        },
      ),
    ],
  },
  {
    job: BASE_JOBS.tracer,
    key: 'tracer',
    map: MAPS.trialTracer,
    skills: [
      kitSkill(
        {
          id: T.tracer.shot,
          key: 'trial_shot',
          name: 'Trial Shot',
          about: 'A quick shot at the gulls. The arrows are free here.',
        },
        {
          casting: { windup_ms: 100, recovery_ms: 300, animation: 'shoot' },
          timing: { cooldown_ms: 400 },
          targeting: { shape: 'line', range: 320, width: 14, max_targets: 1 },
          spawn: { kind: 'projectile', speed: 600, radius: 6 },
          damage: { percent: 110, kind: 'physical' },
          presentation: { sprites: [BOLT, HIT] },
        },
      ),
      kitSkill(
        {
          id: T.tracer.tumble,
          key: 'trial_tumble',
          name: 'Tumble',
          about: 'Roll away from a dive.',
        },
        {
          casting: { windup_ms: 0, recovery_ms: 150, animation: 'slash' },
          timing: { cooldown_ms: 2500 },
          targeting: { filter: 'self' },
          movement: { kind: 'dash', distance: 140 },
          damage: { percent: 0 },
          effects: [{ type: 'combat.blink', params: { duration_ms: 800 } }],
        },
      ),
    ],
  },
  {
    job: BASE_JOBS.longhand,
    key: 'longhand',
    map: MAPS.trialLonghand,
    skills: [
      kitSkill(
        {
          id: T.longhand.thrust,
          key: 'trial_long_thrust',
          name: 'Long Thrust',
          about: 'A thrust from a safe distance.',
        },
        {
          casting: { windup_ms: 120, recovery_ms: 350, animation: 'thrust' },
          timing: { cooldown_ms: 500 },
          targeting: { shape: 'rectangle', range: 130, width: 30, max_targets: 3 },
          damage: { percent: 100 },
          presentation: { sprites: [HIT] },
        },
      ),
      kitSkill(
        {
          id: T.longhand.keepOff,
          key: 'trial_keep_off',
          name: 'Keep Off',
          about: 'Push every slime round you back.',
        },
        {
          casting: { windup_ms: 100, recovery_ms: 300, animation: 'slash' },
          timing: { cooldown_ms: 3000 },
          targeting: { shape: 'circle', range: 90, max_targets: 6 },
          damage: { percent: 60 },
          effects: [{ type: 'combat.knockback', params: { distance: 90 } }],
          presentation: { sprites: [{ sprite: 'explosion', anchor: 'ground' }, HIT] },
        },
      ),
    ],
  },
];

/**
 * Each kit skill sits under the tab of the base job the trial is for (B5.4e): the skill
 * window shows it there only while it is lent.
 */
export const TRIAL_KITS: readonly TrialKit[] = KITS.map((k) => ({
  ...k,
  skills: k.skills.map((s) => ({ ...s, row: { ...s.row, job: k.job } })),
}));

/** The kit that a trial map lends, by map. */
export const kitOfMap = (map: number): TrialKit | undefined =>
  TRIAL_KITS.find((k) => k.map === map || k.map + SOLMARA_TRIAL.map === map);

/** Both sides' trial maps. */
export const TRIAL_MAP_IDS: readonly number[] = TRIAL_KITS.flatMap((k) => [
  k.map,
  k.map + SOLMARA_TRIAL.map,
]);

/** Game text of the kit skills. */
export function kitStrings(): Record<string, string> {
  const s: Record<string, string> = {};
  for (const k of TRIAL_KITS)
    for (const sk of k.skills) {
      s[`opening.skill.${sk.key}`] = sk.name;
      s[`opening.skill.${sk.key}.about`] = `Trial kit. ${sk.about}`;
    }
  return s;
}

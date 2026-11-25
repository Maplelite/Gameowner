import { BASE_JOBS, BASE_MINIMUMS, BASE_SKILLS as S, BASES } from '../ids.js';
import { apply, HIT, skill, status, type JobSpec } from './kit.js';

/**
 * Tracer, the Ranged base (docs/game/jobs.md 5.1): bows, crossbows and slingshots. Shots build
 * the Line and Mark what they hit. No bar: Line is a stack on the buff row. Stand-ins: Line
 * gives attack and accuracy while it lasts (skills do not spend it); a Mark burns for a few
 * damage a second instead of adding a percent to your damage, because the engine cannot read
 * a stack on the target; Spread fires a fixed fan instead of one more shot a Mark; Snare Shot
 * roots for a moment instead of slowing (monsters cannot be slowed); Stake Post is a ground
 * zone that hits for 8 s, not a turret; Steady Aim gives accuracy and attack, not Line while
 * standing still.
 */
const J = BASE_JOBS.tracer;
const K = 'tracer';
const shooters = [...BASES.ranged];
const shoot = { animation: 'shoot', weapon_animations: { crossbow: 'thrust' } } as const;
const bolt = [
  { sprite: 'bolt', anchor: 'projectile' },
  { sprite: 'hit', anchor: 'hit' },
] as const;

const line = (stacks: number | string = 1) => apply('line', { stacks });

export const tracer: JobSpec = {
  id: J,
  key: K,
  name: 'Tracer',
  about: 'Never let the fight come close. Mark a target, draw the Line to it, and pay it off.',
  primary: 'finesse',
  secondary: 'might',
  weapons: shooters,
  minimums: BASE_MINIMUMS.ranged,
  statuses: [
    status(
      'line',
      'Line',
      'Each stack: more attack and accuracy. Fades 10 s after your last hit.',
      {
        category: 'buff',
        duration_ms: 10000,
        stacking: 'stack',
        max_stacks: 5,
        modifiers: [
          { stat: 'attack', stage: 'percent', value: 2 },
          { stat: 'accuracy', stage: 'flat', value: 2 },
        ],
        look: { tint: '#8fe0a0' },
      },
    ),
    status('marked', 'Marked', 'Each mark burns for a little every second. Up to 5.', {
      category: 'debuff',
      duration_ms: 8000,
      tick_ms: 1000,
      tick_damage: 4,
      damage_kind: 'physical',
      stacking: 'stack',
      max_stacks: 5,
      look: { tint: '#e07a5f' },
    }),
    status('snared', 'Snared', 'Cannot move.', {
      category: 'crowd_control',
      duration_ms: 1000,
      blocks: ['move'],
      dispel: 'cc',
      look: { tint: '#7a5a2a' },
    }),
  ],
  skills: [
    skill(J, K, {
      id: S.quick_loose,
      key: 'quick_loose',
      name: 'Quick Loose',
      about: 'Your main attack: a fast shot. Every hit builds the Line. Pierces from level 15.',
      max: 20,
      required_level: 10,
      tags: ['main'],
      casting: {
        windup_ms: 100,
        recovery_ms: 450,
        ...shoot,
        weapons: shooters,
        attack_speed_scales: true,
      },
      cost: { mp: 2 },
      targeting: { shape: 'line', range: 280, width: 14, max_targets: 1 },
      spawn: { kind: 'projectile', speed: 600, radius: 6 },
      trigger: { on: 'hit', target: 'self', cooldown_ms: 250, effects: [line()] },
      presentation: { sprites: [...bolt] },
      cols: {
        damage_percent: [100, 230],
        mp_cost: [2, 3],
        ammo_cost: 1,
        pierce: (l) => (l >= 15 ? 1 : 0),
      },
    }),
    skill(J, K, {
      id: S.sidestep,
      key: 'sidestep',
      name: 'Sidestep',
      about: 'A short dash. Nothing lands on you while it lasts. Three charges.',
      max: 15,
      required_level: 10,
      casting: { windup_ms: 40, recovery_ms: 160, ...shoot },
      cost: { mp: 4 },
      timing: { cooldown_ms: 250, charges: 3, recharge_ms: 5000 },
      targeting: { filter: 'self' },
      movement: { kind: 'dash', distance: 120 },
      effects: [{ type: 'combat.blink', params: { duration_ms: '@safe_ms' } }],
      cols: { distance: [120, 180], safe_ms: [350, 650], recharge_ms: [5000, 3000] },
    }),
    skill(J, K, {
      id: S.mark,
      key: 'mark',
      name: 'Mark',
      about: 'Always on: your hits Mark the target. Each Mark burns for a little.',
      max: 10,
      required_level: 10,
      category: 'passive',
      trigger: {
        on: 'hit',
        target: 'other',
        cooldown_ms: 200,
        effects: [apply('marked', { stacks: 1 })],
      },
      cols: { trigger_chance: [55, 100] },
    }),
    skill(J, K, {
      id: S.pull_back,
      key: 'pull_back',
      name: 'Pull Back',
      about: 'Hold to draw, then let go for a heavy shot. Held long enough, it pierces.',
      max: 15,
      required_level: 12,
      prerequisites: [{ skill: S.quick_loose, level: 5 }],
      casting: { windup_ms: 100, recovery_ms: 400, move_allowed: false, ...shoot },
      cost: { mp: 8 },
      timing: { cooldown_ms: 1500 },
      targeting: { shape: 'line', range: 320, width: 16, max_targets: 1 },
      spawn: { kind: 'projectile', speed: 700, radius: 6 },
      charge: { max_ms: 900, bonus_percent: 30, stages: [{ ms: 600, skill: S.pull_back_far }] },
      presentation: { sprites: [...bolt] },
      cols: {
        damage_percent: [200, 380],
        charge_bonus: [30, 60],
        mp_cost: [8, 11],
        ammo_cost: 2,
      },
    }),
    skill(J, K, {
      id: S.pull_back_far,
      key: 'pull_back_far',
      name: 'Full Draw',
      about: 'The shot Pull Back fires when held long: it goes through three enemies.',
      max: 15,
      helper: true,
      required_level: 1,
      casting: { windup_ms: 0, recovery_ms: 400, ...shoot },
      targeting: { shape: 'line', range: 360, width: 16, max_targets: 1, pierce: 3 },
      spawn: { kind: 'projectile', speed: 800, radius: 8 },
      presentation: { sprites: [...bolt], screen_shake: 1 },
      cols: { damage_percent: [300, 520], ammo_cost: 2 },
    }),
    skill(J, K, {
      id: S.spread,
      key: 'spread',
      name: 'Spread',
      about: 'A fan of three shots.',
      max: 15,
      required_level: 14,
      prerequisites: [{ skill: S.quick_loose, level: 5 }],
      casting: { windup_ms: 120, recovery_ms: 400, ...shoot },
      cost: { mp: 9 },
      timing: { cooldown_ms: 4000 },
      targeting: { shape: 'line', range: 260, width: 14, max_targets: 1 },
      spawn: { kind: 'projectile', speed: 560, radius: 6, count: 3, spread: 36 },
      presentation: { sprites: [...bolt] },
      cols: {
        damage_percent: [80, 170],
        mp_cost: [9, 13],
        cooldown_ms: [4000, 2500],
        ammo_cost: 3,
      },
    }),
    skill(J, K, {
      id: S.tracer_eye,
      key: 'tracer_eye',
      name: 'Keen Eye',
      about: 'Always on: crit rate and reach. At level 10 a crit adds 3 Line.',
      max: 10,
      required_level: 10,
      category: 'passive',
      passive: {
        modifiers: [
          { stat: 'crit_rate', stage: 'flat', value: '@crit' },
          { stat: 'attack_range', stage: 'flat', value: '@reach' },
        ],
      },
      trigger: { on: 'critical', target: 'self', cooldown_ms: 500, effects: [line(3)] },
      cols: { crit: [1, 10], reach: [2, 30], trigger_chance: (l) => (l >= 10 ? 100 : 0) },
    }),
    skill(J, K, {
      id: S.snare_shot,
      key: 'snare_shot',
      name: 'Snare Shot',
      about: 'A shot that roots the target for a moment.',
      max: 15,
      required_level: 12,
      casting: { windup_ms: 100, recovery_ms: 350, ...shoot },
      cost: { mp: 7 },
      timing: { cooldown_ms: 6000 },
      targeting: { shape: 'line', range: 300, width: 14, max_targets: 1 },
      spawn: { kind: 'projectile', speed: 600, radius: 6 },
      effects: [apply('snared', { duration_ms: '@snare_ms' })],
      presentation: { sprites: [...bolt] },
      cols: {
        damage_percent: [90, 190],
        snare_ms: [800, 1600],
        cooldown_ms: [6000, 4000],
        ammo_cost: 1,
      },
    }),
    skill(J, K, {
      id: S.stake_post,
      key: 'stake_post',
      name: 'Stake Post',
      about: 'Plant a stake ahead of you. It hits every enemy near it once a second for 8 seconds.',
      max: 15,
      required_level: 16,
      casting: { windup_ms: 120, recovery_ms: 300, ...shoot },
      cost: { mp: 12 },
      timing: { cooldown_ms: 500, charges: 2, recharge_ms: 14000 },
      targeting: { shape: 'circle', range: 110, width: 360, max_targets: 4 },
      spawn: { kind: 'zone', offset: 90, delay_ms: 200, duration_ms: 8000, tick_ms: 1000 },
      presentation: { sprites: [{ sprite: 'explosion', anchor: 'ground' }, HIT] },
      cols: { damage_percent: [70, 150], mp_cost: [12, 16], recharge_ms: [14000, 9000] },
    }),
    skill(J, K, {
      id: S.steady_aim,
      key: 'steady_aim',
      name: 'Steady Aim',
      about: 'Always on: better accuracy and attack.',
      max: 10,
      required_level: 18,
      category: 'passive',
      passive: {
        modifiers: [
          { stat: 'accuracy', stage: 'flat', value: '@acc' },
          { stat: 'attack', stage: 'percent', value: '@atk' },
        ],
      },
      cols: { acc: [2, 30], atk: [1, 10] },
    }),
  ],
};

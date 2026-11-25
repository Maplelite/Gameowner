import { BASE_JOBS, BASE_MINIMUMS, BASE_SKILLS as S, BASES } from '../ids.js';
import { apply, HIT, knockback, skill, status, type JobSpec } from './kit.js';

/**
 * Longhand, the Reach base (docs/game/jobs.md 4.1): spears, tridents, halberds and scythes.
 * The tip of every attack hits harder (the tip ring: `damage.tip`). No bar: Measure is a stack
 * on the buff row. Stand-ins: Measure gives attack and crit while it lasts (no "free skill at
 * 100", and tip hits do not give more than close ones); Skip Step is a jab that shoves the
 * target away, because a skill cannot hop backwards; Gauge Eye raises basic attack reach and
 * crit rate (a status cannot widen a skill's tip ring); Shaft Block cuts damage and raises
 * block for a moment (projectiles are not stopped).
 */
const J = BASE_JOBS.longhand;
const K = 'longhand';
const shafts = [...BASES.reach];
const thrust = { animation: 'thrust', weapon_animations: { scythe: 'slash' } } as const;
// Where a sweep has no slash (spear, trident) a fan of jabs plays instead.
const sweep = {
  animation: 'slash',
  weapon_animations: { spear: 'thrust', trident: 'thrust' },
} as const;

const measure = (stacks = 1) => apply('measure', { stacks });

export const longhand: JobSpec = {
  id: J,
  key: K,
  name: 'Longhand',
  about:
    'You fight at the far end of a long shaft. Distance is your armor, and the tip hurts most.',
  primary: 'finesse',
  secondary: 'might',
  weapons: shafts,
  minimums: BASE_MINIMUMS.reach,
  statuses: [
    status(
      'measure',
      'Measure',
      'Each stack: more attack and crit rate. Fades 8 s after your last hit.',
      {
        category: 'buff',
        duration_ms: 8000,
        stacking: 'stack',
        max_stacks: 5,
        modifiers: [
          { stat: 'attack', stage: 'percent', value: 3 },
          { stat: 'crit_rate', stage: 'flat', value: 2 },
        ],
        look: { tint: '#9ad0ff' },
      },
    ),
    status('pinned', 'Pinned', 'Cannot move.', {
      category: 'crowd_control',
      duration_ms: 1500,
      blocks: ['move'],
      dispel: 'cc',
      look: { tint: '#7a5a2a' },
    }),
    status('far_sight', 'Far sight', 'Basic attacks reach farther and crit more.', {
      category: 'buff',
      duration_ms: 12000,
      modifiers: [
        { stat: 'attack_range', stage: 'flat', value: 30 },
        { stat: 'crit_rate', stage: 'flat', value: 5 },
      ],
      look: { tint: '#9ad0ff' },
    }),
    status('shafted', 'Shaft raised', 'Takes much less damage and blocks more.', {
      category: 'buff',
      duration_ms: 1000,
      modifiers: [
        { stat: 'damage_reduction', stage: 'flat', value: 60 },
        { stat: 'block_rate', stage: 'flat', value: 40 },
      ],
      look: { effect: 'shield' },
    }),
  ],
  skills: [
    skill(J, K, {
      id: S.tip_strike,
      key: 'tip_strike',
      name: 'Tip Strike',
      about: 'Your main attack: a long thrust. The last third of its reach hits much harder.',
      max: 10,
      required_level: 10,
      tags: ['main'],
      casting: {
        windup_ms: 130,
        recovery_ms: 400,
        ...thrust,
        weapons: shafts,
        attack_speed_scales: true,
      },
      cost: { mp: 4 },
      targeting: { shape: 'line', range: 170, width: 26, max_targets: 2, falloff: 20 },
      damage: { tip: { from: 110, percent: 40 } },
      trigger: { on: 'hit', target: 'self', cooldown_ms: 300, effects: [measure()] },
      presentation: { sprites: [HIT], hit_stop_ms: 30 },
      cols: { damage_percent: [100, 210], mp_cost: [4, 5], tip_percent: [40, 85] },
    }),
    skill(J, K, {
      id: S.skip_step,
      key: 'skip_step',
      name: 'Skip Step',
      about: 'A quick jab that shoves the target far away. Two charges.',
      max: 15,
      required_level: 10,
      casting: { windup_ms: 80, recovery_ms: 240, ...thrust },
      cost: { mp: 6 },
      timing: { cooldown_ms: 300, charges: 2, recharge_ms: 5000 },
      targeting: { shape: 'line', range: 150, width: 30, max_targets: 1 },
      effects: [knockback('@push')],
      presentation: { sprites: [HIT] },
      cols: { damage_percent: [100, 200], push: [90, 140], recharge_ms: [5000, 3500] },
    }),
    skill(J, K, {
      id: S.long_sweep,
      key: 'long_sweep',
      name: 'Long Sweep',
      about: 'A wide swing with a light shove. The tip hits harder.',
      max: 15,
      required_level: 12,
      casting: { windup_ms: 200, recovery_ms: 380, ...sweep },
      cost: { mp: 9 },
      timing: { cooldown_ms: 4000 },
      targeting: { shape: 'arc', range: 110, width: 160, max_targets: 5 },
      damage: { tip: { from: 80, percent: 30 } },
      effects: [knockback(30)],
      presentation: { sprites: [HIT, { sprite: 'explosion', anchor: 'cast' }] },
      cols: {
        damage_percent: [140, 280],
        tip_percent: [30, 60],
        mp_cost: [9, 12],
        cooldown_ms: [4000, 3000],
        range: [110, 140],
      },
    }),
    skill(J, K, {
      id: S.pin,
      key: 'pin',
      name: 'Pin',
      about: 'A tip hit that roots the target in place.',
      max: 10,
      required_level: 14,
      prerequisites: [{ skill: S.tip_strike, level: 5 }],
      casting: { windup_ms: 150, recovery_ms: 300, ...thrust },
      cost: { mp: 9 },
      timing: { cooldown_ms: 7000 },
      targeting: { shape: 'line', range: 190, width: 20, max_targets: 1 },
      damage: { tip: { from: 120, percent: 30 } },
      effects: [apply('pinned', { duration_ms: '@pin_ms' })],
      presentation: { sprites: [HIT] },
      cols: {
        damage_percent: [140, 260],
        tip_percent: [30, 60],
        pin_ms: [1500, 2500],
        cooldown_ms: [7000, 5000],
        mp_cost: [9, 11],
      },
    }),
    skill(J, K, {
      id: S.vault_lunge,
      key: 'vault_lunge',
      name: 'Vault Lunge',
      about: 'Dash forward and thrust through what is in the way. Two charges.',
      max: 15,
      required_level: 12,
      casting: { windup_ms: 80, recovery_ms: 260, ...thrust },
      cost: { mp: 9 },
      timing: { cooldown_ms: 400, charges: 2, recharge_ms: 6000 },
      targeting: { shape: 'rectangle', range: 240, width: 40, max_targets: 3 },
      movement: { kind: 'dash', distance: 220 },
      damage: { tip: { from: 170, percent: 30 } },
      presentation: { sprites: [HIT] },
      cols: {
        damage_percent: [180, 330],
        tip_percent: [30, 60],
        distance: [220, 260],
        range: [240, 280],
        recharge_ms: [6000, 4000],
      },
    }),
    skill(J, K, {
      id: S.keep_off,
      key: 'keep_off',
      name: 'Keep-Off',
      about: 'A hard shove in a cone that breaks casts.',
      max: 10,
      required_level: 18,
      casting: { windup_ms: 150, recovery_ms: 300, ...thrust },
      cost: { mp: 10 },
      timing: { cooldown_ms: 8000 },
      targeting: { shape: 'arc', range: 110, width: 70, max_targets: 6 },
      effects: [knockback(110)],
      presentation: { sprites: [HIT], screen_shake: 2 },
      cols: { damage_percent: [90, 180], cooldown_ms: [8000, 6000] },
    }),
    skill(J, K, {
      id: S.gauge_eye,
      key: 'gauge_eye',
      name: 'Gauge Eye',
      about: 'For a while your basic attacks reach farther and crit more.',
      max: 10,
      required_level: 16,
      category: 'buff',
      casting: { windup_ms: 100, recovery_ms: 200, ...thrust },
      cost: { mp: 8 },
      timing: { cooldown_ms: 20000 },
      targeting: { filter: 'self' },
      effects: [apply('far_sight', { duration_ms: '@dur' })],
      presentation: { sprites: [{ sprite: 'heal', anchor: 'cast' }] },
      cols: { dur: [12000, 21000], cooldown_ms: [20000, 14000] },
    }),
    skill(J, K, {
      id: S.far_hand,
      key: 'far_hand',
      name: 'Far Hand',
      about: 'Always on: more crit rate and more attack.',
      max: 20,
      required_level: 10,
      category: 'passive',
      passive: {
        modifiers: [
          { stat: 'crit_rate', stage: 'flat', value: '@crit' },
          { stat: 'attack', stage: 'percent', value: '@atk' },
        ],
      },
      cols: { crit: [1, 10], atk: [1, 15] },
    }),
    skill(J, K, {
      id: S.shaft_block,
      key: 'shaft_block',
      name: 'Shaft Block',
      about: 'Hold the shaft across you: much less damage from the front for a moment.',
      max: 10,
      required_level: 16,
      category: 'buff',
      casting: { windup_ms: 60, recovery_ms: 150, ...thrust },
      cost: { mp: 7 },
      timing: { cooldown_ms: 8000 },
      targeting: { filter: 'self' },
      effects: [apply('shafted', { duration_ms: '@ms' })],
      presentation: { sprites: [{ sprite: 'shield', anchor: 'cast' }] },
      cols: { ms: [1000, 2000], cooldown_ms: [8000, 5000] },
    }),
  ],
};

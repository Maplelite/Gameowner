import { bossDefs, mobDefs } from '@mmorpg/module-mobs';
import { lootTables } from '@mmorpg/module-loot';
import { skillDefs } from '@mmorpg/module-skills';
import { statusDefs } from '@mmorpg/module-status-effects';
import { HEART_SKILLS, ITEMS, MOBS } from '../ids.js';
import { monsterNumbers, type MobSpec } from '../fields/monsters.js';
import { KINDS, kindRow, WARNING_MS } from '../monster-kit.js';
import { rows, type Row } from '../write.js';

/**
 * The foes of the level-10 trials and of the Orchard Heart (opening.md A4, A9). A trial's
 * foes are the island's kinds again, but they come for you: aggressive, a wide sight, no
 * leash, no loot and no EXP (a trial is a test, not a hunting spot). Hollowbough is the
 * boss of the Orchard Heart: passive until hit, three phases, ash slimes for adds.
 */

interface TrialFoe {
  id: number;
  key: string;
  name: string;
  sheet: string;
  level: number;
  sturdy?: boolean;
  pack?: number;
  radius?: number;
  walk?: 'slow' | 'normal' | 'fast';
}

export const TRIAL_FOES: readonly TrialFoe[] = [
  { id: MOBS.trialSlime, key: 'trial_slime', name: 'Tide Slime', sheet: 'slime-blue', level: 3 },
  { id: MOBS.trialCapling, key: 'trial_capling', name: 'Capling', sheet: 'capling', level: 7 },
  {
    id: MOBS.pierBrute,
    key: 'pier_brute',
    name: 'Pier Brute',
    sheet: 'capling-old',
    level: 9,
    sturdy: true,
    radius: 20,
  },
  { id: MOBS.trialBat, key: 'trial_bat', name: 'Cave Bat', sheet: 'bat', level: 7, walk: 'fast' },
  {
    id: MOBS.harbourGull,
    key: 'harbour_gull',
    name: 'Harbour Gull',
    sheet: 'gull',
    level: 5,
    walk: 'fast',
  },
  { id: MOBS.trialRat, key: 'trial_rat', name: 'Cellar Rat', sheet: 'rat', level: 5, pack: 3 },
  {
    id: MOBS.trialAshSlime,
    key: 'trial_ash_slime',
    name: 'Ash Slime',
    sheet: 'slime-grey',
    level: 8,
  },
];

const spec = (f: TrialFoe | { level: number }, extra: Partial<MobSpec> = {}): MobSpec => ({
  id: 0,
  key: '',
  name: '',
  sheet: '',
  level: f.level,
  walk: ('walk' in f && f.walk) || 'normal',
  map: 0,
  spot: '',
  count: 0,
  part: 0,
  ...('sturdy' in f && f.sturdy ? { sturdy: true } : {}),
  ...extra,
});

const stats = (
  n: ReturnType<typeof monsterNumbers>,
  more: { stat: string; value: number }[] = [],
) => [
  { stat: 'attack', value: n.attack },
  { stat: 'defense', value: n.defense },
  { stat: 'magic_defense', value: n.magicDefense },
  { stat: 'accuracy', value: n.accuracy },
  { stat: 'avoid', value: n.avoid },
  ...more,
];

/** Hollowbough's stats: level 10, about 5,200 HP (A9: 2.5 minutes alone, under one for three). */
const BOSS_LEVEL = 10;
const bossNumbers = monsterNumbers(spec({ level: BOSS_LEVEL }, { mini: 'party' }));
export const HOLLOWBOUGH_HP = 5200;

export function foeRows(): Row[] {
  const trial = TRIAL_FOES.map((f) => {
    const n = monsterNumbers(spec(f));
    return {
      id: f.id,
      name: `opening.mob.${f.key}`,
      sprite: `sheet:${f.sheet}`,
      level: f.level,
      hp: n.hp,
      radius: f.radius ?? 12,
      type: 'melee',
      aggro: 'aggressive',
      aggro_radius: 900,
      pack: f.pack ? 'trial_rats' : '',
      assist_radius: f.pack ? 192 : 0,
      leash: 0,
      wander_radius: 0,
      speed: n.speed,
      exp: 0,
      loot_table: '',
      weapon: 'monster_melee',
      touch_damage: 0,
      stats: stats(n),
    };
  });
  const speed = Math.round(150 * 0.5);
  const boss = {
    id: MOBS.hollowbough,
    name: 'opening.mob.hollowbough',
    sprite: 'sheet:treant-hollowbough',
    level: BOSS_LEVEL,
    hp: HOLLOWBOUGH_HP,
    radius: 40,
    type: 'melee',
    aggro: 'passive',
    leash: 0,
    reset_ms: 10_000,
    wander_radius: 0,
    speed,
    exp: bossNumbers.exp,
    loot_table: 'isle_hollowbough',
    boss: true,
    weapon: 'monster_melee',
    touch_damage: 0,
    stats: stats(bossNumbers, [{ stat: 'knockback_resist', value: 100 }]),
    skills: [
      { skill: HEART_SKILLS.sweep, weight: 3, cooldown_ms: 3000, phase: 1 },
      { skill: HEART_SKILLS.snare, weight: 2, cooldown_ms: 6000, phase: 1 },
      { skill: HEART_SKILLS.sweep, weight: 2, cooldown_ms: 4000, phase: 2 },
      { skill: HEART_SKILLS.ashCloud, weight: 3, cooldown_ms: 7000, phase: 2 },
      { skill: HEART_SKILLS.sweep, weight: 6, cooldown_ms: 1800, phase: 3 },
      { skill: HEART_SKILLS.snare, weight: 1, cooldown_ms: 6000, phase: 3 },
    ],
  };
  return [
    ...rows(mobDefs, [...trial, boss]),
    ...rows(bossDefs, [
      {
        mob: MOBS.hollowbough,
        phases: [
          { hp_below: 100, shout: 'opening.shout.hollow1' },
          {
            hp_below: 60,
            shout: 'opening.shout.hollow2',
            adds: [
              { mob: MOBS.trialAshSlime, count: 4, spread: 160, hp_below: 100 },
              { mob: MOBS.trialAshSlime, count: 4, spread: 160, hp_below: 40 },
            ],
          },
          {
            hp_below: 25,
            shout: 'opening.shout.hollow3',
            effects: [{ type: 'status-effects.apply', params: { status: 'withered' } }],
          },
        ],
        adds_vanish: true,
      },
    ]),
  ];
}

/** Hollowbough's attacks: the monster kit's cleave, ring and burn ring, tuned (A9). */
export function heartSkillRows(): Row[] {
  const kind = (key: string) => KINDS.find((k) => k.key === key)!;
  const warn = WARNING_MS[1];
  const sweep = {
    ...kindRow(kind('cleave'), 1, 'boss'),
    id: HEART_SKILLS.sweep,
    name: 'opening.skill.hb_sweep',
    description: 'opening.skill.hb_sweep.about',
    targeting: { shape: 'arc', range: 140, width: 120, max_targets: 5 },
    effects: [{ type: 'combat.knockback', params: { distance: 70 } }],
  };
  const snare = {
    ...kindRow(kind('ring'), 1, 'boss'),
    id: HEART_SKILLS.snare,
    name: 'opening.skill.hb_snare',
    description: 'opening.skill.hb_snare.about',
  };
  const cloud = {
    ...kindRow(kind('ring_burn'), 1, 'boss'),
    id: HEART_SKILLS.ashCloud,
    name: 'opening.skill.hb_ash_cloud',
    description: 'opening.skill.hb_ash_cloud.about',
    targeting: { shape: 'circle', range: 80, max_targets: 4 },
    spawn: { kind: 'zone', delay_ms: warn, duration_ms: 0, count: 3, spread: 120 },
  };
  return rows(skillDefs, [sweep, snare, cloud]);
}

/** Hollowbough turns grey and fast-handed in his last phase (A9: attack speed +30%). */
export function heartStatusRows(): Row[] {
  return rows(statusDefs, [
    {
      key: 'withered',
      name: 'opening.status.withered',
      description: 'opening.status.withered.about',
      category: 'buff',
      duration_ms: 600_000,
      modifiers: [{ stat: 'attack', stage: 'percent', value: 30 }],
      look: { tint: '#8d8f8a' },
    },
  ]);
}

/** Hollowbough's drops (A9): the heartwood always, island gear 10 percent each, gold. */
export function heartLootRows(): Row[] {
  const gear = [
    ITEMS.fishersGaff,
    ITEMS.orchardCudgel,
    ITEMS.fishersCap,
    ITEMS.oilskinGloves,
    ITEMS.driftwoodBuckler,
    ITEMS.netmendersVest,
    ITEMS.netmendersTrousers,
  ];
  const gold = Math.round(1.2 * Math.pow(BOSS_LEVEL, 1.3) * 10);
  return rows(lootTables, [
    {
      key: 'isle_hollowbough',
      name: 'opening.mob.hollowbough',
      gold_chance: 100,
      gold_min: Math.round(gold * 0.8),
      gold_max: Math.round(gold * 1.2),
      entries: [
        { item: ITEMS.hollowHeartwood, chance: 100 },
        ...gear.map((item) => ({ item, chance: 10 })),
      ],
    },
  ]);
}

export function foeStrings(): Record<string, string> {
  const s: Record<string, string> = {
    'opening.mob.hollowbough': 'Hollowbough',
    'opening.shout.hollow1': 'The old tree groans awake.',
    'opening.shout.hollow2': 'Grey dust pours from the bark!',
    'opening.shout.hollow3': 'Hollowbough thrashes in the ash!',
    'opening.skill.hb_sweep': 'Branch Sweep',
    'opening.skill.hb_sweep.about': 'A wide sweep of a heavy branch. It throws you back.',
    'opening.skill.hb_snare': 'Root Snare',
    'opening.skill.hb_snare.about': 'Roots burst up under a player and hold them for a moment.',
    'opening.skill.hb_ash_cloud': 'Ash Cloud',
    'opening.skill.hb_ash_cloud.about': 'Three clouds of hot ash. They burn.',
    'opening.status.withered': 'Withered',
    'opening.status.withered.about': 'Grey and angry. Hits harder.',
    'opening.item.hollow_heartwood': 'Hollow Heartwood',
    'opening.item.hollow_heartwood.about': 'Pale wood from the heart of the old tree. It is warm.',
  };
  for (const f of TRIAL_FOES) s[`opening.mob.${f.key}`] = f.name;
  return s;
}

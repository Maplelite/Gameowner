import type { JobId, MobKind, PotionId, StatKey, Stats } from './protocol';

/** Pre-Big Bang level cap. */
export const MAX_LEVEL = 200;
/** 1st job advancement (classic: level 10). */
export const FIRST_JOB_LEVEL = 10;
/** 2nd job advancement level, shown in the stat window as the next milestone. */
export const SECOND_JOB_LEVEL = 30;

/* ------------------------------- experience ------------------------------- */

/**
 * Classic (pre-Big Bang) EXP required to reach the next level.
 *   Lv 1-5  : (floor(L^2 / 2) + 15) * L
 *   Lv 6-50 : (floor(L^2 / 3) + 19) * floor(L^2 / 3)
 *   Lv 51+  : previous level * 1.0548 (the reference growth of the old table)
 * Levels 1-50 reproduce the original 15 / 34 / 57 / 92 / 135 / 372 ... table.
 */
export function expForNext(level: number): number {
  const l = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  if (l >= MAX_LEVEL) return 0;
  if (l <= 5) return (Math.floor((l * l) / 2) + 15) * l;
  if (l <= 50) {
    const n = Math.floor((l * l) / 3) + 19;
    return n * Math.floor((l * l) / 3);
  }
  let exp = (Math.floor(2500 / 3) + 19) * Math.floor(2500 / 3);
  for (let i = 51; i <= l; i++) exp = Math.floor(exp * 1.0548);
  return exp;
}

/* ---------------------------------- jobs ---------------------------------- */

export interface SkillInfo {
  id: string;
  name: string;
  job: JobId;
  kind: 'attack' | 'passive';
  max: number;
  mp: number;
  mpPerLevel: number;
  hits: number;
  targets: number;
  dmgBase: number;
  dmgPerLevel: number;
  blurb: string;
}

export const SKILLS: Record<string, SkillInfo> = {
  powerStrike: {
    id: 'powerStrike',
    name: 'Power Strike',
    job: 'warrior',
    kind: 'attack',
    max: 20,
    mp: 8,
    mpPerLevel: 0.4,
    hits: 1,
    targets: 1,
    dmgBase: 160,
    dmgPerLevel: 10,
    blurb: 'One heavy swing at a single enemy.',
  },
  slashBlast: {
    id: 'slashBlast',
    name: 'Slash Blast',
    job: 'warrior',
    kind: 'attack',
    max: 20,
    mp: 12,
    mpPerLevel: 0.6,
    hits: 1,
    targets: 3,
    dmgBase: 100,
    dmgPerLevel: 5,
    blurb: 'A wide sweep that hits up to three enemies.',
  },
  ironBody: {
    id: 'ironBody',
    name: 'Iron Body',
    job: 'warrior',
    kind: 'passive',
    max: 20,
    mp: 0,
    mpPerLevel: 0,
    hits: 0,
    targets: 0,
    dmgBase: 0,
    dmgPerLevel: 1,
    blurb: 'Passive: 1% less damage taken per level.',
  },
  magicBolt: {
    id: 'magicBolt',
    name: 'Magic Bolt',
    job: 'magician',
    kind: 'attack',
    max: 20,
    mp: 6,
    mpPerLevel: 0.5,
    hits: 1,
    targets: 1,
    dmgBase: 150,
    dmgPerLevel: 8,
    blurb: 'A bolt of mana at a single enemy.',
  },
  magicClaw: {
    id: 'magicClaw',
    name: 'Magic Claw',
    job: 'magician',
    kind: 'attack',
    max: 20,
    mp: 12,
    mpPerLevel: 0.6,
    hits: 2,
    targets: 1,
    dmgBase: 70,
    dmgPerLevel: 4,
    blurb: 'Two claws of mana strike the same enemy.',
  },
  mpBoost: {
    id: 'mpBoost',
    name: 'MP Boost',
    job: 'magician',
    kind: 'passive',
    max: 20,
    mp: 0,
    mpPerLevel: 0,
    hits: 0,
    targets: 0,
    dmgBase: 0,
    dmgPerLevel: 2,
    blurb: 'Passive: 2% more max MP per level.',
  },
  arrowBlow: {
    id: 'arrowBlow',
    name: 'Arrow Blow',
    job: 'bowman',
    kind: 'attack',
    max: 20,
    mp: 6,
    mpPerLevel: 0.4,
    hits: 1,
    targets: 1,
    dmgBase: 160,
    dmgPerLevel: 8,
    blurb: 'A single powerful arrow.',
  },
  doubleShot: {
    id: 'doubleShot',
    name: 'Double Shot',
    job: 'bowman',
    kind: 'attack',
    max: 20,
    mp: 9,
    mpPerLevel: 0.5,
    hits: 2,
    targets: 1,
    dmgBase: 80,
    dmgPerLevel: 4,
    blurb: 'Two arrows in quick succession.',
  },
  eyeOfAmazon: {
    id: 'eyeOfAmazon',
    name: 'Eye of the Amazon',
    job: 'bowman',
    kind: 'passive',
    max: 20,
    mp: 0,
    mpPerLevel: 0,
    hits: 0,
    targets: 0,
    dmgBase: 0,
    dmgPerLevel: 2,
    blurb: 'Passive: 2% more projectile range per level.',
  },
  luckySeven: {
    id: 'luckySeven',
    name: 'Lucky Seven',
    job: 'thief',
    kind: 'attack',
    max: 20,
    mp: 8,
    mpPerLevel: 0.5,
    hits: 2,
    targets: 1,
    dmgBase: 75,
    dmgPerLevel: 4,
    blurb: 'Two thrown stars, driven by LUK.',
  },
  doubleStab: {
    id: 'doubleStab',
    name: 'Double Stab',
    job: 'thief',
    kind: 'attack',
    max: 20,
    mp: 8,
    mpPerLevel: 0.4,
    hits: 2,
    targets: 1,
    dmgBase: 90,
    dmgPerLevel: 5,
    blurb: 'Two close-range dagger stabs.',
  },
  nimbleBody: {
    id: 'nimbleBody',
    name: 'Nimble Body',
    job: 'thief',
    kind: 'passive',
    max: 20,
    mp: 0,
    mpPerLevel: 0,
    hits: 0,
    targets: 0,
    dmgBase: 0,
    dmgPerLevel: 1,
    blurb: 'Passive: 1% more speed and jump per level.',
  },
  gunDoubleShot: {
    id: 'gunDoubleShot',
    name: 'Double Shot',
    job: 'pirate',
    kind: 'attack',
    max: 20,
    mp: 9,
    mpPerLevel: 0.5,
    hits: 2,
    targets: 1,
    dmgBase: 80,
    dmgPerLevel: 5,
    blurb: 'Two bullets from a pistol.',
  },
  flashFist: {
    id: 'flashFist',
    name: 'Flash Fist',
    job: 'pirate',
    kind: 'attack',
    max: 20,
    mp: 10,
    mpPerLevel: 0.5,
    hits: 1,
    targets: 1,
    dmgBase: 200,
    dmgPerLevel: 10,
    blurb: 'A blazing knuckle punch.',
  },
  quickMotion: {
    id: 'quickMotion',
    name: 'Quick Motion',
    job: 'pirate',
    kind: 'passive',
    max: 20,
    mp: 0,
    mpPerLevel: 0,
    hits: 0,
    targets: 0,
    dmgBase: 0,
    dmgPerLevel: 1,
    blurb: 'Passive: 1% more movement speed per level.',
  },
};

export interface JobInfo {
  id: JobId;
  name: string;
  blurb: string;
  color: string;
  accent: string;
  primary: StatKey;
  secondary: StatKey;
  hpBase: number;
  hpGain: number;
  mpBase: number;
  mpGain: number;
  weaponAtk: number;
  magicAtk: number;
  mastery: number;
  style: 'melee' | 'arrow' | 'bolt' | 'star' | 'bullet' | 'fist';
  reach: number;
  speed: number;
  skills: string[];
}

export const JOB_INFO: Record<JobId, JobInfo> = {
  beginner: {
    id: 'beginner',
    name: 'Beginner',
    blurb: 'No job yet. Train up and advance at level 10.',
    color: '#9aa4b0',
    accent: '#dfe6ee',
    primary: 'str',
    secondary: 'dex',
    hpBase: 50,
    hpGain: 12,
    mpBase: 5,
    mpGain: 6,
    weaponAtk: 12,
    magicAtk: 0,
    mastery: 0.25,
    style: 'melee',
    reach: 56,
    speed: 1,
    skills: [],
  },
  warrior: {
    id: 'warrior',
    name: 'Warrior',
    blurb: 'STR and DEX. Huge HP, heavy sword swings.',
    color: '#c0453d',
    accent: '#ffb4a8',
    primary: 'str',
    secondary: 'dex',
    hpBase: 60,
    hpGain: 26,
    mpBase: 12,
    mpGain: 4,
    weaponAtk: 20,
    magicAtk: 0,
    mastery: 0.35,
    style: 'melee',
    reach: 68,
    speed: 1,
    skills: ['powerStrike', 'slashBlast', 'ironBody'],
  },
  magician: {
    id: 'magician',
    name: 'Magician',
    blurb: 'INT and LUK. Mana bolts from a safe distance.',
    color: '#6f5bd0',
    accent: '#d3c6ff',
    primary: 'int',
    secondary: 'luk',
    hpBase: 45,
    hpGain: 10,
    mpBase: 40,
    mpGain: 20,
    weaponAtk: 0,
    magicAtk: 18,
    mastery: 0.2,
    style: 'bolt',
    reach: 420,
    speed: 0.96,
    skills: ['magicBolt', 'magicClaw', 'mpBoost'],
  },
  bowman: {
    id: 'bowman',
    name: 'Bowman',
    blurb: 'DEX and STR. Arrows across the whole field.',
    color: '#3f8f4b',
    accent: '#b6f0a8',
    primary: 'dex',
    secondary: 'str',
    hpBase: 55,
    hpGain: 16,
    mpBase: 20,
    mpGain: 10,
    weaponAtk: 22,
    magicAtk: 0,
    mastery: 0.3,
    style: 'arrow',
    reach: 520,
    speed: 1.04,
    skills: ['arrowBlow', 'doubleShot', 'eyeOfAmazon'],
  },
  thief: {
    id: 'thief',
    name: 'Thief',
    blurb: 'LUK and DEX. Thrown stars and fast feet.',
    color: '#4c5a86',
    accent: '#c3d0ff',
    primary: 'luk',
    secondary: 'dex',
    hpBase: 50,
    hpGain: 16,
    mpBase: 20,
    mpGain: 8,
    weaponAtk: 17,
    magicAtk: 0,
    mastery: 0.3,
    style: 'star',
    reach: 380,
    speed: 1.12,
    skills: ['luckySeven', 'doubleStab', 'nimbleBody'],
  },
  pirate: {
    id: 'pirate',
    name: 'Pirate',
    blurb: 'DEX and STR. Pistols and knuckle punches.',
    color: '#b9822a',
    accent: '#ffdf9e',
    primary: 'dex',
    secondary: 'str',
    hpBase: 58,
    hpGain: 20,
    mpBase: 18,
    mpGain: 8,
    weaponAtk: 20,
    magicAtk: 0,
    mastery: 0.35,
    style: 'fist',
    reach: 64,
    speed: 1.02,
    skills: ['flashFist', 'gunDoubleShot', 'quickMotion'],
  },
};

export const JOB_IDS: JobId[] = ['beginner', 'warrior', 'magician', 'bowman', 'thief', 'pirate'];
export const FIRST_JOBS: JobId[] = ['warrior', 'magician', 'bowman', 'thief', 'pirate'];

export const STAT_KEYS: StatKey[] = ['str', 'dex', 'int', 'luk'];

export function isJob(v: unknown): v is JobId {
  return typeof v === 'string' && (JOB_IDS as string[]).includes(v);
}

/* --------------------------------- potions --------------------------------- */

export interface PotionInfo {
  id: PotionId;
  name: string;
  price: number;
  hp: number;
  mp: number;
  color: string;
}

export const POTIONS: Record<PotionId, PotionInfo> = {
  red: { id: 'red', name: 'Red Potion', price: 25, hp: 50, mp: 0, color: '#e05252' },
  blue: { id: 'blue', name: 'Blue Potion', price: 30, hp: 0, mp: 50, color: '#4f7fdd' },
  orange: { id: 'orange', name: 'Orange Potion', price: 100, hp: 150, mp: 0, color: '#e59b3a' },
};

export const POTION_IDS: PotionId[] = ['red', 'blue', 'orange'];

export function isPotion(v: unknown): v is PotionId {
  return typeof v === 'string' && (POTION_IDS as string[]).includes(v);
}

/* -------------------------------- monsters -------------------------------- */

export interface MobInfo {
  name: string;
  level: number;
  hp: number;
  exp: number;
  damage: number;
  def: number;
  avoid: number;
  speed: number;
  w: number;
  h: number;
  mesos: [number, number];
}

export const MOB_INFO: Record<MobKind, MobInfo> = {
  snail: { name: 'Snail', level: 1, hp: 8, exp: 5, damage: 2, def: 0, avoid: 0, speed: 20, w: 36, h: 28, mesos: [1, 3] },
  blueSnail: { name: 'Blue Snail', level: 2, hp: 15, exp: 8, damage: 3, def: 0, avoid: 0, speed: 18, w: 36, h: 28, mesos: [2, 5] },
  shroom: { name: 'Shroom', level: 3, hp: 24, exp: 12, damage: 4, def: 0, avoid: 0, speed: 16, w: 34, h: 32, mesos: [3, 7] },
  redSnail: { name: 'Red Snail', level: 4, hp: 36, exp: 16, damage: 6, def: 0, avoid: 1, speed: 24, w: 38, h: 30, mesos: [4, 9] },
  stump: { name: 'Stump', level: 5, hp: 52, exp: 20, damage: 8, def: 4, avoid: 0, speed: 26, w: 44, h: 34, mesos: [5, 12] },
  slime: { name: 'Slime', level: 7, hp: 70, exp: 26, damage: 11, def: 2, avoid: 1, speed: 32, w: 36, h: 26, mesos: [6, 14] },
  pig: { name: 'Pig', level: 7, hp: 78, exp: 30, damage: 13, def: 0, avoid: 1, speed: 44, w: 48, h: 32, mesos: [8, 18] },
  orangeMushroom: {
    name: 'Orange Mushroom',
    level: 8,
    hp: 92,
    exp: 35,
    damage: 15,
    def: 0,
    avoid: 2,
    speed: 30,
    w: 38,
    h: 36,
    mesos: [9, 20],
  },
  ribbonPig: { name: 'Ribbon Pig', level: 10, hp: 120, exp: 44, damage: 19, def: 0, avoid: 3, speed: 50, w: 48, h: 33, mesos: [12, 26] },
  darkStump: { name: 'Dark Stump', level: 11, hp: 150, exp: 50, damage: 23, def: 10, avoid: 3, speed: 28, w: 46, h: 38, mesos: [14, 30] },
  bubbling: { name: 'Bubbling', level: 12, hp: 175, exp: 56, damage: 26, def: 3, avoid: 4, speed: 30, w: 38, h: 34, mesos: [15, 34] },
  stirge: { name: 'Stirge', level: 13, hp: 200, exp: 62, damage: 29, def: 2, avoid: 8, speed: 58, w: 42, h: 26, mesos: [17, 38] },
  greenMushroom: {
    name: 'Green Mushroom',
    level: 14,
    hp: 230,
    exp: 70,
    damage: 33,
    def: 2,
    avoid: 4,
    speed: 32,
    w: 38,
    h: 38,
    mesos: [18, 42],
  },
  wildBoar: { name: 'Wild Boar', level: 16, hp: 300, exp: 85, damage: 42, def: 4, avoid: 5, speed: 58, w: 62, h: 40, mesos: [22, 52] },
  fireBoar: { name: 'Fire Boar', level: 18, hp: 380, exp: 100, damage: 50, def: 6, avoid: 6, speed: 62, w: 62, h: 42, mesos: [26, 60] },
};

/* -------------------------------- formulas -------------------------------- */

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

/** Better gear as you level, as in the classic weapon ladder. */
export function weaponAttackFor(job: JobId, level: number): number {
  const info = JOB_INFO[job];
  return info.weaponAtk + Math.floor(Math.max(0, level - 1) / 10) * 3;
}

export function magicAttackFor(job: JobId, level: number): number {
  const info = JOB_INFO[job];
  if (info.magicAtk === 0) return 0;
  return info.magicAtk + Math.floor(Math.max(0, level - 1) / 10) * 3;
}

export function maxHpFor(job: JobId, level: number): number {
  const info = JOB_INFO[job];
  return Math.floor(info.hpBase + Math.max(0, level - 1) * info.hpGain);
}

export function maxMpFor(job: JobId, level: number, mpBoostLevel = 0): number {
  const info = JOB_INFO[job];
  const base = info.mpBase + Math.max(0, level - 1) * info.mpGain;
  return Math.floor(base * (1 + mpBoostLevel * 0.02));
}

export interface DamageRange {
  min: number;
  max: number;
}

/**
 * Classic pre-Big Bang damage range.
 *   max = WATK * (Primary * 4 + Secondary) / 100
 *   min = WATK * (Primary * 4 * mastery + Secondary) / 100
 * Magicians use MATK with INT as primary and LUK as secondary.
 */
export function damageRange(job: JobId, stats: Stats, level: number, bonusAtk = 0, bonusMatk = 0): DamageRange {
  const info = JOB_INFO[job];
  const p = stats[info.primary];
  const q = stats[info.secondary];
  if (info.style === 'bolt') {
    const matk = magicAttackFor(job, level) + bonusMatk;
    const max = (p * 4 + q) * matk / 100;
    return { min: Math.max(1, Math.floor(max * 0.85)), max: Math.max(1, Math.floor(max)) };
  }
  const watk = weaponAttackFor(job, level) + bonusAtk;
  const max = (watk * (p * 4 + q)) / 100;
  const min = (watk * (p * 4 * info.mastery + q)) / 100;
  return { min: Math.max(1, Math.floor(min)), max: Math.max(1, Math.floor(max)) };
}

/** Accuracy from DEX/LUK/level, used for the classic hit/miss roll. */
export function accuracyFor(stats: Stats, level: number): number {
  return Math.floor(stats.dex * 0.8 + stats.luk * 0.5 + level * 2);
}

export function hitChance(accuracy: number, level: number, mob: MobInfo): number {
  const levelGap = mob.level - level;
  const accGap = mob.avoid - accuracy;
  const chance = 0.95 - Math.max(0, levelGap) * 0.04 - Math.max(0, accGap) * 0.02;
  return clamp(chance, 0.4, 0.98);
}

export function skillPercent(skill: SkillInfo, level: number): number {
  if (level <= 0) return 100;
  return skill.dmgBase + skill.dmgPerLevel * (level - 1);
}

export function skillMpCost(skill: SkillInfo, level: number): number {
  return Math.max(1, Math.round(skill.mp + skill.mpPerLevel * (level - 1)));
}

export function passiveBonus(job: JobId, skills: Record<string, number>, skillId: string): number {
  if (!JOB_INFO[job].skills.includes(skillId)) return 0;
  return skills[skillId] ?? 0;
}

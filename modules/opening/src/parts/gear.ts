import { craftingRecipes } from '@mmorpg/module-crafting';
import { itemDefs } from '@mmorpg/module-items';
import { BASE_JOBS } from '../ids.js';
import { rows, type Part, type Row } from '../write.js';
import {
  KINDS,
  PROFESSIONS,
  partId,
  refinedId,
  threadId,
  type KindId,
  type PartKey,
} from './materials.js';

/**
 * The crafted gear of levels 20, 40, 60, 80 and 100 and its 305 recipes (the Project's
 * crafting-recipes.md and crafting-recipes-2.md, built from crafting-numbers.md's rules), with
 * the stats of weapon-attack-scale.md and armour-accessory-scale.md, each piece locked to its
 * base (weapon-types.md). Ids: items 40000 on, recipes 2000 on. Every number is editable.
 */

/** The crafted tiers and what each sets: level, the amounts' multiplier, gold, profession level. */
export const CRAFTED = [
  { tier: 2, level: 20, mult: 1, gold: 2000, prof: 1 },
  { tier: 4, level: 40, mult: 1.5, gold: 8000, prof: 5 },
  { tier: 6, level: 60, mult: 2, gold: 20_000, prof: 9 },
  { tier: 8, level: 80, mult: 2.5, gold: 40_000, prof: 13 },
  { tier: 10, level: 100, mult: 3, gold: 70_000, prof: 17 },
] as const;

type Group = 'blade' | 'heavy' | 'ranged' | 'arcane' | 'armour' | 'medium' | 'robes' | 'accessory';

/** The part each group's recipes call for at each crafted level (crafting-recipes.md section 2). */
const PARTS_BY_LEVEL: Record<Group, PartKey[]> = {
  blade: ['fang', 'claw', 'tooth', 'lock_plate', 'dragon_fang'],
  heavy: ['tusk', 'horn', 'gear', 'knuckle_bone', 'dragon_fang'],
  ranged: ['feather', 'feather', 'feather', 'feather', 'feather'],
  arcane: ['sap', 'wing_dust', 'sugar_crystal', 'eye', 'ectoplasm'],
  armour: ['horn', 'core_stone', 'gear', 'gear', 'dragon_fang'],
  medium: ['fang', 'claw', 'webbed_foot', 'wing_membrane', 'dragon_fang'],
  robes: ['venom_sac', 'wing_dust', 'sugar_crystal', 'ectoplasm', 'feather'],
  accessory: ['venom_sac', 'horn', 'tooth', 'eye', 'dragon_fang'],
};

/** Base amounts per slot: main, second, part (crafting-numbers.md section 4). */
const AMOUNTS = {
  twoHanded: [10, 4, 3],
  oneHanded: [8, 3, 2],
  ranged: [9, 3, 3],
  shield: [8, 2, 2],
  top: [8, 3, 2],
  bottom: [6, 2, 2],
  small: [4, 2, 1],
  cape: [6, 2, 1],
  accessory: [2, 3, 2],
  belt: [5, 2, 2],
} as const;

/** One-handed sword attack by level (weapon-attack-scale.md), the scale every weapon shares. */
const SWORD_ATTACK: Record<number, number> = { 20: 41, 40: 61, 60: 76, 80: 88, 100: 100 };
/** Heavy armour defence by slot and level (armour-accessory-scale.md). */
const HEAVY_DEF: Record<string, Record<number, number>> = {
  hat: { 20: 25, 40: 45, 60: 64, 80: 82, 100: 100 },
  top: { 20: 40, 40: 64, 60: 86, 80: 108, 100: 130 },
  bottom: { 20: 32, 40: 52, 60: 69, 80: 86, 100: 104 },
  boots: { 20: 14, 40: 30, 60: 46, 80: 60, 100: 74 },
  gloves: { 20: 12, 40: 25, 60: 39, 80: 51, 100: 63 },
  shield: { 20: 28, 40: 52, 60: 76, 80: 100, 100: 124 },
};
/** Capes' defence and magic defence, read between the scale's levels. */
const CAPE_DEF: Record<number, number> = { 20: 8, 40: 17, 60: 26, 80: 34, 100: 42 };
/** The main stat a piece gives by level (the scale's "stat bonuses per piece"). */
const MAIN_STAT: Record<number, number> = { 20: 1, 40: 3, 60: 5, 80: 6, 100: 7 };
/** Armour weights: defence and magic defence shares. */
const WEIGHTS = { heavy: [1, 0.15], medium: [0.7, 0.3], robes: [0.4, 0.9] } as const;

/** Each base's main stat (its jobs' primary). */
const MAIN_OF: Record<number, string> = {
  [BASE_JOBS.whetborn]: 'might',
  [BASE_JOBS.tollbearer]: 'might',
  [BASE_JOBS.longhand]: 'finesse',
  [BASE_JOBS.tracer]: 'finesse',
  [BASE_JOBS.sparkbound]: 'arcana',
};

const nameAt = (k: KindId, tier: number) => KINDS.find((x) => x.id === k)!.refined[tier - 1]!;
const metal = (tier: number) => nameAt('ore', tier).replace(' Ingot', '');
const wood = (tier: number) => nameAt('log', tier).replace(' Plank', '');
const crystalWord = (tier: number) => nameAt('essence', tier).replace(' Crystal', '');

interface Piece {
  /** The name at a crafted tier. */
  name(tier: number): string;
  group: Group;
  profession: keyof typeof PROFESSIONS;
  amounts: readonly [number, number, number];
  main: KindId;
  /** The second material: a kind, or thread. */
  second: KindId | 'thread';
  equip: string;
  weapon?: string;
  /** The share of the one-handed sword's attack (weapons), or the armour slot and weight. */
  attack?: number;
  magic?: boolean;
  armour?: { slot: keyof typeof HEAVY_DEF; weight: keyof typeof WEIGHTS };
  job?: number;
  kind?: 'cape' | 'ring' | 'earring' | 'necklace' | 'belt' | 'ammo';
  ammo?: string;
  /** Focus crystals take a cut gem of the tier as their second material (1 at level 20). */
  gemSecond?: boolean;
}

const W = BASE_JOBS;
const blade1 = (n: string): Piece => ({
  name: (t) => `${metal(t)} ${n}`,
  group: 'blade',
  profession: 'bladecraft',
  amounts: AMOUNTS.oneHanded,
  main: 'ore',
  second: 'hide',
  equip: 'weapon',
  weapon: n === 'Dagger' ? 'dagger' : 'sword',
  attack: n === 'Dagger' ? 0.9 : 1,
  job: W.whetborn,
});
const twoHand = (
  n: string,
  group: Group,
  profession: Piece['profession'],
  weapon: string,
  job: number,
  second: KindId = 'log',
): Piece => ({
  name: (t) => `${metal(t)} ${n}`,
  group,
  profession,
  amounts: AMOUNTS.twoHanded,
  main: 'ore',
  second,
  equip: 'two_handed',
  weapon,
  attack: 1.15,
  job,
});
const armourSet = (
  set: string,
  job: number,
  weight: keyof typeof WEIGHTS,
  main: KindId,
  second: KindId,
  profession: Piece['profession'],
  group: Group,
  word: (t: number) => string,
  names: [string, string, string, string, string],
): Piece[] =>
  (['hat', 'top', 'bottom', 'gloves', 'boots'] as const).map((slot, i) => ({
    name: (t) => `${word(t)} ${set ? `${set} ` : ''}${names[i]}`.replace(/\s+/g, ' '),
    group,
    profession,
    amounts: slot === 'top' ? AMOUNTS.top : slot === 'bottom' ? AMOUNTS.bottom : AMOUNTS.small,
    main,
    second: slot !== 'top' && group === 'robes' ? 'essence' : second,
    equip: slot,
    armour: { slot, weight },
    job,
  }));

/** Every crafted piece: 61 kinds, each at the five crafted tiers. */
export const PIECES: Piece[] = [
  // Blade weapons (Bladecraft).
  ...['Katana', 'Scimitar', 'Saber', 'Dagger', 'Arming Sword', 'Rapier'].map(blade1),
  twoHand('War Axe', 'blade', 'bladecraft', 'axe', W.whetborn),
  twoHand('Longsword', 'blade', 'bladecraft', 'sword', W.whetborn),
  {
    ...twoHand('Glowsword', 'arcane', 'bladecraft', 'sword', W.whetborn, 'essence'),
    name: (t) => `${crystalWord(t)} Glowsword`,
  },
  // Heavy and Reach weapons (Forging).
  {
    name: (t) => `${metal(t)} Mace`,
    group: 'heavy',
    profession: 'forging',
    amounts: AMOUNTS.oneHanded,
    main: 'ore',
    second: 'log',
    equip: 'weapon',
    weapon: 'mace',
    attack: 1.05,
    job: W.tollbearer,
  },
  twoHand('Flail', 'heavy', 'forging', 'flail', W.tollbearer),
  ...[
    ['Spear', 'spear'],
    ['Long Spear', 'spear'],
    ['Trident', 'trident'],
    ['Dragon Spear', 'spear'],
    ['Halberd', 'halberd'],
    ['Scythe', 'scythe'],
  ].map(([n, wt]) => twoHand(n!, 'heavy', 'forging', wt!, W.longhand)),
  // Ranged weapons (Bowyery).
  ...(
    [
      ['Bow', 'bow', 'thread', 0.75],
      ['Recurve Bow', 'bow', 'thread', 0.75],
      ['Great Bow', 'bow', 'thread', 0.75],
      ['Crossbow', 'crossbow', 'ore', 0.85],
      ['Slingshot', 'slingshot', 'hide', 0.45],
    ] as const
  ).map(([n, wt, second, attack]): Piece => ({
    name: (t) => `${wood(t)} ${n}`,
    group: 'ranged',
    profession: 'bowyery',
    amounts: AMOUNTS.ranged,
    main: 'log',
    second,
    equip: 'two_handed',
    weapon: wt,
    attack,
    job: W.tracer,
  })),
  // Their ammo, 500 a craft.
  ...(
    [
      ['Arrows', 'arrow', 'ore'],
      ['Bolts', 'bolt', 'ore'],
      ['Shot', 'throwing_star', 'bone'],
    ] as const
  ).map(([n, ammo, second]): Piece => ({
    name: (t) =>
      n === 'Shot'
        ? `${t === 2 ? 'Clay' : t === 8 ? 'Shadow' : t === 10 ? 'Star' : metal(t)} Shot`
        : `${metal(t)} ${n}`,
    group: 'ranged',
    profession: 'bowyery',
    amounts: [2, 2, n === 'Shot' ? 0 : 4],
    main: 'log',
    second,
    equip: '',
    kind: 'ammo',
    ammo,
  })),
  // Arcane weapons (Spellcraft).
  ...(
    [
      ['Staff', AMOUNTS.twoHanded, 'two_handed', 'staff'],
      ['Wand', AMOUNTS.oneHanded, 'magic_weapon', 'wand'],
      ['Cane', AMOUNTS.oneHanded, 'magic_weapon', 'cane'],
    ] as const
  ).map(([n, amounts, equip, wt]): Piece => ({
    name: (t) => `${wood(t)} ${n}`,
    group: 'arcane',
    profession: 'spellcraft',
    amounts,
    main: 'log',
    second: 'essence',
    equip,
    weapon: wt,
    attack: 1.1,
    magic: true,
    job: W.sparkbound,
  })),
  {
    name: (t) => `${crystalWord(t)} Focus Crystal`,
    group: 'arcane',
    profession: 'spellcraft',
    amounts: AMOUNTS.oneHanded,
    main: 'essence',
    second: 'gem',
    gemSecond: true,
    equip: 'magic_weapon',
    weapon: 'crystal',
    attack: 1.1,
    magic: true,
    job: W.sparkbound,
  },
  // Heavy armour and shields (Forging): Bulwark for Heavy, Warden for Reach.
  ...armourSet('Bulwark', W.tollbearer, 'heavy', 'ore', 'hide', 'forging', 'armour', metal, [
    'Helm',
    'Plate',
    'Greaves',
    'Gauntlets',
    'Sabatons',
  ]),
  ...armourSet('Warden', W.longhand, 'heavy', 'ore', 'hide', 'forging', 'armour', metal, [
    'Helm',
    'Plate',
    'Greaves',
    'Gauntlets',
    'Sabatons',
  ]),
  ...(
    [
      ['Kite Shield', 'hide'],
      ['Round Shield', 'log'],
    ] as const
  ).map(([n, second]): Piece => ({
    name: (t) => `${metal(t)} ${n}`,
    group: 'armour',
    profession: 'forging',
    amounts: AMOUNTS.shield,
    main: 'ore',
    second,
    equip: 'shield',
    armour: { slot: 'shield', weight: 'heavy' },
    job: W.tollbearer,
  })),
  // Medium armour (Hidecraft): Skirmish (leather) for Blade, Hunter (scaled) for Ranged.
  ...armourSet(
    'Skirmish',
    W.whetborn,
    'medium',
    'hide',
    'ore',
    'hidecraft',
    'medium',
    (t) => nameAt('hide', t),
    ['Cap', 'Jerkin', 'Leggings', 'Gloves', 'Boots'],
  ),
  ...armourSet(
    'Hunter',
    W.tracer,
    'medium',
    'scales',
    'ore',
    'hidecraft',
    'medium',
    (t) => nameAt('scales', t),
    ['Cap', 'Jerkin', 'Leggings', 'Gloves', 'Boots'],
  ),
  {
    name: (t) => `${nameAt('hide', t)} Belt`,
    group: 'medium',
    profession: 'hidecraft',
    amounts: AMOUNTS.belt,
    main: 'hide',
    second: 'ore',
    equip: 'belt',
    kind: 'belt',
  },
  // Robes and capes (Weaving).
  ...armourSet(
    '',
    W.sparkbound,
    'robes',
    'fibre',
    'essence',
    'weaving',
    'robes',
    (t) => nameAt('fibre', t),
    ['Hood', 'Robe', 'Skirt', 'Mitts', 'Shoes'],
  ),
  {
    name: (t) => `${nameAt('fibre', t)} Cape`,
    group: 'robes',
    profession: 'weaving',
    amounts: AMOUNTS.cape,
    main: 'fibre',
    second: 'thread',
    equip: 'cape',
    kind: 'cape',
  },
  // Accessories (Gemcraft): every class.
  ...(['Ring', 'Earring', 'Necklace'] as const).map((n): Piece => ({
    name: (t) => `${nameAt('gem', t)} ${n}`,
    group: 'accessory',
    profession: 'gemcraft',
    amounts: AMOUNTS.accessory,
    main: 'gem',
    second: 'ore',
    equip: n.toLowerCase(),
    kind: n === 'Ring' ? 'ring' : n === 'Earring' ? 'earring' : 'necklace',
  })),
];

const up = (v: number) => Math.ceil(v - 1e-9);
/** The cut gems a Focus Crystal takes at each crafted tier (crafting-recipes.md 3d). */
const FOCUS_GEMS = [1, 2, 2, 3, 3];

/** A piece's item id and recipe id at the i-th crafted tier. */
const itemId = (p: number, i: number) => 40000 + p * 10 + i;
const recipeId = (p: number, i: number) => 2000 + p * 10 + i;

const keyOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** The stats of a piece at a crafted level (the scales). */
export function statsOf(p: Piece, level: number): { stat: string; base: number }[] {
  const out: { stat: string; base: number }[] = [];
  if (p.attack)
    out.push({
      stat: p.magic ? 'magic_attack' : 'attack',
      base: Math.round(SWORD_ATTACK[level]! * p.attack),
    });
  if (p.armour) {
    const [d, m] = WEIGHTS[p.armour.weight];
    const base = HEAVY_DEF[p.armour.slot]![level]!;
    out.push({ stat: 'defense', base: Math.round(base * d) });
    out.push({ stat: 'magic_defense', base: Math.round(base * m) });
  }
  if (p.armour && p.job !== undefined) out.push({ stat: MAIN_OF[p.job]!, base: MAIN_STAT[level]! });
  if (p.kind === 'cape')
    out.push(
      { stat: 'defense', base: CAPE_DEF[level]! },
      { stat: 'magic_defense', base: CAPE_DEF[level]! },
    );
  if (p.kind === 'belt') out.push({ stat: 'defense', base: Math.round(level / 5) });
  if (p.kind === 'ring' || p.kind === 'earring' || p.kind === 'necklace') {
    const each = Math.max(1, Math.round(level / 20));
    for (const s of ['might', 'finesse', 'arcana', 'spirit', 'vigor'])
      out.push({ stat: s, base: each });
    if (p.kind === 'necklace') out.push({ stat: 'max_hp', base: level * 1.5 });
    if (p.kind === 'earring') out.push({ stat: 'magic_defense', base: Math.round(level / 2) });
  }
  return out;
}

interface Made {
  id: number;
  key: string;
  name: string;
  level: number;
  piece: Piece;
  tierIndex: number;
}

/** Every crafted item: each piece at each crafted tier. */
export function gearItems(): Made[] {
  return PIECES.flatMap((piece, p) =>
    CRAFTED.map((c, i) => {
      const name = piece.name(c.tier);
      return {
        id: itemId(p, i),
        key: `gear_${keyOf(name)}`,
        name,
        level: c.level,
        piece,
        tierIndex: i,
      };
    }),
  );
}

export function gearStrings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const g of gearItems()) {
    out[`opening.item.${g.key}`] = g.piece.kind === 'ammo' ? `${g.name}` : g.name;
    out[`opening.item.${g.key}.about`] =
      g.piece.kind === 'ammo'
        ? `Level ${g.level} ammo, crafted by Bowyery.`
        : `Level ${g.level} gear, crafted by ${g.piece.profession[0]!.toUpperCase()}${g.piece.profession.slice(1)}.`;
  }
  return out;
}

export const GEAR_ITEM_ROWS: Row[] = rows(
  itemDefs,
  gearItems().map((g) =>
    g.piece.kind === 'ammo'
      ? {
          id: g.id,
          name: `opening.item.${g.key}`,
          description: `opening.item.${g.key}.about`,
          kind: 'ammo',
          level: g.level,
          ammo_type: g.piece.ammo,
          ammo_attack: CRAFTED[g.tierIndex]!.tier * 2,
          max_stack: 2000,
          value: Math.round(CRAFTED[g.tierIndex]!.gold / 1000),
        }
      : {
          id: g.id,
          name: `opening.item.${g.key}`,
          description: `opening.item.${g.key}.about`,
          kind: 'equipment',
          equip_type: g.piece.equip,
          grade: 'magic',
          level: g.level,
          jobs: g.piece.job !== undefined ? [g.piece.job] : [],
          weapon_type: g.piece.weapon ?? '',
          stats: statsOf(g.piece, g.level).map((s) => ({ variance: 0, ...s })),
          value: Math.round(CRAFTED[g.tierIndex]!.gold / 5),
        },
  ),
);

/** The materials of a piece's recipe at a crafted tier (crafting-numbers.md section 4). */
export function ingredientsOf(p: Piece, i: number): { item: number; quantity: number }[] {
  const c = CRAFTED[i]!;
  const [main, second, part] = p.amounts.map((a) => up(a * c.mult));
  const out: { item: number; quantity: number }[] = [];
  out.push({ item: refinedId(p.main, c.tier), quantity: main! });
  const secondItem = p.second === 'thread' ? threadId(c.tier) : refinedId(p.second, c.tier);
  out.push({ item: secondItem, quantity: p.gemSecond ? FOCUS_GEMS[i]! : second! });
  // Half the main amount of the tier below's main material (not for ammo).
  if (p.kind !== 'ammo') out.push({ item: refinedId(p.main, c.tier - 1), quantity: up(main! / 2) });
  if (part) out.push({ item: partId(PARTS_BY_LEVEL[p.group][i]!), quantity: part });
  return out;
}

export const GEAR_RECIPE_ROWS: Row[] = rows(
  craftingRecipes,
  PIECES.flatMap((p, pi) =>
    CRAFTED.map((c, i) => ({
      id: recipeId(pi, i),
      name: `opening.item.gear_${keyOf(p.name(c.tier))}`,
      profession: PROFESSIONS[p.profession],
      level: c.prof,
      product: itemId(pi, i),
      quantity: p.kind === 'ammo' ? 500 : 1,
      ingredients: ingredientsOf(p, i),
      gold: p.kind === 'ammo' ? c.gold / 10 : c.gold,
      craft_ms: 3000,
      // 30 EXP a tier for gear, 10 for ammo (crafting-numbers.md section 2).
      xp: (p.kind === 'ammo' ? 10 : 30) * c.tier,
      sort: 10_000 + pi * 10 + i,
    })),
  ),
);

export const gear: Part = {
  id: 'gear',
  write: (w) => w.saveAll([...GEAR_ITEM_ROWS, ...GEAR_RECIPE_ROWS]),
};

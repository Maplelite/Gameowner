import { creationOptions, startingKits, statDefs } from '@mmorpg/module-characters';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import { shopDefs, shopEntries } from '@mmorpg/module-shops';
import { statusDefs } from '@mmorpg/module-status-effects';
import { FIVE_STATS, ITEMS, MAPS, SHOPS } from '../ids.js';
import { SAFETY_CHARM } from './cash-shop.js';
import { SHORE_SPAWN } from './shore.js';
import { rows, type Part, type Row, type Writer } from '../write.js';

/**
 * G3, the island's items (opening.md C1, C3 island gear, C5, C6 Tidewick's shops, C8): the
 * island gear, the potions, food, tonics and other consumables, the first ammo, the shops
 * of Marta, Dorran and Wenna, the starting kit and the level gifts.
 */

/** The seconds a tonic lasts (10 minutes). */
const TONIC_MS = 600_000;
/** The short wait potions share, and the wait food shares. */
const POTION = { group: 'potion', ms: 150 } as const;
const FOOD = { group: 'food', ms: 10_000 } as const;

const part = (layer: string, name: string, palette = '') => ({
  layer,
  part: `lpc.{body}.${name}`,
  ...(palette ? { palette } : {}),
});

// ---------------------------------------------------------------- island gear

interface Gear {
  id: number;
  key: string;
  equip: string;
  level: number;
  /** What the smith charges; 0 for gifts and quest rewards. Its value is a fifth of it. */
  price: number;
  stats: { stat: string; base: number; variance?: number }[];
  look: ReturnType<typeof part>[];
  weapon?: string;
}

/**
 * The five practice weapons (opening.md C3, C5): one of each base, so a Beginner tries every
 * style before the level-10 pick. No level or stat minimum; the Beginner's job takes all five.
 */
export const PRACTICE = [
  {
    id: ITEMS.practiceSword,
    key: 'practice_sword',
    name: 'Practice Sword',
    option: 'weapon-sword',
    equip: 'weapon',
    weapon: 'sword',
    art: 'weapon_sword_longsword.longsword',
    stat: 'attack',
  },
  {
    id: ITEMS.practiceMace,
    key: 'practice_mace',
    name: 'Practice Mace',
    option: 'weapon-mace',
    equip: 'weapon',
    weapon: 'mace',
    art: 'weapon_blunt_mace.mace',
    stat: 'attack',
  },
  {
    id: ITEMS.practiceSpear,
    key: 'practice_spear',
    name: 'Practice Spear',
    option: 'weapon-spear',
    equip: 'two_handed',
    weapon: 'spear',
    art: 'weapon_polearm_spear.medium',
    stat: 'attack',
  },
  {
    id: ITEMS.practiceBow,
    key: 'practice_bow',
    name: 'Practice Bow',
    option: 'weapon-bow',
    equip: 'two_handed',
    weapon: 'bow',
    art: 'weapon_ranged_bow_normal.medium',
    stat: 'attack',
  },
  {
    id: ITEMS.practiceWand,
    key: 'practice_wand',
    name: 'Practice Wand',
    option: 'weapon-wand',
    equip: 'magic_weapon',
    weapon: 'wand',
    art: 'weapon_magic_wand.wand',
    stat: 'magic_attack',
  },
] as const;

const GEAR: Gear[] = [
  {
    id: ITEMS.fishersGaff,
    key: 'fishers_gaff',
    equip: 'weapon',
    level: 4,
    price: 300,
    weapon: 'club',
    stats: [{ stat: 'attack', base: 11, variance: 2 }],
    look: [part('weapon_main', 'weapon_blunt_mace.mace')],
  },
  {
    id: ITEMS.orchardCudgel,
    key: 'orchard_cudgel',
    equip: 'weapon',
    level: 7,
    price: 700,
    weapon: 'club',
    stats: [{ stat: 'attack', base: 14, variance: 3 }],
    look: [part('weapon_main', 'weapon_blunt_mace.mace')],
  },
  ...PRACTICE.map(({ id, key, equip, weapon, art, stat }) => ({
    id,
    key,
    equip,
    level: 1,
    price: 0,
    weapon,
    stats: [{ stat, base: 8, variance: 2 }],
    look: [part('weapon_main', art)],
  })),
  {
    id: ITEMS.sailclothShirt,
    key: 'sailcloth_shirt',
    equip: 'top',
    level: 1,
    price: 0,
    stats: [{ stat: 'defense', base: 1 }],
    // The look comes from the clothes chosen at creation.
    look: [],
  },
  {
    id: ITEMS.sailclothTrousers,
    key: 'sailcloth_trousers',
    equip: 'bottom',
    level: 1,
    price: 0,
    stats: [{ stat: 'defense', base: 1 }],
    // The look comes from the clothes chosen at creation.
    look: [],
  },
  {
    id: ITEMS.ropeSandals,
    key: 'rope_sandals',
    equip: 'boots',
    level: 1,
    price: 0,
    stats: [{ stat: 'defense', base: 1 }],
    // The look comes from the clothes chosen at creation.
    look: [],
  },
  {
    id: ITEMS.fishersCap,
    key: 'fishers_cap',
    equip: 'hat',
    level: 3,
    price: 120,
    stats: [
      { stat: 'defense', base: 2 },
      { stat: 'max_hp', base: 5 },
    ],
    look: [part('hat', 'hat_hood_cloth', 'cloth.sky')],
  },
  {
    // A reward of the side quest SQ-I2 (G5); nobody sells it.
    id: ITEMS.strawHat,
    key: 'straw_hat',
    equip: 'hat',
    level: 3,
    price: 0,
    stats: [
      { stat: 'defense', base: 2 },
      { stat: 'avoid', base: 2 },
    ],
    look: [part('hat', 'hat_hood_cloth', 'cloth.yellow')],
  },
  {
    id: ITEMS.oilskinGloves,
    key: 'oilskin_gloves',
    equip: 'gloves',
    level: 5,
    price: 150,
    stats: [
      { stat: 'defense', base: 1 },
      { stat: 'accuracy', base: 2 },
    ],
    look: [part('hands', 'arms_gloves', 'cloth.leather')],
  },
  {
    id: ITEMS.driftwoodBuckler,
    key: 'driftwood_buckler',
    equip: 'shield',
    level: 5,
    price: 150,
    stats: [{ stat: 'defense', base: 2 }],
    look: [part('shield', 'shield_round.brown')],
  },
  {
    id: ITEMS.netmendersVest,
    key: 'netmenders_vest',
    equip: 'top',
    level: 6,
    price: 250,
    stats: [
      { stat: 'defense', base: 3 },
      { stat: 'max_hp', base: 10 },
    ],
    look: [part('torso', 'torso_armour_leather', 'cloth.teal')],
  },
  {
    id: ITEMS.netmendersTrousers,
    key: 'netmenders_trousers',
    equip: 'bottom',
    level: 6,
    price: 200,
    stats: [
      { stat: 'defense', base: 2 },
      { stat: 'max_hp', base: 5 },
    ],
    look: [part('legs', 'legs_pants', 'cloth.teal')],
  },
];

/** Island gear belongs to no class and has no scroll slots (opening.md C3). */
export const GEAR_ROWS: Row[] = rows(
  itemDefs,
  GEAR.map((g) => ({
    id: g.id,
    name: `opening.item.${g.key}`,
    description: `opening.item.${g.key}.about`,
    kind: 'equipment',
    equip_type: g.equip,
    grade: 'normal',
    level: g.level,
    weapon_type: g.weapon ?? '',
    stats: g.stats.map((s) => ({ variance: 0, ...s })),
    look: g.look,
    value: Math.max(1, Math.round(g.price / 5)),
  })),
);

// ---------------------------------------------------------------- consumables

interface Consumable {
  id: number;
  key: string;
  price: number;
  level?: number;
  group: string;
  ms: number;
  stack?: number;
  effects: { type: string; params: Record<string, unknown> }[];
  about: string;
  name: string;
  /** The sale value; defaults to the price. */
  value?: number;
}

const hp = (amount: number, over_ms = 0) => ({
  type: 'combat.heal',
  params: over_ms ? { amount, over_ms } : { amount },
});
const mp = (amount: number, over_ms = 0) => ({
  type: 'characters.restore',
  params: { resource: 'mp', amount, ...(over_ms ? { over_ms } : {}) },
});

const POTIONS: Consumable[] = [
  ['petalTonic', 'Petal Tonic', hp(60), 8, 'Brings back 60 HP.'],
  ['dewdropTonic', 'Dewdrop Tonic', mp(40), 10, 'Brings back 40 MP.'],
  ['herbDraught', 'Herb Draught', hp(160), 30, 'Brings back 160 HP.'],
  ['moonwater', 'Moonwater', mp(120), 35, 'Brings back 120 MP.'],
  ['heartleafDraught', 'Heartleaf Draught', hp(360), 70, 'Brings back 360 HP.'],
  ['clearMoonwater', 'Clear Moonwater', mp(260), 80, 'Brings back 260 MP.'],
  ['lifebloomDraught', 'Lifebloom Draught', hp(700), 150, 'Brings back 700 HP.'],
  ['starwater', 'Starwater', mp(480), 160, 'Brings back 480 MP.'],
].map(([k, name, effect, price, about]) => ({
  id: ITEMS[k as keyof typeof ITEMS],
  key: snake(k as string),
  name: name as string,
  about: about as string,
  price: price as number,
  group: POTION.group,
  ms: POTION.ms,
  stack: 200,
  effects: [effect as Consumable['effects'][number]],
}));

function snake(s: string): string {
  return s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

const ELIXIR: Consumable = {
  id: ITEMS.lanternElixir,
  key: 'lantern_elixir',
  name: 'Lantern Elixir',
  about: 'Brings back half of your HP and MP. Not sold.',
  price: 0,
  value: 500,
  group: POTION.group,
  ms: POTION.ms,
  stack: 200,
  effects: [
    { type: 'combat.heal', params: { percent: 50 } },
    { type: 'characters.restore', params: { resource: 'mp', percent: 50 } },
  ],
};

/** Food heals over 10 seconds and shares a 10 second wait. */
const FOODS: Consumable[] = [
  ['fishSkewer', 'Fish Skewer', hp(250, 10_000), 12, 'Grilled fish. Heals 250 HP over 10 seconds.'],
  [
    'orchardApple',
    'Orchard Apple',
    hp(100, 10_000),
    0,
    'Crisp and sweet. Heals 100 HP over 10 seconds.',
  ],
  ['troutPie', 'Trout Pie', hp(700, 10_000), 50, 'Heals 700 HP over 10 seconds.'],
  ['spicedFlatbread', 'Spiced Flatbread', hp(700, 10_000), 50, 'Heals 700 HP over 10 seconds.'],
  ['highlandStew', 'Highland Stew', hp(1800, 10_000), 120, 'Heals 1,800 HP over 10 seconds.'],
  ['dateTagine', 'Date Tagine', hp(1800, 10_000), 120, 'Heals 1,800 HP over 10 seconds.'],
  ['pineNeedleTea', 'Pine Needle Tea', mp(500, 10_000), 60, 'Brings back 500 MP over 10 seconds.'],
  ['hibiscusTea', 'Hibiscus Tea', mp(500, 10_000), 60, 'Brings back 500 MP over 10 seconds.'],
  [
    'frostberryTea',
    'Frostberry Tea',
    mp(1200, 10_000),
    140,
    'Brings back 1,200 MP over 10 seconds.',
  ],
  ['saffronTea', 'Saffron Tea', mp(1200, 10_000), 140, 'Brings back 1,200 MP over 10 seconds.'],
].map(([k, name, effect, price, about]) => ({
  id: ITEMS[k as keyof typeof ITEMS],
  key: snake(k as string),
  name: name as string,
  about: about as string,
  price: price as number,
  value: Math.max(price as number, 4),
  group: FOOD.group,
  ms: FOOD.ms,
  stack: 100,
  effects: [effect as Consumable['effects'][number]],
}));

// ---------------------------------------------------------------- tonics

interface Tonic {
  id: number;
  key: string;
  name: string;
  about: string;
  price: number;
  level: number;
  mods: { stat: string; value: number; stage?: 'flat' | 'percent' }[];
}

const STAT_NAMES: Record<string, string> = {
  might: 'Might',
  finesse: 'Finesse',
  arcana: 'Arcana',
  spirit: 'Spirit',
  vigor: 'Vigor',
};

const TONICS: Tonic[] = [
  ...FIVE_STATS.map((stat, i) => ({
    id: ITEMS.tonicMight + i,
    key: `tonic_${stat}`,
    name: `Tonic of ${STAT_NAMES[stat]}`,
    about: `${STAT_NAMES[stat]} +5 for 10 minutes.`,
    price: 300,
    level: 1,
    mods: [{ stat, value: 5 }],
  })),
  ...FIVE_STATS.map((stat, i) => ({
    id: ITEMS.strongTonicMight + i,
    key: `strong_tonic_${stat}`,
    name: `Strong Tonic of ${STAT_NAMES[stat]}`,
    about: `${STAT_NAMES[stat]} +10 for 10 minutes. Needs level 25.`,
    price: 900,
    level: 25,
    mods: [{ stat, value: 10 }],
  })),
  {
    id: ITEMS.ironbark,
    key: 'ironbark',
    name: 'Ironbark',
    about: 'Defense and magic defense +15 for 10 minutes.',
    price: 400,
    level: 1,
    mods: [
      { stat: 'defense', value: 15 },
      { stat: 'magic_defense', value: 15 },
    ],
  },
  {
    id: ITEMS.huntersEye,
    key: 'hunters_eye',
    name: 'Hunter’s Eye',
    about: 'Accuracy +10 for 10 minutes.',
    price: 300,
    level: 1,
    mods: [{ stat: 'accuracy', value: 10 }],
  },
  {
    id: ITEMS.swiftfoot,
    key: 'swiftfoot',
    name: 'Swiftfoot',
    about: 'You walk 10 percent faster for 10 minutes.',
    price: 500,
    level: 1,
    mods: [{ stat: 'move_speed', value: 10, stage: 'percent' }],
  },
];

// ---------------------------------------------------------------- other items

interface Other {
  id: number;
  key: string;
  name: string;
  about: string;
  kind: 'consumable' | 'material' | 'misc';
  price: number;
  effects?: { type: string; params: Record<string, unknown> }[];
  stack?: number;
  /** Sold to nobody and bought by nobody (gifts). */
  sellable?: boolean;
}

const patch = (tab: string) => [{ type: 'inventory.expand', params: { tab, slots: 4 } }];

const OTHERS: Other[] = [
  {
    id: ITEMS.antidote,
    key: 'antidote',
    name: 'Antidote',
    about: 'Cleans poison out of you.',
    kind: 'consumable',
    price: 40,
    effects: [{ type: 'status-effects.cleanse', params: { category: 'poison' } }],
    stack: 100,
  },
  {
    id: ITEMS.thawingSalve,
    key: 'thawing_salve',
    name: 'Thawing Salve',
    about: 'Warms away chill and frees your feet from roots.',
    kind: 'consumable',
    price: 60,
    effects: [
      { type: 'status-effects.cleanse', params: { category: 'chill' } },
      { type: 'status-effects.cleanse', params: { category: 'root' } },
    ],
    stack: 100,
  },
  {
    id: ITEMS.lamplightScroll,
    key: 'lamplight_scroll',
    name: 'Lamplight Scroll',
    about: 'Takes you back to the town of the map you are on.',
    kind: 'consumable',
    price: 40,
    effects: [{ type: 'movement.return-to-town', params: {} }],
    stack: 100,
  },
  {
    id: ITEMS.wardingCharm,
    key: 'warding_charm',
    name: 'Warding Charm',
    about: 'Keep it in your bag. If you fall, it is used up and you lose no EXP.',
    kind: 'misc',
    price: 2500,
    stack: 20,
  },
  {
    id: ITEMS.satchelPatchUse,
    key: 'satchel_patch_use',
    name: 'Satchel Patch: Use',
    about: 'Adds 4 slots to your Use tab.',
    kind: 'consumable',
    price: 0,
    effects: patch('consumable'),
    sellable: false,
  },
  {
    id: ITEMS.satchelPatchEtc,
    key: 'satchel_patch_etc',
    name: 'Satchel Patch: Etc',
    about: 'Adds 4 slots to your Etc tab.',
    kind: 'consumable',
    price: 0,
    effects: patch('misc'),
    sellable: false,
  },
  {
    id: ITEMS.satchelPatchEquip,
    key: 'satchel_patch_equip',
    name: 'Satchel Patch: Equip',
    about: 'Adds 4 slots to your Equip tab.',
    kind: 'consumable',
    price: 0,
    effects: patch('equipment'),
    sellable: false,
  },
  {
    id: ITEMS.glassVial,
    key: 'glass_vial',
    name: 'Glass Vial',
    about: 'An empty vial. Herbalists fill them.',
    kind: 'material',
    price: 3,
    stack: 200,
  },
  {
    id: ITEMS.blankParchment,
    key: 'blank_parchment',
    name: 'Blank Parchment',
    about: 'A clean sheet for a scribe.',
    kind: 'material',
    price: 40,
    stack: 200,
  },
];

// ---------------------------------------------------------------- ammo

interface Ammo {
  id: number;
  key: string;
  name: string;
  type: 'arrow' | 'bolt' | 'throwing_star';
  attack: number;
  stack: number;
  /** Gold for a bundle of 100. */
  bundle: number;
  /**
   * The level it needs. The basic arrows and bolts need none (owner, 8 November: MapleStory
   * ammo; only better ammo later asks for levels), the star keeps the class pick's level.
   */
  level: number;
}

/** What 100 basic arrows or bolts cost: a new character's 50 gold buys a bundle. */
const BASIC_AMMO_BUNDLE = 30;
/** What a bundle cost before 8 November (the seed's old value, for `amend`). */
const OLD_AMMO_BUNDLE = 100;
/** How many arrows a new character who picks the bow starts with. */
export const STARTING_ARROWS = 300;

const AMMO_ITEMS: Ammo[] = [
  {
    id: ITEMS.woodenArrow,
    key: 'wooden_arrow',
    name: 'Wooden Arrow',
    type: 'arrow',
    attack: 0,
    stack: 2000,
    bundle: BASIC_AMMO_BUNDLE,
    level: 0,
  },
  {
    id: ITEMS.woodenBolt,
    key: 'wooden_bolt',
    name: 'Wooden Bolt',
    type: 'bolt',
    attack: 0,
    stack: 2000,
    bundle: BASIC_AMMO_BUNDLE,
    level: 0,
  },
  {
    id: ITEMS.ironStar,
    key: 'iron_star',
    name: 'Iron Star',
    type: 'throwing_star',
    attack: 2,
    stack: 500,
    bundle: 200,
    level: 10,
  },
];

// ---------------------------------------------------------------- rows

const used = (key: string, group: string, ms: number, effects: Consumable['effects']) => ({
  key,
  ...(group ? { cooldown_group: group, cooldown_ms: ms } : {}),
  effects,
});

const sellFlag = (sellable: boolean | undefined) => (sellable === false ? 'no' : 'auto');

export const USE_ROWS: Row[] = rows(useDefs, [
  ...[...POTIONS, ELIXIR, ...FOODS].map((c) => used(`i_${c.key}`, c.group, c.ms, c.effects)),
  ...TONICS.map((t) =>
    used(`i_${t.key}`, 'tonic', 0, [{ type: 'status-effects.apply', params: { status: t.key } }]),
  ),
  ...OTHERS.filter((o) => o.effects).map((o) => used(`i_${o.key}`, '', 0, o.effects!)),
]);

export const STATUS_ROWS: Row[] = rows(
  statusDefs,
  TONICS.map((t) => ({
    key: t.key,
    name: `opening.item.${t.key}`,
    description: `opening.item.${t.key}.about`,
    category: 'buff',
    duration_ms: TONIC_MS,
    stacking: 'refresh',
    cancellable: true,
    expire_on_death: false,
    modifiers: t.mods.map((m) => ({ stat: m.stat, stage: m.stage ?? 'flat', value: m.value })),
  })),
);

/** The move speed stat, so Swiftfoot has something to speed up (150 pixels a second). */
export const MOVE_SPEED: Row[] = rows(statDefs, [
  {
    key: 'move_speed',
    label: 'opening.stat.move_speed',
    description: 'opening.stat.move_speed.about',
    kind: 'base',
    default_value: 150,
    display_group: 'gear',
  },
]);

export const ITEM_ROWS: Row[] = [
  ...GEAR_ROWS,
  ...rows(itemDefs, [
    ...[...POTIONS, ELIXIR, ...FOODS].map((c) => ({
      id: c.id,
      name: `opening.item.${c.key}`,
      description: `opening.item.${c.key}.about`,
      kind: 'consumable',
      max_stack: c.stack ?? 100,
      value: c.value ?? c.price,
      use: `i_${c.key}`,
    })),
    ...TONICS.map((t) => ({
      id: t.id,
      name: `opening.item.${t.key}`,
      description: `opening.item.${t.key}.about`,
      kind: 'consumable',
      max_stack: 100,
      level: t.level,
      value: t.price,
      use: `i_${t.key}`,
    })),
    ...OTHERS.map((o) => ({
      id: o.id,
      name: `opening.item.${o.key}`,
      description: `opening.item.${o.key}.about`,
      kind: o.kind,
      max_stack: o.stack ?? 100,
      value: o.price,
      sellable: sellFlag(o.sellable),
      ...(o.effects ? { use: `i_${o.key}` } : {}),
    })),
    ...AMMO_ITEMS.map((a) => ({
      id: a.id,
      name: `opening.item.${a.key}`,
      description: `opening.item.${a.key}.about`,
      kind: 'ammo',
      ammo_type: a.type,
      ammo_attack: a.attack,
      level: a.level,
      max_stack: a.stack,
      value: Math.max(1, Math.round(a.bundle / 100)),
    })),
  ]),
];

// ---------------------------------------------------------------- shops

const LEVEL_10 = { condition: 'characters.level', params: { min: 10 } };

let entryId = 0;
const entry = (shop: number, item: number, price: number, more: Record<string, unknown> = {}) => ({
  id: shop * 100 + ++entryId,
  shop,
  item,
  price,
  ...more,
});

export const SHOP_ROWS: Row[] = (() => {
  entryId = 0;
  const store = [
    entry(SHOPS.store, ITEMS.petalTonic, 8),
    entry(SHOPS.store, ITEMS.dewdropTonic, 10),
    entry(SHOPS.store, ITEMS.fishSkewer, 12),
    entry(SHOPS.store, ITEMS.lamplightScroll, 40),
    entry(SHOPS.store, ITEMS.glassVial, 3),
    // After the class pick: ammo, in packs of 100.
    ...AMMO_ITEMS.map((a) =>
      entry(
        SHOPS.store,
        a.id,
        a.bundle,
        a.level > 0
          ? { bundle: 100, conditions: LEVEL_10, locked_text: 'opening.shop.level_10' }
          : { bundle: 100 },
      ),
    ),
  ];
  entryId = 0;
  const smithy = [
    entry(SHOPS.smithy, ITEMS.fishersGaff, 300, { grade: 'normal' }),
    entry(SHOPS.smithy, ITEMS.orchardCudgel, 700, { grade: 'normal' }),
    entry(SHOPS.smithy, ITEMS.fishersCap, 120, { grade: 'normal' }),
    entry(SHOPS.smithy, ITEMS.oilskinGloves, 150, { grade: 'normal' }),
    entry(SHOPS.smithy, ITEMS.driftwoodBuckler, 150, { grade: 'normal' }),
    entry(SHOPS.smithy, ITEMS.netmendersVest, 250, { grade: 'normal' }),
    entry(SHOPS.smithy, ITEMS.netmendersTrousers, 200, { grade: 'normal' }),
  ];
  entryId = 0;
  const herbalist = [entry(SHOPS.herbalist, ITEMS.glassVial, 3)];
  return [
    ...rows(shopDefs, [
      { id: SHOPS.store, name: 'opening.shop.store', buyback_size: 10 },
      { id: SHOPS.smithy, name: 'opening.shop.smithy', buyback_size: 10 },
      { id: SHOPS.herbalist, name: 'opening.shop.herbalist', buyback_size: 10 },
    ]),
    ...rows(
      shopEntries,
      [...store, ...smithy, ...herbalist].map((e, i) => ({ ...e, sort: i })),
    ),
  ];
})();

// ---------------------------------------------------------------- the start and the gifts

/** A bow's arrows come with the bow: only a character who picked it gets them. */
const STARTING_ARROW_ROW = {
  item: String(ITEMS.woodenArrow),
  quantity: STARTING_ARROWS,
  only_with: 'weapon-bow',
};

/** The Driftwood Club, the sailcloth set, 10 Petal and 5 Dewdrop Tonics and 50 gold. */
export const KIT: Row[] = rows(startingKits, [
  {
    key: 'default',
    // Newcomers wake on the shore below Tidewick (owner, 20 November).
    map_id: MAPS.shore,
    ...SHORE_SPAWN,
    gold: 50,
    items: [
      { item: String(ITEMS.driftwoodClub), quantity: 1, equip: true, when: 'weapon-club' },
      ...PRACTICE.map((p) => ({ item: String(p.id), quantity: 1, when: p.option })),
      STARTING_ARROW_ROW,
      { item: String(ITEMS.sailclothShirt), quantity: 1, equip: true },
      { item: String(ITEMS.sailclothTrousers), quantity: 1, equip: true },
      { item: String(ITEMS.ropeSandals), quantity: 1, equip: true },
      { item: String(ITEMS.petalTonic), quantity: 10 },
      { item: String(ITEMS.dewdropTonic), quantity: 5 },
    ],
  },
]);

/**
 * The weapon row of the creation screen: the club (worn by default) and the five practice
 * weapons. The pick decides which one the new character wears; the rest wait in the bag.
 * The part is only for the preview: weapons are not part of the starting look.
 */
export const WEAPON_OPTIONS: Row[] = rows(creationOptions, [
  {
    key: 'weapon-club',
    category: 'weapon',
    part: 'lpc.{body}.weapon_blunt_mace.mace',
    layers: ['weapon_main'],
    label: 'opening.creation.weapon-club',
    sort_order: 1000,
  },
  ...PRACTICE.map((p, i) => ({
    key: p.option,
    category: 'weapon',
    part: `lpc.{body}.${p.art}`,
    layers: ['weapon_main'],
    label: `opening.creation.${p.option}`,
    sort_order: 1001 + i,
  })),
]);

/**
 * The level gifts of the island and the first tier (opening.md C8). The Landing gift comes
 * with the ferry, the scrolls of levels 15 and 25 with enhancement.
 */
export const LEVEL_GIFTS = [
  {
    level: 5,
    items: [
      { item: ITEMS.petalTonic, quantity: 15 },
      { item: ITEMS.dewdropTonic, quantity: 15 },
    ],
  },
  {
    level: 10,
    items: [
      { item: ITEMS.herbDraught, quantity: 30 },
      { item: ITEMS.moonwater, quantity: 30 },
      { item: ITEMS.satchelPatchUse, quantity: 1 },
    ],
  },
  {
    level: 20,
    items: [
      { item: ITEMS.heartleafDraught, quantity: 40 },
      { item: ITEMS.clearMoonwater, quantity: 40 },
      { item: ITEMS.satchelPatchEtc, quantity: 1 },
      { item: ITEMS.wardingCharm, quantity: 1 },
    ],
  },
  {
    level: 30,
    items: [
      { item: ITEMS.lifebloomDraught, quantity: 50 },
      { item: ITEMS.starwater, quantity: 50 },
      { item: ITEMS.satchelPatchEquip, quantity: 1 },
    ],
  },
];

/** Warding Charms in the bag save the EXP a death costs. */
export const DEATH_CHARMS = [ITEMS.wardingCharm, SAFETY_CHARM];

/** The strings of every item, shop and tonic. */
export function itemStrings(): Record<string, string> {
  const s: Record<string, string> = {
    'opening.shop.store': 'General Store',
    'opening.shop.smithy': 'Dorran’s Smithy',
    'opening.shop.herbalist': 'Herb Garden',
    'opening.shop.level_10': 'Needs level 10.',
    'opening.stat.move_speed': 'Move speed',
    'opening.stat.move_speed.about': 'How fast you walk.',
  };
  const gear: [string, string, string][] = [
    ...PRACTICE.map((p): [string, string, string] => [
      p.key,
      p.name,
      'A light weapon to try a style with. It stays useful until you choose your path.',
    ]),
    ['fishers_gaff', 'Fisher’s Gaff', 'A hooked pole that works as well on a snail as on a fish.'],
    ['orchard_cudgel', 'Orchard Cudgel', 'Cut from an old apple bough. Heavy and honest.'],
    ['sailcloth_shirt', 'Sailcloth Shirt', 'A plain shirt of sailcloth.'],
    ['sailcloth_trousers', 'Sailcloth Trousers', 'Plain trousers of sailcloth.'],
    ['rope_sandals', 'Rope Sandals', 'Sandals with rope soles.'],
    ['fishers_cap', 'Fisher’s Cap', 'Keeps the spray out of your eyes.'],
    ['straw_hat', 'Straw Hat', 'A wide straw hat. A gift for a good deed.'],
    ['oilskin_gloves', 'Oilskin Gloves', 'Gloves that grip a wet rope.'],
    ['driftwood_buckler', 'Driftwood Buckler', 'A small round shield of driftwood planks.'],
    ['netmenders_vest', 'Netmender’s Vest', 'A tough vest for working with nets.'],
    ['netmenders_trousers', 'Netmender’s Trousers', 'Trousers with deep pockets.'],
  ];
  s['opening.creation.weapon-club'] = 'Driftwood club';
  for (const p of PRACTICE) s[`opening.creation.${p.option}`] = p.name;
  for (const [k, name, about] of gear) {
    s[`opening.item.${k}`] = name;
    s[`opening.item.${k}.about`] = about;
  }
  for (const c of [...POTIONS, ELIXIR, ...FOODS]) {
    s[`opening.item.${c.key}`] = c.name;
    s[`opening.item.${c.key}.about`] = c.about;
  }
  for (const t of TONICS) {
    s[`opening.item.${t.key}`] = t.name;
    s[`opening.item.${t.key}.about`] = t.about;
  }
  for (const o of OTHERS) {
    s[`opening.item.${o.key}`] = o.name;
    s[`opening.item.${o.key}.about`] = o.about;
  }
  for (const a of AMMO_ITEMS) {
    s[`opening.item.${a.key}`] = a.name;
    const what =
      a.type === 'throwing_star'
        ? 'A throwing star for throwing.'
        : a.type === 'arrow'
          ? 'An arrow for bows. A bow uses up one with every shot.'
          : 'A bolt for crossbows. A crossbow uses up one with every shot.';
    s[`opening.item.${a.key}.about`] = a.level > 0 ? `${what} Needs level ${a.level}.` : what;
  }
  return s;
}

/**
 * A world made before 8 November has the arrows and bolts as the first seed wrote them: level
 * 10, a level-10 shop entry and a bundle of 100 gold, so a new bow character could shoot
 * nothing (owner: "Im using a bow weapon and it only does melee damage"). This puts the
 * basic ones right while each field still holds the old value, and gives the starting kit its
 * arrows; an editor change stays.
 */
async function mendAmmo(w: Writer): Promise<void> {
  const basic = AMMO_ITEMS.filter((a) => a.level === 0);
  for (const a of basic) {
    await w.amend(itemDefs, a.id, (row) => (row.level === 10 ? { ...row, level: 0 } : undefined));
  }
  const ids = new Set(basic.map((a) => a.id));
  for (const [def, row] of SHOP_ROWS) {
    if (def !== shopEntries || !ids.has(row.item as number)) continue;
    await w.amend(shopEntries, row.id as number, (e) => {
      const old = JSON.stringify(LEVEL_10);
      const next = { ...e };
      if (JSON.stringify(e.conditions) === old) {
        next.conditions = null;
        if (e.locked_text === 'opening.shop.level_10') next.locked_text = '';
      }
      if (e.price === OLD_AMMO_BUNDLE) next.price = BASIC_AMMO_BUNDLE;
      return next;
    });
  }
  await w.amend(startingKits, 'default', (kit) => {
    const items = (kit.items ?? []) as { item: string; only_with?: string }[];
    if (items.some((i) => i.item === STARTING_ARROW_ROW.item && i.only_with !== undefined)) {
      return undefined;
    }
    return { ...kit, items: [...items, STARTING_ARROW_ROW] };
  });
}

export const islandItems: Part = {
  id: 'island-items',
  async write(w: Writer) {
    await w.saveAll([
      ...MOVE_SPEED,
      ...STATUS_ROWS,
      ...USE_ROWS,
      ...ITEM_ROWS,
      ...SHOP_ROWS,
      ...KIT,
      ...WEAPON_OPTIONS,
    ]);
    await mendAmmo(w);
  },
};

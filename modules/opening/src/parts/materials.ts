import { craftingProfessions, craftingRecipes } from '@mmorpg/module-crafting';
import { itemDefs } from '@mmorpg/module-items';
import { rows, type Part, type Row } from '../write.js';

/**
 * The crafting materials and their processing (owner, 19 November: "Import all of them"; the
 * Project's plans/crafting.md, crafting-numbers.md and crafting-recipes.md, copied to
 * docs/game/design/plans/). Monsters drop raw materials of their tier; the eight professions
 * turn 10 raw and gold into 1 refined (no level gate, no profession EXP). Every number here is
 * editable content: the editor's Crafting tab and Items.
 *
 * Ids: raw materials 20000 + kind * 100 + tier, refined 21000 + kind * 100 + tier, threads
 * 21800 + tier, parts 22000 on, catalysts 22100 + group * 10 + tier; professions 1 to 8;
 * processing recipes 1000 + kind * 100 + tier (threads 1800 + tier).
 */

/** The ten tiers, one per ten levels (tier 1: levels 10 to 19 … tier 10: level 100). */
export const TIERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** The professions (crafting.md section 2), by id. */
export const PROFESSIONS = {
  forging: 1,
  bladecraft: 2,
  bowyery: 3,
  hidecraft: 4,
  weaving: 5,
  spellcraft: 6,
  gemcraft: 7,
  scribing: 8,
} as const;

const PROFESSION_NAMES: Record<keyof typeof PROFESSIONS, [string, string]> = {
  forging: ['Forging', 'Smelts ore into ingots; forges heavy armour, shields and Reach weapons.'],
  bladecraft: ['Bladecraft', 'Makes every Blade weapon and the glowsword.'],
  bowyery: ['Bowyery', 'Saws logs into planks; makes bows, crossbows, slingshots and their ammo.'],
  hidecraft: ['Hidecraft', 'Tans hides and scales into leather; makes medium armour and belts.'],
  weaving: ['Weaving', 'Spins fibre into cloth and thread; makes robes, capes and cloth hats.'],
  spellcraft: [
    'Spellcraft',
    'Draws essence into crystals; makes staves, wands, canes and crystals.',
  ],
  gemcraft: ['Gemcraft', 'Cuts rough gems; makes rings, necklaces and earrings.'],
  scribing: ['Scribing', 'Grinds bone into dust; writes enhancement scrolls.'],
};

/** Profession EXP to the next level, levels 1 to 19 (crafting-numbers.md section 2). */
export const PROFESSION_EXP = [
  150, 250, 400, 600, 850, 1150, 1500, 1900, 2400, 3000, 3700, 4500, 5400, 6400, 7500, 8700, 10_000,
  11_500, 13_000,
];

/**
 * The eight material kinds, each raw → refined by its profession, one name per tier
 * (crafting-recipes.md section 1). Index 0 is tier 1.
 */
export const KINDS = [
  {
    id: 'ore',
    profession: 'forging',
    raw: [
      'Copper',
      'Bronze',
      'Iron',
      'Steel',
      'Silver',
      'Brass',
      'Gold',
      'Shadowsteel',
      'Emberite',
      'Starsteel',
    ].map((m) => `${m} Ore`),
    refined: [
      'Copper',
      'Bronze',
      'Iron',
      'Steel',
      'Silver',
      'Brass',
      'Gold',
      'Shadowsteel',
      'Emberite',
      'Starsteel',
    ].map((m) => `${m} Ingot`),
  },
  {
    id: 'hide',
    profession: 'hidecraft',
    raw: [
      'Thin Hide',
      'Light Hide',
      'Thick Hide',
      'Frost Hide',
      'Desert Hide',
      'Shark Hide',
      'Bog Hide',
      'Drake Hide',
      'Dragon Hide',
      'Star Hide',
    ],
    refined: [
      'Soft Leather',
      'Tanned Leather',
      'Thick Leather',
      'Hardened Leather',
      'Desert Leather',
      'Sharkskin',
      'Bog Leather',
      'Drakeskin',
      'Dragonhide',
      'Starhide',
    ],
  },
  {
    id: 'scales',
    profession: 'hidecraft',
    raw: [
      'Small Scales',
      'Snake Scales',
      'Marsh Scales',
      'Frost Scales',
      'Sand Scales',
      'Sea Scales',
      'Bog Scales',
      'Drake Scales',
      'Dragon Scales',
      'Star Scales',
    ],
    refined: [
      'Scaled Soft Leather',
      'Scaled Tanned Leather',
      'Scaled Thick Leather',
      'Scaled Hardened Leather',
      'Scaled Desert Leather',
      'Scaled Sharkskin',
      'Scaled Bog Leather',
      'Scaled Drakeskin',
      'Scaled Dragonhide',
      'Scaled Starhide',
    ],
  },
  {
    id: 'fibre',
    profession: 'weaving',
    raw: [
      'Flax',
      'Cotton Boll',
      'Wool Tuft',
      'Frost Wool',
      'Silk Cocoon',
      'Sea Fibre',
      'Fine Cocoon',
      'Gloom Silk',
      'Ember Silk',
      'Star Silk',
    ],
    refined: [
      'Linen',
      'Cotton',
      'Wool Cloth',
      'Felt',
      'Silk',
      'Sailcloth',
      'Fine Silk',
      'Gloomweave',
      'Emberweave',
      'Starweave',
    ],
  },
  {
    id: 'log',
    profession: 'bowyery',
    raw: [
      'Pine Log',
      'Oak Log',
      'Ash Log',
      'Frostwood Log',
      'Palm Log',
      'Driftwood Log',
      'Marble Log',
      'Blackwood Log',
      'Ember Log',
      'Sky Log',
    ],
    refined: [
      'Pine Plank',
      'Oak Plank',
      'Ash Plank',
      'Frostwood Plank',
      'Palmwood Plank',
      'Driftwood Plank',
      'Marblewood Plank',
      'Blackwood Plank',
      'Emberwood Plank',
      'Skywood Plank',
    ],
  },
  {
    id: 'essence',
    profession: 'spellcraft',
    raw: [
      'Faint',
      'Pale',
      'Clear',
      'Frost',
      'Sun',
      'Tide',
      'Bright',
      'Shadow',
      'Ember',
      'Star',
    ].map((e) => `${e} Essence`),
    refined: [
      'Dim',
      'Pale',
      'Clear',
      'Frost',
      'Sun',
      'Tide',
      'Bright',
      'Shadow',
      'Ember',
      'Star',
    ].map((e) => `${e} Crystal`),
  },
  {
    id: 'bone',
    profession: 'scribing',
    raw: [
      'Brittle',
      'Old',
      'Sturdy',
      'Frozen',
      'Sun-bleached',
      'Drowned',
      'Grave',
      'Shadow',
      'Charred',
      'Star',
    ].map((b) => `${b} Bone`),
    refined: [
      'Brittle',
      'Old',
      'Sturdy',
      'Frozen',
      'Sun-bleached',
      'Drowned',
      'Grave',
      'Shadow',
      'Charred',
      'Star',
    ].map((b) => `${b} Bone Dust`),
  },
  {
    id: 'gem',
    profession: 'gemcraft',
    raw: [
      'Garnet',
      'Amethyst',
      'Aquamarine',
      'Emerald',
      'Opal',
      'Sapphire',
      'Topaz',
      'Diamond',
      'Black Crystal',
      'Star Diamond',
    ].map((g) => `Rough ${g}`),
    refined: [
      'Garnet',
      'Amethyst',
      'Aquamarine',
      'Emerald',
      'Opal',
      'Sapphire',
      'Topaz',
      'Diamond',
      'Black Crystal',
      'Star Diamond',
    ],
  },
] as const;

export type KindId = (typeof KINDS)[number]['id'];
const kindIndex = (k: KindId) => KINDS.findIndex((x) => x.id === k);
/** A kind's raw and refined names at a tier. */
const nameAt = (list: readonly string[], tier: number): string => list[tier - 1]!;

/** A raw material's item id. */
export const rawId = (k: KindId, tier: number) => 20000 + kindIndex(k) * 100 + tier;
/** A refined material's item id (a cut gem for the gem kind). */
export const refinedId = (k: KindId, tier: number) => 21000 + kindIndex(k) * 100 + tier;
/** A thread's item id (spun from that tier's cloth). */
export const threadId = (tier: number) => 21800 + tier;

/** The thread of each tier: "<cloth> Thread". */
const threadName = (tier: number) => `${nameAt(KINDS[kindIndex('fibre')]!.refined, tier)} Thread`;

/**
 * Monster parts (crafting.md section 4), untiered: a Fang is a Fang. `tier` sets its sale price
 * (the band it mostly drops in).
 */
export const PARTS = [
  ['fang', 'Fang', 2],
  ['claw', 'Claw', 4],
  ['tusk', 'Tusk', 2],
  ['horn', 'Horn', 3],
  ['whisker', 'Whisker', 2],
  ['sap', 'Sap', 2],
  ['seed', 'Seed', 3],
  ['venom_sac', 'Venom Sac', 2],
  ['wing_dust', 'Wing Dust', 4],
  ['webbed_foot', 'Webbed Foot', 6],
  ['fin', 'Fin', 6],
  ['tooth', 'Tooth', 6],
  ['dragon_fang', 'Dragon Fang', 10],
  ['feather', 'Feather', 2],
  ['wing_membrane', 'Wing Membrane', 8],
  ['scrap', 'Scrap', 2],
  ['knuckle_bone', 'Knuckle Bone', 8],
  ['core_stone', 'Core Stone', 4],
  ['lock_plate', 'Lock Plate', 8],
  ['gear', 'Gear', 6],
  ['sugar_crystal', 'Sugar Crystal', 6],
  ['grave_linen', 'Grave Linen', 7],
  ['ectoplasm', 'Ectoplasm', 8],
  ['slime_gel', 'Slime Gel', 3],
  ['lamp_shard', 'Lamp Shard', 7],
  ['eye', 'Eye', 8],
  ['tail', 'Tail', 3],
  ['badge', 'Badge', 4],
  ['covenant_sigil', 'Covenant Sigil', 8],
] as const;

export type PartKey = (typeof PARTS)[number][0];
export const partId = (key: PartKey) => 22000 + PARTS.findIndex((p) => p[0] === key);

/** The catalysts (crafting-boosters.md section 1): one kind per equipment group. */
export const CATALYSTS = [
  ['one_handed', 'One-Handed Weapon Catalyst'],
  ['two_handed', 'Two-Handed Weapon Catalyst'],
  ['ranged', 'Ranged Weapon Catalyst'],
  ['armour', 'Armour Catalyst'],
  ['accessory', 'Accessory Catalyst'],
] as const;
/** Catalysts come in the five crafted tiers (levels 20, 40, 60, 80, 100). */
export const CRAFTED_TIERS = [2, 4, 6, 8, 10] as const;
export const catalystId = (group: number, tier: number) => 22100 + group * 10 + tier;

const levelOfTier = (tier: number) => tier * 10;
const key = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

interface Made {
  id: number;
  key: string;
  name: string;
  about: string;
  value: number;
}

/** Every material item, with its name, its line of text and its sale price (section 10). */
export function materialItems(): Made[] {
  const out: Made[] = [];
  KINDS.forEach((k) => {
    for (const t of TIERS) {
      const raw = nameAt(k.raw, t);
      const refined = nameAt(k.refined, t);
      const gem = k.id === 'gem';
      out.push({
        id: rawId(k.id, t),
        key: `mat_${key(raw)}`,
        name: raw,
        about: gem
          ? `A rough gem from monsters of levels ${levelOfTier(t)} to ${levelOfTier(t) + 9}. Gemcraft cuts five into one.`
          : `Tier ${t} ${k.id}, dropped by monsters of levels ${levelOfTier(t)} to ${levelOfTier(t) + 9}. Ten make one ${refined}.`,
        value: (gem ? 300 : 5) * t * t,
      });
      out.push({
        id: refinedId(k.id, t),
        key: `mat_${key(refined)}${gem ? '_cut' : ''}`,
        name: refined,
        about: gem
          ? `A cut gem for crafting tier ${t}. Added to a craft, it gives a bonus stat.`
          : `Tier ${t} crafting material, made from ten ${raw}.`,
        value: (gem ? 1800 : 70) * t * t,
      });
    }
  });
  for (const t of TIERS)
    out.push({
      id: threadId(t),
      key: `mat_${key(threadName(t))}`,
      name: threadName(t),
      about: `Tier ${t} thread, three spun from one ${nameAt(KINDS[kindIndex('fibre')]!.refined, t)}.`,
      value: 25 * t * t,
    });
  for (const [k, name, t] of PARTS)
    out.push({
      id: partId(k),
      key: `part_${k}`,
      name,
      about: 'A monster part, used in crafting.',
      value: 15 * t * t,
    });
  CATALYSTS.forEach(([, name], g) => {
    for (const t of CRAFTED_TIERS)
      out.push({
        id: catalystId(g, t),
        key: `cat_${key(name)}_${t}`,
        name: `${name} (Lv ${levelOfTier(t)})`,
        about: `Added to a level ${levelOfTier(t)} craft or lower, the piece rolls its grade and bonus stats like a drop.`,
        value: 1000 * t * t,
      });
  });
  return out;
}

const textKey = (k: string) => `opening.item.${k}`;

export function materialStrings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of materialItems()) {
    out[textKey(m.key)] = m.name;
    out[`${textKey(m.key)}.about`] = m.about;
  }
  for (const [k, [name, about]] of Object.entries(PROFESSION_NAMES)) {
    out[`opening.profession.${k}`] = name;
    out[`opening.profession.${k}.about`] = about;
  }
  return out;
}

export const MATERIAL_ROWS: Row[] = rows(
  itemDefs,
  materialItems().map((m) => ({
    id: m.id,
    name: textKey(m.key),
    description: `${textKey(m.key)}.about`,
    kind: 'material',
    max_stack: 1000,
    value: m.value,
    sellable: 'auto',
  })),
);

export const PROFESSION_ROWS: Row[] = rows(
  craftingProfessions,
  Object.entries(PROFESSIONS).map(([k, id]) => ({
    id,
    name: `opening.profession.${k}`,
    description: `opening.profession.${k}.about`,
    kind: 'crafting',
    max_level: 20,
    xp_table: PROFESSION_EXP,
  })),
);

/**
 * Processing (crafting-numbers.md section 3): 10 raw + 50 × tier² gold → 1 refined; 1 cloth →
 * 3 thread for 20 × tier²; 5 rough gems → 1 cut for 200 × tier². No level gate, no EXP.
 */
export const PROCESSING_ROWS: Row[] = rows(craftingRecipes, [
  ...KINDS.flatMap((k, i) =>
    TIERS.map((t) => {
      const gem = k.id === 'gem';
      return {
        id: 1000 + i * 100 + t,
        name: `opening.item.mat_${key(nameAt(k.refined, t))}${gem ? '_cut' : ''}`,
        profession: PROFESSIONS[k.profession],
        level: 1,
        product: refinedId(k.id, t),
        quantity: 1,
        ingredients: [{ item: rawId(k.id, t), quantity: gem ? 5 : 10 }],
        gold: (gem ? 200 : 50) * t * t,
        craft_ms: 3000,
        xp: 0,
        sort: i * 100 + t,
      };
    }),
  ),
  ...TIERS.map((t) => ({
    id: 1800 + t,
    name: `opening.item.mat_${key(threadName(t))}`,
    profession: PROFESSIONS.weaving,
    level: 1,
    product: threadId(t),
    quantity: 3,
    ingredients: [{ item: refinedId('fibre', t), quantity: 1 }],
    gold: 20 * t * t,
    craft_ms: 3000,
    xp: 0,
    sort: 800 + t,
  })),
]);

export const materials: Part = {
  id: 'materials',
  write: (w) => w.saveAll([...MATERIAL_ROWS, ...PROFESSION_ROWS, ...PROCESSING_ROWS]),
};

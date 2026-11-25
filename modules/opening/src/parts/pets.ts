import { cashEntries as entries } from '@mmorpg/module-cash-shop';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import type { PetsApi } from '@mmorpg/module-pets';
import { eggs, species } from '@mmorpg/module-pets';
import { statusDefs } from '@mmorpg/module-status-effects';
import { summonDefs } from '@mmorpg/module-summons';
import { rows, type Part, type Row } from '../write.js';

/**
 * KichiTale's pets for the beta (B7.9; owner, 9 November, TWOM's design): a Pet Egg in the cash
 * shop's Pet tab hatches a cat, a puppy or a fox at three rarities (75%, 20%, 5%). Each follows
 * its owner, adds a little to their stats and has its skills: buffs on the owner, a scratch or a
 * hiss on the owner's target. Upgrade Stones go into the rarity's slots; a Lucky Charm raises the
 * chance, a Slot Guard keeps the slot on a failure. The Item Pouch and Gold Magnet let the pet
 * pick up loot; a Pet Name Tag renames one. The looks are the LPC monster sheets (credited in
 * packages/client-web/public/assets/lpc-monsters/CREDITS.md): no art is made here.
 */

export const PET_IDS = {
  egg: 7800,
  stone: 7801,
  charm: 7802,
  guard: 7803,
  pouch: 7804,
  magnet: 7805,
  nameTag: 7806,
} as const;

const SUMMON = 900;
const key = (s: string) => `opening.pet.${s}`;

const PETS = [
  { id: 1, key: 'cat', name: 'Cat', sheet: 'cat-ginger', stat: 'finesse', skill: 'pet_scratch' },
  { id: 2, key: 'puppy', name: 'Puppy', sheet: 'dog-shiba', stat: 'vigor', skill: 'pet_guard' },
  { id: 3, key: 'fox', name: 'Fox', sheet: 'fox-bright', stat: 'arcana', skill: 'pet_hiss' },
] as const;

/** The pets' skills (owner: "set or rolled at random as the editor says"). */
const SKILLS: Record<string, { name: string; on: 'owner' | 'enemy'; cooldown: number }> = {
  pet_cheer: { name: 'Cheer', on: 'owner', cooldown: 60_000 },
  pet_guard: { name: 'Guard', on: 'owner', cooldown: 45_000 },
  pet_swift: { name: 'Swift Paws', on: 'owner', cooldown: 60_000 },
  pet_scratch: { name: 'Scratch', on: 'enemy', cooldown: 12_000 },
  pet_hiss: { name: 'Hiss', on: 'enemy', cooldown: 20_000 },
};

const GOODS: { id: number; key: string; name: string; about: string; price: number }[] = [
  {
    id: PET_IDS.egg,
    key: 'egg',
    name: 'Pet Egg',
    about:
      'Hatches a Cat, a Puppy or a Fox. Common 75%, Rare 20%, Legendary 5%. Rarer pets give more and have more skills and upgrade slots.',
    price: 2400,
  },
  {
    id: PET_IDS.stone,
    key: 'stone',
    name: 'Pet Upgrade Stone',
    about: 'Upgrades a pet: +1 for one stone, +2 for three, +3 for six. Works half the time.',
    price: 300,
  },
  {
    id: PET_IDS.charm,
    key: 'charm',
    name: 'Pet Lucky Charm',
    about: 'Used with an upgrade: +20% to its chance.',
    price: 500,
  },
  {
    id: PET_IDS.guard,
    key: 'guard',
    name: 'Pet Slot Guard',
    about: 'Used with an upgrade: if it fails, the slot is kept.',
    price: 700,
  },
  {
    id: PET_IDS.pouch,
    key: 'pouch',
    name: 'Item Pouch',
    about: 'Kept in your bag: your pet picks up your items.',
    price: 2500,
  },
  {
    id: PET_IDS.magnet,
    key: 'magnet',
    name: 'Gold Magnet',
    about: 'Kept in your bag: your pet picks up your gold.',
    price: 1500,
  },
  {
    id: PET_IDS.nameTag,
    key: 'name_tag',
    name: 'Pet Name Tag',
    about: 'Renames one of your pets.',
    price: 1000,
  },
];

export const PET_ROWS: Row[] = [
  ...rows(statusDefs, [
    {
      key: 'pet_cheer',
      name: key('skill.pet_cheer'),
      category: 'buff',
      duration_ms: 30_000,
      modifiers: [{ stat: 'attack', stage: 'flat', value: 5 }],
    },
    {
      key: 'pet_guard',
      name: key('skill.pet_guard'),
      category: 'buff',
      duration_ms: 20_000,
      modifiers: [{ stat: 'defense', stage: 'flat', value: 15 }],
    },
    {
      key: 'pet_swift',
      name: key('skill.pet_swift'),
      category: 'buff',
      duration_ms: 30_000,
      modifiers: [{ stat: 'move_speed', stage: 'percent', value: 10 }],
    },
    {
      key: 'pet_scratch',
      name: key('skill.pet_scratch'),
      category: 'damage_over_time',
      duration_ms: 3000,
      tick_ms: 1000,
      tick_damage: 15,
      damage_kind: 'physical',
    },
    {
      key: 'pet_hiss',
      name: key('skill.pet_hiss'),
      category: 'crowd_control',
      duration_ms: 1500,
      blocks: ['move'],
    },
  ]),
  ...rows(
    summonDefs,
    PETS.map((p) => ({
      id: SUMMON + p.id,
      name: key(p.key),
      sprite: `sheet:${p.sheet}`,
      kind: 'follower',
      lifespan_ms: 0,
      invulnerable: true,
      basic_weight: 0,
      radius: 10,
      speed: 180,
      follow_distance: 40,
    })),
  ),
  ...rows(
    species,
    PETS.map((p) => ({
      id: p.id,
      name: key(p.key),
      summon: SUMMON + p.id,
      stats: [{ stat: p.stat, value: 2 }],
      skills: [
        ...Object.entries(SKILLS).map(([status, s]) => ({
          name: key(`skill.${status}`),
          status,
          on: s.on,
          cooldown_ms: s.cooldown,
          always: status === p.skill,
        })),
      ],
    })),
  ),
  ...rows(eggs, [
    {
      item: PET_IDS.egg,
      hatches: PETS.flatMap((p) => [
        { species: p.id, rarity: 'common', weight: 75 },
        { species: p.id, rarity: 'rare', weight: 20 },
        { species: p.id, rarity: 'legendary', weight: 5 },
      ]),
    },
  ]),
  ...rows(useDefs, [{ key: 'pet_hatch', effects: [{ type: 'pets.hatch', params: {} }] }]),
  ...rows(
    itemDefs,
    GOODS.map((g) => ({
      id: g.id,
      name: key(g.key),
      description: key(`${g.key}.about`),
      kind: g.id === PET_IDS.egg ? 'consumable' : 'misc',
      max_stack: g.id === PET_IDS.pouch || g.id === PET_IDS.magnet ? 1 : 100,
      value: 1,
      ...(g.id === PET_IDS.egg ? { use: 'pet_hatch' } : {}),
    })),
  ),
  ...rows(
    entries,
    GOODS.map((g, i) => ({ id: g.id, tab: 'pet', item: g.id, price: g.price, sort: 500 + i })),
  ),
];

export function petStrings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of PETS) out[key(p.key)] = p.name;
  for (const [status, s] of Object.entries(SKILLS)) out[key(`skill.${status}`)] = s.name;
  for (const g of GOODS) {
    out[key(g.key)] = g.name;
    out[key(`${g.key}.about`)] = g.about;
  }
  return out;
}

export const pets: Part = {
  id: 'pets',
  async write(w) {
    if (!w.ctx.modules.has('pets')) return;
    await w.saveAll(PET_ROWS);
  },
  async settings(ctx) {
    await ctx.modules.api<PetsApi>('pets')?.seedSettings({
      upgradeItem: PET_IDS.stone,
      supportItem: PET_IDS.charm,
      saverItem: PET_IDS.guard,
      itemPouch: PET_IDS.pouch,
      goldMagnet: PET_IDS.magnet,
      nameTag: PET_IDS.nameTag,
      upgradeStats: ['might', 'finesse', 'arcana', 'spirit', 'vigor'],
    });
  },
};

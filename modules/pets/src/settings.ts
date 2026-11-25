import { z } from '@mmorpg/sdk';

/** The three rarities (owner, 9 November: "three rarities (not two)"). */
export const RARITIES = ['common', 'rare', 'legendary'] as const;
export type Rarity = (typeof RARITIES)[number];

const perRarity = (values: [number, number, number], what: string) =>
  z.array(z.number().int().nonnegative()).length(3).default(values).describe(what);

/** pets' settings (B7.9; every number is the owner's to change). */
export const settingsSchema = z.object({
  enabled: z.boolean().default(true).describe('Pets can be hatched, summoned and upgraded.'),
  slots: perRarity([3, 5, 7], 'Upgrade slots of a common, a rare and a legendary pet.'),
  skillCount: perRarity([1, 2, 3], 'Skills a common, a rare and a legendary pet has.'),
  statPercent: perRarity(
    [100, 150, 200],
    'Percent of its species’ stats a common, a rare and a legendary pet gives its owner.',
  ),
  upgradeItem: z
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe('The item an upgrade uses (0: upgrades are off).'),
  /** How many upgrade items each size of upgrade costs (owner: 1 for +1, 3 for +2, 6 for +3). */
  upgradeCost: z
    .array(z.number().int().positive())
    .length(3)
    .default([1, 3, 6])
    .describe('Upgrade items for a +1, a +2 and a +3 upgrade.'),
  successPercent: z
    .number()
    .min(0)
    .max(100)
    .default(50)
    .describe('The chance an upgrade works (owner: "the chance is always 50%").'),
  supportEnabled: z.boolean().default(true).describe('A support item can raise the chance.'),
  supportItem: z.number().int().nonnegative().default(0).describe('The support item.'),
  supportPercent: z
    .number()
    .min(0)
    .max(100)
    .default(20)
    .describe('How much the support item adds to the chance.'),
  saverEnabled: z
    .boolean()
    .default(true)
    .describe('A slot-saving item keeps the slot when an upgrade fails.'),
  saverItem: z.number().int().nonnegative().default(0).describe('The slot-saving item.'),
  freePercent: z
    .number()
    .min(0)
    .max(100)
    .default(2)
    .describe('The chance a working upgrade gives one more free upgrade slot.'),
  upgradeStats: z
    .array(z.string().min(1))
    .default(['str', 'dex', 'int', 'luk'])
    .describe('The stats an upgrade adds to, one picked at random.'),
  turnInItems: perRarity(
    [1, 3, 6],
    'Upgrade items a common, a rare and a legendary pet gives when turned in.',
  ),
  maxPets: z.number().int().positive().max(200).default(24).describe('Pets a character may keep.'),
  itemPouch: z
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe('Carried in the bag, the pet picks up its owner’s items (0: always).'),
  goldMagnet: z
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe('Carried in the bag, the pet picks up its owner’s gold (0: always).'),
  nameTag: z
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe('The item a rename uses up (0: renaming is free).'),
  lootEveryMs: z
    .number()
    .int()
    .min(200)
    .default(600)
    .describe('How often the pet picks up one thing, in milliseconds.'),
});

export type PetsSettings = z.output<typeof settingsSchema>;

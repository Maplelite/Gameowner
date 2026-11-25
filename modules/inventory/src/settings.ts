import { z } from '@mmorpg/sdk';

/** inventory settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /** Storage (owner, 18 November): each character's own, at the storage keeper. */
  storage: z
    .object({
      slots: z
        .number()
        .int()
        .positive()
        .max(1000)
        .default(24)
        .describe('Storage slots to start with.'),
      maxSlots: z
        .number()
        .int()
        .positive()
        .max(1000)
        .default(96)
        .describe('The most storage slots expansions can reach.'),
      fee: z
        .number()
        .int()
        .nonnegative()
        .default(10)
        .describe('Gold for each item stored (owner: a small fee).'),
    })
    .prefault({}),
  /** The bank (owner, 18 November): shared by every character of the account, at the same keeper. */
  bank: z
    .object({
      slots: z
        .number()
        .int()
        .positive()
        .max(1000)
        .default(24)
        .describe('Bank slots to start with.'),
      maxSlots: z
        .number()
        .int()
        .positive()
        .max(1000)
        .default(96)
        .describe('The most bank slots expansions can reach.'),
      fee: z
        .number()
        .int()
        .nonnegative()
        .default(10)
        .describe('Gold for each item put in the bank (owner: a small fee).'),
    })
    .prefault({}),
  /** Items that expire (B6.3b). */
  expiry: z
    .object({
      sweepSeconds: z
        .number()
        .int()
        .min(1)
        .max(3600)
        .default(10)
        .describe(
          'How often expired items are cleared from storage and from the bags of players who are away. Items in a bag in play go the moment their time is up.',
        ),
    })
    .prefault({}),
  /** The stat an ammo's attack value adds to, for the one attack it is spent on (2.16). */
  ammoAttackStat: z
    .string()
    .min(1)
    .default('attack')
    .describe('The stat ammo attack adds to for the shot it is spent on.'),
  /**
   * The item ledger (design 2.20.3, Review D19): stacks below this grade are summed up
   * without their instance ids; unique items always keep theirs. Empty: every stack is
   * summed up.
   */
  ledgerStackGrade: z
    .string()
    .default('rare')
    .describe('Stacks of this grade and up keep their instance ids in the item ledger.'),
  /**
   * Protection charms (owner, pve-death-respawn: a charm item prevents the EXP loss; design
   * 5.2.4): a character that dies with one of these items in its bag uses one up, first in
   * this order, and loses no EXP. None listed: every death costs its EXP.
   */
  deathCharms: z
    .array(z.number().int().positive())
    .max(20)
    .default([])
    .describe('Items that, kept in the bag, are used up on death so it costs no EXP.'),
  /**
   * Gift boxes at milestone levels (owner, level-up-rewards: up to about 30): reaching a
   * level puts its items in the bag, once per character. A bag too full keeps the gift
   * waiting until the character next enters the world with room.
   */
  levelGifts: z
    .array(
      z.object({
        level: z.number().int().min(2),
        items: z
          .array(
            z.object({
              item: z.number().int().positive(),
              quantity: z.number().int().positive().max(10_000).default(1),
            }),
          )
          .min(1),
      }),
    )
    .max(200)
    .default([])
    .describe('Items given once when a character reaches a level (gift boxes).'),
});

export type InventorySettings = z.output<typeof settingsSchema>;

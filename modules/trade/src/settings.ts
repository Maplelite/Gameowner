import { z } from '@mmorpg/sdk';

/** trade's settings (Settings → trade in the editor). */
export const settingsSchema = z.object({
  enabled: z.boolean().default(true).describe('Players can trade face to face.'),
  /**
   * The global gold tax (owner, 7 November: "Global tax rate on auction house, trades and wherever
   * players can give each other gold ... down to .01 decimal"): a percent with two decimals, 0 off.
   */
  goldTax: z
    .number()
    .min(0)
    .max(100)
    .multipleOf(0.01)
    .default(0)
    .describe(
      'The gold tax, in percent with up to two decimals (for example 2.75), taken from all gold passing between players: trades, the auction house, mail. 0 turns it off. 2.75 takes 27 gold of 1,000.',
    ),
  maxGold: z
    .number()
    .int()
    .min(0)
    .max(2_000_000_000)
    .default(2_000_000_000)
    .describe('The most gold one player can put in one trade.'),
  maxItems: z.number().int().min(1).max(24).default(9).describe('Item places on each side.'),
  minLevel: z
    .number()
    .int()
    .min(1)
    .max(999)
    .default(1)
    .describe('The level a player needs to trade.'),
  inviteSeconds: z
    .number()
    .int()
    .min(5)
    .max(300)
    .default(30)
    .describe('How long a trade request waits for an answer.'),
});

export type TradeSettings = z.output<typeof settingsSchema>;

/** The tax on an amount of gold at a rate, rounded down (never more than the gold). */
export function taxOn(gold: number, rate: number): number {
  if (gold <= 0 || rate <= 0) return 0;
  // In hundredths of a percent, so 2.75% is exact.
  return Math.floor((gold * Math.round(rate * 100)) / 10_000);
}

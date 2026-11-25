import { z } from '@mmorpg/sdk';

/** auction's settings (Settings → auction in the editor). */
export const settingsSchema = z.object({
  enabled: z.boolean().default(true).describe('The auction house is open at auctioneer NPCs.'),
  /** Owner, 18 November: listings last 48 hours. */
  listingHours: z
    .number()
    .int()
    .min(1)
    .max(336)
    .default(48)
    .describe('How long a listing stays up; unsold items go back to the seller by mail.'),
  /** Owner, 18 November: "small fee", kept whether or not the item sells. */
  feePercent: z
    .number()
    .min(0)
    .max(100)
    .multipleOf(0.01)
    .default(1)
    .describe(
      'The listing fee, in percent of the price with up to two decimals, kept even if the item does not sell. 1 takes 10 gold of a 1,000 gold listing.',
    ),
  minFee: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .default(10)
    .describe('The smallest listing fee, in gold.'),
  /** Owner, 18 November: "10 to start- expandable with shop item". */
  slots: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(10)
    .describe(
      'How many listings a character can have up at once. Items with the auction.expand effect add more.',
    ),
  maxSlots: z
    .number()
    .int()
    .min(1)
    .max(500)
    .default(50)
    .describe('The most listings expansion items can reach.'),
  maxPrice: z
    .number()
    .int()
    .min(1)
    .max(2_000_000_000)
    .default(2_000_000_000)
    .describe('The highest price a listing can ask.'),
  minLevel: z
    .number()
    .int()
    .min(1)
    .max(999)
    .default(1)
    .describe('The level a player needs to list or buy.'),
  verifiedOnly: z
    .boolean()
    .default(true)
    .describe(
      'Players whose email is not confirmed cannot list or buy (play first, sign-up). Needs accounts.',
    ),
  pageSize: z.number().int().min(5).max(50).default(12).describe('Listings on one page.'),
});

export type AuctionSettings = z.infer<typeof settingsSchema>;

/** The fee to list at `price` gold: the percent of it, at least the minimum, rounded down. */
export function feeOn(price: number, s: Pick<AuctionSettings, 'feePercent' | 'minFee'>): number {
  return Math.max(s.minFee, Math.floor((price * Math.round(s.feePercent * 100)) / 10000));
}

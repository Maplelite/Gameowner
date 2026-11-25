import { z } from '@mmorpg/sdk';

/** cash-shop's settings (Settings → cash-shop in the editor). */
export const settingsSchema = z.object({
  enabled: z.boolean().default(true).describe('The cash shop is open.'),
  buying: z
    .boolean()
    .default(false)
    .describe(
      'Players can buy and gift. Off (owner, 20 November: until payments are set up), the shop shows every item, its price and odds, and says buying opens soon.',
    ),
  currencyName: z
    .string()
    .min(1)
    .max(20)
    .default('Lumens')
    .describe('What the shop currency is called (Lumens, Moonstones, Cash).'),
  /** 1,000 = $1 (cash-shop design, point 1). */
  perDollar: z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .default(1000)
    .describe(
      'How many of the currency one US dollar buys; the shop shows real money beside prices.',
    ),
  lockerSize: z
    .number()
    .int()
    .min(10)
    .max(2000)
    .default(200)
    .describe('Places in each account’s cash locker.'),
  giftDailyLimit: z
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .default(20_000)
    .describe('The most paid currency one account can spend on gifts in a day (0: no gifts).'),
  verifiedOnly: z
    .boolean()
    .default(true)
    .describe(
      'Accounts whose email is not confirmed cannot buy, gift or redeem (play first). Needs accounts.',
    ),
  notesMax: z.number().int().min(0).max(200).default(70).describe('Letters in a gift note.'),
  wishMax: z.number().int().min(0).max(50).default(10).describe('Items in a wish list.'),
  codeTries: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(5)
    .describe('Wrong coupon codes an account may try in an hour.'),
  megaphoneLevel: z
    .number()
    .int()
    .min(1)
    .max(999)
    .default(10)
    .describe('The level a character needs to use a megaphone.'),
  notice: z
    .string()
    .max(500)
    .default('If you are under 18, ask a parent or guardian before buying.')
    .describe('Shown before the first purchase of each account.'),
});

export type CashSettings = z.infer<typeof settingsSchema>;

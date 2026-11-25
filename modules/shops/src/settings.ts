import { z } from '@mmorpg/sdk';

/** shops settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  sellPercent: z
    .number()
    .int()
    .min(0)
    .max(100)
    .default(25)
    .describe("The share of an item's value a shop pays, in percent (a shop can set its own)."),
  maxQuantity: z
    .number()
    .int()
    .positive()
    .max(10_000)
    .default(999)
    .describe('The most a player can buy or sell in one go.'),
  buybackMinutes: z
    .number()
    .int()
    .positive()
    .max(10_080)
    .default(30)
    .describe('How long a sold item waits to be bought back, in minutes (it also goes at logout).'),
  repeatGuardMs: z
    .number()
    .int()
    .nonnegative()
    .max(10_000)
    .default(400)
    .describe(
      'A second buy of the same entry and amount this soon after the first is refused, so a double click cannot buy twice. 0 turns it off.',
    ),
});

export type ShopsSettings = z.output<typeof settingsSchema>;

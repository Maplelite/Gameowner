import { defineContentType, z, type ContentRow } from '@mmorpg/sdk';

export * from './calendar.js';

const percent = (what: string) =>
  z.number().int().min(0).max(1000).default(0).describe(`Extra ${what}, in percent (0: none).`);

/**
 * One hot time on the weekly calendar (owner, 18 November): the day of the week and the time it
 * starts (UTC, so every player sees the same moment), how long it lasts, and its boosts. Each
 * week it starts again by itself.
 */
export const hotTimeSlots = defineContentType({
  id: 'hot-time.slot',
  table: 'hot_time_slots',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    day: z
      .number()
      .int()
      .min(0)
      .max(6)
      .describe('The day of the week it starts, in UTC: 0 Sunday to 6 Saturday.'),
    start: z
      .number()
      .int()
      .min(0)
      .max(24 * 60 - 1)
      .describe('The minute of the day it starts, in UTC (0 is 00:00, 720 is 12:00).'),
    minutes: z
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .default(60)
      .describe('How long it lasts, in minutes (an hour by default).'),
    exp: percent('EXP from monsters'),
    drops: percent('drop chance'),
    craft: percent('crafting EXP'),
    gold: percent('gold from monsters'),
  }),
});
export type HotTimeSlot = ContentRow<typeof hotTimeSlots>;

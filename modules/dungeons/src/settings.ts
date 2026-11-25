import { z } from '@mmorpg/sdk';

/** dungeons settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  statusSeconds: z
    .number()
    .int()
    .positive()
    .max(60)
    .default(5)
    .describe('Seconds between the clock updates a player in a dungeon gets.'),
  sweepMs: z
    .number()
    .int()
    .min(100)
    .max(10_000)
    .default(1000)
    .describe('Milliseconds between checks of the clocks, the grace times and who is inside.'),
});

export type DungeonsSettings = z.output<typeof settingsSchema>;

import { z } from '@mmorpg/sdk';

/** classes settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /** Default level of each advancement, by tier: tier 1 at 10, tier 2 at 30 (design 6). */
  tierLevels: z
    .array(z.number().int().positive())
    .default([10, 30, 70, 120])
    .describe('The level of each job advancement, by tier, unless a job sets its own.'),
});

export type ClassesSettings = z.output<typeof settingsSchema>;

import { z } from '@mmorpg/sdk';

/** wanted's settings (owner, 18 November). */
export const settingsSchema = z.object({
  enabled: z.boolean().default(true).describe('The wanted board is open at board NPCs.'),
  minGold: z
    .number()
    .int()
    .min(1)
    .max(2_000_000_000)
    .default(10_000)
    .describe('The smallest bounty, in gold.'),
  maxGold: z
    .number()
    .int()
    .min(1)
    .max(2_000_000_000)
    .default(2_000_000_000)
    .describe('The largest bounty, in gold.'),
  hours: z
    .number()
    .int()
    .min(1)
    .max(720)
    .default(72)
    .describe(
      'How long a bounty stays up; unclaimed, it returns to the poster by mail, less the gold tax.',
    ),
  windowHours: z
    .number()
    .int()
    .min(1)
    .max(720)
    .default(24)
    .describe(
      'A player may post a bounty on someone who killed them in PvP within this many hours.',
    ),
});

export type WantedSettings = z.infer<typeof settingsSchema>;

import { z } from '@mmorpg/sdk';

/**
 * The pass's play EXP (owner, 18 November: "a little from normal play"). Planner's defaults,
 * all changed in Settings.
 */
export const settingsSchema = z.object({
  enabled: z.boolean().default(true).describe('The seasonal pass is on.'),
  killExp: z
    .number()
    .int()
    .min(0)
    .default(2)
    .describe('Pass EXP for each monster a character helps defeat (0: none).'),
  craftExp: z
    .number()
    .int()
    .min(0)
    .default(5)
    .describe('Pass EXP for each thing a character crafts (0: none).'),
  playCap: z
    .number()
    .int()
    .min(0)
    .default(300)
    .describe(
      'The most pass EXP from monsters and crafting in one day (UTC); quests are not capped.',
    ),
});
export type SeasonPassSettings = z.infer<typeof settingsSchema>;

import { z } from '@mmorpg/sdk';

/** hints settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /** Off: no hint shows, and none is marked seen, so they all wait for when it is on. */
  enabled: z.boolean().default(true).describe('Show first-time hints to new players.'),
});

export type HintSettings = z.output<typeof settingsSchema>;

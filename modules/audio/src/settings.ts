import { z } from '@mmorpg/sdk';

/** audio settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * How often every player's playlist is chosen again, so conditions such as the time of
   * day take effect without a map change.
   */
  refreshSeconds: z
    .number()
    .positive()
    .default(5)
    .describe('How often playlists are chosen again, in seconds.'),
});

export type AudioSettings = z.output<typeof settingsSchema>;

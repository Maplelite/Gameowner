import { z } from '@mmorpg/sdk';

/** hot-time's settings (owner, 18 November). */
export const settingsSchema = z.object({
  enabled: z
    .boolean()
    .default(true)
    .describe('Hot times run by the calendar. Off: none starts, and one that is on ends.'),
  announce: z
    .boolean()
    .default(true)
    .describe('A banner and a chat line tell every player when a hot time starts and ends.'),
});
export type HotTimeSettings = z.infer<typeof settingsSchema>;

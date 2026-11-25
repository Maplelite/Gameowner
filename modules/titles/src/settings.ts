import { z } from '@mmorpg/sdk';

/** titles' settings (C5). */
export const settingsSchema = z.object({
  enabled: z.boolean().default(true).describe('Titles are earned and shown under names.'),
});
export type TitlesSettings = z.infer<typeof settingsSchema>;

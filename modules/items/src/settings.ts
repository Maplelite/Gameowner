import { z } from '@mmorpg/sdk';

/** items settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * Whose collection list it is (design 5.2.5): each character's own, or one list for every
   * character of the account. Hand-ins are kept for both, so switching back finds them.
   */
  collectionScope: z
    .enum(['character', 'account'])
    .default('character')
    .describe('Whose collection list it is: each character, or the whole account.'),
});

export type ItemSettings = z.output<typeof settingsSchema>;

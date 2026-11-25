import { z } from '@mmorpg/sdk';

/** core-world settings (B3.10b), per game in core_module_settings. */
export const settingsSchema = z.object({
  /** The map behind the login and character select screens (owner, title-loading-logo). */
  titleMap: z
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe('The map shown behind the login and character screens; 0 is the first map.'),
  /** An uploaded image that replaces the game's name, set in a font, on those screens. */
  titleLogo: z
    .string()
    .regex(/^([0-9a-f]{64})?$/, 'the hash of an uploaded image, or empty')
    .default('')
    .describe(
      'The hash of an uploaded logo image shown in place of the game name; empty shows the name.',
    ),
});

export type WorldSettings = z.output<typeof settingsSchema>;

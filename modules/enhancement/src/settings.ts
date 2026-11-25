import { z } from '@mmorpg/sdk';

/** enhancement settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  enabled: z
    .boolean()
    .default(true)
    .describe('Whether players can use scrolls. Off: every attempt is refused, nothing is spent.'),
  worn: z
    .boolean()
    .default(true)
    .describe('Whether a scroll can be used on gear that is worn (else only on gear in the bag).'),
  menuButton: z
    .boolean()
    .default(false)
    .describe(
      'Show a Scrolls button in the menu (and the N key), so players can scroll anywhere and not only at a scroll smith. Off: only a scroll smith opens the window.',
    ),
});

export type EnhancementSettings = z.output<typeof settingsSchema>;

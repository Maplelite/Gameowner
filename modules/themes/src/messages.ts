import { c, defineMessage } from '@mmorpg/sdk';

/**
 * A character's theme choice (B4.10): `theme` is a theme id the game offers, or empty for the
 * game's own; `mode` is `light`, `dark` or `device`. The server sends it as the character
 * enters the world and again to every device of the character when one of them changes it.
 */
const choice = c.object({ theme: c.string, mode: c.string });

export const themeChosen = defineMessage('themes.chosen', choice, { direction: 'server' });

/** The player's pick, from the settings window. */
export const themeChoose = defineMessage('themes.choose', choice, {
  direction: 'client',
  rateLimit: { perSecond: 5, burst: 10 },
});

/** What `mode` may be. */
export const COLOUR_CHOICES = ['light', 'dark', 'device'] as const;

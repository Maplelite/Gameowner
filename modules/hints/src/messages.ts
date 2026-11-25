import { c, defineMessage } from '@mmorpg/sdk';

/**
 * First-time hints to show (B9.0), in order: each `text` is a string key the client turns
 * into the player's language. A hint comes once per character, ever.
 */
export const hintsMessage = defineMessage(
  'hints.show',
  c.object({ hints: c.array(c.object({ id: c.u32, text: c.string })) }),
  { direction: 'server' },
);

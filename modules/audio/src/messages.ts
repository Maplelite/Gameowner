import { c, defineMessage } from '@mmorpg/sdk';

/** The music to play now: a playlist's tracks by audio id. No tracks is silence. */
export const musicChanged = defineMessage(
  'audio.music',
  c.object({
    playlist: c.string,
    tracks: c.array(c.string),
    shuffle: c.bool,
    crossfadeMs: c.u16,
  }),
  { direction: 'server' },
);

/** Play a sound once by audio id; with a point, it fades with distance from the listener. */
export const soundPlayed = defineMessage(
  'audio.sound',
  c.object({ id: c.string, at: c.optional(c.object({ x: c.position, y: c.position })) }),
  { direction: 'server' },
);

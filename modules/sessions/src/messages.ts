import { c, defineMessage } from '@mmorpg/sdk';

/** The player picked a character on the select screen. */
export const enterWorld = defineMessage('sessions.enter', c.object({ characterId: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 1, burst: 3 },
});

/** A dropped client comes back with the token it was given (design 2.26.2). */
export const resumeWorld = defineMessage('sessions.resume', c.object({ token: c.string }), {
  direction: 'client',
  rateLimit: { perSecond: 1, burst: 3 },
});

/**
 * The character is in the world: its entity, map and position, the hash of what draws the
 * map (the client keeps maps on the device by it, B3.10b), a resume token, and how long a
 * dropped client may come back with it.
 */
export const enteredWorld = defineMessage(
  'sessions.entered',
  c.object({
    characterId: c.u32,
    entity: c.u32,
    mapId: c.u32,
    x: c.position,
    y: c.position,
    mapHash: c.string,
    resumeToken: c.string,
    resumeMs: c.u32,
  }),
  { direction: 'server' },
);

/**
 * The character arrived on another map (a portal, a warp): the client loads it and puts the
 * player at the point. Entering the world says the first map in `sessions.entered`.
 */
export const mapEntered = defineMessage(
  'sessions.map',
  c.object({ mapId: c.u32, x: c.position, y: c.position, mapHash: c.string }),
  { direction: 'server' },
);

/** Entering or resuming failed: a reason code and a string key for the player. */
export const enterRefused = defineMessage(
  'sessions.refused',
  c.object({ reason: c.string, messageKey: c.string }),
  { direction: 'server' },
);

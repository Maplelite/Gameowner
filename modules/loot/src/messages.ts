import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/**
 * One item on the ground as one player sees it. `item` 0 is gold, `quantity` then its
 * amount. `mine`: this player may take it while it is not free for all yet; `freeIn`:
 * milliseconds until anyone may (0: now). `fresh`: it just dropped (the client pops it).
 * Name, icon and look part are the item's, to draw it as the bag does.
 */
const groundItem = c.object({
  id: c.u32,
  x: c.f32,
  y: c.f32,
  item: c.u32,
  quantity: c.u32,
  grade: c.string,
  color: c.string,
  name: c.string,
  icon: c.string,
  part: c.string,
  mine: c.bool,
  freeIn: c.u32,
  fresh: c.bool,
});

export type GroundView = CodecType<typeof groundItem>;

/**
 * Items on the ground of the player's map: all of them (`reset`, on entering a map) or new
 * ones. `range` is how near the player must stand to pick one up.
 */
export const groundMessage = defineMessage(
  'loot.ground',
  c.object({ reset: c.bool, range: c.f32, items: c.array(groundItem) }),
  { direction: 'server' },
);

/** Items gone from the ground: picked up, or lain there too long. */
export const goneMessage = defineMessage('loot.gone', c.object({ ids: c.array(c.u32) }), {
  direction: 'server',
});

/** The pick-up key (owner, loot-ownership-pickup): take this item from the ground. */
export const pickupMessage = defineMessage('loot.pickup', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 10, burst: 10 },
});

/** A pickup was refused, with the string key that says why. */
export const refusedMessage = defineMessage(
  'loot.refused',
  c.object({ id: c.u32, messageKey: c.string }),
  { direction: 'server' },
);

/** What the player gained: EXP from a kill, gold, or an item picked up (a notice). */
export const gainedMessage = defineMessage(
  'loot.gained',
  c.object({ exp: c.f64, gold: c.f64, item: c.u32, quantity: c.u32, name: c.string }),
  { direction: 'server' },
);

import { c, defineMessage } from '@mmorpg/sdk';

const boosts = {
  exp: c.u16,
  drops: c.u16,
  craft: c.u16,
  gold: c.u16,
};

/**
 * The hot times now (owner, 18 November): those on, with when each ends, and the next to start.
 * Sent on entering the world and whenever one starts or ends; `change` says which ('start' or
 * 'end', empty otherwise) so the client shows its banner then.
 */
export const stateMessage = defineMessage(
  'hot-time.state',
  c.object({
    change: c.string,
    now: c.f64,
    active: c.array(c.object({ id: c.u32, endsAt: c.f64, ...boosts })),
    next: c.array(c.object({ id: c.u32, startsAt: c.f64, endsAt: c.f64, ...boosts })),
  }),
  { direction: 'server' },
);

import { c, defineMessage } from '@mmorpg/sdk';

/**
 * The pass window's state: the season running (id 0: none), the character's pass EXP, level and
 * points, the reward list with what it has taken, and the quests that give pass EXP.
 */
export const stateMessage = defineMessage(
  'season-pass.state',
  c.object({
    open: c.bool,
    season: c.object({
      id: c.u32,
      name: c.string,
      endsAt: c.f64,
      levels: c.u16,
      levelExp: c.u32,
      points: c.u16,
    }),
    exp: c.u32,
    level: c.u16,
    points: c.u32,
    playToday: c.u32,
    playCap: c.u32,
    rewards: c.array(
      c.object({
        id: c.u32,
        item: c.u32,
        name: c.string,
        icon: c.string,
        quantity: c.u16,
        cost: c.u32,
        times: c.u16,
        taken: c.u16,
      }),
    ),
    quests: c.array(c.object({ quest: c.u32, name: c.string, repeat: c.string, exp: c.u32 })),
    error: c.string,
  }),
  { direction: 'server' },
);

/** Opens (or closes) the pass window. */
export const openMessage = defineMessage('season-pass.open', c.object({ open: c.bool }), {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 6 },
});

/** Spends points on a reward; the same request applies once. */
export const buyMessage = defineMessage(
  'season-pass.buy',
  c.object({ request: c.string, reward: c.u32 }),
  { direction: 'client', rateLimit: { perSecond: 2, burst: 6 } },
);

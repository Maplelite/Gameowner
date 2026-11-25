import { c, defineMessage } from '@mmorpg/sdk';

const params = c.array(c.object({ key: c.string, value: c.string }));

/** The board: every wanted player (their total), and whom this player may post on. */
export const boardMessage = defineMessage(
  'wanted.board',
  c.object({
    open: c.bool,
    minGold: c.u32,
    hours: c.u16,
    taxRate: c.u32,
    rows: c.array(
      c.object({
        name: c.string,
        total: c.f64,
        bounties: c.u16,
        /** Gold this player put on them. */
        mine: c.f64,
        /** Seconds until the soonest one ends. */
        left: c.u32,
      }),
    ),
    /** Players who killed this one recently enough to be posted on. */
    killers: c.array(c.string),
  }),
  { direction: 'server' },
);

export const noticeMessage = defineMessage(
  'wanted.notice',
  c.object({ messageKey: c.string, refused: c.bool, params }),
  { direction: 'server' },
);

export const postMessage = defineMessage('wanted.post', c.object({ name: c.string, gold: c.f64 }), {
  direction: 'client',
  rateLimit: { perSecond: 1, burst: 3 },
});

export const closeMessage = defineMessage('wanted.close', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 4, burst: 8 },
});

import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

const params = c.array(c.object({ key: c.string, value: c.string }));

/** One item placed on a side: where it is in the giver's bag and how many. */
const place = c.object({ tab: c.string, slot: c.u16, quantity: c.u32 });

/** An item as both players see it in the window. */
const shown = c.object({
  itemId: c.u32,
  quantity: c.u32,
  name: c.string,
  /** The item's icon and look part, so both sides draw it like the bag does. */
  icon: c.string,
  part: c.string,
});

const side = c.object({
  name: c.string,
  gold: c.u32,
  items: c.array(shown),
  locked: c.bool,
  confirmed: c.bool,
});

/** The open trade, sent to both on every change; `id` 0 means it closed. */
export const stateMessage = defineMessage(
  'trade.state',
  c.object({
    id: c.u32,
    /** The tax rate in hundredths of a percent, and the tax each side's gold pays. */
    taxRate: c.u32,
    mine: side,
    theirs: side,
    myTax: c.u32,
    theirTax: c.u32,
    maxItems: c.u8,
  }),
  { direction: 'server' },
);

export type TradeStateView = CodecType<typeof stateMessage.codec>;

/** Someone asks this player to trade. */
export const invitedMessage = defineMessage(
  'trade.invited',
  c.object({ id: c.u32, from: c.string, seconds: c.u16 }),
  { direction: 'server' },
);

/** A request ended without an answer here. */
export const inviteGoneMessage = defineMessage('trade.invite-gone', c.object({ id: c.u32 }), {
  direction: 'server',
});

/** News or a refusal: a string key and its parameters. */
export const noticeMessage = defineMessage(
  'trade.notice',
  c.object({ messageKey: c.string, refused: c.bool, params }),
  { direction: 'server' },
);

const pace = { perSecond: 6, burst: 10 };

export const requestMessage = defineMessage('trade.request', c.object({ name: c.string }), {
  direction: 'client',
  rateLimit: { perSecond: 1, burst: 4 },
});
export const acceptMessage = defineMessage('trade.accept', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const declineMessage = defineMessage('trade.decline', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
/** This player's whole offer: replaces what was there, and unlocks both sides. */
export const offerMessage = defineMessage(
  'trade.offer',
  c.object({ gold: c.u32, items: c.array(place) }),
  { direction: 'client', rateLimit: pace },
);
export const lockMessage = defineMessage('trade.lock', c.empty, {
  direction: 'client',
  rateLimit: pace,
});
export const confirmMessage = defineMessage('trade.confirm', c.empty, {
  direction: 'client',
  rateLimit: pace,
});
export const cancelMessage = defineMessage('trade.cancel', c.empty, {
  direction: 'client',
  rateLimit: pace,
});

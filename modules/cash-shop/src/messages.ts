import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** An item's definition for the shop (the same fields as inventory's item view). */
const itemView = c.object({
  id: c.u32,
  name: c.string,
  icon: c.string,
  kind: c.string,
  equipType: c.string,
  tab: c.string,
  maxStack: c.u32,
  level: c.u16,
  part: c.string,
  usable: c.bool,
  group: c.string,
  cooldownMs: c.u32,
  description: c.string,
  oneOfAKind: c.bool,
  bindOnPickup: c.bool,
  bindOnEquip: c.bool,
  bindTo: c.string,
  stats: c.array(c.object({ stat: c.string, value: c.f32 })),
  minimums: c.array(c.object({ stat: c.string, value: c.f32 })),
  value: c.u32,
  prompt: c.string,
});
export type CashItemView = CodecType<typeof itemView>;

const look = c.array(c.object({ layer: c.string, part: c.string, palette: c.string }));
const params = c.array(c.object({ key: c.string, value: c.string }));

/** A prize of a random pick and its chance (shown before buying), with its look for try-on. */
const odd = c.object({ item: c.u32, rare: c.bool, chance: c.f64, colour: c.string, look });

/** One thing on the shelf. `price` is what it costs now (the sale price while a sale is on). */
const entry = c.object({
  id: c.u32,
  tab: c.string,
  item: c.u32,
  quantity: c.u16,
  /** A package's items; its name is `name`. */
  items: c.array(c.object({ item: c.u32, quantity: c.u16 })),
  name: c.string,
  price: c.u32,
  /** The price before the sale (0: no sale). */
  was: c.u32,
  badges: c.array(c.string),
  giftable: c.bool,
  /** The end date shown on a limited item (epoch ms; 0: none). */
  ends: c.f64,
  /** What this account may still buy now (0xffff: no limit). */
  left: c.u16,
  /** A random pick: rolled at the purchase (`open_on_buy`), or a box item; its odds. */
  odds: c.array(odd),
  rollOnBuy: c.bool,
  /** A styler: its looks (each a creation option's parts) and their chances. */
  styler: c.object({
    kind: c.string,
    category: c.string,
    looks: c.array(c.object({ key: c.string, rare: c.bool, chance: c.f64, look })),
  }),
  /** How the item looks worn (costumes), for try-on. */
  look,
  /** In the top 5 of its tab this week. */
  best: c.bool,
  wished: c.bool,
});
export type EntryView = CodecType<typeof entry>;

/** The shop, sent when it opens and when the catalogue changes. */
export const catalogMessage = defineMessage(
  'cash-shop.catalog',
  c.object({
    currency: c.string,
    perDollar: c.u32,
    notice: c.string,
    /** Buying and gifting are on (off: the shop is shown only, until payments). */
    buying: c.bool,
    entries: c.array(entry),
    defs: c.array(itemView),
  }),
  { direction: 'server' },
);

/** The wallet: paid and bonus, locked after a refund, the player's own monthly limit and spend. */
export const walletMessage = defineMessage(
  'cash-shop.wallet',
  c.object({
    paid: c.f64,
    bonus: c.f64,
    locked: c.bool,
    limit: c.f64,
    spentMonth: c.f64,
    /** The first-purchase notice was agreed to. */
    noticed: c.bool,
  }),
  { direction: 'server' },
);

const lockerRow = c.object({
  id: c.f64,
  item: c.u32,
  quantity: c.u32,
  grade: c.string,
  giftFrom: c.string,
  note: c.string,
  at: c.f64,
});
export type LockerRowView = CodecType<typeof lockerRow>;

/** The account's cash locker. */
export const lockerMessage = defineMessage(
  'cash-shop.locker',
  c.object({ size: c.u16, rows: c.array(lockerRow), defs: c.array(itemView) }),
  { direction: 'server' },
);

const historyRow = c.object({
  kind: c.string,
  paid: c.f64,
  bonus: c.f64,
  note: c.string,
  at: c.f64,
});
export type HistoryRowView = CodecType<typeof historyRow>;

export const historyMessage = defineMessage(
  'cash-shop.history',
  c.object({ rows: c.array(historyRow) }),
  { direction: 'server' },
);

/** What a pick or a box gave: shown on the result screen. */
export const wonMessage = defineMessage(
  'cash-shop.won',
  c.object({ item: c.u32, rare: c.bool, look, def: itemView }),
  { direction: 'server' },
);

/** A choice the player makes before an item is used (a Royal styler, Skin Color...). */
export const choicesMessage = defineMessage(
  'cash-shop.choices',
  c.object({
    item: c.u32,
    category: c.string,
    options: c.array(c.object({ key: c.string, name: c.string, look })),
  }),
  { direction: 'server' },
);

/** The dye window opened at an NPC (`open` false: closed). */
export const dyeMessage = defineMessage('cash-shop.dye', c.object({ open: c.bool }), {
  direction: 'server',
});

export const noticeMessage = defineMessage(
  'cash-shop.notice',
  c.object({ messageKey: c.string, refused: c.bool, params }),
  { direction: 'server' },
);

const pace = { perSecond: 4, burst: 8 };
const slow = { perSecond: 1, burst: 3 };

export const openMessage = defineMessage('cash-shop.open', c.empty, {
  direction: 'client',
  rateLimit: pace,
});
export const buyMessage = defineMessage(
  'cash-shop.buy',
  c.object({
    request: c.string,
    entry: c.u32,
    /** A gift: the character's name, and a note. */
    to: c.string,
    note: c.string,
  }),
  { direction: 'client', rateLimit: slow },
);
export const takeMessage = defineMessage(
  'cash-shop.take',
  c.object({ request: c.string, id: c.f64 }),
  {
    direction: 'client',
    rateLimit: pace,
  },
);
export const putMessage = defineMessage(
  'cash-shop.put',
  c.object({ request: c.string, tab: c.string, slot: c.u16 }),
  { direction: 'client', rateLimit: pace },
);
export const historyAskMessage = defineMessage('cash-shop.history-ask', c.empty, {
  direction: 'client',
  rateLimit: slow,
});
export const limitMessage = defineMessage('cash-shop.limit', c.object({ amount: c.f64 }), {
  direction: 'client',
  rateLimit: slow,
});
export const noticedMessage = defineMessage('cash-shop.noticed', c.empty, {
  direction: 'client',
  rateLimit: slow,
});
export const wishMessage = defineMessage('cash-shop.wish', c.object({ entry: c.u32, on: c.bool }), {
  direction: 'client',
  rateLimit: pace,
});
export const redeemMessage = defineMessage('cash-shop.redeem', c.object({ code: c.string }), {
  direction: 'client',
  rateLimit: slow,
});
export const choicesAskMessage = defineMessage('cash-shop.choices-ask', c.object({ item: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const dyeDoMessage = defineMessage(
  'cash-shop.dye-do',
  c.object({
    request: c.string,
    /** The costume and the dye ticket, by bag place. */
    tab: c.string,
    slot: c.u16,
    ticketTab: c.string,
    ticketSlot: c.u16,
  }),
  { direction: 'client', rateLimit: slow },
);
export const dyeCloseMessage = defineMessage('cash-shop.dye-close', c.empty, {
  direction: 'client',
  rateLimit: pace,
});

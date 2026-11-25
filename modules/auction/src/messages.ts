import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** An item's definition for the item card: the same fields as inventory's item view. */
const itemViewCodec = c.object({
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

export type AuctionItemView = CodecType<typeof itemViewCodec>;

const params = c.array(c.object({ key: c.string, value: c.string }));

/** A listing as the window shows it. `name` is a string key; `left` is seconds until it ends. */
const listing = c.object({
  id: c.u32,
  itemId: c.u32,
  name: c.string,
  icon: c.string,
  part: c.string,
  grade: c.string,
  quantity: c.u32,
  price: c.u32,
  seller: c.string,
  left: c.u32,
  /** active, sold, expired or cancelled (the seller's own list shows them all). */
  status: c.string,
  /** This one's own roll: its stats, scroll upgrades and slots, and when it goes (0: never). */
  stats: c.array(c.object({ stat: c.string, value: c.f32 })),
  upgradeSlots: c.i32,
  upgrades: c.u16,
  expiresAt: c.f64,
  /** How it looks worn, for the preview on the player's own character (`{body}` kept). */
  look: c.array(c.object({ layer: c.string, part: c.string, palette: c.string })),
});

export type ListingView = CodecType<typeof listing>;

/** The auction house opened at an auctioneer (`open` true) or closed. */
export const windowMessage = defineMessage(
  'auction.window',
  c.object({
    open: c.bool,
    /** The rules the window shows: fee percent in hundredths, its minimum, hours, tax rate. */
    feeRate: c.u32,
    minFee: c.u32,
    hours: c.u16,
    taxRate: c.u32,
    /** The sidebar: each category with an item's icon from it, and its sub-categories. */
    categories: c.array(
      c.object({
        key: c.string,
        label: c.string,
        icon: c.string,
        part: c.string,
        subs: c.array(c.object({ key: c.string, label: c.string })),
      }),
    ),
    /** The filters' choices: jobs and the stats items have. */
    jobs: c.array(c.object({ id: c.u16, name: c.string })),
    stats: c.array(c.string),
  }),
  { direction: 'server' },
);

/** A page of search results. */
export const resultsMessage = defineMessage(
  'auction.results',
  c.object({
    page: c.u16,
    pages: c.u16,
    total: c.u32,
    rows: c.array(listing),
    /** The items' definitions, for the item card. */
    defs: c.array(itemViewCodec),
  }),
  { direction: 'server' },
);

/** The player's own listings, the places used and the places they have. */
export const mineMessage = defineMessage(
  'auction.mine',
  c.object({ used: c.u16, slots: c.u16, rows: c.array(listing), defs: c.array(itemViewCodec) }),
  { direction: 'server' },
);

/** What one item sold for lately, a unit's price (0s: no sales yet). */
export const historyMessage = defineMessage(
  'auction.history',
  c.object({
    itemId: c.u32,
    sales: c.u32,
    last: c.u32,
    low: c.u32,
    average: c.u32,
    /** The latest sales, oldest first: a unit's price and when (epoch ms), for the chart. */
    points: c.array(c.object({ price: c.u32, at: c.f64 })),
  }),
  { direction: 'server' },
);

export type HistoryView = CodecType<typeof historyMessage.codec>;

/** News or a refusal: a string key and its parameters. */
export const noticeMessage = defineMessage(
  'auction.notice',
  c.object({ messageKey: c.string, refused: c.bool, params }),
  { direction: 'server' },
);

const pace = { perSecond: 4, burst: 8 };

export const SORTS = ['price', 'unit', 'ending', 'newest'] as const;

export const searchMessage = defineMessage(
  'auction.search',
  c.object({
    text: c.string,
    /** A sidebar category (`equipment`, `weapon`, a kind) and sub-category, or empty for all. */
    category: c.string,
    sub: c.string,
    /** Required level range (0: open). */
    minLevel: c.u16,
    maxLevel: c.u16,
    /** Only what this character can use now (level, job and needs). */
    usable: c.bool,
    /** For one job (0: any). */
    job: c.u16,
    /** Grades to show (none: all). */
    grades: c.array(c.string),
    /** At least this many scroll upgrades, and upgrade slots left. */
    minUpgrades: c.u16,
    minSlots: c.u16,
    /** Each stat at least its value on this one. */
    stats: c.array(c.object({ stat: c.string, min: c.f32 })),
    /** Price range (0: open); `each`: a unit's price, not the stack's. */
    minPrice: c.u32,
    maxPrice: c.u32,
    each: c.bool,
    seller: c.string,
    sort: c.string,
    page: c.u16,
  }),
  { direction: 'client', rateLimit: pace },
);

export type SearchQuery = CodecType<typeof searchMessage.codec>;

export const listMessage = defineMessage(
  'auction.list',
  c.object({ tab: c.string, slot: c.u16, quantity: c.u32, price: c.u32 }),
  { direction: 'client', rateLimit: { perSecond: 2, burst: 4 } },
);

export const buyMessage = defineMessage('auction.buy', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

export const cancelMessage = defineMessage('auction.cancel', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

export const mineAskMessage = defineMessage('auction.mine-ask', c.empty, {
  direction: 'client',
  rateLimit: pace,
});

export const historyAskMessage = defineMessage('auction.history-ask', c.object({ itemId: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});

export const closeMessage = defineMessage('auction.close', c.empty, {
  direction: 'client',
  rateLimit: pace,
});

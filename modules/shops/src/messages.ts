import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** What the window needs to draw an item: its name (a string key), icon and the first look part. */
const itemView = c.object({
  id: c.u32,
  name: c.string,
  icon: c.string,
  part: c.string,
  kind: c.string,
  level: c.u16,
  /** For the item card: what gear it is, its text, stats, needs and worth. */
  equipType: c.string,
  description: c.string,
  stats: c.array(c.object({ stat: c.string, value: c.f32 })),
  minimums: c.array(c.object({ stat: c.string, value: c.f32 })),
  value: c.u32,
});

/** What an entry's stock is: an index into STOCKS. */
export const STOCKS = ['unlimited', 'player', 'shared'] as const;

const entryView = c.object({
  id: c.u32,
  item: c.u32,
  bundle: c.u32,
  grade: c.string,
  price: c.f64,
  /** 0: gold; else the item id that pays. */
  currency: c.u32,
  /** Index in STOCKS. */
  stock: c.u8,
  /** Bundles left for this player; -1: no limit. */
  left: c.i32,
  /** False: this player fails its conditions. */
  ok: c.bool,
  lockedText: c.string,
});

const buybackView = c.object({
  id: c.f64,
  item: c.u32,
  quantity: c.u32,
  grade: c.string,
  price: c.f64,
});

export type ShopItemView = CodecType<typeof itemView>;
export type ShopEntryView = CodecType<typeof entryView>;
export type BuybackView = CodecType<typeof buybackView>;

/**
 * The shop window, sent when a shop opens and again after every buy, sell and buy-back
 * (and when the window closes, with `open` false): the entries this player sees, what each
 * sold-here item sells for (`sells`: one item's price, 0 when the shop will not buy it),
 * the buy-back list and the player's gold.
 */
export const windowMessage = defineMessage(
  'shops.window',
  c.object({
    open: c.bool,
    shop: c.u32,
    /** The shop's name, a string key. */
    name: c.string,
    gold: c.f64,
    /** Whether this shop buys from players. */
    buys: c.bool,
    entries: c.array(entryView),
    sells: c.array(c.object({ item: c.u32, unit: c.f64 })),
    buyback: c.array(buybackView),
    defs: c.array(itemView),
  }),
  { direction: 'server' },
);

/** What was done: 0 bought, 1 sold, 2 bought back, 3 the request had applied already. */
export const DONE_KINDS = ['bought', 'sold', 'bought-back', 'repeated'] as const;
export type DoneKind = (typeof DONE_KINDS)[number];

export const doneMessage = defineMessage(
  'shops.done',
  c.object({
    request: c.string,
    /** Index in DONE_KINDS. */
    kind: c.u8,
    item: c.u32,
    quantity: c.u32,
    /** Gold or tokens paid or received. */
    amount: c.f64,
  }),
  { direction: 'server' },
);

/** A request the server refused: its id, a string key (`shops.error.*`) and the parameters. */
export const refusedMessage = defineMessage(
  'shops.refused',
  c.object({
    request: c.string,
    messageKey: c.string,
    params: c.array(c.object({ key: c.string, value: c.string })),
  }),
  { direction: 'server' },
);

const OPS = { direction: 'client' as const, rateLimit: { perSecond: 10, burst: 20 } };

// Every request carries a request id: the same id twice applies once.
export const buyMessage = defineMessage(
  'shops.buy',
  c.object({ request: c.string, entry: c.u32, quantity: c.u32 }),
  OPS,
);

/** Sells `quantity` of a bag slot's stack. */
export const sellMessage = defineMessage(
  'shops.sell',
  c.object({ request: c.string, tab: c.string, slot: c.u16, quantity: c.u32 }),
  OPS,
);

/** Buys back something this player sold (`id` from the buy-back list). */
export const buybackMessage = defineMessage(
  'shops.buyback',
  c.object({ request: c.string, id: c.f64 }),
  OPS,
);

/** Asks for the window again (the bag changed, so its prices may have). */
export const refreshMessage = defineMessage('shops.refresh', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

export const closeMessage = defineMessage('shops.close', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

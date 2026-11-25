import { conditionNodeSchema, defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/** How an entry's stock works: no limit, a limit for each player, or one limit for everyone. */
export const STOCK_KINDS = ['unlimited', 'player', 'shared'] as const;
export type StockKind = (typeof STOCK_KINDS)[number];

/** What an entry is paid in: gold, or an item used as tokens (`currency_item`). */
export const CURRENCIES = ['gold', 'item'] as const;

/** When limited stock comes back: at the daily reset, or a set time after it ran down. */
export const RESTOCKS = ['daily', 'timer'] as const;

/**
 * Shops (design 2.12.3). An NPC with the `shop` role names one in its role parameters
 * (`{ shop: '12' }`); an event can open one too. `conditions` are for a shop meant for one
 * side or one class: a player who fails them is refused at the door. `sell_percent` is the
 * share of an item's value the shop pays (empty: the setting's), and `buyback_size` how
 * many sold items the shop keeps for a player to buy back (0: it keeps none).
 */
export const shops = defineContentType({
  id: 'shops.shop',
  table: 'shops_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    conditions: conditionNodeSchema.nullable().default(null),
    /** What a refused player reads; empty: the usual refusal. */
    locked_text: textKey().default(''),
    /** Whether players may sell to this shop. */
    buys: z.boolean().default(true),
    sell_percent: z.number().int().min(0).max(100).nullable().default(null),
    buyback_size: z.number().int().min(0).max(50).default(10),
    /** Hide the entries a player does not meet, instead of showing them greyed. */
    hide_locked: z.boolean().default(false),
  }),
});

/**
 * A shop's entries. The price is for one bundle (`bundle` items, for ammo sold in packs);
 * stock counts bundles. `player` stock comes back at the daily reset; `shared` stock is
 * one count for everyone and refills in full at the daily reset or `restock_minutes` after
 * it first ran down. `conditions` are any registered conditions (a level, a job, a faction
 * rank); an entry a player fails shows greyed with `locked_text`, or not at all.
 */
export const entries = defineContentType({
  id: 'shops.entry',
  table: 'shops_entries',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    shop: ref('shops.shop', z.number().int().positive()),
    item: ref('items.item', z.number().int().positive()),
    bundle: z.number().int().positive().max(10_000).default(1),
    /** Empty: gear rolls its grade like a drop; else every one bought has this grade. */
    grade: ref('items.grade', z.string()).default(''),
    price: z.number().int().nonnegative().max(2_000_000_000).default(0),
    currency: z.enum(CURRENCIES).default('gold'),
    /** The item that pays, when the currency is `item`. */
    currency_item: ref('items.item', z.number().int().nonnegative()).default(0),
    stock_kind: z.enum(STOCK_KINDS).default('unlimited'),
    stock_limit: z.number().int().nonnegative().max(1_000_000).default(0),
    restock: z.enum(RESTOCKS).default('daily'),
    restock_minutes: z.number().int().nonnegative().max(525_600).default(0),
    conditions: conditionNodeSchema.nullable().default(null),
    /** What a player who fails the conditions reads, for example "Needs level 30". */
    locked_text: textKey().default(''),
    /** The order in the list, lowest first. */
    sort: z.number().int().default(0),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      if (r.currency === 'item' && r.currency_item === 0) {
        ctx.error('currency_item names no item, but the currency is an item', key);
      }
      if (r.currency === 'gold' && r.currency_item !== 0) {
        ctx.warning('currency_item does nothing when the currency is gold', key);
      }
      if (r.currency === 'item' && r.currency_item === r.item) {
        ctx.error('an item cannot be paid for with itself', key);
      }
      if (r.stock_kind !== 'unlimited') {
        if (r.stock_limit === 0) ctx.error('limited stock needs a stock_limit above 0', key);
        if (r.restock === 'timer' && r.restock_minutes === 0) {
          ctx.error('a restock timer needs restock_minutes above 0', key);
        }
        if (r.stock_kind === 'player' && r.restock === 'timer') {
          ctx.error('stock for each player comes back at the daily reset, not on a timer', key);
        }
      } else if (r.stock_limit > 0) {
        ctx.warning('stock_limit does nothing when the stock is unlimited', key);
      }
      if (r.price === 0 && r.currency === 'gold') ctx.warning('it costs nothing', key);
    }
  },
});

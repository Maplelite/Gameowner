import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/** The shop's tabs, like MapleStory Classic's without the equip menu (cash-shop design, 1). */
export const TABS = ['event', 'boxes', 'beauty', 'use', 'etc', 'pet', 'package'] as const;
export const BADGES = ['new', 'sale', 'hot', 'event', 'limited'] as const;

/**
 * What the shop sells (B7.11d): one item (`item`, `quantity` of it) or a package of several
 * (`items`, with `name`). The price is in the shop currency; a sale price applies between its
 * dates (UTC, ISO). Limits count per account: per day and week (the game's reset, 00:00 UTC) and
 * ever (0: none). `starts` and `ends` keep it off the shelf outside them; a limited item shows
 * its end date, never a countdown.
 */
export const entries = defineContentType({
  id: 'cash-shop.entry',
  table: 'cash_shop_entries',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    tab: z.enum(TABS).default('etc'),
    item: ref('items.item', z.number().int().nonnegative()).default(0),
    quantity: z.number().int().positive().max(1000).default(1),
    /** A package: its items, and its name (a string key). */
    items: z
      .array(
        z.object({
          item: ref('items.item', z.number().int().positive()),
          quantity: z.number().int().positive().max(1000).default(1),
        }),
      )
      .default([]),
    name: textKey().default(''),
    price: z.number().int().positive().max(10_000_000),
    sale_price: z.number().int().nonnegative().max(10_000_000).default(0),
    sale_from: z.string().default(''),
    sale_to: z.string().default(''),
    limit_day: z.number().int().nonnegative().default(0),
    limit_week: z.number().int().nonnegative().default(0),
    limit_ever: z.number().int().nonnegative().default(0),
    badges: z.array(z.enum(BADGES)).default([]),
    giftable: z.boolean().default(true),
    starts: z.string().default(''),
    ends: z.string().default(''),
    sort: z.number().int().default(0),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      if (r.item === 0 && r.items.length === 0) ctx.error('an entry needs an item or items', key);
      if (r.item !== 0 && r.items.length > 0) ctx.error('an entry is one item or a package', key);
      if (r.items.length > 0 && !r.name) ctx.error('a package needs a name', key);
      if (r.sale_price >= r.price && r.sale_price > 0) {
        ctx.warning('the sale price is not below the price', key);
      }
      for (const d of [r.sale_from, r.sale_to, r.starts, r.ends]) {
        if (d && Number.isNaN(Date.parse(d))) ctx.error(`not a date: ${d}`, key);
      }
    }
  },
});

/**
 * A random pick (B7.11f; owner, 18 November): a costume sold with a random colour (its prizes the
 * costume's colours, each its own item, `open_on_buy`: the colour is rolled at the purchase), or a
 * box of several costumes in every colour (opened from the bag). Each prize has the same chance,
 * a marked rare one half; every chance is shown before buying. A prize is in one pick only.
 */
export const boxes = defineContentType({
  id: 'cash-shop.box',
  table: 'cash_shop_boxes',
  key: 'item',
  schemaVersion: 1,
  schema: z.object({
    item: ref('items.item', z.number().int().positive()),
    /** Rolled when bought, straight into the locker (a random-colour costume); else a box item. */
    open_on_buy: z.boolean().default(false),
    prizes: z
      .array(
        z.object({
          item: ref('items.item', z.number().int().positive()),
          rare: z.boolean().default(false),
          /** For a costume's colours: the colour's name (a key: red, navy), for dye tickets. */
          colour: z.string().default(''),
        }),
      )
      .min(1),
  }),
  validate(rows, ctx) {
    const seen = new Map<number, number>();
    for (const r of rows) {
      const key = String(r.item);
      if (r.prizes.every((p) => p.rare)) ctx.warning('every prize is marked rare', key);
      for (const p of r.prizes) {
        const other = seen.get(p.item);
        if (other !== undefined && other !== r.item) {
          ctx.error(`item ${p.item} is already in box ${other}`, key);
        }
        seen.set(p.item, r.item);
      }
    }
  },
});

export const STYLER_KINDS = ['random', 'royal'] as const;

/**
 * A styler ticket (B7.11g): a random one gives one of its 5 looks (the marked one 10%, never the
 * look the character has); a Royal one lets the player choose 1 of its 10. `category` is the
 * appearance category (hair, hair_color, face, eye_color...) of the creation options; looks are
 * their keys. A look is in one styler only, and a Royal look in no random one.
 */
export const stylers = defineContentType({
  id: 'cash-shop.styler',
  table: 'cash_shop_stylers',
  key: 'item',
  schemaVersion: 1,
  schema: z.object({
    item: ref('items.item', z.number().int().positive()),
    kind: z.enum(STYLER_KINDS).default('random'),
    category: z.string().min(1),
    looks: z.array(z.object({ key: z.string().min(1), rare: z.boolean().default(false) })).min(1),
  }),
  validate(rows, ctx) {
    const seen = new Map<string, number>();
    for (const r of rows) {
      const key = String(r.item);
      const want = r.kind === 'royal' ? 10 : 5;
      if (r.looks.length !== want) {
        ctx.warning(`a ${r.kind} styler has ${want} looks (this one ${r.looks.length})`, key);
      }
      if (r.kind === 'random' && r.looks.filter((l) => l.rare).length !== 1) {
        ctx.warning('a random styler marks exactly 1 rare look', key);
      }
      for (const l of r.looks) {
        const at = `${r.category}:${l.key}`;
        const other = seen.get(at);
        if (other !== undefined && other !== r.item) {
          ctx.error(`look ${at} is already in styler ${other}`, key);
        }
        seen.set(at, r.item);
      }
    }
  },
});

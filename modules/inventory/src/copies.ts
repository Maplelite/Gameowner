import type { ContentSnapshot, ModuleContext } from '@mmorpg/sdk';
import { itemDefs, type ItemDef } from '@mmorpg/module-items';

/**
 * What an item edit does not reach (E22a): each copy of an item is a row of inventory_items,
 * and some of the item's fields are copied into that row when the copy is made and never
 * read again. The stats and the grade are rolled once (items' `roll`); the expiry after a
 * time becomes the copy's own `expires_at`; the binding is stamped as the copy comes in or
 * is worn; and a copy in a bag stays in the tab it went into (Tab and Kind place new copies
 * only). An expiry date reaches every copy (the sweep restamps them, `restampDates`), but a
 * date removed is kept by the copies, which still go at the old date. Everything else (the
 * name, the price, bind when worn turned on, the tier until a scroll is used) is read from
 * the live item, so an edit reaches every copy at publish.
 */

/** The parts of an item a copy keeps from when it was made, in the order they are named. */
export type KeptGroup = 'stats' | 'grade' | 'expiry' | 'binding';

const statKey = (lines: ItemDef['stats']) =>
  lines
    .map((l) => `${l.stat}\u0000${l.base}\u0000${l.variance}`)
    .sort()
    .join('\u0001');

/** An expiry date the sweep gives every held copy. */
const dated = (d: ItemDef) => d.expires_at !== '' && !Number.isNaN(Date.parse(d.expires_at));

/** Which of the kept parts a draft changes from the live item; none for anything else. */
export function keptChanges(live: ItemDef, draft: ItemDef): KeptGroup[] {
  const out: KeptGroup[] = [];
  // Stats are rolled per copy only for items one to a slot; a stack carries none of its own.
  if (live.max_stack <= 1 && statKey(live.stats) !== statKey(draft.stats)) out.push('stats');
  if (live.grade !== draft.grade) out.push('grade');
  // A date reaches every copy; without one, copies keep the date or the time they were given.
  if (!dated(draft) && (dated(live) || live.expires_after_s !== draft.expires_after_s)) {
    out.push('expiry');
  }
  // Bind when worn turned on reaches an unbound copy the next time it is worn; turned off,
  // copies already bound by wearing stay bound.
  if (
    live.bound_on_pickup !== draft.bound_on_pickup ||
    live.bind_to !== draft.bind_to ||
    (live.bound_on_equip && !draft.bound_on_equip)
  ) {
    out.push('binding');
  }
  return out;
}

export interface CopyCount {
  /** Copies held: the sum of the stacks. */
  copies: number;
  /** Characters, and accounts' shared storages, holding at least one. */
  holders: number;
}

/**
 * The copies players hold of each item, in one query: bags, worn gear and storage (the
 * character's own and the account's shared one). Mail, the shops' buy-back and the ground
 * are other modules' data and are not counted.
 */
export async function countCopies(
  ctx: ModuleContext,
  items: number[],
): Promise<Map<number, CopyCount>> {
  const out = new Map<number, CopyCount>();
  if (items.length === 0) return out;
  const rows = await ctx.db.query<{ item_id: number; copies: string; holders: string }>(
    `SELECT item_id, SUM(quantity) AS copies,
            COUNT(DISTINCT CASE WHEN character_id IS NOT NULL THEN 'c' || character_id
                                ELSE 'a' || account_id END) AS holders
       FROM inventory_items WHERE item_id = ANY($1::int[]) GROUP BY item_id`,
    [items],
  );
  for (const r of rows) {
    out.set(Number(r.item_id), { copies: Number(r.copies), holders: Number(r.holders) });
  }
  return out;
}

export interface CopiesEntry extends CopyCount {
  item: number;
  name: string;
  changed: KeptGroup[];
}

/** Each item's copies and what its draft changes that they keep, in the order asked. */
export async function copiesOf(
  ctx: ModuleContext,
  items: number[],
  read?: { live: ContentSnapshot; drafts: Map<number, ItemDef> },
): Promise<CopiesEntry[]> {
  const live = read?.live ?? ctx.content.snapshot();
  const drafts =
    read?.drafts ?? new Map((await ctx.content.drafts(itemDefs)).map((d) => [d.row.id, d.row]));
  const counts = await countCopies(ctx, items);
  // The Text table's text in the default language, else the text the game registered.
  const words = {
    ...ctx.strings.defaults(),
    ...ctx.strings.translations(ctx.strings.defaultLocale),
  };
  return items.map((item) => {
    const draft = drafts.get(item);
    const was = live.get(itemDefs, item);
    const named = draft ?? was;
    return {
      item,
      name: (named?.name && words[named.name]) || `Item ${item}`,
      ...(counts.get(item) ?? { copies: 0, holders: 0 }),
      changed: draft && was ? keptChanges(was, draft) : [],
    };
  });
}

/** Every item whose draft changes what held copies keep, and that has a copy held, by id. */
export async function changedCopies(ctx: ModuleContext): Promise<CopiesEntry[]> {
  // One read of each: the entries are worked out from the same drafts and live version.
  const live = ctx.content.snapshot();
  const drafts = new Map((await ctx.content.drafts(itemDefs)).map((d) => [d.row.id, d.row]));
  const ids = [...drafts.values()]
    .filter((d) => {
      const was = live.get(itemDefs, d.id);
      return was !== undefined && keptChanges(was, d).length > 0;
    })
    .map((d) => d.id)
    .sort((a, b) => a - b);
  return (await copiesOf(ctx, ids, { live, drafts })).filter(
    (e) => e.copies > 0 && e.changed.length > 0,
  );
}

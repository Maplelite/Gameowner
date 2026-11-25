import type {
  ContentRow,
  EntityId,
  MessageDef,
  ModuleContext,
  Queryable,
  Transaction,
} from '@mmorpg/sdk';
import { standardEvents } from '@mmorpg/sdk';
import { CharacterFailure, type CharactersApi } from '@mmorpg/module-characters';
import {
  InventoryFailure,
  refusalKey,
  type InventoryApi,
  type ItemStack,
} from '@mmorpg/module-inventory';
import { ItemFailure, type ItemsApi } from '@mmorpg/module-items';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { entries, shops, STOCK_KINDS } from './content.js';
import { ShopFailure } from './errors.js';
import {
  doneMessage,
  refusedMessage,
  STOCKS,
  windowMessage,
  type BuybackView,
  type ShopEntryView,
  type ShopItemView,
  DONE_KINDS,
  type DoneKind,
} from './messages.js';
import type { ShopsSettings } from './settings.js';
import { playerLeft, sellUnit, sharedLeft, shopTakes } from './stock.js';

type ShopRow = ContentRow<typeof shops>;
type EntryRow = ContentRow<typeof entries>;

/** What a purchase, a sale or a buy-back did, for the caller (and the player's notice). */
export interface Done {
  /** True when the request id had applied already: nothing changed this time. */
  repeated: boolean;
  item: number;
  quantity: number;
  /** Gold (or tokens) paid or received. */
  amount: number;
}

/** The shop a player has open, and the NPC it stands at (undefined: opened by an event). */
interface OpenShop {
  shop: number;
  npc: EntityId | undefined;
}

type BuybackRow = {
  id: string;
  item_id: number;
  quantity: number;
  price: string;
  stack: ItemStack;
};

/** How often an open shop checks that the player is still near the shopkeeper. */
export const REACH_CHECK_MS = 1000;

/**
 * shops (design 2.12.3): a player opens a shop at its shopkeeper (or from an event), sees
 * the entries it meets, and buys, sells and buys back. Every buy, sell and buy-back is one
 * database transaction with a request id, so a resend or a double click applies once:
 * stock, the payment (gold through characters, tokens through inventory) and the item
 * (inventory, rolled as a drop is) commit together or not at all. A player's requests run
 * one after another.
 */
export class ShopsService {
  private readonly sessions = new Map<number, OpenShop>();
  private readonly tails = new Map<number, Promise<unknown>>();
  private readonly lastBuy = new Map<number, { entry: number; quantity: number; at: number }>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => ShopsSettings,
  ) {}

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private inv(): InventoryApi {
    return this.ctx.modules.api<InventoryApi>('inventory')!;
  }

  private items(): ItemsApi {
    return this.ctx.modules.api<ItemsApi>('items')!;
  }

  private npcs(): NpcsApi | undefined {
    return this.ctx.modules.api<NpcsApi>('npcs');
  }

  /** A shop of the active content version. */
  shop(id: number): ShopRow | undefined {
    return this.ctx.content.snapshot().get(shops, id);
  }

  /** Characters with a shop open. */
  openIds(): number[] {
    return [...this.sessions.keys()];
  }

  /** The shop a character has open, if any. */
  openShop(characterId: number): number | undefined {
    return this.sessions.get(characterId)?.shop;
  }

  // ---------------------------------------------------------------- who and where

  private who(
    characterId: number,
  ):
    | { conn: ReturnType<ModuleContext['connections']['list']>[number]; entity: EntityId }
    | undefined {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId && conn.view) {
        return { conn, entity: conn.view.entity };
      }
    }
    return undefined;
  }

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(def, payload);
    }
  }

  /** Runs one player's buys, sells and buy-backs one after another. */
  private serial<T>(characterId: number, fn: () => Promise<T>): Promise<T> {
    const before = this.tails.get(characterId) ?? Promise.resolve();
    const run = before.then(fn, fn);
    const tail = run.catch(() => {});
    this.tails.set(characterId, tail);
    void tail.then(() => {
      if (this.tails.get(characterId) === tail) this.tails.delete(characterId);
    });
    return run;
  }

  // ---------------------------------------------------------------- opening and closing

  /**
   * Opens a shop for a player in the world, at the NPC `npc` (its range is kept: walking
   * away closes the window) or from an event (no NPC). A shop with conditions the player
   * fails is refused.
   */
  async open(characterId: number, shopId: number, npc?: EntityId): Promise<void> {
    const w = this.who(characterId);
    if (!w) throw new ShopFailure('not_in_world');
    const shop = this.shop(shopId);
    if (!shop) throw new ShopFailure('no_shop');
    this.checkShop(characterId, shop, w.entity);
    this.sessions.set(characterId, { shop: shopId, npc });
    await this.send(characterId);
  }

  /** Whether a player meets a condition (a level, a job, a faction rank): for that character. */
  private meets(node: ShopRow['conditions'], characterId: number, entity: EntityId): boolean {
    return !node || this.ctx.conditions.evaluate(node, entity, { data: { characterId } });
  }

  private checkShop(characterId: number, shop: ShopRow, entity: EntityId): void {
    if (!this.meets(shop.conditions, characterId, entity)) {
      throw new ShopFailure('shop_locked', {}, shop.locked_text || undefined);
    }
  }

  /** Closes a player's shop window; the client is told unless it asked or left. */
  close(characterId: number, notify = true): void {
    if (!this.sessions.delete(characterId)) return;
    if (!notify) return;
    this.sendTo(characterId, windowMessage, {
      open: false,
      shop: 0,
      name: '',
      gold: 0,
      buys: false,
      entries: [],
      sells: [],
      buyback: [],
      defs: [],
    });
  }

  /** Players who walked away from their shopkeeper lose the window. */
  checkReach(): void {
    const npcs = this.npcs();
    if (!npcs) return;
    for (const [characterId, open] of [...this.sessions]) {
      if (open.npc !== undefined && !npcs.inReach(characterId, open.npc)) this.close(characterId);
    }
  }

  /** A player left the world or the map: the window goes, and what it sold is gone for good. */
  async left(characterId: number): Promise<void> {
    this.close(characterId, false);
    this.lastBuy.delete(characterId);
    await this.clearBuyback(characterId);
  }

  async clearBuyback(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM shops_buyback WHERE character_id = $1', [characterId]);
  }

  /** Sold items past their time are gone; request ids older than a day are forgotten. */
  async sweep(): Promise<void> {
    await this.ctx.db.query('DELETE FROM shops_buyback WHERE expires_at <= now()');
    await this.ctx.db.query(`DELETE FROM shops_requests WHERE at < now() - interval '1 day'`);
    await this.ctx.db.query('DELETE FROM shops_player WHERE reset_at <= now()');
  }

  /** The open shop of a request, after checking everything that can have changed since. */
  private session(characterId: number): { shop: ShopRow; entity: EntityId } {
    const open = this.sessions.get(characterId);
    if (!open) throw new ShopFailure('not_open');
    const shop = this.shop(open.shop);
    const w = this.who(characterId);
    if (!shop || !w) {
      this.close(characterId);
      throw new ShopFailure(w ? 'not_open' : 'not_in_world');
    }
    const npcs = this.npcs();
    if (open.npc !== undefined && npcs && !npcs.inReach(characterId, open.npc)) {
      this.close(characterId);
      throw new ShopFailure('too_far');
    }
    try {
      this.checkShop(characterId, shop, w.entity);
    } catch (err) {
      this.close(characterId);
      throw err;
    }
    return { shop, entity: w.entity };
  }

  // ---------------------------------------------------------------- the window

  /** The window to a player's client: the entries it meets, prices, buy-back and gold. */
  async send(characterId: number): Promise<void> {
    const open = this.sessions.get(characterId);
    const w = this.who(characterId);
    const shop = open && this.shop(open.shop);
    // A publish took the shop away: the window goes.
    if (open && w && !shop) this.close(characterId);
    if (!open || !w || !shop) return;
    const now = new Date();
    const snapshot = this.ctx.content.snapshot();
    const mine = [...snapshot.all(entries).values()]
      .filter((e) => e.shop === shop.id && this.items().item(e.item))
      .sort((a, b) => a.sort - b.sort || a.id - b.id);
    const limited = mine.filter((e) => e.stock_kind !== 'unlimited').map((e) => e.id);
    const shared = new Map<number, { remaining: number; refill_at: Date | null }>();
    const daily = new Map<number, { bought: number; reset_at: Date }>();
    if (limited.length > 0) {
      for (const r of await this.ctx.db.query<{
        entry_id: number;
        remaining: number;
        refill_at: Date | null;
      }>('SELECT entry_id, remaining, refill_at FROM shops_stock WHERE entry_id = ANY($1)', [
        limited,
      ])) {
        shared.set(r.entry_id, r);
      }
      for (const r of await this.ctx.db.query<{
        entry_id: number;
        bought: number;
        reset_at: Date;
      }>(
        'SELECT entry_id, bought, reset_at FROM shops_player WHERE character_id = $1 AND entry_id = ANY($2)',
        [characterId, limited],
      )) {
        daily.set(r.entry_id, r);
      }
    }
    const views: ShopEntryView[] = [];
    for (const e of mine) {
      const ok = this.meets(e.conditions, characterId, w.entity);
      if (!ok && shop.hide_locked) continue;
      views.push({
        id: e.id,
        item: e.item,
        bundle: e.bundle,
        grade: e.grade,
        price: e.price,
        currency: e.currency === 'item' ? e.currency_item : 0,
        stock: STOCKS.indexOf(e.stock_kind),
        left:
          e.stock_kind === 'shared'
            ? sharedLeft(e.stock_limit, shared.get(e.id), now)
            : e.stock_kind === 'player'
              ? playerLeft(e.stock_limit, daily.get(e.id), now)
              : -1,
        ok,
        lockedText: ok ? '' : e.locked_text,
      });
    }
    const percent = shop.sell_percent ?? this.settings().sellPercent;
    const sells: { item: number; unit: number }[] = [];
    if (shop.buys) {
      const seen = new Set<number>();
      for (const i of await this.inv().contents(characterId)) {
        if (i.place !== 'bag' || seen.has(i.itemId)) continue;
        seen.add(i.itemId);
        const def = this.items().item(i.itemId);
        sells.push({
          item: i.itemId,
          unit: def && shopTakes(def) ? sellUnit(def.value, percent) : 0,
        });
      }
    }
    const back = await this.buybackRows(characterId);
    const buyback: BuybackView[] = back.map((b) => ({
      id: Number(b.id),
      item: b.item_id,
      quantity: b.quantity,
      grade: b.stack.grade ?? '',
      price: Number(b.price),
    }));
    const ids = new Set<number>([
      ...views.map((v) => v.item),
      ...views.filter((v) => v.currency > 0).map((v) => v.currency),
      ...buyback.map((b) => b.item),
    ]);
    await this.sendNow(characterId, shop, {
      entries: views,
      sells,
      buyback,
      defs: this.itemViews(ids, (await this.chars().service.appearance(characterId)).body ?? ''),
    });
  }

  private async sendNow(
    characterId: number,
    shop: ShopRow,
    body: {
      entries: ShopEntryView[];
      sells: { item: number; unit: number }[];
      buyback: BuybackView[];
      defs: ShopItemView[];
    },
  ): Promise<void> {
    this.sendTo(characterId, windowMessage, {
      open: true,
      shop: shop.id,
      name: shop.name,
      gold: await this.chars().gold.balance(characterId),
      buys: shop.buys,
      ...body,
    });
  }

  private itemViews(ids: Iterable<number>, body: string): ShopItemView[] {
    const out: ShopItemView[] = [];
    for (const id of ids) {
      const def = this.items().item(id);
      if (!def) continue;
      out.push({
        id,
        name: def.name,
        icon: def.icon,
        part: (def.look.find((l) => l.part)?.part ?? '').replaceAll('{body}', body || 'male'),
        kind: def.kind,
        level: def.level,
        equipType: def.equip_type,
        description: def.description,
        stats: def.stats.map((x) => ({ stat: x.stat, value: x.base })),
        minimums: def.stat_minimums.map((x) => ({ stat: x.stat, value: x.min })),
        value: def.value,
      });
    }
    return out;
  }

  private async buybackRows(
    characterId: number,
    tx: Queryable = this.ctx.db,
  ): Promise<BuybackRow[]> {
    return tx.query<BuybackRow>(
      `SELECT id, item_id, quantity, price, stack FROM shops_buyback
       WHERE character_id = $1 AND expires_at > now() ORDER BY id DESC`,
      [characterId],
    );
  }

  // ---------------------------------------------------------------- requests

  /**
   * A player's request: the window follows it, and a refusal goes back with its string key.
   * Anything else is logged, not told. (`buy`, `sell` and `buyBack` run one at a time for a
   * player, so requests are answered in the order they came.)
   */
  async request(
    characterId: number,
    request: string,
    kind: DoneKind,
    run: () => Promise<Done>,
  ): Promise<void> {
    let answer: () => void;
    try {
      const done = await run();
      answer = () =>
        this.sendTo(characterId, doneMessage, {
          request,
          kind: DONE_KINDS.indexOf(done.repeated ? 'repeated' : kind),
          item: done.item,
          quantity: done.quantity,
          amount: done.amount,
        });
    } catch (err) {
      if (err instanceof ShopFailure) {
        answer = () =>
          this.sendTo(characterId, refusedMessage, {
            request,
            messageKey: err.key ?? `shops.error.${err.code}`,
            params: Object.entries(err.params).map(([key, value]) => ({
              key,
              value: String(value),
            })),
          });
      } else {
        this.ctx.log.error('a shop request failed', { characterId, err: String(err) });
        answer = () => {};
      }
    }
    // The window first, so the answer finds the new gold and stock.
    await this.send(characterId).catch((err: unknown) =>
      this.ctx.log.error('the shop window was not sent', { characterId, err: String(err) }),
    );
    answer();
  }

  /** Turns the other modules' refusals into the shop's. */
  private explain(err: unknown, tokens?: { amount: number }): unknown {
    if (err instanceof ShopFailure) return err;
    if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
      return new ShopFailure('not_enough_gold', { amount: tokens?.amount ?? 0 });
    }
    if (err instanceof InventoryFailure || err instanceof ItemFailure) {
      return new ShopFailure('refused', err.params, refusalKey(err));
    }
    return err;
  }

  /** Records a request id; false when it applied already. */
  private async fresh(tx: Queryable, characterId: number, request: string): Promise<boolean> {
    const rows = await tx.query(
      `INSERT INTO shops_requests (character_id, request) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING 1`,
      [characterId, request],
    );
    return rows.length > 0;
  }

  private async applied(characterId: number, request: string): Promise<boolean> {
    const rows = await this.ctx.db.query(
      'SELECT 1 FROM shops_requests WHERE character_id = $1 AND request = $2',
      [characterId, request],
    );
    return rows.length > 0;
  }

  private quantityOf(quantity: number): number {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > this.settings().maxQuantity) {
      throw new ShopFailure('bad_quantity');
    }
    return quantity;
  }

  // ---------------------------------------------------------------- buying

  /**
   * Buys `quantity` bundles of an entry of the open shop. One transaction: the request id,
   * the stock, the payment and the item. Refused: not open, too far, a failed condition, out
   * of stock, too little gold or tokens, a full bag, a second buy of the same thing within
   * the repeat guard. A request id that applied already changes nothing.
   */
  buy(characterId: number, request: string, entryId: number, quantity: number): Promise<Done> {
    return this.serial(characterId, () => this.buyNow(characterId, request, entryId, quantity));
  }

  private async buyNow(
    characterId: number,
    request: string,
    entryId: number,
    quantity: number,
  ): Promise<Done> {
    const { shop } = this.session(characterId);
    const entry = this.ctx.content.snapshot().get(entries, entryId);
    if (!entry || entry.shop !== shop.id) throw new ShopFailure('no_entry');
    const def = this.items().item(entry.item);
    if (!def) throw new ShopFailure('no_entry');
    const units = this.quantityOf(quantity);
    const done: Done = {
      repeated: false,
      item: entry.item,
      quantity: units * entry.bundle,
      amount: entry.price * units,
    };
    if (await this.applied(characterId, request)) return { ...done, repeated: true };
    const w = this.who(characterId)!;
    if (!this.meets(entry.conditions, characterId, w.entity)) {
      throw new ShopFailure('locked', {}, entry.locked_text || undefined);
    }
    // A double click sends the same buy twice with ids of its own: the second is refused.
    const guard = this.settings().repeatGuardMs;
    const last = this.lastBuy.get(characterId);
    const now = Date.now();
    if (
      guard > 0 &&
      last &&
      last.entry === entry.id &&
      last.quantity === units &&
      now - last.at < guard
    ) {
      throw new ShopFailure('too_fast');
    }
    this.lastBuy.set(characterId, { entry: entry.id, quantity: units, at: now });
    const from = `shop:${shop.id}`;
    let touched = false;
    try {
      const fresh = await this.ctx.db.transaction(async (tx) => {
        if (!(await this.fresh(tx, characterId, request))) return false;
        await this.takeStock(tx, entry, characterId, units);
        touched = true;
        const price = entry.price * units;
        if (entry.currency === 'item' && price > 0) {
          await this.inv().remove(characterId, entry.currency_item, price, {
            tx: tx as Transaction,
            reason: 'shop-buy',
            other: from,
          });
        }
        await this.inv().add(
          characterId,
          [
            {
              item: entry.item,
              quantity: entry.bundle * units,
              ...(entry.grade ? { grade: entry.grade } : {}),
            },
          ],
          { tx: tx as Transaction, reason: 'shop-buy', other: from },
        );
        if (entry.currency === 'gold' && price > 0) {
          await this.chars().gold.change(characterId, -price, 'shop-buy', tx);
        }
        return true;
      });
      if (!fresh) return { ...done, repeated: true };
    } catch (err) {
      this.lastBuy.delete(characterId);
      if (
        err instanceof InventoryFailure &&
        err.code === 'not_enough' &&
        entry.currency === 'item'
      ) {
        throw new ShopFailure('not_enough_tokens', { item: entry.currency_item });
      }
      throw this.explain(err, { amount: entry.price * units });
    } finally {
      if (touched) await this.inv().changed(characterId);
    }
    // Done: quests count it (a buy objective).
    this.ctx.events.emit(standardEvents.shopTraded, {
      characterId,
      kind: 'buy',
      itemId: entry.item,
      quantity: entry.bundle * units,
      shopId: shop.id,
    });
    return done;
  }

  /** Takes `units` bundles off the entry's stock, in the buyer's transaction. */
  private async takeStock(
    tx: Queryable,
    entry: EntryRow,
    characterId: number,
    units: number,
  ): Promise<void> {
    if (entry.stock_kind === 'unlimited') return;
    const now = new Date();
    if (entry.stock_kind === STOCK_KINDS[2]) {
      await tx.query(
        'INSERT INTO shops_stock (entry_id, remaining) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [entry.id, entry.stock_limit],
      );
      const [row] = await tx.query<{ remaining: number; refill_at: Date | null }>(
        'SELECT remaining, refill_at FROM shops_stock WHERE entry_id = $1 FOR UPDATE',
        [entry.id],
      );
      const have = sharedLeft(entry.stock_limit, row, now);
      if (have < units) throw new ShopFailure('out_of_stock');
      const counting = row!.refill_at !== null && row!.refill_at.getTime() > now.getTime();
      await tx.query('UPDATE shops_stock SET remaining = $2, refill_at = $3 WHERE entry_id = $1', [
        entry.id,
        have - units,
        counting ? row!.refill_at : this.refillAfter(entry, now),
      ]);
      return;
    }
    await tx.query(
      `INSERT INTO shops_player (character_id, entry_id, bought, reset_at) VALUES ($1, $2, 0, $3)
       ON CONFLICT DO NOTHING`,
      [characterId, entry.id, this.ctx.resetClock.nextDaily(now)],
    );
    const [row] = await tx.query<{ bought: number; reset_at: Date }>(
      'SELECT bought, reset_at FROM shops_player WHERE character_id = $1 AND entry_id = $2 FOR UPDATE',
      [characterId, entry.id],
    );
    const have = playerLeft(entry.stock_limit, row, now);
    if (have < units) throw new ShopFailure('out_of_stock');
    const over = row!.reset_at.getTime() <= now.getTime();
    await tx.query(
      'UPDATE shops_player SET bought = $3, reset_at = $4 WHERE character_id = $1 AND entry_id = $2',
      [
        characterId,
        entry.id,
        (over ? 0 : row!.bought) + units,
        over ? this.ctx.resetClock.nextDaily(now) : row!.reset_at,
      ],
    );
  }

  /** When shared stock that starts running down now fills up again. */
  private refillAfter(entry: EntryRow, now: Date): Date {
    return entry.restock === 'timer'
      ? new Date(now.getTime() + entry.restock_minutes * 60_000)
      : this.ctx.resetClock.nextDaily(now);
  }

  // ---------------------------------------------------------------- selling

  /**
   * Sells `quantity` of the bag stack at (tab, slot) for a share of its value. The item
   * goes to the player's buy-back list (when the shop keeps one). Refused: a shop that does
   * not buy, an empty slot, an item the shop does not take or that is worth nothing.
   */
  sell(
    characterId: number,
    request: string,
    tab: string,
    slot: number,
    quantity: number,
  ): Promise<Done> {
    return this.serial(characterId, () => this.sellNow(characterId, request, tab, slot, quantity));
  }

  private async sellNow(
    characterId: number,
    request: string,
    tab: string,
    slot: number,
    quantity: number,
  ): Promise<Done> {
    const { shop } = this.session(characterId);
    if (!shop.buys) throw new ShopFailure('no_sales');
    const units = this.quantityOf(quantity);
    const held = (await this.inv().contents(characterId)).find(
      (i) => i.place === 'bag' && i.tab === tab && i.slot === slot,
    );
    if (!held) throw new ShopFailure('empty');
    const def = this.items().item(held.itemId);
    if (!def || !shopTakes(def)) throw new ShopFailure('not_sellable');
    const unit = sellUnit(def.value, shop.sell_percent ?? this.settings().sellPercent);
    if (unit <= 0) throw new ShopFailure('no_value');
    if (units > held.quantity) throw new ShopFailure('bad_quantity');
    const done: Done = {
      repeated: false,
      item: held.itemId,
      quantity: units,
      amount: unit * units,
    };
    if (await this.applied(characterId, request)) return { ...done, repeated: true };
    let touched = false;
    try {
      const fresh = await this.ctx.db.transaction(async (tx) => {
        if (!(await this.fresh(tx, characterId, request))) return false;
        touched = true;
        const taken = await this.inv().removeInstance(characterId, held.id, units, {
          tx: tx as Transaction,
          reason: 'shop-sell',
          other: `shop:${shop.id}`,
        });
        await this.chars().gold.change(characterId, done.amount, 'shop-sell', tx);
        if (shop.buyback_size > 0) {
          const minutes = this.settings().buybackMinutes;
          await tx.query(
            `INSERT INTO shops_buyback (character_id, shop_id, item_id, quantity, price, stack, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(mins => $7))`,
            [
              characterId,
              shop.id,
              held.itemId,
              units,
              done.amount,
              JSON.stringify(taken.value),
              minutes,
            ],
          );
          await tx.query(
            `DELETE FROM shops_buyback WHERE character_id = $1 AND (expires_at <= now() OR id NOT IN
               (SELECT id FROM shops_buyback WHERE character_id = $1 ORDER BY id DESC LIMIT $2))`,
            [characterId, shop.buyback_size],
          );
        }
        return true;
      });
      if (!fresh) return { ...done, repeated: true };
    } catch (err) {
      throw this.explain(err);
    } finally {
      if (touched) await this.inv().changed(characterId);
    }
    // Done: quests count it (a sell objective).
    this.ctx.events.emit(standardEvents.shopTraded, {
      characterId,
      kind: 'sell',
      itemId: held.itemId,
      quantity: units,
      shopId: shop.id,
    });
    return done;
  }

  // ---------------------------------------------------------------- buying back

  /**
   * Buys back what the player sold, at the price the shop paid, whole as it was (grade,
   * rolled stats, binding). Gone after logout or its time; one the player bought back
   * already is gone, so a double click gets it once.
   */
  buyBack(characterId: number, request: string, id: number): Promise<Done> {
    return this.serial(characterId, () => this.buyBackNow(characterId, request, id));
  }

  private async buyBackNow(characterId: number, request: string, id: number): Promise<Done> {
    this.session(characterId);
    if (await this.applied(characterId, request)) {
      return { repeated: true, item: 0, quantity: 0, amount: 0 };
    }
    let touched = false;
    let result: Done | undefined;
    let owed = 0;
    try {
      result = await this.ctx.db.transaction(async (tx) => {
        if (!(await this.fresh(tx, characterId, request))) {
          return { repeated: true, item: 0, quantity: 0, amount: 0 };
        }
        const [row] = await tx.query<BuybackRow & { shop_id: number }>(
          `SELECT id, shop_id, item_id, quantity, price, stack FROM shops_buyback
           WHERE id = $1 AND character_id = $2 AND expires_at > now() FOR UPDATE`,
          [id, characterId],
        );
        if (!row) throw new ShopFailure('gone');
        touched = true;
        const price = Number(row.price);
        owed = price;
        await tx.query('DELETE FROM shops_buyback WHERE id = $1', [row.id]);
        await this.inv().add(characterId, [row.stack], {
          tx: tx as Transaction,
          reason: 'shop-buyback',
          other: `shop:${row.shop_id}`,
        });
        if (price > 0) await this.chars().gold.change(characterId, -price, 'shop-buyback', tx);
        return { repeated: false, item: row.item_id, quantity: row.quantity, amount: price };
      });
    } catch (err) {
      throw this.explain(err, { amount: owed });
    } finally {
      if (touched) await this.inv().changed(characterId);
    }
    return result;
  }

  // ---------------------------------------------------------------- purge

  async purgeCharacter(characterId: number): Promise<void> {
    this.sessions.delete(characterId);
    this.lastBuy.delete(characterId);
    await this.ctx.db.transaction(async (tx) => {
      await tx.query('DELETE FROM shops_player WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM shops_buyback WHERE character_id = $1', [characterId]);
      await tx.query('DELETE FROM shops_requests WHERE character_id = $1', [characterId]);
    });
  }
}

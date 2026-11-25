import type { Connection, MessageDef, ModuleContext, Queryable, Transaction } from '@mmorpg/sdk';
import { CharacterFailure, type CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi, ItemStack, ItemView } from '@mmorpg/module-inventory';
import { itemDefs, type ItemsApi } from '@mmorpg/module-items';
import { jobs as jobDefs } from '@mmorpg/module-classes';
import { slotDefs } from '@mmorpg/module-inventory';
import type { MailApi } from '@mmorpg/module-mail';
import type { TradeApi } from '@mmorpg/module-trade';
import {
  historyMessage,
  mineMessage,
  noticeMessage,
  resultsMessage,
  SORTS,
  windowMessage,
  type ListingView,
  type SearchQuery,
} from './messages.js';
import { feeOn, type AuctionSettings } from './settings.js';

/** Why an auction action was refused; the string key is `auction.error.<code>`. */
export class AuctionFailure extends Error {
  constructor(
    readonly code: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

type Row = {
  id: string;
  character_id: string;
  item_id: number;
  quantity: number;
  stack: ItemStack;
  price: string;
  status: string;
  seller: string;
  left: number;
};

const ORDER: Record<(typeof SORTS)[number], string> = {
  price: 'l.price ASC, l.id ASC',
  unit: '(l.price::numeric / l.quantity) ASC, l.id ASC',
  ending: 'l.ends_at ASC, l.id ASC',
  newest: 'l.id DESC',
};

/**
 * The auction house (B7.10; owner, 18 November): buyout only, at auctioneer NPCs, one market for
 * both sides (faction-separation). Listing takes the fee and moves the stack out of the bag into
 * escrow in one transaction. Buying takes the price, marks the listing sold under a row lock (so
 * two buyers cannot both get it), and mails the item to the buyer and the price less the gold tax
 * (B7.6c, trade's rate) to the seller, all in the same transaction. Unsold stacks go back by mail
 * after `listingHours`; a seller can take a listing down any time, the fee kept. Every sale is
 * kept for the price history.
 */
export class AuctionService {
  /** Characters with the auction house open at an auctioneer. */
  private readonly open = new Set<number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => AuctionSettings,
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
  private mail(): MailApi {
    return this.ctx.modules.api<MailApi>('mail')!;
  }
  /** The gold tax on `gold` passing between players (trade's rate; none without trade). */
  tax(gold: number): number {
    return this.ctx.modules.api<TradeApi>('trade')?.tax(gold) ?? 0;
  }
  private taxRate(): number {
    const t = this.tax(1_000_000);
    return Math.round(t / 100);
  }

  isOpen(characterId: number): boolean {
    return this.open.has(characterId);
  }

  // ---------------------------------------------------------------- the window

  /** The player chose the auctioneer's button. */
  async opened(characterId: number): Promise<void> {
    const s = this.settings();
    if (!s.enabled) throw new AuctionFailure('off');
    this.open.add(characterId);
    this.sendTo(characterId, windowMessage, {
      open: true,
      feeRate: Math.round(s.feePercent * 100),
      minFee: s.minFee,
      hours: s.listingHours,
      taxRate: this.taxRate(),
      ...this.choices(),
    });
    await this.sendMine(characterId);
  }

  /** Walked away, left, or closed the window. */
  closed(characterId: number): void {
    if (!this.open.delete(characterId)) return;
    this.sendTo(characterId, windowMessage, {
      open: false,
      feeRate: 0,
      minFee: 0,
      hours: 0,
      taxRate: 0,
      categories: [],
      jobs: [],
      stats: [],
    });
  }

  /**
   * The sidebar and the filters' choices, from the game's items: Weapons by weapon type, the
   * other equipment by what it is (named as the equipment slot that takes it), then each other
   * kind. Each category shows the icon of an item in it (art from the packs).
   */
  private choices() {
    const snapshot = this.ctx.content.snapshot();
    const t = (k: string) => (k ? this.ctx.strings.t(k) : '');
    const title = (k: string) => k.charAt(0).toUpperCase() + k.slice(1).replaceAll('_', ' ');
    const slotName = new Map<string, string>();
    for (const slot of snapshot.all(slotDefs).values()) {
      for (const type of slot.accepts) if (!slotName.has(type)) slotName.set(type, t(slot.name));
    }
    const cats = new Map<
      string,
      { key: string; label: string; icon: string; part: string; subs: Map<string, string> }
    >();
    const stats = new Set<string>();
    const add = (key: string, label: string, d: { icon: string; look: { part: string }[] }) => {
      let c = cats.get(key);
      if (!c) {
        c = {
          key,
          label,
          icon: d.icon,
          part: (d.look.find((l) => l.part)?.part ?? '').replaceAll('{body}', 'male'),
          subs: new Map(),
        };
        cats.set(key, c);
      }
      return c;
    };
    for (const d of [...snapshot.all(itemDefs).values()].sort((a, b) => a.id - b.id)) {
      if (d.kind === 'quest' || !d.tradable || !d.auctionable) continue;
      for (const st of d.stats) stats.add(st.stat);
      if (d.kind === 'equipment' && d.equip_type === 'weapon') {
        const c = add('weapon', t('auction.cat.weapon'), d);
        if (d.weapon_type) c.subs.set(d.weapon_type, title(d.weapon_type));
      } else if (d.kind === 'equipment') {
        const c = add('equipment', t('auction.cat.equipment'), d);
        if (d.equip_type) {
          c.subs.set(d.equip_type, slotName.get(d.equip_type) || title(d.equip_type));
        }
      } else {
        add(d.kind, t(`auction.kind.${d.kind}`), d);
      }
    }
    const order = [
      'weapon',
      'equipment',
      'costume',
      'consumable',
      'ammo',
      'material',
      'setup',
      'misc',
    ];
    const jobs = this.ctx.modules.has('classes')
      ? [...snapshot.all(jobDefs).values()]
          .filter((j) => j.id > 0)
          .map((j) => ({ id: j.id, name: t(j.name) || String(j.id) }))
      : [];
    return {
      categories: [...cats.values()]
        .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
        .map((c) => ({
          ...c,
          subs: [...c.subs].map(([key, label]) => ({ key, label })),
        })),
      jobs,
      stats: [...stats].sort(),
    };
  }

  left(characterId: number): void {
    this.open.delete(characterId);
  }

  /** Enabled, the level and a confirmed email; `here`: at an auctioneer too. */
  private async allowed(characterId: number, here = true): Promise<void> {
    const s = this.settings();
    if (!s.enabled) throw new AuctionFailure('off');
    if (here && !this.open.has(characterId)) throw new AuctionFailure('closed');
    const me = await this.chars().service.get(characterId);
    if (!me || me.level < s.minLevel) throw new AuctionFailure('level', { level: s.minLevel });
    if (!(await this.verified(characterId))) throw new AuctionFailure('unverified');
  }

  private async verified(characterId: number): Promise<boolean> {
    if (!this.settings().verifiedOnly || !this.ctx.conditions.has('accounts.verified')) {
      return true;
    }
    let accountId: number;
    try {
      accountId = await this.chars().service.accountOf(characterId);
    } catch {
      return false;
    }
    return this.ctx.conditions.evaluate({ condition: 'accounts.verified', params: {} }, null, {
      data: { accountId },
    });
  }

  // ---------------------------------------------------------------- browsing

  async search(characterId: number, q: SearchQuery): Promise<void> {
    await this.allowed(characterId);
    const s = this.settings();
    const snapshot = this.ctx.content.snapshot();
    const me = await this.chars().service.get(characterId);
    const text = q.text.trim().toLowerCase().slice(0, 60);
    // First the item definitions that fit (names are string keys: the text the game shows).
    const ids: number[] = [];
    for (const d of snapshot.all(itemDefs).values()) {
      if (q.category === 'weapon') {
        if (d.kind !== 'equipment' || d.equip_type !== 'weapon') continue;
        if (q.sub && d.weapon_type !== q.sub) continue;
      } else if (q.category === 'equipment') {
        if (d.kind !== 'equipment' || d.equip_type === 'weapon') continue;
        if (q.sub && d.equip_type !== q.sub) continue;
      } else if (q.category && d.kind !== q.category) continue;
      if (q.minLevel && d.level < q.minLevel) continue;
      if (q.maxLevel && d.level > q.maxLevel) continue;
      if (q.job && d.jobs.length > 0 && !d.jobs.includes(q.job)) continue;
      if (q.usable) {
        if (!me || d.level > me.level || !this.items().meets(characterId, d.id)) continue;
        if (d.weapon_type && !this.items().jobCanUse(characterId, d.weapon_type)) continue;
      }
      if (text && !this.ctx.strings.t(d.name).toLowerCase().includes(text)) continue;
      ids.push(d.id);
    }
    let sellerId: number | undefined;
    if (q.seller.trim()) {
      sellerId = (await this.chars().service.findByName(q.seller.trim()))?.id ?? -1;
    }
    const where = ["l.status = 'active'", 'l.ends_at > now()', 'l.item_id = ANY($1::int[])'];
    const args: unknown[] = [ids];
    if (sellerId !== undefined) {
      args.push(sellerId);
      where.push(`l.character_id = $${args.length}`);
    }
    const price = q.each ? '(l.price::numeric / l.quantity)' : 'l.price';
    if (q.minPrice) {
      args.push(q.minPrice);
      where.push(`${price} >= $${args.length}`);
    }
    if (q.maxPrice) {
      args.push(q.maxPrice);
      where.push(`${price} <= $${args.length}`);
    }
    const sort = (SORTS as readonly string[]).includes(q.sort)
      ? (q.sort as (typeof SORTS)[number])
      : 'price';
    // Then this one's own roll: grade, upgrades, slots left and stats, read from escrow.
    const grades = new Set(q.grades);
    const wanted = q.stats.filter((x) => x.stat && x.min > 0);
    const rolled = (
      await this.rows(`${where.join(' AND ')} ORDER BY ${ORDER[sort]} LIMIT 5000`, args, false)
    ).filter((r) => {
      const st = r.stack;
      if (grades.size && !grades.has(st.grade ?? '')) return false;
      if (q.minUpgrades && (st.upgrades ?? 0) < q.minUpgrades) return false;
      if (q.minSlots && (st.upgradeSlots ?? 0) < q.minSlots) return false;
      for (const w of wanted) {
        const v = (st.stats ?? []).find((x) => x.stat === w.stat)?.value ?? 0;
        if (v < w.min) return false;
      }
      return true;
    });
    const total = rolled.length;
    const pages = Math.max(1, Math.ceil(total / s.pageSize));
    const page = Math.min(Math.max(1, q.page), pages);
    const rows = rolled.slice((page - 1) * s.pageSize, page * s.pageSize);
    await this.named(rows);
    this.sendTo(characterId, resultsMessage, {
      page,
      pages,
      total,
      rows: rows.map((r) => this.view(r, characterId)),
      defs: this.defsOf(rows, characterId),
    });
  }

  /** The item views for the card, the player's own body for the look part. */
  private defsOf(rows: Row[], characterId: number): ItemView[] {
    void characterId;
    return this.inv().itemViews(rows.map((r) => r.item_id));
  }

  async history(characterId: number, itemId: number): Promise<void> {
    await this.allowed(characterId);
    const [h] = await this.ctx.db.query<{
      sales: string;
      low: string | null;
      average: string | null;
      last: string | null;
    }>(
      `SELECT count(*) AS sales, min(unit_price) AS low, round(avg(unit_price)) AS average,
              (SELECT unit_price FROM auction_sales WHERE item_id = $1 ORDER BY id DESC LIMIT 1) AS last
         FROM (SELECT unit_price FROM auction_sales WHERE item_id = $1 ORDER BY id DESC LIMIT 50) x`,
      [itemId],
    );
    const points = await this.ctx.db.query<{ price: string; at: Date }>(
      `SELECT unit_price AS price, sold_at AS at FROM
         (SELECT unit_price, sold_at, id FROM auction_sales WHERE item_id = $1 ORDER BY id DESC LIMIT 30) x
       ORDER BY id`,
      [itemId],
    );
    this.sendTo(characterId, historyMessage, {
      itemId,
      points: points.map((p) => ({ price: Number(p.price), at: new Date(p.at).getTime() })),
      sales: Number(h?.sales ?? 0),
      last: Number(h?.last ?? 0),
      low: Number(h?.low ?? 0),
      average: Number(h?.average ?? 0),
    });
  }

  /** How many listings a character can have up: the setting plus expansions, to the cap. */
  async slotsOf(characterId: number, db: Queryable = this.ctx.db): Promise<number> {
    const s = this.settings();
    const [row] = await db.query<{ extra: number }>(
      'SELECT extra FROM auction_slots WHERE character_id = $1',
      [characterId],
    );
    return Math.min(s.maxSlots, s.slots + (row?.extra ?? 0));
  }

  /** The player's own listings: up ones first, then the last ended ones. */
  async sendMine(characterId: number): Promise<void> {
    const rows = await this.rows(
      `l.character_id = $1 AND (l.status = 'active' OR l.closed_at > now() - interval '7 days')
       ORDER BY (l.status = 'active') DESC, l.id DESC LIMIT 60`,
      [characterId],
    );
    this.sendTo(characterId, mineMessage, {
      used: rows.filter((r) => r.status === 'active').length,
      slots: await this.slotsOf(characterId),
      rows: rows.map((r) => this.view(r, characterId)),
      defs: this.defsOf(rows, characterId),
    });
  }

  // ---------------------------------------------------------------- selling

  async list(
    characterId: number,
    tab: string,
    slot: number,
    quantity: number,
    price: number,
  ): Promise<number> {
    await this.allowed(characterId);
    const s = this.settings();
    if (!Number.isSafeInteger(price) || price < 1 || price > s.maxPrice) {
      throw new AuctionFailure('bad_price', { max: s.maxPrice });
    }
    const held = (await this.inv().contents(characterId)).find(
      (i) => i.place === 'bag' && i.tab === tab && i.slot === slot,
    );
    if (!held) throw new AuctionFailure('empty');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > held.quantity) {
      throw new AuctionFailure('bad_quantity');
    }
    const def = this.items().item(held.itemId);
    // Quest items, untradable items and anything bound stay out (the buyer is anyone).
    if (!def || def.kind === 'quest' || !def.tradable || !def.auctionable || held.bound) {
      throw new AuctionFailure('bad_item');
    }
    const fee = feeOn(price, s);
    let id = 0;
    try {
      await this.ctx.db.transaction(async (tx) => {
        // One at a time per seller, so two quick listings cannot both pass the count.
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`auction:${characterId}`]);
        const [{ n }] = (await tx.query<{ n: string }>(
          "SELECT count(*) AS n FROM auction_listings WHERE character_id = $1 AND status = 'active'",
          [characterId],
        )) as [{ n: string }];
        const slots = await this.slotsOf(characterId, tx);
        if (Number(n) >= slots) throw new AuctionFailure('full', { slots });
        if (fee > 0) await this.chars().gold.change(characterId, -fee, 'auction_fee', tx);
        const [row] = await tx.query<{ id: string }>(
          `INSERT INTO auction_listings (character_id, item_id, quantity, stack, price, fee, ends_at)
           VALUES ($1, $2, $3, '{}', $4, $5, now() + make_interval(hours => $6)) RETURNING id`,
          [characterId, held.itemId, quantity, price, fee, s.listingHours],
        );
        id = Number(row!.id);
        const taken = await this.inv().removeInstance(characterId, held.id, quantity, {
          tx,
          reason: 'auction',
          other: `auction:${id}`,
        });
        if (!taken.value || taken.value.item !== held.itemId) throw new AuctionFailure('empty');
        await tx.query('UPDATE auction_listings SET stack = $2 WHERE id = $1', [
          id,
          JSON.stringify(taken.value),
        ]);
      });
    } catch (err) {
      throw this.mapped(err);
    } finally {
      await this.inv().changed(characterId);
    }
    this.ctx.log.info('auction listed', { characterId, id, item: held.itemId, price, fee });
    this.notice(characterId, 'auction.notice.listed', { price, fee });
    await this.sendMine(characterId);
    return id;
  }

  /** The seller takes a listing down: the stack comes back by mail; the fee is not returned. */
  async cancel(characterId: number, id: number): Promise<void> {
    await this.allowed(characterId, false);
    await this.ctx.db.transaction(async (tx) => {
      const [row] = await tx.query<{ character_id: string; status: string }>(
        'SELECT character_id, status FROM auction_listings WHERE id = $1 FOR UPDATE',
        [id],
      );
      if (!row || Number(row.character_id) !== characterId) {
        throw new AuctionFailure('not_yours');
      }
      if (row.status !== 'active') throw new AuctionFailure('gone');
      await this.giveBack(tx, id, 'cancelled');
    });
    this.notice(characterId, 'auction.notice.cancelled', {});
    await this.sendMine(characterId);
  }

  /** Ended listings go back to their sellers by mail; old ended rows are cleared. */
  async sweep(): Promise<void> {
    const due = await this.ctx.db.query<{ id: string }>(
      "SELECT id FROM auction_listings WHERE status = 'active' AND ends_at <= now() ORDER BY id LIMIT 100",
    );
    for (const { id } of due) {
      try {
        await this.ctx.db.transaction(async (tx) => {
          const [row] = await tx.query<{ status: string }>(
            'SELECT status FROM auction_listings WHERE id = $1 AND ends_at <= now() FOR UPDATE',
            [id],
          );
          if (row?.status === 'active') await this.giveBack(tx, Number(id), 'expired');
        });
      } catch (err) {
        this.ctx.log.error('an auction listing did not go back', { id, err: String(err) });
      }
    }
    await this.ctx.db.query(
      "DELETE FROM auction_listings WHERE status <> 'active' AND closed_at < now() - interval '30 days'",
    );
    await this.ctx.db.query("DELETE FROM auction_sales WHERE sold_at < now() - interval '90 days'");
  }

  /** Marks the listing ended and mails its stack back to the seller, in the caller's transaction. */
  private async giveBack(tx: Transaction, id: number, status: 'expired' | 'cancelled') {
    const [row] = await tx.query<{
      character_id: string;
      item_id: number;
      quantity: number;
      stack: ItemStack;
    }>(
      `UPDATE auction_listings SET status = $2, closed_at = now() WHERE id = $1
       RETURNING character_id, item_id, quantity, stack`,
      [id, status],
    );
    if (!row) return;
    const item = this.nameOf(row.item_id);
    await this.mail().sendSystem(
      {
        recipient: Number(row.character_id),
        sender: 'auction.mail.sender',
        subject: `auction.mail.${status}.subject`,
        body: `auction.mail.${status}.body`,
        params: { item, quantity: row.quantity },
        items: [row.stack],
        request: `auction:${id}:${status}`,
        source: 'auction',
      },
      { tx },
    );
  }

  // ---------------------------------------------------------------- buying

  async buy(characterId: number, id: number): Promise<void> {
    await this.allowed(characterId);
    try {
      await this.ctx.db.transaction(async (tx) => {
        const [row] = await tx.query<{
          character_id: string;
          item_id: number;
          quantity: number;
          stack: ItemStack;
          price: string;
          status: string;
          live: boolean;
        }>(
          `SELECT character_id, item_id, quantity, stack, price, status, ends_at > now() AS live
             FROM auction_listings WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (!row || row.status !== 'active' || !row.live) throw new AuctionFailure('gone');
        const seller = Number(row.character_id);
        if (seller === characterId) throw new AuctionFailure('own');
        const price = Number(row.price);
        const tax = this.tax(price);
        await this.chars().gold.change(characterId, -price, 'auction_buy', tx);
        await tx.query(
          "UPDATE auction_listings SET status = 'sold', buyer_id = $2, closed_at = now() WHERE id = $1",
          [id, characterId],
        );
        await tx.query(
          'INSERT INTO auction_sales (item_id, quantity, unit_price) VALUES ($1, $2, $3)',
          [row.item_id, row.quantity, Math.max(1, Math.round(price / row.quantity))],
        );
        const item = this.nameOf(row.item_id);
        await this.mail().sendSystem(
          {
            recipient: characterId,
            sender: 'auction.mail.sender',
            subject: 'auction.mail.won.subject',
            body: 'auction.mail.won.body',
            params: { item, quantity: row.quantity, price },
            items: [row.stack],
            request: `auction:${id}:won`,
            source: 'auction',
          },
          { tx },
        );
        await this.mail().sendSystem(
          {
            recipient: seller,
            sender: 'auction.mail.sender',
            subject: 'auction.mail.sold.subject',
            body: 'auction.mail.sold.body',
            params: { item, quantity: row.quantity, price, tax, gold: price - tax },
            gold: price - tax,
            request: `auction:${id}:sold`,
            source: 'auction',
          },
          { tx },
        );
        this.ctx.log.info('auction sold', { id, buyer: characterId, seller, price, tax });
      });
    } catch (err) {
      throw this.mapped(err);
    }
    this.notice(characterId, 'auction.notice.bought', {});
  }

  // ---------------------------------------------------------------- expansions

  /** An expansion item (`auction.expand`): more listing places, up to the cap. */
  async expand(characterId: number, slots: number, tx: Queryable = this.ctx.db): Promise<void> {
    const s = this.settings();
    const now = await this.slotsOf(characterId, tx);
    if (now >= s.maxSlots) throw new AuctionFailure('max_slots');
    await tx.query(
      `INSERT INTO auction_slots (character_id, extra) VALUES ($1, $2)
       ON CONFLICT (character_id) DO UPDATE SET extra = auction_slots.extra + $2`,
      [characterId, slots],
    );
    this.notice(characterId, 'auction.notice.expanded', {
      slots: Math.min(s.maxSlots, now + slots),
    });
  }

  /** A purged character's listings and places go (its escrowed stacks with it). */
  async purged(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM auction_listings WHERE character_id = $1', [characterId]);
    await this.ctx.db.query('UPDATE auction_listings SET buyer_id = NULL WHERE buyer_id = $1', [
      characterId,
    ]);
    await this.ctx.db.query('DELETE FROM auction_slots WHERE character_id = $1', [characterId]);
  }

  // ---------------------------------------------------------------- the rest

  private async rows(where: string, args: unknown[], names = true): Promise<Row[]> {
    const rows = await this.ctx.db.query<Row>(
      `SELECT l.id, l.character_id, l.item_id, l.quantity, l.stack, l.price, l.status,
              '' AS seller, greatest(0, extract(epoch FROM l.ends_at - now()))::int AS left
         FROM auction_listings l
        WHERE ${where}`,
      args,
    );
    if (names) await this.named(rows);
    return rows;
  }

  /** Sellers' names through characters' API, once each. */
  private async named(rows: Row[]): Promise<void> {
    const names = new Map<string, string>();
    for (const r of rows) {
      if (!names.has(r.character_id)) {
        names.set(
          r.character_id,
          (await this.chars().service.get(Number(r.character_id)))?.name ?? '',
        );
      }
      r.seller = names.get(r.character_id)!;
    }
  }

  private view(r: Row, viewer: number): ListingView {
    const def = this.items().item(r.item_id);
    return {
      id: Number(r.id),
      itemId: r.item_id,
      name: def?.name ?? '',
      icon: def?.icon ?? '',
      part: (def?.look.find((l) => l.part)?.part ?? '').replaceAll('{body}', 'male'),
      grade: r.stack.grade ?? '',
      quantity: r.quantity,
      price: Math.min(Number(r.price), 0xffffffff),
      seller: Number(r.character_id) === viewer ? '' : r.seller,
      left: r.status === 'active' ? r.left : 0,
      status: r.status,
      stats: (r.stack.stats ?? []).map((x) => ({ stat: x.stat, value: x.value })),
      upgradeSlots: r.stack.upgradeSlots ?? -1,
      upgrades: r.stack.upgrades ?? 0,
      expiresAt: r.stack.expiresAt ?? 0,
      look: (def?.look ?? []).map((l) => ({
        layer: l.layer,
        part: l.part ?? '',
        palette: l.palette ?? '',
      })),
    };
  }

  private nameOf(itemId: number): string {
    const def = this.items().item(itemId);
    return def ? this.ctx.strings.t(def.name) : String(itemId);
  }

  private mapped(err: unknown): unknown {
    if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
      return new AuctionFailure('not_enough_gold');
    }
    if (err instanceof Error && 'code' in err) {
      const code = (err as { code: string }).code;
      if (code === 'empty' || code === 'bad_quantity') return new AuctionFailure(code);
    }
    return err;
  }

  async handle(characterId: number, action: () => Promise<unknown> | unknown): Promise<void> {
    try {
      await action();
    } catch (err) {
      if (err instanceof AuctionFailure) {
        this.notice(characterId, `auction.error.${err.code}`, err.params, true);
        return;
      }
      this.ctx.log.error('an auction action failed', { characterId, err: String(err) });
      this.notice(characterId, 'auction.error.failed', {}, true);
    }
  }

  private notice(
    characterId: number,
    messageKey: string,
    params: Record<string, string | number>,
    refused = false,
  ): void {
    this.sendTo(characterId, noticeMessage, {
      messageKey,
      refused,
      params: Object.entries(params).map(([key, value]) => ({ key, value: String(value) })),
    });
  }

  private connection(characterId: number): Connection | undefined {
    return this.ctx.connections
      .list()
      .find((c) => c.session.characterId === characterId && c.view !== null);
  }

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    this.connection(characterId)?.send(def, payload);
  }
}

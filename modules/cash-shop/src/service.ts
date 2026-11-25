import type { Connection, MessageDef, ModuleContext, Queryable, Transaction } from '@mmorpg/sdk';
import { CharacterFailure, type CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi, ItemStack } from '@mmorpg/module-inventory';
import type { ItemsApi } from '@mmorpg/module-items';
import type { MailApi } from '@mmorpg/module-mail';
import { boxes, entries, stylers } from './content.js';
import {
  catalogMessage,
  choicesMessage,
  dyeMessage,
  historyMessage,
  lockerMessage,
  noticeMessage,
  walletMessage,
  wonMessage,
  type CashItemView,
  type EntryView,
} from './messages.js';
import { boxOdds, pick, stylerOdds, type Chance } from './odds.js';
import type { CashSettings } from './settings.js';

/** Why a shop action was refused; the string key is `cash-shop.error.<code>`. */
export class CashFailure extends Error {
  constructor(
    readonly code: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

type Entry = (typeof entries)['schema']['_output'];
type Box = (typeof boxes)['schema']['_output'];
type Styler = (typeof stylers)['schema']['_output'];
type Look = { layer: string; part: string; palette: string }[];

const NO_LIMIT = 0xffff;

/** A UTC date string to epoch ms; empty or bad: undefined. */
const at = (s: string): number | undefined => {
  if (!s) return undefined;
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : t;
};

/**
 * The cash shop (B7.11; cash-shop design v4, owner's changes of 18 November). One wallet per
 * account with paid and bonus balances and a ledger that is only ever added to; the catalogue
 * (content); buying into the account's cash locker, as a gift too; random picks (a costume with a
 * random colour rolled at the purchase, or a box opened from the bag) with every chance shown and
 * every roll logged; stylers and look changes; coupon codes; megaphones; the dye window at an NPC.
 * Payments (Xsolla, Play) come last and only add top-up rows to the same ledger.
 */
export class CashService {
  /** Characters with the dye window open at a dyer. */
  private readonly dyeing = new Set<number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => CashSettings,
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
  private mail(): MailApi | undefined {
    return this.ctx.modules.api<MailApi>('mail');
  }
  private snapshot() {
    return this.ctx.content.snapshot();
  }

  // ---------------------------------------------------------------- the wallet (B7.11c)

  async accountOf(characterId: number): Promise<number> {
    return this.chars().service.accountOf(characterId);
  }

  async wallet(accountId: number, db: Queryable = this.ctx.db) {
    const [w] = await db.query<{
      paid: string;
      bonus: string;
      locked: boolean;
      monthly_limit: string | null;
      noticed: boolean;
    }>(
      'SELECT paid, bonus, locked, monthly_limit, noticed FROM cash_shop_wallets WHERE account_id = $1',
      [accountId],
    );
    return {
      paid: Number(w?.paid ?? 0),
      bonus: Number(w?.bonus ?? 0),
      locked: w?.locked ?? false,
      limit: w?.monthly_limit === null || w === undefined ? 0 : Number(w.monthly_limit),
      noticed: w?.noticed ?? false,
    };
  }

  /**
   * Adds a ledger row and moves the balances by it, in the caller's transaction. `ref` makes it
   * happen once (an order number, a request id): a second time returns false and changes
   * nothing. Paid may go below zero only for a refund or a chargeback; it locks the shop.
   */
  async record(
    tx: Queryable,
    row: {
      accountId: number;
      characterId?: number | null;
      kind: string;
      paid?: number;
      bonus?: number;
      entryId?: number | null;
      quantity?: number;
      ref?: string | null;
      note?: string;
    },
  ): Promise<boolean> {
    const paid = row.paid ?? 0;
    const bonus = row.bonus ?? 0;
    const inserted = await tx.query(
      `INSERT INTO cash_shop_ledger (account_id, character_id, kind, paid, bonus, entry_id, quantity, ref, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (ref) DO NOTHING RETURNING id`,
      [
        row.accountId,
        row.characterId ?? null,
        row.kind,
        paid,
        bonus,
        row.entryId ?? null,
        row.quantity ?? 0,
        row.ref ?? null,
        row.note ?? '',
      ],
    );
    if (inserted.length === 0) return false;
    const mayGoNegative = row.kind === 'refund' || row.kind === 'chargeback';
    const [w] = await tx.query<{ paid: string; bonus: string }>(
      `INSERT INTO cash_shop_wallets (account_id, paid, bonus) VALUES ($1, $2, $3)
       ON CONFLICT (account_id) DO UPDATE
         SET paid = cash_shop_wallets.paid + $2, bonus = cash_shop_wallets.bonus + $3
       RETURNING paid, bonus`,
      [row.accountId, paid, bonus],
    );
    // Spending past the balance is refused; a refund or chargeback may take paid below zero.
    if (Number(w!.bonus) < 0 || (paid < 0 && Number(w!.paid) < 0 && !mayGoNegative)) {
      throw new CashFailure('not_enough', { currency: this.settings().currencyName });
    }
    await tx.query('UPDATE cash_shop_wallets SET locked = paid < 0 WHERE account_id = $1', [
      row.accountId,
    ]);
    return true;
  }

  /** Staff give currency (a grant, an apology) or take it back; paid or bonus. */
  async grant(accountId: number, amount: number, kind: 'paid' | 'bonus', note: string) {
    if (!Number.isSafeInteger(amount) || amount === 0) throw new Error('bad amount');
    await this.ctx.db.transaction((tx) =>
      this.record(tx, {
        accountId,
        kind: amount > 0 ? 'grant' : 'refund',
        [kind]: amount,
        note,
      }),
    );
    await this.sendWalletToAccount(accountId);
  }

  /** A top-up (payments, later): paid currency, once per order number. */
  async topUp(accountId: number, amount: number, order: string): Promise<boolean> {
    const done = await this.ctx.db.transaction((tx) =>
      this.record(tx, { accountId, kind: 'topup', paid: amount, ref: `order:${order}` }),
    );
    await this.sendWalletToAccount(accountId);
    return done;
  }

  private async spentThisMonth(accountId: number, db: Queryable = this.ctx.db): Promise<number> {
    const [r] = await db.query<{ n: string | null }>(
      `SELECT -sum(paid + bonus) AS n FROM cash_shop_ledger
        WHERE account_id = $1 AND kind IN ('buy', 'gift')
          AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
      [accountId],
    );
    return Number(r?.n ?? 0);
  }

  async sendWallet(characterId: number): Promise<void> {
    const accountId = await this.accountOf(characterId);
    const w = await this.wallet(accountId);
    this.sendTo(characterId, walletMessage, {
      paid: w.paid,
      bonus: w.bonus,
      locked: w.locked,
      limit: w.limit,
      spentMonth: await this.spentThisMonth(accountId),
      noticed: w.noticed,
    });
  }

  private async sendWalletToAccount(accountId: number): Promise<void> {
    for (const c of this.ctx.connections.list()) {
      const id = c.session.characterId;
      if (id !== null && c.view && (await this.accountOf(id).catch(() => -1)) === accountId) {
        await this.sendWallet(id);
      }
    }
  }

  async setLimit(characterId: number, amount: number): Promise<void> {
    const accountId = await this.accountOf(characterId);
    const limit = Number.isSafeInteger(amount) && amount > 0 ? amount : null;
    await this.ctx.db.query(
      `INSERT INTO cash_shop_wallets (account_id, monthly_limit) VALUES ($1, $2)
       ON CONFLICT (account_id) DO UPDATE SET monthly_limit = $2`,
      [accountId, limit],
    );
    await this.sendWallet(characterId);
  }

  async noticed(characterId: number): Promise<void> {
    const accountId = await this.accountOf(characterId);
    await this.ctx.db.query(
      `INSERT INTO cash_shop_wallets (account_id, noticed) VALUES ($1, true)
       ON CONFLICT (account_id) DO UPDATE SET noticed = true`,
      [accountId],
    );
    await this.sendWallet(characterId);
  }

  async sendHistory(characterId: number): Promise<void> {
    const accountId = await this.accountOf(characterId);
    const rows = await this.ctx.db.query<{
      kind: string;
      paid: string;
      bonus: string;
      note: string;
      created_at: Date;
    }>(
      `SELECT kind, paid, bonus, note, created_at FROM cash_shop_ledger
        WHERE account_id = $1 ORDER BY id DESC LIMIT 100`,
      [accountId],
    );
    this.sendTo(characterId, historyMessage, {
      rows: rows.map((r) => ({
        kind: r.kind,
        paid: Number(r.paid),
        bonus: Number(r.bonus),
        note: r.note,
        at: new Date(r.created_at).getTime(),
      })),
    });
  }

  // ---------------------------------------------------------------- the catalogue (B7.11d)

  /** What an entry costs now: the sale price while its sale is on. */
  priceOf(e: Entry, now = Date.now()): { price: number; was: number } {
    const from = at(e.sale_from) ?? -Infinity;
    const to = at(e.sale_to) ?? Infinity;
    if (e.sale_price > 0 && now >= from && now < to) return { price: e.sale_price, was: e.price };
    return { price: e.price, was: 0 };
  }

  private onShelf(e: Entry, now = Date.now()): boolean {
    return now >= (at(e.starts) ?? -Infinity) && now < (at(e.ends) ?? Infinity);
  }

  entry(id: number): Entry | undefined {
    return this.snapshot().get(entries, id);
  }
  box(item: number): Box | undefined {
    return this.snapshot().get(boxes, item);
  }
  styler(item: number): Styler | undefined {
    return this.snapshot().get(stylers, item);
  }

  /** How many of an entry this account may still buy (NO_LIMIT: no limit). */
  private async leftFor(accountId: number, e: Entry, db: Queryable = this.ctx.db) {
    if (!e.limit_day && !e.limit_week && !e.limit_ever) return NO_LIMIT;
    const [r] = await db.query<{ day: string; week: string; ever: string }>(
      `SELECT
         coalesce(sum(quantity) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0) AS day,
         coalesce(sum(quantity) FILTER (WHERE created_at >= date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0) AS week,
         coalesce(sum(quantity), 0) AS ever
       FROM cash_shop_ledger WHERE account_id = $1 AND entry_id = $2 AND kind IN ('buy', 'gift')`,
      [accountId, e.id],
    );
    const left = [
      e.limit_day ? e.limit_day - Number(r!.day) : NO_LIMIT,
      e.limit_week ? e.limit_week - Number(r!.week) : NO_LIMIT,
      e.limit_ever ? e.limit_ever - Number(r!.ever) : NO_LIMIT,
    ];
    return Math.max(0, Math.min(NO_LIMIT, ...left));
  }

  /** How a costume item looks worn ({body} kept), for try-on. */
  lookOf(itemId: number): Look {
    return (this.items().item(itemId)?.look ?? []).map((l) => ({
      layer: l.layer,
      part: l.part ?? '',
      palette: l.palette ?? '',
    }));
  }

  /** A creation option's look (a styler's style), for try-on. */
  private optionLook(category: string, key: string): Look {
    const o = this.chars()
      .service.creationOptions()
      .find((x) => x.category === category && x.key === key);
    if (!o) return [];
    const layers = o.layers.length ? o.layers : [category];
    return layers.map((layer) => ({ layer, part: o.part, palette: o.palette }));
  }

  private oddsOf(b: Box): EntryView['odds'] {
    const colours = new Map(b.prizes.map((p) => [String(p.item), p.colour]));
    return boxOdds(b.prizes.map((p) => ({ key: String(p.item), rare: p.rare }))).map((c) => ({
      item: Number(c.key),
      rare: c.rare,
      chance: c.chance,
      colour: colours.get(c.key) ?? '',
      look: this.lookOf(Number(c.key)),
    }));
  }

  /** The shop for a character: every entry on the shelf, its price now, limits, odds, looks. */
  async sendCatalog(characterId: number): Promise<void> {
    const s = this.settings();
    if (!s.enabled) throw new CashFailure('off');
    const accountId = await this.accountOf(characterId);
    const now = Date.now();
    const wished = new Set(
      (
        await this.ctx.db.query<{ entry_id: number }>(
          'SELECT entry_id FROM cash_shop_wish WHERE account_id = $1',
          [accountId],
        )
      ).map((r) => r.entry_id),
    );
    // Best: each tab's top 5 this week, by purchases.
    const sold = await this.ctx.db.query<{ entry_id: number; n: string }>(
      `SELECT entry_id, sum(quantity) AS n FROM cash_shop_ledger
        WHERE kind IN ('buy', 'gift') AND entry_id IS NOT NULL
          AND created_at >= date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        GROUP BY entry_id`,
    );
    const count = new Map(sold.map((r) => [r.entry_id, Number(r.n)]));
    const shelf = [...this.snapshot().all(entries).values()]
      .filter((e) => this.onShelf(e, now))
      .sort((a, b) => a.sort - b.sort || a.id - b.id);
    const best = new Set<number>();
    for (const tab of new Set(shelf.map((e) => e.tab))) {
      shelf
        .filter((e) => e.tab === tab && (count.get(e.id) ?? 0) > 0)
        .sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0))
        .slice(0, 5)
        .forEach((e) => best.add(e.id));
    }
    const ids = new Set<number>();
    const views: EntryView[] = [];
    for (const e of shelf) {
      const { price, was } = this.priceOf(e, now);
      const b = e.item ? this.box(e.item) : undefined;
      const st = e.item ? this.styler(e.item) : undefined;
      if (e.item) ids.add(e.item);
      for (const i of e.items) ids.add(i.item);
      for (const p of b?.prizes ?? []) ids.add(p.item);
      views.push({
        id: e.id,
        tab: e.tab,
        item: e.item,
        quantity: e.quantity,
        items: e.items.map((i) => ({ item: i.item, quantity: i.quantity })),
        name: e.name,
        price,
        was,
        badges: was ? [...new Set([...e.badges, 'sale' as const])] : e.badges,
        giftable: e.giftable,
        ends: e.badges.includes('limited') ? (at(e.ends) ?? 0) : 0,
        left: await this.leftFor(accountId, e),
        odds: b ? this.oddsOf(b) : [],
        rollOnBuy: b?.open_on_buy ?? false,
        styler: st
          ? {
              kind: st.kind,
              category: st.category,
              looks: (st.kind === 'royal'
                ? st.looks.map((l) => ({ key: l.key, rare: l.rare, chance: 0 }))
                : stylerOdds(st.looks)
              ).map((l) => ({ ...l, look: this.optionLook(st.category, l.key) })),
            }
          : { kind: '', category: '', looks: [] },
        look: e.item ? this.lookOf(e.item) : [],
        best: best.has(e.id),
        wished: wished.has(e.id),
      });
    }
    this.sendTo(characterId, catalogMessage, {
      currency: s.currencyName,
      perDollar: s.perDollar,
      notice: s.notice,
      buying: s.buying,
      entries: views,
      defs: this.views([...ids]),
    });
  }

  private views(ids: number[]): CashItemView[] {
    return this.inv().itemViews(ids) as CashItemView[];
  }

  async wish(characterId: number, entryId: number, on: boolean): Promise<void> {
    const accountId = await this.accountOf(characterId);
    if (on) {
      const [n] = await this.ctx.db.query<{ n: string }>(
        'SELECT count(*) AS n FROM cash_shop_wish WHERE account_id = $1',
        [accountId],
      );
      if (Number(n!.n) >= this.settings().wishMax) return;
      if (!this.entry(entryId)) return;
      await this.ctx.db.query(
        'INSERT INTO cash_shop_wish (account_id, entry_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [accountId, entryId],
      );
    } else {
      await this.ctx.db.query(
        'DELETE FROM cash_shop_wish WHERE account_id = $1 AND entry_id = $2',
        [accountId, entryId],
      );
    }
    await this.sendCatalog(characterId);
  }

  // ---------------------------------------------------------------- buying

  private async allowed(characterId: number): Promise<number> {
    const s = this.settings();
    if (!s.enabled) throw new CashFailure('off');
    const accountId = await this.accountOf(characterId);
    if (!(await this.verified(accountId))) throw new CashFailure('unverified');
    return accountId;
  }

  private async verified(accountId: number): Promise<boolean> {
    if (!this.settings().verifiedOnly || !this.ctx.conditions.has('accounts.verified')) {
      return true;
    }
    return this.ctx.conditions.evaluate({ condition: 'accounts.verified', params: {} }, null, {
      data: { accountId },
    });
  }

  /**
   * Buys an entry into the account's cash locker, or as a gift into another account's (a
   * character's name, on the buyer's side; paid currency only; a mail tells them). A random-
   * colour costume is rolled now and its colour goes in. `request` makes a double press one buy.
   */
  async buy(
    characterId: number,
    request: string,
    entryId: number,
    gift?: { to: string; note: string },
  ): Promise<void> {
    const s = this.settings();
    const accountId = await this.allowed(characterId);
    if (!s.buying) throw new CashFailure('buying_off');
    const e = this.entry(entryId);
    if (!e || !this.onShelf(e)) throw new CashFailure('gone');
    const { price } = this.priceOf(e);
    let to = accountId;
    let toCharacter: { id: number; name: string } | undefined;
    if (gift) {
      if (!e.giftable || s.giftDailyLimit === 0) throw new CashFailure('no_gift');
      const name = gift.to.trim();
      const target = await this.chars().service.findByName(name);
      if (!target) throw new CashFailure('gift_who', { name });
      if (target.accountId === accountId) throw new CashFailure('gift_self');
      if (!this.chars().guards.check(characterId, target.id, 'mail')) {
        throw new CashFailure('gift_side');
      }
      if ([...gift.note].length > s.notesMax) throw new CashFailure('note');
      to = target.accountId;
      toCharacter = { id: target.id, name: target.name };
    }
    const me = (await this.chars().service.get(characterId))?.name ?? '';
    let won: { item: number; rare: boolean } | undefined;
    try {
      await this.ctx.db.transaction(async (tx) => {
        // One buyer at a time per account, so limits and balances are read and written together.
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cash:${accountId}`]);
        const w = await this.wallet(accountId, tx);
        if (w.locked) throw new CashFailure('locked');
        if ((await this.leftFor(accountId, e, tx)) < 1) throw new CashFailure('limit');
        if (w.limit > 0 && (await this.spentThisMonth(accountId, tx)) + price > w.limit) {
          throw new CashFailure('monthly');
        }
        if (gift) {
          const [g] = await tx.query<{ n: string | null }>(
            `SELECT -sum(paid) AS n FROM cash_shop_ledger WHERE account_id = $1 AND kind = 'gift'
               AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
            [accountId],
          );
          if (Number(g?.n ?? 0) + price > s.giftDailyLimit) throw new CashFailure('gift_cap');
        }
        // Bonus pays first when it covers the whole price; gifts take paid only.
        const fromBonus = !gift && w.bonus >= price;
        if ((fromBonus ? w.bonus : w.paid) < price) {
          throw new CashFailure('not_enough', { currency: s.currencyName });
        }
        const recorded = await this.record(tx, {
          accountId,
          characterId,
          kind: gift ? 'gift' : 'buy',
          paid: fromBonus ? 0 : -price,
          bonus: fromBonus ? -price : 0,
          entryId: e.id,
          quantity: 1,
          ref: `buy:${accountId}:${request}`,
          note: String(e.id),
        });
        if (!recorded) return;
        // What goes in the locker.
        let stacks: ItemStack[];
        if (e.items.length) {
          stacks = e.items.map((i) => ({ item: i.item, quantity: i.quantity }));
        } else {
          const b = this.box(e.item);
          if (b?.open_on_buy) {
            const c = pick(boxOdds(b.prizes.map((p) => ({ key: String(p.item), rare: p.rare }))));
            won = { item: Number(c.key), rare: c.rare };
            await this.rolled(tx, accountId, characterId, e.item, c);
            stacks = [{ item: won.item, quantity: e.quantity }];
          } else {
            stacks = [{ item: e.item, quantity: e.quantity }];
          }
        }
        await this.intoLocker(
          tx,
          to,
          stacks,
          gift ? 'gift' : 'buy',
          gift ? me : '',
          gift?.note ?? '',
        );
        if (gift && toCharacter) {
          const itemName = this.nameOf(stacks[0]!.item);
          await this.mail()?.sendSystem(
            {
              recipient: toCharacter.id,
              sender: me,
              subject: 'cash-shop.mail.gift.subject',
              body: 'cash-shop.mail.gift.body',
              params: { name: me, item: itemName, note: gift.note },
              request: `cash-gift:${accountId}:${request}`,
              source: 'cash-shop',
            },
            { tx: tx as Transaction },
          );
        }
      });
    } catch (err) {
      if (err instanceof CharacterFailure) throw new CashFailure('failed');
      throw err;
    }
    if (won) {
      this.sendTo(characterId, wonMessage, {
        item: won.item,
        rare: won.rare,
        look: this.lookOf(won.item),
        def: this.views([won.item])[0]!,
      });
    }
    this.notice(
      characterId,
      gift ? 'cash-shop.notice.gifted' : 'cash-shop.notice.bought',
      gift ? { name: toCharacter!.name } : {},
    );
    await this.sendWallet(characterId);
    await this.sendLocker(characterId);
    await this.sendCatalog(characterId);
    if (gift) await this.sendWalletToAccount(to);
  }

  private async rolled(
    tx: Queryable,
    accountId: number,
    characterId: number,
    source: number,
    c: Chance,
  ) {
    await tx.query(
      'INSERT INTO cash_shop_rolls (account_id, character_id, source, prize) VALUES ($1, $2, $3, $4)',
      [accountId, characterId, source, c.key],
    );
  }

  // ---------------------------------------------------------------- the locker

  private async intoLocker(
    tx: Queryable,
    accountId: number,
    stacks: ItemStack[],
    source: string,
    giftFrom = '',
    note = '',
  ): Promise<void> {
    const [n] = await tx.query<{ n: string }>(
      'SELECT count(*) AS n FROM cash_shop_locker WHERE account_id = $1',
      [accountId],
    );
    if (Number(n!.n) + stacks.length > this.settings().lockerSize) {
      throw new CashFailure('locker_full');
    }
    for (const st of stacks) {
      await tx.query(
        'INSERT INTO cash_shop_locker (account_id, stack, source, gift_from, note) VALUES ($1, $2, $3, $4, $5)',
        [accountId, JSON.stringify(st), source, giftFrom, note],
      );
    }
  }

  async sendLocker(characterId: number): Promise<void> {
    const accountId = await this.accountOf(characterId);
    const rows = await this.ctx.db.query<{
      id: string;
      stack: ItemStack;
      gift_from: string;
      note: string;
      created_at: Date;
    }>(
      'SELECT id, stack, gift_from, note, created_at FROM cash_shop_locker WHERE account_id = $1 ORDER BY id',
      [accountId],
    );
    this.sendTo(characterId, lockerMessage, {
      size: this.settings().lockerSize,
      rows: rows.map((r) => ({
        id: Number(r.id),
        item: r.stack.item,
        quantity: r.stack.quantity ?? 1,
        grade: r.stack.grade ?? '',
        giftFrom: r.gift_from,
        note: r.note,
        at: new Date(r.created_at).getTime(),
      })),
      defs: this.views(rows.map((r) => r.stack.item)),
    });
  }

  /** Moves a locker row into this character's bag. */
  async take(characterId: number, request: string, id: number): Promise<void> {
    const accountId = await this.accountOf(characterId);
    try {
      await this.ctx.db.transaction(async (tx) => {
        const [row] = await tx.query<{ stack: ItemStack }>(
          'DELETE FROM cash_shop_locker WHERE id = $1 AND account_id = $2 RETURNING stack',
          [id, accountId],
        );
        if (!row) throw new CashFailure('empty');
        await this.inv().add(characterId, [row.stack], {
          tx,
          reason: 'cash-locker',
          other: 'cash-locker',
          request: `cash-take:${request}`,
        });
      });
    } catch (err) {
      throw this.mapped(err);
    } finally {
      await this.inv().changed(characterId);
    }
    await this.sendLocker(characterId);
  }

  /** Puts a shop item from the bag back into the locker (unbound, as it came). */
  async put(characterId: number, tab: string, slot: number): Promise<void> {
    const accountId = await this.accountOf(characterId);
    const held = (await this.inv().contents(characterId)).find(
      (i) => i.place === 'bag' && i.tab === tab && i.slot === slot,
    );
    if (!held) throw new CashFailure('empty');
    if (held.bound || !this.isShopItem(held.itemId)) throw new CashFailure('not_shop');
    try {
      await this.ctx.db.transaction(async (tx) => {
        const taken = await this.inv().removeInstance(characterId, held.id, undefined, {
          tx,
          reason: 'cash-locker',
          other: 'cash-locker',
        });
        if (!taken.value) throw new CashFailure('empty');
        await this.intoLocker(tx, accountId, [taken.value], 'put');
      });
    } catch (err) {
      throw this.mapped(err);
    } finally {
      await this.inv().changed(characterId);
    }
    await this.sendLocker(characterId);
  }

  /** Whether an item is sold in the shop (directly, in a package, or as a pick's prize). */
  isShopItem(itemId: number): boolean {
    const snap = this.snapshot();
    for (const e of snap.all(entries).values()) {
      if (e.item === itemId || e.items.some((i) => i.item === itemId)) return true;
    }
    for (const b of snap.all(boxes).values()) {
      if (b.prizes.some((p) => p.item === itemId)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- picks, stylers, looks

  /** A box item used from the bag: one prize by the odds shown, into the bag in the use. */
  async openBox(characterId: number, boxItem: number, tx: Transaction): Promise<void> {
    const b = this.box(boxItem);
    if (!b) throw new Error(`no box ${boxItem}`);
    const c = pick(boxOdds(b.prizes.map((p) => ({ key: String(p.item), rare: p.rare }))));
    const accountId = await this.accountOf(characterId);
    await this.rolled(tx, accountId, characterId, boxItem, c);
    await this.inv().add(characterId, [{ item: Number(c.key) }], {
      tx,
      reason: 'box',
      other: `box:${boxItem}`,
    });
    const item = Number(c.key);
    const send = () =>
      this.sendTo(characterId, wonMessage, {
        item,
        rare: c.rare,
        look: this.lookOf(item),
        def: this.views([item])[0]!,
      });
    setTimeout(send, 0);
  }

  /** A random styler: one of its looks by the odds shown, never the current one. */
  async style(characterId: number, stylerItem: number, item: { tx?: Transaction }): Promise<void> {
    const st = this.styler(stylerItem);
    if (!st) throw new Error(`no styler ${stylerItem}`);
    const now = (await this.chars().service.appearance(characterId))[st.category];
    const c = pick(stylerOdds(st.looks, now));
    const accountId = await this.accountOf(characterId);
    await this.rolled(item.tx ?? this.ctx.db, accountId, characterId, stylerItem, c);
    await this.chars().service.changeAppearance(
      characterId,
      { [st.category]: c.key },
      { actor: `character:${characterId}`, reason: 'styler', categories: [st.category] },
    );
    this.notice(characterId, 'cash-shop.notice.styled', {});
  }

  /** The choices of a choose-one item (a Royal styler, Skin Color, Gender or Race Change). */
  choicesFor(itemId: number): { category: string; keys: string[] } | undefined {
    const st = this.styler(itemId);
    if (st?.kind === 'royal') return { category: st.category, keys: st.looks.map((l) => l.key) };
    const use = this.items().useOf(itemId);
    const e = use?.effects.find(
      (x) => x.type === 'cash-shop.choose-look' || x.type === 'cash-shop.random-look',
    );
    if (!e) return undefined;
    const category = String(e.params.category ?? '');
    const listed = (e.params.options as string[] | undefined) ?? [];
    const keys = listed.length
      ? listed
      : this.chars()
          .service.creationOptions()
          .filter((o) => o.category === category)
          .map((o) => o.key);
    return { category, keys };
  }

  /**
   * The looks of a choose-one item that suit the character now (a skin colour its race; owner,
   * 20 November: "auto detect race and available colors") and fit its body, not the one worn.
   */
  async suitingChoices(
    characterId: number,
    itemId: number,
  ): Promise<{ category: string; keys: string[] } | undefined> {
    const c = this.choicesFor(itemId);
    if (!c) return undefined;
    const chars = this.chars().service;
    const now = await chars.appearance(characterId);
    const options = chars.creationOptions();
    const keys = c.keys.filter((key) => {
      const o = options.find((x) => x.category === c.category && x.key === key);
      if (!o || key === now[c.category]) return false;
      const next = { ...now, [c.category]: key };
      return (
        chars.suits(o, next) &&
        (o.body_types.length === 0 || o.body_types.includes(next.body ?? ''))
      );
    });
    return { category: c.category, keys };
  }

  /** A random look ticket's pick: one of the looks that suit, at random. */
  async randomLook(characterId: number, itemId: number): Promise<string> {
    const c = await this.suitingChoices(characterId, itemId);
    if (!c || c.keys.length === 0) throw new CashFailure('choice');
    return c.keys[Math.floor(Math.random() * c.keys.length)]!;
  }

  async sendChoices(characterId: number, itemId: number): Promise<void> {
    const c = await this.suitingChoices(characterId, itemId);
    if (!c) return;
    const options = this.chars().service.creationOptions();
    this.sendTo(characterId, choicesMessage, {
      item: itemId,
      category: c.category,
      options: c.keys.map((key) => {
        const o = options.find((x) => x.category === c.category && x.key === key);
        return {
          key,
          name: o?.label ? this.ctx.strings.t(o.label) : key,
          look: this.optionLook(c.category, key),
        };
      }),
    });
  }

  /** A choose-one item used with the player's choice (data.choice). */
  async chooseLook(characterId: number, itemId: number, choice: unknown): Promise<void> {
    const c = await this.suitingChoices(characterId, itemId);
    if (!c || typeof choice !== 'string' || !c.keys.includes(choice)) {
      throw new CashFailure('choice');
    }
    try {
      await this.chars().service.changeAppearance(
        characterId,
        { [c.category]: choice },
        { actor: `character:${characterId}`, reason: 'look-ticket', categories: [c.category] },
      );
    } catch (err) {
      if (err instanceof CharacterFailure && err.code === 'appearance_unchanged') {
        throw new CashFailure('choice');
      }
      throw err;
    }
    this.notice(characterId, 'cash-shop.notice.styled', {});
  }

  // ---------------------------------------------------------------- the dye window

  openDye(characterId: number): void {
    this.dyeing.add(characterId);
    this.sendTo(characterId, dyeMessage, { open: true });
  }

  closeDye(characterId: number): void {
    if (!this.dyeing.delete(characterId)) return;
    this.sendTo(characterId, dyeMessage, { open: false });
  }

  left(characterId: number): void {
    this.dyeing.delete(characterId);
  }

  /** The random-colour pick a costume's colour belongs to. */
  private colourPickOf(itemId: number): Box | undefined {
    for (const b of this.snapshot().all(boxes).values()) {
      if (b.open_on_buy && b.prizes.some((p) => p.item === itemId)) return b;
    }
    return undefined;
  }

  /**
   * Dyes a costume at the dyer (owner, 18 November): the ticket goes and the costume becomes a
   * random other colour of it (Costume Dye (Random)), or the ticket's colour (Costume Dye (Red):
   * common colours only). Its binding and history stay with it.
   */
  async dye(
    characterId: number,
    request: string,
    costume: { tab: string; slot: number },
    ticket: { tab: string; slot: number },
  ): Promise<void> {
    if (!this.dyeing.has(characterId)) throw new CashFailure('closed');
    const bag = await this.inv().contents(characterId);
    const at = (p: { tab: string; slot: number }) =>
      bag.find((i) => i.place === 'bag' && i.tab === p.tab && i.slot === p.slot);
    const held = at(costume);
    const t = at(ticket);
    if (!held || !t) throw new CashFailure('empty');
    const dye = this.items()
      .useOf(t.itemId)
      ?.effects.find((e) => e.type === 'cash-shop.dye');
    if (!dye) throw new CashFailure('not_dye');
    const b = this.colourPickOf(held.itemId);
    if (!b) throw new CashFailure('no_dye');
    const colour = String(dye.params.colour ?? '');
    const others = b.prizes.filter((p) => p.item !== held.itemId);
    let next: number;
    if (colour) {
      const p = b.prizes.find((x) => x.colour === colour && !x.rare);
      if (!p) throw new CashFailure('no_dye');
      if (p.item === held.itemId) throw new CashFailure('dye_colour');
      next = p.item;
    } else {
      if (!others.length) throw new CashFailure('no_dye');
      const c = pick(boxOdds(others.map((p) => ({ key: String(p.item), rare: p.rare }))));
      next = Number(c.key);
    }
    const accountId = await this.accountOf(characterId);
    try {
      await this.ctx.db.transaction(async (tx) => {
        const used = await this.inv().removeInstance(characterId, t.id, 1, {
          tx,
          reason: 'dye',
          other: 'used',
          request: `dye-ticket:${request}`,
        });
        if (!used.value) throw new CashFailure('empty');
        const taken = await this.inv().removeInstance(characterId, held.id, undefined, {
          tx,
          reason: 'dye',
          other: 'dye',
        });
        if (!taken.value) throw new CashFailure('empty');
        await this.inv().add(characterId, [{ ...taken.value, item: next }], {
          tx,
          reason: 'dye',
          other: 'dye',
        });
        await this.rolled(tx, accountId, characterId, t.itemId, {
          key: String(next),
          rare: false,
          chance: 0,
        });
      });
    } catch (err) {
      throw this.mapped(err);
    } finally {
      await this.inv().changed(characterId);
    }
    this.notice(characterId, 'cash-shop.notice.dyed', { item: this.nameOf(next) });
  }

  // ---------------------------------------------------------------- coupon codes (B7.11i)

  /** Makes a batch of codes (staff): each gives bonus currency and items, `uses` times in all. */
  async makeCodes(input: {
    batch: string;
    count: number;
    uses: number;
    bonus: number;
    items: { item: number; quantity: number }[];
    endsAt?: string;
    prefix?: string;
  }): Promise<string[]> {
    const codes: string[] = [];
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(12);
    for (let n = 0; n < input.count; n++) {
      crypto.getRandomValues(bytes);
      const body = [...bytes].map((b) => letters[b % letters.length]).join('');
      const code = `${(input.prefix ?? '').toUpperCase()}${body}`;
      await this.ctx.db.query(
        `INSERT INTO cash_shop_codes (code, batch, bonus, items, uses_left, ends_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          code,
          input.batch,
          input.bonus,
          JSON.stringify(input.items),
          input.uses,
          input.endsAt ?? null,
        ],
      );
      codes.push(code);
    }
    return codes;
  }

  async redeem(characterId: number, raw: string): Promise<void> {
    const s = this.settings();
    const accountId = await this.allowed(characterId);
    const code = raw.trim().toUpperCase().replace(/[\s-]/g, '');
    const [tries] = await this.ctx.db.query<{ n: string }>(
      `SELECT count(*) AS n FROM cash_shop_code_tries
        WHERE account_id = $1 AND tried_at > now() - interval '1 hour'`,
      [accountId],
    );
    if (Number(tries!.n) >= s.codeTries) throw new CashFailure('code_tries');
    await this.ctx.db.transaction(async (tx) => {
      const [c] = await tx.query<{
        bonus: string;
        items: { item: number; quantity: number }[];
        uses_left: number;
        live: boolean;
      }>(
        `SELECT bonus, items, uses_left, (ends_at IS NULL OR ends_at > now()) AS live
           FROM cash_shop_codes WHERE code = $1 FOR UPDATE`,
        [code],
      );
      if (!c || !c.live || c.uses_left < 1) {
        await this.ctx.db.query('INSERT INTO cash_shop_code_tries (account_id) VALUES ($1)', [
          accountId,
        ]);
        throw new CashFailure('code');
      }
      const used = await tx.query(
        'INSERT INTO cash_shop_code_uses (code, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING code',
        [code, accountId],
      );
      if (used.length === 0) throw new CashFailure('code_used');
      await tx.query('UPDATE cash_shop_codes SET uses_left = uses_left - 1 WHERE code = $1', [
        code,
      ]);
      if (Number(c.bonus) > 0) {
        await this.record(tx, {
          accountId,
          characterId,
          kind: 'code',
          bonus: Number(c.bonus),
          note: code,
        });
      }
      if (c.items.length) {
        await this.intoLocker(
          tx,
          accountId,
          c.items.map((i) => ({ item: i.item, quantity: i.quantity })),
          'code',
        );
      }
    });
    this.notice(characterId, 'cash-shop.notice.redeemed', {});
    await this.sendWallet(characterId);
    await this.sendLocker(characterId);
  }

  // ---------------------------------------------------------------- the rest

  /** An account purged: its wallet, locker, wishes and code uses go; ledger rows lose the name. */
  async purgedAccount(accountId: number): Promise<void> {
    await this.ctx.db.transaction(async (tx) => {
      await tx.query('DELETE FROM cash_shop_wallets WHERE account_id = $1', [accountId]);
      await tx.query('DELETE FROM cash_shop_locker WHERE account_id = $1', [accountId]);
      await tx.query('DELETE FROM cash_shop_wish WHERE account_id = $1', [accountId]);
      await tx.query('DELETE FROM cash_shop_code_uses WHERE account_id = $1', [accountId]);
      await tx.query('DELETE FROM cash_shop_code_tries WHERE account_id = $1', [accountId]);
      await tx.query(
        'UPDATE cash_shop_ledger SET account_id = NULL, character_id = NULL WHERE account_id = $1',
        [accountId],
      );
      await tx.query(
        'UPDATE cash_shop_rolls SET account_id = NULL, character_id = NULL WHERE account_id = $1',
        [accountId],
      );
    });
  }

  async purgedCharacter(characterId: number): Promise<void> {
    await this.ctx.db.query(
      'UPDATE cash_shop_ledger SET character_id = NULL WHERE character_id = $1',
      [characterId],
    );
    await this.ctx.db.query(
      'UPDATE cash_shop_rolls SET character_id = NULL WHERE character_id = $1',
      [characterId],
    );
  }

  nameOf(itemId: number): string {
    const def = this.items().item(itemId);
    return def ? this.ctx.strings.t(def.name) : String(itemId);
  }

  private mapped(err: unknown): unknown {
    if (err instanceof Error && 'code' in err) {
      const code = (err as { code: string }).code;
      if (code === 'bag_full' || code === 'empty') return new CashFailure(code);
    }
    return err;
  }

  async handle(characterId: number, action: () => Promise<unknown> | unknown): Promise<void> {
    try {
      await action();
    } catch (err) {
      if (err instanceof CashFailure) {
        this.notice(characterId, `cash-shop.error.${err.code}`, err.params, true);
        return;
      }
      this.ctx.log.error('a cash shop action failed', { characterId, err: String(err) });
      this.notice(characterId, 'cash-shop.error.failed', {}, true);
    }
  }

  notice(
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

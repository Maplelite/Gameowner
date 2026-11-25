import type { Connection, MessageDef, ModuleContext } from '@mmorpg/sdk';
import { CharacterFailure, type CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi, ItemStack } from '@mmorpg/module-inventory';
import type { ItemsApi } from '@mmorpg/module-items';
import {
  inviteGoneMessage,
  invitedMessage,
  noticeMessage,
  stateMessage,
  type TradeStateView,
} from './messages.js';
import { taxOn, type TradeSettings } from './settings.js';

/** Why a trade action was refused; the string key is `trade.error.<code>`. */
export class TradeFailure extends Error {
  constructor(
    readonly code: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

interface Offer {
  gold: number;
  items: { tab: string; slot: number; quantity: number; instance: number; itemId: number }[];
  locked: boolean;
  confirmed: boolean;
}

interface Trade {
  id: number;
  a: number;
  b: number;
  offers: Map<number, Offer>;
  /** A trade being carried out takes no more changes. */
  closing: boolean;
}

interface Invite {
  id: number;
  from: number;
  to: number;
  until: number;
}

const empty = (): Offer => ({ gold: 0, items: [], locked: false, confirmed: false });

/**
 * Face-to-face trade (B7.6): one asks, the other accepts, each puts items and gold on their side;
 * any change unlocks both; when both have locked, each confirms, and the swap runs in one
 * database transaction: items out of one bag and into the other, gold from one to the other less
 * the gold tax (B7.6c). Anything that fails undoes all of it. Only players on the same map, of the
 * same side (the factions guard), with nothing bound changing hands.
 */
export class TradeService {
  private next = 1;
  private readonly trades = new Map<number, Trade>();
  private readonly byCharacter = new Map<number, Trade>();
  private readonly invites = new Map<number, Invite>();
  private readonly maps = new Map<number, number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => TradeSettings,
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

  /** The tax on gold given between players, at the game's rate (for the auction, mail...). */
  tax(gold: number): number {
    return taxOn(gold, this.settings().goldTax);
  }

  tradeOf(characterId: number): Trade | undefined {
    return this.byCharacter.get(characterId);
  }

  /**
   * Whether an item is offered in the character's open trade (security audit, 19 November):
   * other modules refuse to change it in place while it is, so the other side gets what it saw.
   */
  holds(characterId: number, instance: number): boolean {
    const offer = this.byCharacter.get(characterId)?.offers.get(characterId);
    return offer?.items.some((i) => i.instance === instance) ?? false;
  }

  // ---------------------------------------------------------------- the world

  arrived(characterId: number, mapId: number): void {
    const before = this.maps.get(characterId);
    this.maps.set(characterId, mapId);
    if (before !== undefined && before !== mapId) this.end(characterId, 'trade.notice.cancelled');
  }

  left(characterId: number): void {
    this.maps.delete(characterId);
    this.end(characterId, 'trade.notice.cancelled');
    for (const [id, i] of this.invites) {
      if (i.from === characterId || i.to === characterId) this.dropInvite(id);
    }
  }

  // ---------------------------------------------------------------- asking

  async request(from: number, name: string): Promise<void> {
    const s = this.settings();
    if (!s.enabled) throw new TradeFailure('disabled');
    const target = await this.chars().service.findByName(name);
    if (!target) throw new TradeFailure('not_found', { name });
    if (target.id === from) throw new TradeFailure('self');
    if (!this.connection(target.id)) throw new TradeFailure('offline', { name: target.name });
    const me = await this.chars().service.get(from);
    if (!me || me.level < s.minLevel) throw new TradeFailure('level', { level: s.minLevel });
    if (target.level < s.minLevel) throw new TradeFailure('refused', { name: target.name });
    if (!this.chars().guards.check(from, target.id, 'trade')) {
      throw new TradeFailure('refused', { name: target.name });
    }
    if (this.maps.get(from) !== this.maps.get(target.id)) {
      throw new TradeFailure('far', { name: target.name });
    }
    if (this.byCharacter.has(from)) throw new TradeFailure('in_trade');
    if (this.byCharacter.has(target.id)) throw new TradeFailure('busy', { name: target.name });
    const id = this.next++;
    this.invites.set(id, { id, from, to: target.id, until: Date.now() + s.inviteSeconds * 1000 });
    this.sendTo(target.id, invitedMessage, { id, from: me.name, seconds: s.inviteSeconds });
    this.notice(from, 'trade.notice.requested', { name: target.name });
  }

  async accept(me: number, id: number): Promise<void> {
    const i = this.invites.get(id);
    if (!i || i.to !== me || i.until < Date.now()) throw new TradeFailure('invite_gone');
    this.invites.delete(id);
    if (this.byCharacter.has(me)) throw new TradeFailure('in_trade');
    if (this.byCharacter.has(i.from) || !this.connection(i.from)) {
      throw new TradeFailure('invite_gone');
    }
    if (this.maps.get(me) !== this.maps.get(i.from)) throw new TradeFailure('invite_gone');
    const trade: Trade = {
      id: this.next++,
      a: i.from,
      b: me,
      offers: new Map([
        [i.from, empty()],
        [me, empty()],
      ]),
      closing: false,
    };
    this.trades.set(trade.id, trade);
    this.byCharacter.set(i.from, trade);
    this.byCharacter.set(me, trade);
    await this.sendState(trade);
  }

  async decline(me: number, id: number): Promise<void> {
    const i = this.invites.get(id);
    if (!i || i.to !== me) return;
    this.invites.delete(id);
    const name = (await this.chars().service.get(me))?.name ?? '';
    this.notice(i.from, 'trade.notice.declined', { name }, true);
  }

  // ---------------------------------------------------------------- the offer

  async offer(
    me: number,
    gold: number,
    places: { tab: string; slot: number; quantity: number }[],
  ): Promise<void> {
    const trade = this.mine(me);
    const s = this.settings();
    if (!Number.isSafeInteger(gold) || gold < 0 || gold > s.maxGold) {
      throw new TradeFailure('bad_gold');
    }
    if (places.length > s.maxItems) throw new TradeFailure('too_many', { max: s.maxItems });
    const bag = await this.inv().contents(me);
    const other = trade.a === me ? trade.b : trade.a;
    const sameAccount =
      (await this.chars().service.accountOf(me)) === (await this.chars().service.accountOf(other));
    const seen = new Set<string>();
    const items: Offer['items'] = [];
    for (const p of places) {
      const at = `${p.tab}/${p.slot}`;
      if (seen.has(at)) throw new TradeFailure('bad_item');
      seen.add(at);
      const held = bag.find((i) => i.place === 'bag' && i.tab === p.tab && i.slot === p.slot);
      if (!held) throw new TradeFailure('empty');
      if (!Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > held.quantity) {
        throw new TradeFailure('bad_item');
      }
      if (!this.movable(held, sameAccount)) throw new TradeFailure('bad_item');
      items.push({ ...p, instance: held.id, itemId: held.itemId });
    }
    // Any change unlocks both sides, so nobody confirms what they did not see.
    trade.offers.set(me, { gold, items, locked: false, confirmed: false });
    for (const o of trade.offers.values()) {
      o.locked = false;
      o.confirmed = false;
    }
    await this.sendState(trade);
  }

  private movable(
    held: { itemId: number; bound: boolean; boundAccount: boolean },
    sameAccount: boolean,
  ): boolean {
    const def = this.items().item(held.itemId);
    const own = held.bound && held.boundAccount && sameAccount;
    return Boolean(def) && def!.kind !== 'quest' && !(held.bound && !own) && (def!.tradable || own);
  }

  async lock(me: number): Promise<void> {
    const trade = this.mine(me);
    trade.offers.get(me)!.locked = true;
    await this.sendState(trade);
  }

  async confirm(me: number): Promise<void> {
    const trade = this.mine(me);
    const [a, b] = [trade.offers.get(trade.a)!, trade.offers.get(trade.b)!];
    if (!a.locked || !b.locked) throw new TradeFailure('not_locked');
    trade.offers.get(me)!.confirmed = true;
    if (!(a.confirmed && b.confirmed)) {
      await this.sendState(trade);
      return;
    }
    trade.closing = true;
    try {
      const taxes = await this.carryOut(trade);
      this.close(trade);
      for (const id of [trade.a, trade.b]) {
        this.notice(id, 'trade.notice.done', {});
        if (taxes.get(id)) this.notice(id, 'trade.notice.taxed', { tax: taxes.get(id)! });
      }
    } catch (err) {
      // Nothing changed: the trade stays open and unlocked, so both can look again.
      trade.closing = false;
      for (const o of trade.offers.values()) {
        o.locked = false;
        o.confirmed = false;
      }
      await this.sendState(trade);
      // Both are told why, not only the one who pressed last.
      const failure = err instanceof TradeFailure ? err : new TradeFailure('failed');
      if (!(err instanceof TradeFailure)) {
        this.ctx.log.error('a trade failed', { trade: trade.id, err: String(err) });
      }
      for (const id of [trade.a, trade.b]) {
        this.notice(id, `trade.error.${failure.code}`, failure.params, true);
      }
    }
  }

  cancel(me: number): void {
    this.mine(me);
    this.end(me, 'trade.notice.cancelled');
  }

  // ---------------------------------------------------------------- carrying it out

  /** The swap in one transaction; returns the tax each giver's gold paid. */
  private async carryOut(trade: Trade): Promise<Map<number, number>> {
    const inv = this.inv();
    const gold = this.chars().gold;
    const rate = this.settings().goldTax;
    const taxes = new Map<number, number>();
    try {
      await this.ctx.db.transaction(async (tx) => {
        const moving = new Map<number, ItemStack[]>();
        for (const [from, offer] of trade.offers) {
          const to = from === trade.a ? trade.b : trade.a;
          const stacks: ItemStack[] = [];
          for (const item of offer.items) {
            const taken = await inv.removeInstance(from, item.instance, item.quantity, {
              tx,
              reason: 'trade',
              other: `trade:${trade.id}`,
            });
            // Gone or changed since it was put in: the whole trade is undone.
            if (!taken.value || taken.value.item !== item.itemId) throw new TradeFailure('empty');
            stacks.push(taken.value);
          }
          moving.set(to, stacks);
          if (offer.gold > 0) {
            const tax = taxOn(offer.gold, rate);
            taxes.set(from, tax);
            await gold.change(from, -offer.gold, 'trade', tx);
            await gold.change(to, offer.gold - tax, 'trade', tx);
          }
        }
        for (const [to, stacks] of moving) {
          if (stacks.length) {
            await inv.add(to, stacks, { tx, reason: 'trade', other: `trade:${trade.id}` });
          }
        }
      });
    } catch (err) {
      if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
        throw new TradeFailure('not_enough_gold');
      }
      if (err instanceof Error && 'code' in err && (err as { code: string }).code === 'bag_full') {
        throw new TradeFailure('bag_full');
      }
      throw err;
    } finally {
      await inv.changed(trade.a);
      await inv.changed(trade.b);
    }
    this.ctx.log.info('trade done', {
      a: trade.a,
      b: trade.b,
      goldA: trade.offers.get(trade.a)!.gold,
      goldB: trade.offers.get(trade.b)!.gold,
      tax: [...taxes.values()].reduce((x, y) => x + y, 0),
    });
    return taxes;
  }

  // ---------------------------------------------------------------- the rest

  private mine(me: number): Trade {
    const trade = this.byCharacter.get(me);
    if (!trade) throw new TradeFailure('no_trade');
    if (trade.closing) throw new TradeFailure('failed');
    return trade;
  }

  private end(characterId: number, key: string): void {
    const trade = this.byCharacter.get(characterId);
    if (!trade || trade.closing) return;
    this.close(trade);
    for (const id of [trade.a, trade.b]) this.notice(id, key, {}, true);
  }

  private close(trade: Trade): void {
    this.trades.delete(trade.id);
    for (const id of [trade.a, trade.b]) {
      if (this.byCharacter.get(id) === trade) this.byCharacter.delete(id);
      this.sendTo(id, stateMessage, closedState());
    }
  }

  private dropInvite(id: number): void {
    const i = this.invites.get(id);
    if (!i) return;
    this.invites.delete(id);
    this.sendTo(i.to, inviteGoneMessage, { id });
  }

  /** Expired requests go. */
  sweep(now = Date.now()): void {
    for (const [id, i] of this.invites) if (i.until < now) this.dropInvite(id);
  }

  private async sendState(trade: Trade): Promise<void> {
    const rate = this.settings().goldTax;
    const names = new Map<number, string>();
    for (const id of [trade.a, trade.b]) {
      names.set(id, (await this.chars().service.get(id))?.name ?? '');
    }
    const side = (id: number) => {
      const o = trade.offers.get(id)!;
      return {
        name: names.get(id)!,
        gold: o.gold,
        items: o.items.map((i) => ({
          itemId: i.itemId,
          quantity: i.quantity,
          name: this.items().item(i.itemId)?.name ?? '',
          icon: this.items().item(i.itemId)?.icon ?? '',
          part: (
            this.items()
              .item(i.itemId)
              ?.look.find((l) => l.part)?.part ?? ''
          ).replaceAll('{body}', 'male'),
        })),
        locked: o.locked,
        confirmed: o.confirmed,
      };
    };
    for (const id of [trade.a, trade.b]) {
      const other = id === trade.a ? trade.b : trade.a;
      this.sendTo(id, stateMessage, {
        id: trade.id,
        taxRate: Math.round(rate * 100),
        mine: side(id),
        theirs: side(other),
        myTax: taxOn(trade.offers.get(id)!.gold, rate),
        theirTax: taxOn(trade.offers.get(other)!.gold, rate),
        maxItems: this.settings().maxItems,
      });
    }
  }

  async handle(characterId: number, action: () => Promise<void> | void): Promise<void> {
    try {
      await action();
    } catch (err) {
      if (err instanceof TradeFailure) {
        this.notice(characterId, `trade.error.${err.code}`, err.params, true);
        return;
      }
      this.ctx.log.error('a trade action failed', { characterId, err: String(err) });
      this.notice(characterId, 'trade.error.failed', {}, true);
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

function closedState(): TradeStateView {
  const none = { name: '', gold: 0, items: [], locked: false, confirmed: false };
  return { id: 0, taxRate: 0, mine: none, theirs: none, myTax: 0, theirTax: 0, maxItems: 0 };
}

import type { MessageDef } from '@mmorpg/sdk';
import {
  buybackMessage,
  buyMessage,
  closeMessage,
  doneMessage,
  DONE_KINDS,
  refreshMessage,
  refusedMessage,
  sellMessage,
  STOCKS,
  windowMessage,
  type BuybackView,
  type ShopEntryView,
  type ShopItemView,
} from './messages.js';

/**
 * The browser half of shops: its messages, its strings and a small client that keeps the
 * window the server last sent (entries, prices, buy-back, gold) and the answer to the
 * latest request. It only asks: every price, stock and refusal is the server's. No server
 * code, so client-web can bundle it.
 */
export * from './messages.js';
export { SHOPS_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface ShopNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export interface ShopEntry extends Omit<ShopEntryView, 'stock'> {
  stock: (typeof STOCKS)[number];
}

export interface ShopState {
  open: boolean;
  shop: number;
  /** The shop's name, a string key. */
  name: string;
  gold: number;
  buys: boolean;
  entries: ShopEntry[];
  /** What one of each bag item sells for here (0: the shop will not take it). */
  sells: Map<number, number>;
  buyback: BuybackView[];
  defs: Map<number, ShopItemView>;
  /** The latest refusal: its string key and parameters. */
  refused: { messageKey: string; params: Record<string, string>; at: number } | null;
  /** The latest thing done: bought, sold or bought back. */
  done: {
    kind: (typeof DONE_KINDS)[number];
    item: number;
    quantity: number;
    amount: number;
    at: number;
  } | null;
  /** A request is on its way: another is not sent until it is answered. */
  busy: boolean;
}

/** How long a sent request holds back the next without an answer (its answer may be lost). */
const ANSWER_MS = 3000;

/**
 * The player's shop window on this client. One request goes out at a time: a double click
 * sends the first buy and ignores the second (the server refuses a second buy of the same
 * thing as well, and applies a request id once).
 */
export class ShopClient {
  private state: ShopState = {
    open: false,
    shop: 0,
    name: '',
    gold: 0,
    buys: false,
    entries: [],
    sells: new Map(),
    buyback: [],
    defs: new Map(),
    refused: null,
    done: null,
    busy: false,
  };
  private readonly listeners = new Set<(state: ShopState) => void>();
  private requests = 0;
  private readonly session = Math.random().toString(36).slice(2, 10);
  private waiting: { request: string; at: number } | null = null;

  constructor(private readonly net: ShopNet) {
    net.on(windowMessage, (m) => {
      this.state = {
        ...this.state,
        open: m.open,
        shop: m.shop,
        name: m.name,
        gold: m.gold,
        buys: m.buys,
        entries: m.entries.map((e) => ({ ...e, stock: STOCKS[e.stock] ?? 'unlimited' })),
        sells: new Map(m.sells.map((s) => [s.item, s.unit])),
        buyback: m.buyback,
        defs: new Map(m.defs.map((d) => [d.id, d])),
      };
      if (!m.open) this.waiting = null;
      this.changed();
    });
    net.on(doneMessage, (m) => {
      this.answered(m.request);
      this.state = {
        ...this.state,
        refused: null,
        done: {
          kind: DONE_KINDS[m.kind] ?? 'bought',
          item: m.item,
          quantity: m.quantity,
          amount: m.amount,
          at: Date.now(),
        },
      };
      this.changed();
    });
    net.on(refusedMessage, (m) => {
      this.answered(m.request);
      this.state = {
        ...this.state,
        done: null,
        refused: {
          messageKey: m.messageKey,
          params: Object.fromEntries(m.params.map((p) => [p.key, p.value])),
          at: Date.now(),
        },
      };
      this.changed();
    });
  }

  private changed(): void {
    this.state = { ...this.state, busy: this.isBusy() };
    for (const fn of [...this.listeners]) fn(this.state);
  }

  private isBusy(now = Date.now()): boolean {
    return this.waiting !== null && now - this.waiting.at < ANSWER_MS;
  }

  private answered(request: string): void {
    if (this.waiting?.request === request) this.waiting = null;
  }

  get current(): Readonly<ShopState> {
    return this.state;
  }

  onChange(fn: (state: ShopState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Sends a request unless one is still waiting for its answer; false when held back. */
  private ask<T extends { request: string }>(
    def: MessageDef<T>,
    payload: Omit<T, 'request'>,
  ): boolean {
    if (!this.state.open || this.isBusy()) return false;
    const request = `${this.session}-${++this.requests}`;
    this.waiting = { request, at: Date.now() };
    this.net.send(def, { ...payload, request } as T);
    this.net.flush();
    this.changed();
    return true;
  }

  /** Buys `quantity` bundles of an entry. */
  buy(entry: number, quantity: number): boolean {
    return this.ask(buyMessage, { entry, quantity });
  }

  /** Sells `quantity` of the bag stack at (tab, slot). */
  sell(tab: string, slot: number, quantity: number): boolean {
    return this.ask(sellMessage, { tab, slot, quantity });
  }

  /** Buys back an item from the buy-back list. */
  buyBack(id: number): boolean {
    return this.ask(buybackMessage, { id });
  }

  /** Asks for the window again (the bag changed, so its prices may have). */
  refresh(): void {
    if (!this.state.open) return;
    this.net.send(refreshMessage, undefined);
    this.net.flush();
  }

  close(): void {
    if (!this.state.open) return;
    this.net.send(closeMessage, undefined);
    this.net.flush();
    this.state = { ...this.state, open: false, entries: [], buyback: [] };
    this.waiting = null;
    this.changed();
  }
}

import type { CodecType, MessageDef } from '@mmorpg/sdk';
import {
  buyMessage,
  cancelMessage,
  closeMessage,
  historyAskMessage,
  historyMessage,
  listMessage,
  mineAskMessage,
  mineMessage,
  noticeMessage,
  resultsMessage,
  searchMessage,
  windowMessage,
  type AuctionItemView as ItemView,
  type HistoryView,
  type ListingView,
  type SearchQuery,
} from './messages.js';

/**
 * The browser half of the auction house (B7.10): its messages, strings and a small client that
 * keeps the window's state (open, results, the player's listings, the price history) and sends
 * what the player asks for. The server decides everything. No server code, so client-web can
 * bundle it.
 */
export * from './messages.js';
export { AUCTION_STRINGS } from './strings.js';

export interface AuctionNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  register?(...defs: MessageDef<unknown>[]): unknown;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export interface AuctionNotice {
  messageKey: string;
  refused: boolean;
  params: Record<string, string>;
}

export interface AuctionState {
  open: boolean;
  /** The fee percent in hundredths, its minimum in gold, the hours, the tax rate in hundredths. */
  rules: { feeRate: number; minFee: number; hours: number; taxRate: number };
  results: { page: number; pages: number; total: number; rows: ListingView[] };
  mine: { used: number; slots: number; rows: ListingView[] };
  history: HistoryView | undefined;
  /** The sidebar and the filters' choices, sent when the window opens. */
  categories: WindowView['categories'];
  jobs: WindowView['jobs'];
  stats: string[];
  /** Item definitions of the listings shown, for the item card. */
  defs: Map<number, ItemView>;
}

type WindowView = CodecType<typeof windowMessage.codec>;

export const NO_AUCTION: AuctionState = {
  open: false,
  rules: { feeRate: 0, minFee: 0, hours: 0, taxRate: 0 },
  results: { page: 1, pages: 1, total: 0, rows: [] },
  mine: { used: 0, slots: 0, rows: [] },
  history: undefined,
  categories: [],
  jobs: [],
  stats: [],
  defs: new Map(),
};

/** The fee to list at `price`, as the server works it out. */
export function feeFor(price: number, rules: AuctionState['rules']): number {
  return Math.max(rules.minFee, Math.floor((price * rules.feeRate) / 10000));
}

/** The gold tax on `gold` at a rate in hundredths of a percent, as the server rounds it. */
export function taxFor(gold: number, rate: number): number {
  return Math.floor((gold * rate) / 10000);
}

export class AuctionClient {
  state: AuctionState = NO_AUCTION;
  private readonly fns = new Set<(s: AuctionState) => void>();
  private readonly noticeFns = new Set<(n: AuctionNotice) => void>();
  private readonly stops: (() => void)[] = [];

  constructor(private readonly net: AuctionNet) {
    net.register?.(
      ...([
        searchMessage,
        listMessage,
        buyMessage,
        cancelMessage,
        mineAskMessage,
        historyAskMessage,
        closeMessage,
      ] as MessageDef<unknown>[]),
    );
    this.stops.push(
      net.on(windowMessage, (m) =>
        this.set(
          m.open
            ? {
                ...this.state,
                open: true,
                rules: { feeRate: m.feeRate, minFee: m.minFee, hours: m.hours, taxRate: m.taxRate },
                categories: m.categories,
                jobs: m.jobs,
                stats: m.stats,
              }
            : { ...NO_AUCTION, mine: this.state.mine },
        ),
      ),
      net.on(resultsMessage, (m) =>
        this.set({ ...this.state, results: m, defs: this.withDefs(m.defs) }),
      ),
      net.on(mineMessage, (m) => this.set({ ...this.state, mine: m, defs: this.withDefs(m.defs) })),
      net.on(historyMessage, (m) => this.set({ ...this.state, history: m })),
      net.on(noticeMessage, (m) => {
        const params: Record<string, string> = {};
        for (const p of m.params) params[p.key] = p.value;
        for (const fn of this.noticeFns)
          fn({ messageKey: m.messageKey, refused: m.refused, params });
      }),
    );
  }

  private withDefs(defs: ItemView[]): Map<number, ItemView> {
    const out = new Map(this.state.defs);
    for (const d of defs) out.set(d.id, d);
    return out;
  }

  private set(s: AuctionState): void {
    this.state = s;
    for (const fn of this.fns) fn(s);
  }

  onState(fn: (s: AuctionState) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }
  onNotice(fn: (n: AuctionNotice) => void): () => void {
    this.noticeFns.add(fn);
    return () => this.noticeFns.delete(fn);
  }

  private send<T>(def: MessageDef<T>, payload: T): void {
    this.net.send(def, payload);
    this.net.flush();
  }

  search(q: SearchQuery): void {
    this.send(searchMessage, q);
  }
  list(tab: string, slot: number, quantity: number, price: number): void {
    this.send(listMessage, { tab, slot, quantity, price });
  }
  buy(id: number): void {
    this.send(buyMessage, { id });
  }
  cancel(id: number): void {
    this.send(cancelMessage, { id });
  }
  mine(): void {
    this.send(mineAskMessage, undefined);
  }
  history(itemId: number): void {
    this.send(historyAskMessage, { itemId });
  }
  close(): void {
    this.send(closeMessage, undefined);
  }

  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
  }
}

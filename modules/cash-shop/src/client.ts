import type { MessageDef } from '@mmorpg/sdk';
import {
  buyMessage,
  catalogMessage,
  choicesAskMessage,
  choicesMessage,
  dyeCloseMessage,
  dyeDoMessage,
  dyeMessage,
  historyAskMessage,
  historyMessage,
  limitMessage,
  lockerMessage,
  noticedMessage,
  noticeMessage,
  openMessage,
  putMessage,
  redeemMessage,
  takeMessage,
  walletMessage,
  wishMessage,
  wonMessage,
  type CashItemView,
  type EntryView,
  type HistoryRowView,
  type LockerRowView,
} from './messages.js';

/**
 * The browser half of the cash shop (B7.11): its messages, strings and odds, and a small client
 * that keeps the shop, the wallet, the locker, the history, the last prize, a choice to make and
 * the dye window, and sends what the player asks for. The server decides everything.
 */
export * from './messages.js';
export { boxOdds, oneIn, stylerOdds } from './odds.js';
export { CASH_STRINGS } from './strings.js';

export interface CashNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  register?(...defs: MessageDef<unknown>[]): unknown;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export interface CashNotice {
  messageKey: string;
  refused: boolean;
  params: Record<string, string>;
}

export interface CashState {
  currency: string;
  perDollar: number;
  notice: string;
  /** Buying and gifting are on; off, the shop is shown only. */
  buying: boolean;
  entries: EntryView[];
  defs: Map<number, CashItemView>;
  wallet: {
    paid: number;
    bonus: number;
    locked: boolean;
    limit: number;
    spentMonth: number;
    noticed: boolean;
  };
  locker: { size: number; rows: LockerRowView[] };
  history: HistoryRowView[];
  /** The last prize, for the result screen (cleared by the player). */
  won: { item: number; rare: boolean; look: EntryView['look'] } | undefined;
  /** The choices of an item about to be used (a Royal styler, Skin Color...). */
  choices:
    | {
        item: number;
        category: string;
        options: { key: string; name: string; look: EntryView['look'] }[];
      }
    | undefined;
  dyeOpen: boolean;
}

export const NO_CASH: CashState = {
  currency: 'Lumens',
  perDollar: 1000,
  notice: '',
  buying: false,
  entries: [],
  defs: new Map(),
  wallet: { paid: 0, bonus: 0, locked: false, limit: 0, spentMonth: 0, noticed: false },
  locker: { size: 0, rows: [] },
  history: [],
  won: undefined,
  choices: undefined,
  dyeOpen: false,
};

let requests = 0;
const request = () => `${Date.now().toString(36)}-${(++requests).toString(36)}`;

export class CashClient {
  state: CashState = NO_CASH;
  private readonly fns = new Set<(s: CashState) => void>();
  private readonly noticeFns = new Set<(n: CashNotice) => void>();
  private readonly stops: (() => void)[] = [];

  constructor(private readonly net: CashNet) {
    net.register?.(
      ...([
        openMessage,
        buyMessage,
        takeMessage,
        putMessage,
        historyAskMessage,
        limitMessage,
        noticedMessage,
        wishMessage,
        redeemMessage,
        choicesAskMessage,
        dyeDoMessage,
        dyeCloseMessage,
      ] as MessageDef<unknown>[]),
    );
    const defs = (list: CashItemView[]) => {
      const out = new Map(this.state.defs);
      for (const d of list) out.set(d.id, d);
      return out;
    };
    this.stops.push(
      net.on(catalogMessage, (m) =>
        this.set({
          ...this.state,
          currency: m.currency,
          perDollar: m.perDollar,
          notice: m.notice,
          buying: m.buying,
          entries: m.entries,
          defs: defs(m.defs),
        }),
      ),
      net.on(walletMessage, (m) => this.set({ ...this.state, wallet: m })),
      net.on(lockerMessage, (m) =>
        this.set({ ...this.state, locker: { size: m.size, rows: m.rows }, defs: defs(m.defs) }),
      ),
      net.on(historyMessage, (m) => this.set({ ...this.state, history: m.rows })),
      net.on(wonMessage, (m) =>
        this.set({
          ...this.state,
          won: { item: m.item, rare: m.rare, look: m.look },
          defs: defs([m.def]),
        }),
      ),
      net.on(choicesMessage, (m) => this.set({ ...this.state, choices: m })),
      net.on(dyeMessage, (m) => this.set({ ...this.state, dyeOpen: m.open })),
      net.on(noticeMessage, (m) => {
        const params: Record<string, string> = {};
        for (const p of m.params) params[p.key] = p.value;
        for (const fn of this.noticeFns)
          fn({ messageKey: m.messageKey, refused: m.refused, params });
      }),
    );
  }

  private set(s: CashState): void {
    this.state = s;
    for (const fn of this.fns) fn(s);
  }
  onState(fn: (s: CashState) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }
  onNotice(fn: (n: CashNotice) => void): () => void {
    this.noticeFns.add(fn);
    return () => this.noticeFns.delete(fn);
  }
  private send<T>(def: MessageDef<T>, payload: T): void {
    this.net.send(def, payload);
    this.net.flush();
  }

  open(): void {
    this.send(openMessage, undefined);
  }
  buy(entry: number, gift?: { to: string; note: string }): void {
    this.send(buyMessage, {
      request: request(),
      entry,
      to: gift?.to ?? '',
      note: gift?.note ?? '',
    });
  }
  take(id: number): void {
    this.send(takeMessage, { request: request(), id });
  }
  put(tab: string, slot: number): void {
    this.send(putMessage, { request: request(), tab, slot });
  }
  history(): void {
    this.send(historyAskMessage, undefined);
  }
  limit(amount: number): void {
    this.send(limitMessage, { amount });
  }
  agreed(): void {
    this.send(noticedMessage, undefined);
  }
  wish(entry: number, on: boolean): void {
    this.send(wishMessage, { entry, on });
  }
  redeem(code: string): void {
    this.send(redeemMessage, { code });
  }
  askChoices(item: number): void {
    this.set({ ...this.state, choices: undefined });
    this.send(choicesAskMessage, { item });
  }
  clearChoices(): void {
    this.set({ ...this.state, choices: undefined });
  }
  clearWon(): void {
    this.set({ ...this.state, won: undefined });
  }
  dye(costume: { tab: string; slot: number }, ticket: { tab: string; slot: number }): void {
    this.send(dyeDoMessage, {
      request: request(),
      tab: costume.tab,
      slot: costume.slot,
      ticketTab: ticket.tab,
      ticketSlot: ticket.slot,
    });
  }
  closeDye(): void {
    this.send(dyeCloseMessage, undefined);
  }
  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
  }
}

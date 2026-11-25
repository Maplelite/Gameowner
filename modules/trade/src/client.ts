import type { MessageDef } from '@mmorpg/sdk';
import {
  acceptMessage,
  cancelMessage,
  confirmMessage,
  declineMessage,
  inviteGoneMessage,
  invitedMessage,
  lockMessage,
  noticeMessage,
  offerMessage,
  requestMessage,
  stateMessage,
  type TradeStateView,
} from './messages.js';

/**
 * The browser half of trade (B7.6): its messages, its strings and a small client that keeps the
 * open trade, the requests this player holds and the notices, and sends what the player asks for.
 * The server decides everything. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { TRADE_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface TradeNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  register?(...defs: MessageDef<unknown>[]): unknown;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export interface HeldTradeInvite {
  id: number;
  from: string;
  until: number;
}

export interface TradeNotice {
  messageKey: string;
  refused: boolean;
  params: Record<string, string>;
}

const nobody = { name: '', gold: 0, items: [], locked: false, confirmed: false };

/** No trade open. */
export const NO_TRADE: TradeStateView = {
  id: 0,
  taxRate: 0,
  mine: nobody,
  theirs: nobody,
  myTax: 0,
  theirTax: 0,
  maxItems: 0,
};

export class TradeClient {
  state: TradeStateView = NO_TRADE;
  invites: HeldTradeInvite[] = [];
  private readonly stateFns = new Set<(s: TradeStateView) => void>();
  private readonly inviteFns = new Set<(i: HeldTradeInvite[]) => void>();
  private readonly noticeFns = new Set<(n: TradeNotice) => void>();
  private readonly stops: (() => void)[] = [];

  constructor(
    private readonly net: TradeNet,
    private readonly now: () => number = () => Date.now(),
  ) {
    net.register?.(
      ...([
        requestMessage,
        acceptMessage,
        declineMessage,
        offerMessage,
        lockMessage,
        confirmMessage,
        cancelMessage,
      ] as MessageDef<unknown>[]),
    );
    this.stops.push(
      net.on(stateMessage, (s) => {
        this.state = s;
        for (const fn of this.stateFns) fn(s);
      }),
      net.on(invitedMessage, (m) =>
        this.setInvites([
          ...this.invites.filter((i) => i.id !== m.id),
          { id: m.id, from: m.from, until: this.now() + m.seconds * 1000 },
        ]),
      ),
      net.on(inviteGoneMessage, (m) => this.setInvites(this.invites.filter((i) => i.id !== m.id))),
      net.on(noticeMessage, (m) => {
        const params: Record<string, string> = {};
        for (const p of m.params) params[p.key] = p.value;
        for (const fn of this.noticeFns)
          fn({ messageKey: m.messageKey, refused: m.refused, params });
      }),
    );
  }

  private setInvites(invites: HeldTradeInvite[]): void {
    this.invites = invites;
    for (const fn of this.inviteFns) fn(invites);
  }

  live(): HeldTradeInvite[] {
    const now = this.now();
    const live = this.invites.filter((i) => i.until > now);
    if (live.length !== this.invites.length) this.setInvites(live);
    return live;
  }

  onState(fn: (s: TradeStateView) => void): () => void {
    this.stateFns.add(fn);
    return () => this.stateFns.delete(fn);
  }
  onInvites(fn: (i: HeldTradeInvite[]) => void): () => void {
    this.inviteFns.add(fn);
    return () => this.inviteFns.delete(fn);
  }
  onNotice(fn: (n: TradeNotice) => void): () => void {
    this.noticeFns.add(fn);
    return () => this.noticeFns.delete(fn);
  }

  private out<T>(def: MessageDef<T>, payload: T): void {
    this.net.send(def, payload);
    this.net.flush();
  }

  request(name: string): void {
    this.out(requestMessage, { name });
  }
  accept(id: number): void {
    this.setInvites(this.invites.filter((i) => i.id !== id));
    this.out(acceptMessage, { id });
  }
  decline(id: number): void {
    this.setInvites(this.invites.filter((i) => i.id !== id));
    this.out(declineMessage, { id });
  }
  offer(gold: number, items: { tab: string; slot: number; quantity: number }[]): void {
    this.out(offerMessage, { gold, items });
  }
  lock(): void {
    this.out(lockMessage, undefined);
  }
  confirm(): void {
    this.out(confirmMessage, undefined);
  }
  cancel(): void {
    this.out(cancelMessage, undefined);
  }

  close(): void {
    for (const stop of this.stops.splice(0)) stop();
  }
}

import type { MessageDef } from '@mmorpg/sdk';
import {
  acceptMessage,
  declineMessage,
  disbandMessage,
  inviteGoneMessage,
  invitedMessage,
  inviteMessage,
  kickMessage,
  leadMessage,
  leaveMessage,
  lootRuleMessage,
  noticeMessage,
  stateMessage,
  type PartyStateView,
} from './messages.js';

/**
 * The browser half of parties (B7.5): its messages, its strings and a small client that
 * keeps the player's party, the invites it holds and the notices, and sends what the
 * player asks for. The server decides everything. No server code, so client-web can bundle
 * it.
 */
export * from './messages.js';
export { LOOT_RULES, type LootRule } from './loot-rules.js';
export { PARTY_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface PartyNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** An invite this player holds; `until` is when it ends (the client's clock). */
export interface HeldInvite {
  id: number;
  from: string;
  until: number;
}

/** A notice: a string key and its parameters. */
export interface PartyNotice {
  messageKey: string;
  refused: boolean;
  params: Record<string, string>;
}

/** The player's party (`id` 0: none), its invites and news. */
export class PartyClient {
  state: PartyStateView = { id: 0, lootRule: '', max: 0, members: [] };
  invites: HeldInvite[] = [];
  private readonly stateFns = new Set<(state: PartyStateView) => void>();
  private readonly inviteFns = new Set<(invites: HeldInvite[]) => void>();
  private readonly noticeFns = new Set<(notice: PartyNotice) => void>();
  private readonly stops: (() => void)[] = [];

  constructor(
    private readonly net: PartyNet,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.stops.push(
      net.on(stateMessage, (s) => {
        this.state = s;
        for (const fn of this.stateFns) fn(s);
      }),
      net.on(invitedMessage, (m) => {
        this.setInvites([
          ...this.invites.filter((i) => i.id !== m.id),
          { id: m.id, from: m.from, until: this.now() + m.seconds * 1000 },
        ]);
      }),
      net.on(inviteGoneMessage, (m) => this.setInvites(this.invites.filter((i) => i.id !== m.id))),
      net.on(noticeMessage, (m) => {
        const params: Record<string, string> = {};
        for (const p of m.params) params[p.key] = p.value;
        const notice = { messageKey: m.messageKey, refused: m.refused, params };
        for (const fn of this.noticeFns) fn(notice);
      }),
    );
  }

  private setInvites(invites: HeldInvite[]): void {
    this.invites = invites;
    for (const fn of this.inviteFns) fn(invites);
  }

  /** The invites still waiting (the clock drops the ended ones). */
  live(): HeldInvite[] {
    const now = this.now();
    const live = this.invites.filter((i) => i.until > now);
    if (live.length !== this.invites.length) this.setInvites(live);
    return live;
  }

  /** Whether the leader is this character. */
  isLeader(characterId: number): boolean {
    return this.state.members.some((m) => m.leader && m.id === characterId);
  }

  invite(name: string): void {
    this.send(inviteMessage, { name: name.trim() });
  }

  accept(id: number): void {
    this.send(acceptMessage, { id });
    this.setInvites(this.invites.filter((i) => i.id !== id));
  }

  decline(id: number): void {
    this.send(declineMessage, { id });
    this.setInvites(this.invites.filter((i) => i.id !== id));
  }

  leave(): void {
    this.send(leaveMessage, undefined);
  }

  kick(character: number): void {
    this.send(kickMessage, { character });
  }

  lead(character: number): void {
    this.send(leadMessage, { character });
  }

  disband(): void {
    this.send(disbandMessage, undefined);
  }

  lootRule(rule: string): void {
    this.send(lootRuleMessage, { rule });
  }

  private send<T>(def: MessageDef<T>, payload: T): void {
    this.net.send(def, payload);
    this.net.flush();
  }

  onState(fn: (state: PartyStateView) => void): () => void {
    this.stateFns.add(fn);
    return () => this.stateFns.delete(fn);
  }

  onInvites(fn: (invites: HeldInvite[]) => void): () => void {
    this.inviteFns.add(fn);
    return () => this.inviteFns.delete(fn);
  }

  onNotice(fn: (notice: PartyNotice) => void): () => void {
    this.noticeFns.add(fn);
    return () => this.noticeFns.delete(fn);
  }

  /** Stops listening (a new connection brings a new client). */
  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.stateFns.clear();
    this.inviteFns.clear();
    this.noticeFns.clear();
  }
}

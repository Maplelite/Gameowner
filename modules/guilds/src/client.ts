import type { MessageDef } from '@mmorpg/sdk';
import {
  acceptMessage,
  createMessage,
  declineMessage,
  disbandMessage,
  inviteGoneMessage,
  invitedMessage,
  inviteMessage,
  kickMessage,
  leaveMessage,
  noticeMessage,
  stateMessage,
  rankMessage,
  masterMessage,
  setNoticeMessage,
  ranksMessage,
  buySlotsMessage,
  setSymbolMessage,
  symbolGetMessage,
  symbolMessage,
  learnSkillMessage,
  applyMessage,
  answerMessage,
  centerCloseMessage,
  centerMessage,
  type GuildCenterView,
  type GuildStateView,
} from './messages.js';
import { may, type Right } from './rights.js';

/**
 * The browser half of guilds (B7.7, b77b): its messages, its strings and a small client that
 * keeps the player's guild, the invites it holds and the notices, and sends what the player
 * asks for. The server decides everything. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { GUILD_STRINGS } from './strings.js';
export * from './rights.js';

/** The part of client-core's GameClient this needs. */
export interface GuildNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** A guild invite this player holds; `until` is when it ends (the client's clock). */
export interface HeldGuildInvite {
  id: number;
  from: string;
  guild: string;
  until: number;
}

/** A notice: a string key and its parameters. */
export interface GuildNotice {
  messageKey: string;
  refused: boolean;
  params: Record<string, string>;
}

/** The state before the server's first: off, no guild. */
export const NO_GUILD: GuildStateView = {
  on: false,
  id: 0,
  name: '',
  rank: 0,
  slots: 0,
  inviteRank: 0,
  kickRank: 0,
  fee: 0,
  minLevel: 0,
  nameMin: 0,
  nameMax: 0,
  members: [],
  notice: '',
  noticeMax: 0,
  rankNames: [],
  rights: [],
  slotStep: 0,
  slotPrice: 0,
  maxSlots: 0,
  symbols: false,
  symbolFee: 0,
  symbolHours: 0,
  symbol: '',
  symbolWait: 0,
  symbolBlocked: false,
  points: 0,
  skills: [],
  atCenter: false,
  applications: [],
};

/** The player's guild (`id` 0: none), its invites and news. */
export class GuildClient {
  state: GuildStateView = NO_GUILD;
  /** The Guild Center's window (owner, 18 November). */
  center: GuildCenterView = { open: false, guilds: [] };
  private readonly centerFns = new Set<(c: GuildCenterView) => void>();
  invites: HeldGuildInvite[] = [];
  private readonly stateFns = new Set<(state: GuildStateView) => void>();
  private readonly inviteFns = new Set<(invites: HeldGuildInvite[]) => void>();
  private readonly noticeFns = new Set<(notice: GuildNotice) => void>();
  private readonly stops: (() => void)[] = [];
  /** Symbols by hash: base64 pixels, '' while asked for or when unknown. */
  private readonly symbols = new Map<string, string>();
  private readonly symbolFns = new Set<(hash: string) => void>();

  constructor(
    private readonly net: GuildNet,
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
          { id: m.id, from: m.from, guild: m.guild, until: this.now() + m.seconds * 1000 },
        ]);
      }),
      net.on(centerMessage, (c) => {
        this.center = c;
        for (const fn of this.centerFns) fn(c);
      }),
      net.on(inviteGoneMessage, (m) => this.setInvites(this.invites.filter((i) => i.id !== m.id))),
      net.on(symbolMessage, (m) => {
        this.symbols.set(m.hash, m.pixels);
        for (const fn of this.symbolFns) fn(m.hash);
      }),
      net.on(noticeMessage, (m) => {
        const params: Record<string, string> = {};
        for (const p of m.params) params[p.key] = p.value;
        const notice = { messageKey: m.messageKey, refused: m.refused, params };
        for (const fn of this.noticeFns) fn(notice);
      }),
    );
  }

  private setInvites(invites: HeldGuildInvite[]): void {
    this.invites = invites;
    for (const fn of this.inviteFns) fn(invites);
  }

  /** The invites still waiting (the clock drops the ended ones). */
  live(): HeldGuildInvite[] {
    const now = this.now();
    const live = this.invites.filter((i) => i.until > now);
    if (live.length !== this.invites.length) this.setInvites(live);
    return live;
  }

  /** A member's rank (1 the master), 0 for anyone not in the player's guild. */
  rankOf(characterId: number): number {
    return this.state.members.find((m) => m.id === characterId)?.rank ?? 0;
  }

  /** Whether `me`'s rank has `right` in the guild (guilds on, in it). */
  may(me: number, right: Right): boolean {
    const s = this.state;
    if (!s.on || s.id === 0) return false;
    const rank = this.rankOf(me);
    return rank > 0 && may(s.rights, rank, right);
  }

  /** Whether `me` may invite: the right, and a free place. */
  mayInvite(me: number): boolean {
    return this.may(me, 'invite') && this.state.members.length < this.state.slots;
  }

  /** Whether `me` may remove `target`: the right, and a rank above the target's. */
  mayKick(me: number, target: number): boolean {
    if (me === target || !this.may(me, 'kick')) return false;
    const theirs = this.rankOf(target);
    return theirs > 0 && this.rankOf(me) < theirs;
  }

  /** The ranks `me` may give `target` (below `me`'s own, 2 to 5); none without the right. */
  ranksFor(me: number, target: number): number[] {
    if (me === target || !this.may(me, 'promote')) return [];
    const mine = this.rankOf(me);
    const theirs = this.rankOf(target);
    if (theirs <= mine) return [];
    const out: number[] = [];
    for (let r = Math.max(2, mine + 1); r <= 5; r++) out.push(r);
    return out;
  }

  /** A rank's name: the guild's own, else the game's string key `guilds.rank.N`. */
  rankName(rank: number): { text: string } | { key: string } {
    const own = this.state.rankNames[rank - 1];
    return own ? { text: own } : { key: `guilds.rank.${rank}` };
  }

  setRank(character: number, rank: number): void {
    this.send(rankMessage, { character, rank });
  }

  handOver(character: number): void {
    this.send(masterMessage, { character });
  }

  setNotice(text: string): void {
    this.send(setNoticeMessage, { text });
  }

  setRanks(names: string[], rights: number[]): void {
    this.send(ranksMessage, { names, rights });
  }

  /** A symbol's pixels (base64) by hash; asks the server once and returns '' meanwhile. */
  symbolOf(hash: string): string {
    if (hash === '') return '';
    const have = this.symbols.get(hash);
    if (have !== undefined) return have;
    this.symbols.set(hash, '');
    this.send(symbolGetMessage, { hash });
    return '';
  }

  /** Draws the guild's symbol: 1024 bytes of RGBA. */
  setSymbol(pixels: Uint8Array): void {
    let bin = '';
    for (const b of pixels) bin += String.fromCharCode(b);
    this.send(setSymbolMessage, { pixels: btoa(bin) });
  }

  onSymbol(fn: (hash: string) => void): () => void {
    this.symbolFns.add(fn);
    return () => this.symbolFns.delete(fn);
  }

  learnSkill(skill: string): void {
    this.send(learnSkillMessage, { skill });
  }

  buySlots(): void {
    this.send(buySlotsMessage, undefined);
  }

  onCenter(fn: (c: GuildCenterView) => void): () => void {
    this.centerFns.add(fn);
    return () => this.centerFns.delete(fn);
  }

  apply(guild: number, note: string): void {
    this.send(applyMessage, { guild, note });
  }

  answer(character: number, accept: boolean): void {
    this.send(answerMessage, { character, accept });
  }

  closeCenter(): void {
    this.send(centerCloseMessage, undefined);
  }

  create(name: string): void {
    this.send(createMessage, { name: name.trim() });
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

  disband(name: string): void {
    this.send(disbandMessage, { name: name.trim() });
  }

  private send<T>(def: MessageDef<T>, payload: T): void {
    this.net.send(def, payload);
    this.net.flush();
  }

  onState(fn: (state: GuildStateView) => void): () => void {
    this.stateFns.add(fn);
    return () => this.stateFns.delete(fn);
  }

  onInvites(fn: (invites: HeldGuildInvite[]) => void): () => void {
    this.inviteFns.add(fn);
    return () => this.inviteFns.delete(fn);
  }

  onNotice(fn: (notice: GuildNotice) => void): () => void {
    this.noticeFns.add(fn);
    return () => this.noticeFns.delete(fn);
  }

  /** Stops listening (a new connection brings a new client). */
  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.stateFns.clear();
    this.inviteFns.clear();
    this.noticeFns.clear();
    this.symbolFns.clear();
  }
}

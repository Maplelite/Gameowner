import type { MessageDef } from '@mmorpg/sdk';
import {
  acceptMessage,
  blockMessage,
  cancelMessage,
  groupMessage,
  noteMessage,
  noticeMessage,
  presenceMessage,
  refuseMessage,
  removeMessage,
  requestMessage,
  stateMessage,
  unblockMessage,
  type FriendsStateView,
} from './messages.js';

/**
 * The browser half of friends (B7.4): its messages, its strings and a small client that
 * keeps the player's friends window and sends what the player asks for. The server decides
 * everything. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { FRIEND_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface FriendNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** A notice: a string key and its parameters. */
export interface FriendNotice {
  messageKey: string;
  refused: boolean;
  params: Record<string, string>;
}

const EMPTY: FriendsStateView = {
  capacity: 0,
  groupNameLength: 20,
  noteLength: 60,
  friends: [],
  asked: [],
  sent: [],
  blocked: [],
};

/** The player's friends window, kept up to date, and the news. */
export class FriendClient {
  state: FriendsStateView = EMPTY;
  private readonly stateFns = new Set<(state: FriendsStateView) => void>();
  private readonly noticeFns = new Set<(notice: FriendNotice) => void>();
  private readonly stops: (() => void)[] = [];

  constructor(private readonly net: FriendNet) {
    this.stops.push(
      net.on(stateMessage, (s) => this.set(s)),
      net.on(presenceMessage, (p) => {
        const friends = this.state.friends.map((f) =>
          f.id === p.id
            ? { ...f, online: p.online, mapId: p.mapId, mapName: p.mapName, level: p.level }
            : f,
        );
        this.set({ ...this.state, friends });
      }),
      net.on(noticeMessage, (m) => {
        const params: Record<string, string> = {};
        for (const p of m.params) params[p.key] = p.value;
        const notice = { messageKey: m.messageKey, refused: m.refused, params };
        for (const fn of this.noticeFns) fn(notice);
      }),
    );
  }

  private set(state: FriendsStateView): void {
    this.state = state;
    for (const fn of this.stateFns) fn(state);
  }

  request(name: string): void {
    this.send(requestMessage, { name: name.trim() });
  }

  accept(id: number): void {
    this.send(acceptMessage, { id });
  }

  refuse(id: number): void {
    this.send(refuseMessage, { id });
  }

  cancel(id: number): void {
    this.send(cancelMessage, { id });
  }

  remove(id: number): void {
    this.send(removeMessage, { id });
  }

  group(id: number, group: string): void {
    this.send(groupMessage, { id, group });
  }

  note(id: number, note: string): void {
    this.send(noteMessage, { id, note });
  }

  block(name: string): void {
    this.send(blockMessage, { name: name.trim() });
  }

  unblock(id: number): void {
    this.send(unblockMessage, { id });
  }

  private send<T>(def: MessageDef<T>, payload: T): void {
    this.net.send(def, payload);
    this.net.flush();
  }

  onState(fn: (state: FriendsStateView) => void): () => void {
    this.stateFns.add(fn);
    return () => this.stateFns.delete(fn);
  }

  onNotice(fn: (notice: FriendNotice) => void): () => void {
    this.noticeFns.add(fn);
    return () => this.noticeFns.delete(fn);
  }

  /** Stops listening (a new connection brings a new client). */
  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.stateFns.clear();
    this.noticeFns.clear();
  }
}

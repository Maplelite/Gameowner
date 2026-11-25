import type { MessageDef } from '@mmorpg/sdk';
import {
  abandonMessage,
  acceptMessage,
  closeMessage,
  logMessage,
  noticeMessage,
  NOTICE_KINDS,
  offerClosedMessage,
  offerMessage,
  openMessage,
  pointerMessage,
  refusedMessage,
  trackMessage,
  turnInMessage,
  VIEW_STATES,
  type NoticeKind,
  type Pointer,
  type QuestLog,
  type QuestOffer,
  type QuestView,
  type ViewState,
} from './messages.js';

/**
 * The browser half of quests: its messages, its strings and a small client that keeps the
 * log the server last sent, the offer window an NPC opened, the arrow and the latest toast
 * or refusal. It only asks: every rule is the server's. No server code, so client-web can
 * bundle it.
 */
export * from './messages.js';
export { QUESTS_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface QuestNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export interface QuestsState {
  log: QuestLog;
  /** The NPC offer window, or null when none is open. */
  offer: QuestOffer | null;
  pointer: Pointer | null;
  /** The latest toast: what happened to which quest. */
  notice: { kind: NoticeKind; quest: number; name: string; at: number } | null;
  /** The latest refusal: its string key and parameters. */
  refused: { messageKey: string; params: Record<string, string>; at: number } | null;
}

const EMPTY_LOG: QuestLog = {
  quests: [],
  available: [],
  tracked: [],
  npcNames: [],
  mobNames: [],
  itemNames: [],
};

/** The state a quest view is in. */
export const stateOf = (q: QuestView): ViewState => VIEW_STATES[q.state] ?? 'active';

export class QuestClient {
  private state: QuestsState = {
    log: EMPTY_LOG,
    offer: null,
    pointer: null,
    notice: null,
    refused: null,
  };
  private readonly listeners = new Set<(state: QuestsState) => void>();

  constructor(private readonly net: QuestNet) {
    net.on(logMessage, (m) => this.set({ log: m }));
    // A refresh that was in flight when the player closed the window must not reopen it.
    net.on(offerMessage, (m) => {
      if (m.fresh || this.state.offer) this.set({ offer: m });
    });
    net.on(offerClosedMessage, (m) => {
      if (this.state.offer?.entity === m.entity) this.set({ offer: null });
    });
    net.on(pointerMessage, (m) => this.set({ pointer: m.show ? m : null }));
    net.on(noticeMessage, (m) =>
      this.set({
        notice: {
          kind: NOTICE_KINDS[m.kind] ?? 'advanced',
          quest: m.quest,
          name: m.name,
          at: Date.now(),
        },
      }),
    );
    net.on(refusedMessage, (m) =>
      this.set({
        refused: {
          messageKey: m.messageKey,
          params: Object.fromEntries(m.params.map((p) => [p.key, p.value])),
          at: Date.now(),
        },
      }),
    );
  }

  private set(change: Partial<QuestsState>): void {
    this.state = { ...this.state, ...change };
    for (const fn of [...this.listeners]) fn(this.state);
  }

  get current(): Readonly<QuestsState> {
    return this.state;
  }

  onChange(fn: (state: QuestsState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private send<T>(def: MessageDef<T>, payload: T): void {
    this.net.send(def, payload);
    this.net.flush();
  }

  /** The log window opened: asks for fresh counts. */
  open(): void {
    this.send(openMessage, undefined);
  }

  accept(quest: number): void {
    const o = this.state.offer;
    if (o) this.send(acceptMessage, { entity: o.entity, quest });
  }

  /** `choice` counts from 1; 0 for a quest with no choice of rewards. */
  turnIn(quest: number, choice = 0): void {
    const o = this.state.offer;
    if (o) this.send(turnInMessage, { entity: o.entity, quest, choice });
  }

  abandon(quest: number): void {
    this.send(abandonMessage, { quest });
  }

  track(quest: number, on: boolean): void {
    this.send(trackMessage, { quest, on });
  }

  closeOffer(): void {
    const o = this.state.offer;
    if (!o) return;
    this.send(closeMessage, { entity: o.entity });
    this.set({ offer: null });
  }
}

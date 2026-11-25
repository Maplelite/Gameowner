import type { MessageDef } from '@mmorpg/sdk';
import {
  applyMessage,
  gearMessage,
  oddsMessage,
  OUTCOMES,
  previewMessage,
  refusedMessage,
  resultMessage,
  ROLES,
  WHERE,
  windowMessage,
  type Asked,
  type GearView,
  type OddsView,
  type Outcome,
  type ResultView,
  type Role,
  type SpotView,
} from './messages.js';

/**
 * The browser half of enhancement: its messages, its strings and a small client that keeps the
 * numbers the server last previewed, the result of the last attempt, the last refusal and the
 * scroll levels and bonuses of the gear the player holds (for tooltips). It only asks: the
 * odds, the roll and every refusal are the server's. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { ENHANCEMENT_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface EnhancementNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export interface EnhancementState {
  /** The preview for the pick the player made, or null before one is asked for. */
  odds: OddsView | null;
  /** The latest attempt's result (and when it came). */
  result: (ResultView & { kind: Outcome; at: number }) | null;
  /** The latest refusal: its string key and parameters. */
  refused: { messageKey: string; params: Record<string, string>; at: number } | null;
  /** Gear by instance id: scrolls that worked and the bonuses they gave. */
  gear: Map<number, GearView>;
  /** What each scroll or helper item is (by item id), so the window lists the right ones. */
  roles: Map<number, Role>;
  /** The `menuButton` setting: players may open the scroll window from the menu, anywhere. */
  menuButton: boolean;
  /** The scroll window is open: a scroll smith opened it, walking away closes it. */
  open: boolean;
  /** An attempt is on its way: another is not sent until it is answered. */
  busy: boolean;
}

/** How long a sent attempt holds back the next without an answer (its answer may be lost). */
const ANSWER_MS = 4000;

const params = (list: { key: string; value: string }[]) =>
  Object.fromEntries(list.map((p) => [p.key, p.value]));

/** Where an item is, as a request names it. */
export const bagSpot = (tab: string, slot: number): SpotView => ({ where: 0, tab, slot });
export const wornSpot = (slot: string): SpotView => ({
  where: WHERE.indexOf('worn'),
  tab: slot,
  slot: 0,
});

export class EnhancementClient {
  private state: EnhancementState = {
    odds: null,
    result: null,
    refused: null,
    gear: new Map(),
    roles: new Map(),
    menuButton: false,
    open: false,
    busy: false,
  };
  private readonly listeners = new Set<(state: EnhancementState) => void>();
  private requests = 0;
  private readonly session = Math.random().toString(36).slice(2, 10);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waiting: { request: string; at: number } | null = null;

  constructor(private readonly net: EnhancementNet) {
    net.on(windowMessage, (m) => {
      this.state = { ...this.state, open: m.open, ...(m.open ? {} : { odds: null }) };
      this.changed();
    });
    net.on(oddsMessage, (m) => {
      this.state = { ...this.state, odds: m };
      this.changed();
    });
    net.on(resultMessage, (m) => {
      if (this.waiting?.request === m.request) this.waiting = null;
      this.state = {
        ...this.state,
        // The gear changed: the old odds are stale until the window asks again.
        odds: null,
        refused: null,
        result: { ...m, kind: OUTCOMES[m.outcome] ?? 'fail', at: Date.now() },
      };
      this.changed();
    });
    net.on(refusedMessage, (m) => {
      if (this.waiting?.request === m.request) this.waiting = null;
      this.state = {
        ...this.state,
        odds: null,
        result: null,
        refused: { messageKey: m.messageKey, params: params(m.params), at: Date.now() },
      };
      this.changed();
    });
    net.on(gearMessage, (m) => {
      this.state = {
        ...this.state,
        menuButton: m.menuButton,
        gear: new Map(m.items.map((g) => [g.instance, g])),
        roles: new Map(m.roles.map((r) => [r.item, ROLES[r.role] ?? 'scroll'])),
      };
      this.changed();
    });
  }

  private changed(): void {
    const left = this.waiting ? ANSWER_MS - (Date.now() - this.waiting.at) : 0;
    const busy = this.waiting !== null && left > 0;
    this.state = { ...this.state, busy };
    // An answer that never comes must not leave the Use button off for good.
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (busy) {
      this.timer = setTimeout(() => this.changed(), left + 10);
      (this.timer as { unref?: () => void }).unref?.();
    }
    for (const fn of [...this.listeners]) fn(this.state);
  }

  get current(): Readonly<EnhancementState> {
    return this.state;
  }

  onChange(fn: (state: EnhancementState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Asks what this scroll would do to this gear; the answer is `current.odds`. */
  preview(ask: Asked): void {
    this.net.send(previewMessage, ask);
    this.net.flush();
  }

  /** Forgets the last preview (the pick changed); what the last attempt did stays. */
  clear(): void {
    this.state = { ...this.state, odds: null };
    this.changed();
  }

  /** The player closed the window: forgets the last preview, result and refusal too. */
  forget(): void {
    this.state = { ...this.state, open: false, odds: null, result: null, refused: null };
    this.changed();
  }

  /** Uses the scroll. False when an earlier attempt has not been answered yet. */
  apply(ask: Asked): boolean {
    if (this.state.busy) return false;
    const request = `${this.session}-${++this.requests}`;
    this.waiting = { request, at: Date.now() };
    this.net.send(applyMessage, { ...ask, request });
    this.net.flush();
    this.changed();
    return true;
  }
}

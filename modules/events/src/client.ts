import type { MessageDef } from '@mmorpg/sdk';
import { PRIORITIES, TRIGGERS, type Priority, type Trigger } from './kinds.js';
import {
  actMessage,
  answerMessage,
  dialogCloseMessage,
  dialogMessage,
  eventInfo,
  screenMessage,
  type ScreenMessage,
  refusedMessage,
  type EventDialog,
  type EventInfo,
  type ObjectArt,
} from './messages.js';

/**
 * The browser half of events (B6.8): its messages, its strings and a small client that keeps
 * which entity is which event and how it is for this player (its page's look, whether it
 * blocks, its trigger), finds the nearest one the action key reaches, and asks to use one.
 * The server decides everything. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { PRIORITIES, TRIGGERS, type Priority, type Trigger } from './kinds.js';
export { EVENTS_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface EventNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** An event as this client knows it. */
export interface EventState {
  entity: number;
  event: number;
  /** Its name's string key (empty: a plain "Check"). */
  name: string;
  /** Its square, in pixels. */
  size: number;
  /** The active page's number; 0 when none is (nothing drawn, nothing to use). */
  page: number;
  look: string;
  art: ObjectArt | undefined;
  solid: boolean;
  priority: Priority;
  trigger: Trigger;
  /** How far outside its square the action key reaches. */
  range: number;
  /** Sweeps in a row it was not on screen: it is forgotten after a few. */
  missed: number;
}

/** Sweeps an event may miss the snapshot before it is forgotten (about three seconds). */
export const MISSED_SWEEPS = 3;

/** How far a point is from an event's square (0 inside it). */
export function gapTo(x: number, y: number, at: { x: number; y: number }, size: number): number {
  const dx = Math.max(0, Math.abs(x - at.x) - size / 2);
  const dy = Math.max(0, Math.abs(y - at.y) - size / 2);
  return Math.hypot(dx, dy);
}

/**
 * The events this player sees (B6.8). `act` asks to use one; a refusal comes back with its
 * string key (`onRefused`). `answer` answers the run waiting for this player (B6.9).
 */
export class EventClient {
  private readonly events = new Map<number, EventState>();
  private readonly changes = new Set<
    (entity: number, event: EventState, was: EventState | undefined) => void
  >();
  private readonly refusals = new Set<(entity: number, messageKey: string, text: string) => void>();
  private readonly dialogs = new Set<(dialog: EventDialog) => void>();
  private readonly closes = new Set<(run: number) => void>();
  /** Screen effects that came before anyone listened (onScreen hands them over). */
  private readonly unseen: ScreenMessage[] = [];
  private readonly screens = new Set<(effect: ScreenMessage) => void>();
  /**
   * What runs showed while nothing listened: an autorun starts as the character enters, while
   * the game still loads the map and has no dialogue box yet. The first listener gets them
   * (`onDialog`), so the player sees the text and the run, which waits for an answer, goes on.
   * A run's close drops its own.
   */
  private readonly unheard: EventDialog[] = [];
  private readonly stops: (() => void)[] = [];

  constructor(private readonly net: EventNet) {
    this.stops.push(
      net.on(dialogMessage, (m) => {
        if (this.dialogs.size === 0) this.unheard.push(m);
        for (const fn of this.dialogs) fn(m);
      }),
      net.on(dialogCloseMessage, (m) => {
        for (let i = this.unheard.length - 1; i >= 0; i--) {
          if (this.unheard[i]!.run === m.run) this.unheard.splice(i, 1);
        }
        for (const fn of this.closes) fn(m.run);
      }),
      net.on(eventInfo, (m) => this.info(m)),
      net.on(screenMessage, (m) => {
        // A new player's waking scene starts before the game screen listens: kept till then.
        if (this.screens.size === 0) this.unseen.push(m);
        for (const fn of this.screens) fn(m);
      }),
      net.on(refusedMessage, (m) => {
        for (const fn of this.refusals) fn(m.entity, m.messageKey, m.text);
      }),
    );
  }

  private info(m: EventInfo): void {
    const was = this.events.get(m.entity);
    const event: EventState = {
      entity: m.entity,
      event: m.event,
      name: m.name,
      size: m.size,
      page: m.page,
      look: m.look,
      art: m.art,
      solid: m.solid,
      priority: PRIORITIES[m.priority] ?? 'same',
      trigger: TRIGGERS[m.trigger] ?? 'none',
      range: m.range,
      missed: 0,
    };
    this.events.set(m.entity, event);
    for (const fn of this.changes) fn(m.entity, event, was);
  }

  get(entity: number): EventState | undefined {
    return this.events.get(entity);
  }

  /** Whether an entity is an event the server named. */
  has(entity: number): boolean {
    return this.events.has(entity);
  }

  get size(): number {
    return this.events.size;
  }

  /** Each known event, with no iterator. */
  forEach(fn: (event: EventState, entity: number) => void): void {
    this.events.forEach(fn);
  }

  /**
   * The nearest event the action key reaches from (x, y), by where each is (`at`): its
   * entity, or 0; `distance` says how far it is. Called every frame: it makes no objects.
   */
  nearest(
    x: number,
    y: number,
    at: (entity: number) => { x: number; y: number } | undefined,
  ): number {
    this.from.x = x;
    this.from.y = y;
    this.at = at;
    this.best = 0;
    this.distance = Infinity;
    this.events.forEach(this.consider);
    return this.best;
  }

  distance = Infinity;
  private best = 0;
  private readonly from = { x: 0, y: 0 };
  private at: (entity: number) => { x: number; y: number } | undefined = () => undefined;
  private readonly consider = (e: EventState): void => {
    if (e.page === 0 || e.trigger !== 'action') return;
    const p = this.at(e.entity);
    if (!p) return;
    const d = gapTo(this.from.x, this.from.y, p, e.size);
    if (d <= e.range && d < this.distance) {
      this.best = e.entity;
      this.distance = d;
    }
  };

  /** Asks to use an event; the answer is its run, or a refusal. */
  act(entity: number): void {
    this.net.send(actMessage, { entity });
    this.net.flush();
  }

  /**
   * A run shows this player text, a question or a number to enter (B6.9). The first listener
   * also gets, in order, what came before anything listened and is still open.
   */
  onDialog(fn: (dialog: EventDialog) => void): () => void {
    this.dialogs.add(fn);
    for (const m of this.unheard.splice(0)) fn(m);
    return () => this.dialogs.delete(fn);
  }

  /** A run's screen effect (`events.screen`): fade, flash, tint or shake. */
  onScreen(fn: (effect: ScreenMessage) => void): () => void {
    this.screens.add(fn);
    for (const m of this.unseen.splice(0)) fn(m);
    return () => this.screens.delete(fn);
  }

  /** A run ended: its dialogue box closes. */
  onDialogClose(fn: (run: number) => void): () => void {
    this.closes.add(fn);
    return () => this.closes.delete(fn);
  }

  /**
   * Answers the run waiting for this player (B6.9): 0 for text read, the number of the choice
   * picked, the number entered, or -1 for the box closed.
   */
  answer(run: number, answer: number): void {
    this.net.send(answerMessage, { run, answer });
    this.net.flush();
  }

  /** An event came, or how it is for this player changed. */
  onChange(
    fn: (entity: number, event: EventState, was: EventState | undefined) => void,
  ): () => void {
    this.changes.add(fn);
    return () => this.changes.delete(fn);
  }

  onRefused(fn: (entity: number, messageKey: string, text: string) => void): () => void {
    this.refusals.add(fn);
    return () => this.refusals.delete(fn);
  }

  /** Forgets what stayed out of the snapshot for `MISSED_SWEEPS` sweeps in a row. */
  sweep(present: (entity: number) => boolean): number[] {
    const gone: number[] = [];
    for (const [entity, e] of this.events) {
      if (present(entity)) e.missed = 0;
      else if (++e.missed >= MISSED_SWEEPS) {
        this.events.delete(entity);
        gone.push(entity);
      }
    }
    return gone;
  }

  clear(): void {
    this.events.clear();
  }

  /** Stops listening (a new connection brings a new client). */
  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.changes.clear();
    this.refusals.clear();
    this.dialogs.clear();
    this.closes.clear();
  }
}

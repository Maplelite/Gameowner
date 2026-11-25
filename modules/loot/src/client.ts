import type { MessageDef } from '@mmorpg/sdk';
import {
  gainedMessage,
  goneMessage,
  groundMessage,
  pickupMessage,
  refusedMessage,
  type GroundView,
} from './messages.js';

/**
 * The browser half of loot: its messages, its strings and a small client that keeps what
 * lies on the ground of the player's map, and asks to pick things up. The server decides
 * everything. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { LOOT_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface LootNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** An item on the ground as this client keeps it, with times on this page's clock. */
export interface GroundState extends GroundView {
  /** When anyone may take it (this page's clock); 0: already. */
  freeAt: number;
  /** When it was first heard of: a fresh drop pops from there. */
  seenAt: number;
}

/** What the server says the player gained (EXP, gold or an item picked up). */
export type Gained = { exp: number; gold: number; item: number; quantity: number; name: string };

/**
 * The ground of the player's map on this client (B5.7). An item is the player's to take
 * when it is free for all or `mine`; the owner's mark shows until it is free for all.
 */
export class LootClient {
  private readonly items = new Map<number, GroundState>();
  /** How near the player must stand to pick something up (the server's setting). */
  range = 48;
  private readonly changes = new Set<() => void>();
  private readonly gains = new Set<(g: Gained) => void>();
  private readonly refusals = new Set<(messageKey: string) => void>();

  constructor(
    private readonly net: LootNet,
    private readonly now: () => number = () => performance.now(),
  ) {
    net.on(groundMessage, (m) => {
      if (m.reset) this.items.clear();
      this.range = m.range;
      const at = this.now();
      for (const i of m.items) {
        this.items.set(i.id, { ...i, freeAt: i.freeIn > 0 ? at + i.freeIn : 0, seenAt: at });
      }
      this.changed();
    });
    net.on(goneMessage, (m) => {
      for (const id of m.ids) this.items.delete(id);
      this.changed();
    });
    net.on(gainedMessage, (m) => {
      for (const fn of this.gains) fn(m);
    });
    net.on(refusedMessage, (m) => {
      for (const fn of this.refusals) fn(m.messageKey);
    });
  }

  /** Everything on the ground, in no order. */
  get size(): number {
    return this.items.size;
  }

  values(): IterableIterator<GroundState> {
    return this.items.values();
  }

  get(id: number): GroundState | undefined {
    return this.items.get(id);
  }

  /** The player may take it now: free for all, or theirs. */
  takeable(g: GroundState, now = this.now()): boolean {
    return g.mine || g.freeAt <= now;
  }

  /** It shows the owner's mark: the player's alone, not yet free for all. */
  marked(g: GroundState, now = this.now()): boolean {
    return g.mine && g.freeAt > now;
  }

  /** The nearest item the player may take within reach of (x, y), or undefined. */
  nearest(x: number, y: number, now = this.now()): GroundState | undefined {
    let best: GroundState | undefined;
    let bestD = this.range;
    for (const g of this.items.values()) {
      const d = Math.hypot(g.x - x, g.y - y);
      if (d <= bestD && this.takeable(g, now)) {
        best = g;
        bestD = d;
      }
    }
    return best;
  }

  /** Asks to pick an item up (the pick-up key); a refusal comes back with its string key. */
  pickup(id: number): void {
    this.net.send(pickupMessage, { id });
    this.net.flush();
  }

  onChange(fn: () => void): () => void {
    this.changes.add(fn);
    return () => this.changes.delete(fn);
  }

  onGained(fn: (g: Gained) => void): () => void {
    this.gains.add(fn);
    return () => this.gains.delete(fn);
  }

  onRefused(fn: (messageKey: string) => void): () => void {
    this.refusals.add(fn);
    return () => this.refusals.delete(fn);
  }

  private changed(): void {
    for (const fn of this.changes) fn();
  }
}

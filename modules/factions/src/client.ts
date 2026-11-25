import type { MessageDef } from '@mmorpg/sdk';
import { sidesMessage, tagMessage, type SideView } from './messages.js';

/**
 * The browser half of factions: its messages, its strings and a small client that keeps the
 * sides and the side of each body in view, for the name tag. No server code, so client-web
 * can bundle it.
 */
export * from './messages.js';
export { FACTION_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface FactionNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
}

/** The sides, and which side each body in view belongs to. */
export class FactionClient {
  sides = new Map<number, SideView>();
  private readonly tags = new Map<number, number>();
  private readonly fns = new Set<() => void>();
  private readonly stops: (() => void)[] = [];

  constructor(net: FactionNet) {
    this.stops.push(
      net.on(sidesMessage, (m) => {
        this.sides = new Map(m.sides.map((s) => [s.id, s]));
        this.changed();
      }),
      net.on(tagMessage, (m) => {
        if (m.faction === 0) this.tags.delete(m.entity);
        else this.tags.set(m.entity, m.faction);
        this.changed();
      }),
    );
  }

  /** The side of a body, or undefined for none (or one not known yet). */
  sideOf(entity: number): SideView | undefined {
    const id = this.tags.get(entity);
    return id === undefined ? undefined : this.sides.get(id);
  }

  /** The bodies that have a side, for drawing their tags. */
  entities(): IterableIterator<number> {
    return this.tags.keys();
  }

  /** Forgets a body that left view. */
  forget(entity: number): void {
    this.tags.delete(entity);
  }

  onChange(fn: () => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }

  private changed(): void {
    for (const fn of this.fns) fn();
  }

  /** Stops listening (a new connection brings a new client). */
  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.fns.clear();
  }
}

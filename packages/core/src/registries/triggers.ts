import type { ScheduleTriggers } from '@mmorpg/sdk';
import type { CoreLogger } from '../logger.js';
import type { Ownership } from '../owner.js';

type Handler = (payload: Record<string, unknown>) => void | Promise<void>;

/**
 * Named triggers that live-events and calendar fire and modules handle (2.19.5). A
 * handler with no scheduler never fires on its own; a GM can fire it by command.
 */
export class CoreTriggers {
  private readonly handlers = new Map<string, Set<Handler>>();

  constructor(
    private readonly ownership: Ownership,
    private readonly log: CoreLogger,
  ) {}

  forOwner(owner: string): ScheduleTriggers {
    return {
      on: (name, handler) => this.on(owner, name, handler),
      fire: (name, payload) => this.fire(name, payload),
      names: () => this.names(),
    };
  }

  on(owner: string, name: string, handler: Handler): () => void {
    const set = this.handlers.get(name) ?? new Set();
    set.add(handler);
    this.handlers.set(name, set);
    return this.ownership.add(owner, () => {
      set.delete(handler);
      if (set.size === 0) this.handlers.delete(name);
    });
  }

  async fire(name: string, payload: Record<string, unknown> = {}): Promise<number> {
    const set = [...(this.handlers.get(name) ?? [])];
    for (const h of set) {
      try {
        await h(payload);
      } catch (err) {
        this.log.error('trigger handler failed', { trigger: name, err: String(err) });
      }
    }
    return set.length;
  }

  names(): string[] {
    return [...this.handlers.keys()].sort();
  }
}

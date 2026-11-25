import type { EventBus, EventDef } from '@mmorpg/sdk';
import type { CoreLogger } from './logger.js';
import type { Ownership } from './owner.js';

type Handler = (payload: unknown) => void | Promise<void>;

/**
 * Typed module-to-module bus. Handlers run synchronously in subscription order; a
 * throwing handler is logged and never stops the others. Local and global scopes are
 * both in-process in v1 (design 2.26.1).
 */
export class CoreEventBus {
  private readonly handlers = new Map<string, Set<Handler>>();

  constructor(
    private readonly log: CoreLogger,
    private readonly ownership: Ownership,
  ) {}

  on(owner: string, name: string, handler: Handler): () => void {
    const set = this.handlers.get(name) ?? new Set();
    set.add(handler);
    this.handlers.set(name, set);
    return this.ownership.add(owner, () => set.delete(handler));
  }

  emit(name: string, payload: unknown): void {
    const set = this.handlers.get(name);
    if (!set) return;
    for (const h of [...set]) {
      try {
        const result = h(payload);
        if (result instanceof Promise) {
          result.catch((err: unknown) =>
            this.log.error('event handler failed', { event: name, err: String(err) }),
          );
        }
      } catch (err) {
        this.log.error('event handler failed', { event: name, err: String(err) });
      }
    }
  }

  /** Runs the handlers one after another; rejects at the end when any of them failed. */
  async emitAndWait(name: string, payload: unknown): Promise<void> {
    const failed: string[] = [];
    for (const h of [...(this.handlers.get(name) ?? [])]) {
      try {
        await h(payload);
      } catch (err) {
        this.log.error('event handler failed', { event: name, err: String(err) });
        failed.push(String(err));
      }
    }
    if (failed.length > 0) {
      throw new Error(`${failed.length} handler(s) of ${name} failed: ${failed.join('; ')}`);
    }
  }

  forOwner(owner: string): EventBus {
    return {
      on: <T>(event: EventDef<T>, handler: (payload: T) => void | Promise<void>) =>
        this.on(owner, event.name, handler as Handler),
      emit: <T>(event: EventDef<T>, payload: T) => this.emit(event.name, payload),
      emitAndWait: <T>(event: EventDef<T>, payload: T) => this.emitAndWait(event.name, payload),
    };
  }
}

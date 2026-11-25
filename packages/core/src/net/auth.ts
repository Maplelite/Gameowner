import type { AuthHook } from '@mmorpg/sdk';
import type { Ownership } from '../owner.js';

/**
 * Holds the one auth hook (design 2.9.1), implemented by the accounts module. Both the
 * WebSocket handshake and HTTP routes authenticate through it (review D17).
 */
export class CoreAuth {
  private current: { owner: string; hook: AuthHook } | undefined;

  constructor(private readonly ownership: Ownership) {}

  get hook(): AuthHook | undefined {
    return this.current?.hook;
  }

  set(owner: string, hook: AuthHook): void {
    if (this.current) throw new Error(`auth hook already set by ${this.current.owner}`);
    this.current = { owner, hook };
    this.ownership.add(owner, () => {
      this.current = undefined;
    });
  }
}

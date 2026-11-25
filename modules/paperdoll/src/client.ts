import type { MessageDef } from '@mmorpg/sdk';
import { decodeLook, lookMessage, type LookData } from './messages.js';

export { creationLook, type CreationLookOption } from './creation-look.js';
export {
  decodeLook,
  lookMessage,
  type LookData,
  type LookLayer,
  type LookPart,
} from './messages.js';

/** The part of client-core's GameClient this needs. */
export interface LookNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
}

/**
 * The client half of look sync (design 4): the look of every entity the server has shown
 * this client, and a callback when one arrives or changes so it is redrawn at once.
 */
export class LookClient {
  private readonly looks = new Map<number, LookData>();
  private readonly listeners = new Set<(entity: number, look: LookData) => void>();

  constructor(net: LookNet) {
    net.on(lookMessage, (m) => {
      const look = decodeLook(m.layers);
      this.looks.set(m.entity, look);
      for (const fn of this.listeners) fn(m.entity, look);
    });
  }

  look(entity: number): LookData | undefined {
    return this.looks.get(entity);
  }

  onChange(fn: (entity: number, look: LookData) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The entity left view: the server sends its look again if it comes back. */
  forget(entity: number): void {
    this.looks.delete(entity);
  }
}

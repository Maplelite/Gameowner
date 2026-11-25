import type { CodecType, MessageDef } from '@mmorpg/sdk';
import { stateMessage } from './messages.js';

/** The browser half of hot time (owner, 18 November). The server decides everything. */
export * from './messages.js';
export { HOT_TIME_STRINGS } from './strings.js';
export * from './calendar.js';

export type HotTimeView = CodecType<typeof stateMessage.codec>;
export const NO_HOT_TIME: HotTimeView = { change: '', now: 0, active: [], next: [] };

export interface HotTimeNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
}

export class HotTimeClient {
  view: HotTimeView = NO_HOT_TIME;
  /** How far this computer's clock is behind the server's, so times count down right. */
  offset = 0;
  private readonly fns = new Set<(v: HotTimeView) => void>();

  constructor(net: HotTimeNet) {
    net.on(stateMessage, (v) => {
      this.offset = v.now - Date.now();
      this.view = v;
      for (const fn of this.fns) fn(v);
    });
  }

  onState(fn: (v: HotTimeView) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }

  /** The server's clock now. */
  serverNow(): number {
    return Date.now() + this.offset;
  }
}

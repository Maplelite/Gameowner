import type { CodecType, MessageDef } from '@mmorpg/sdk';
import { showMessage, stateMessage } from './messages.js';

/** The browser half of titles (C5). The server decides everything. */
export * from './messages.js';
export { TITLES_STRINGS } from './strings.js';

export type TitlesView = CodecType<typeof stateMessage.codec>;
export const NO_TITLES: TitlesView = { shown: 0, titles: [] };

export interface TitlesNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  register?(...defs: MessageDef<unknown>[]): unknown;
}

export class TitlesClient {
  view: TitlesView = NO_TITLES;
  private readonly fns = new Set<(v: TitlesView) => void>();

  constructor(private readonly net: TitlesNet) {
    net.register?.(showMessage as MessageDef<unknown>);
    net.on(stateMessage, (v) => {
      this.view = v;
      for (const fn of this.fns) fn(v);
    });
  }

  onState(fn: (v: TitlesView) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }

  /** Shows an earned title under the name, or none (0). */
  show(title: number): void {
    this.net.send(showMessage, { title });
  }
}

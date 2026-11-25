import type { CodecType, MessageDef } from '@mmorpg/sdk';
import { boardMessage, closeMessage, noticeMessage, postMessage } from './messages.js';

/** The browser half of the wanted board (B8.2c). The server decides everything. */
export * from './messages.js';
export { WANTED_STRINGS } from './strings.js';

export type BoardView = CodecType<typeof boardMessage.codec>;
export const NO_BOARD: BoardView = {
  open: false,
  minGold: 0,
  hours: 0,
  taxRate: 0,
  rows: [],
  killers: [],
};

export interface WantedNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  register?(...defs: MessageDef<unknown>[]): unknown;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export class WantedClient {
  board: BoardView = NO_BOARD;
  private readonly fns = new Set<(b: BoardView) => void>();
  private readonly noticeFns = new Set<
    (n: { messageKey: string; params: Record<string, string> }) => void
  >();

  constructor(private readonly net: WantedNet) {
    net.register?.(...([postMessage, closeMessage] as MessageDef<unknown>[]));
    net.on(boardMessage, (b) => {
      this.board = b;
      for (const fn of this.fns) fn(b);
    });
    net.on(noticeMessage, (m) => {
      const params: Record<string, string> = {};
      for (const p of m.params) params[p.key] = p.value;
      for (const fn of this.noticeFns) fn({ messageKey: m.messageKey, params });
    });
  }

  onBoard(fn: (b: BoardView) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }
  onNotice(fn: (n: { messageKey: string; params: Record<string, string> }) => void): () => void {
    this.noticeFns.add(fn);
    return () => this.noticeFns.delete(fn);
  }
  post(name: string, gold: number): void {
    this.net.send(postMessage, { name, gold });
    this.net.flush();
  }
  close(): void {
    this.net.send(closeMessage, undefined);
    this.net.flush();
  }
}

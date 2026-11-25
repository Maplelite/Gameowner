import type { CodecType, MessageDef } from '@mmorpg/sdk';
import { buyMessage, openMessage, stateMessage } from './messages.js';

/** The browser half of the seasonal pass. The server decides everything. */
export * from './messages.js';
export { SEASON_PASS_STRINGS } from './strings.js';

export type SeasonPassView = CodecType<typeof stateMessage.codec>;
export const NO_PASS: SeasonPassView = {
  open: false,
  season: { id: 0, name: '', endsAt: 0, levels: 0, levelExp: 0, points: 0 },
  exp: 0,
  level: 0,
  points: 0,
  playToday: 0,
  playCap: 0,
  rewards: [],
  quests: [],
  error: '',
};

export interface SeasonPassNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  register?(...defs: MessageDef<unknown>[]): unknown;
}

export class SeasonPassClient {
  view: SeasonPassView = NO_PASS;
  private readonly fns = new Set<(v: SeasonPassView) => void>();
  private n = 0;

  constructor(private readonly net: SeasonPassNet) {
    net.register?.(openMessage as MessageDef<unknown>, buyMessage as MessageDef<unknown>);
    net.on(stateMessage, (v) => {
      this.view = v;
      for (const fn of this.fns) fn(v);
    });
  }

  onState(fn: (v: SeasonPassView) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }

  setOpen(open: boolean): void {
    this.net.send(openMessage, { open });
  }

  /** Spends points on a reward. */
  buy(reward: number): void {
    this.net.send(buyMessage, { request: `${Date.now()}-${++this.n}`, reward });
  }
}

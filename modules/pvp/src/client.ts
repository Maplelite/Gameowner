import type { MessageDef } from '@mmorpg/sdk';
import { pvpNoticeMessage, pvpStateMessage, type PvpStateView } from './messages.js';

/**
 * The browser half of pvp: its messages, its strings and a small client that keeps the
 * player's PvP window (honor, rank, the kill log) and hears the on-screen notices. No server
 * code, so client-web can bundle it.
 */
export * from './messages.js';
export { PVP_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface PvpNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
}

export const EMPTY_PVP: PvpStateView = { honor: 0, rank: '', kills: [] };

export class PvpClient {
  state: PvpStateView = EMPTY_PVP;
  private readonly stateFns = new Set<(s: PvpStateView) => void>();
  private readonly noticeFns = new Set<(key: string, params: Record<string, string>) => void>();
  private readonly stops: (() => void)[] = [];

  constructor(net: PvpNet) {
    this.stops.push(
      net.on(pvpStateMessage, (s) => {
        this.state = s;
        for (const fn of this.stateFns) fn(s);
      }),
      net.on(pvpNoticeMessage, (m) => {
        const params: Record<string, string> = {};
        for (const p of m.params) params[p.key] = p.value;
        for (const fn of this.noticeFns) fn(m.messageKey, params);
      }),
    );
  }

  onState(fn: (s: PvpStateView) => void): () => void {
    this.stateFns.add(fn);
    return () => void this.stateFns.delete(fn);
  }

  onNotice(fn: (key: string, params: Record<string, string>) => void): () => void {
    this.noticeFns.add(fn);
    return () => void this.noticeFns.delete(fn);
  }

  close(): void {
    for (const s of this.stops.splice(0)) s();
  }
}

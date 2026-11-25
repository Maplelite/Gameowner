import { create } from 'zustand';
import type { GameClient } from '@mmorpg/client-core';
import { announce, bossBar, bossShout } from '@mmorpg/module-mobs/client';

/** A boss's HP bar as the server last told this player (B8.4). */
export interface BossBarState {
  entity: number;
  /** A string key. */
  name: string;
  hp: number;
  maxHp: number;
  phase: number;
  phases: number;
  /** Milliseconds to the enrage; -1 for none. */
  enrageMs: number;
  enraged: boolean;
  /** When the server told us, so the enrage clock counts down between updates. */
  at: number;
}

/** A line shown over the screen for a few seconds: a boss's shout or a server announcement. */
export interface BossLine {
  id: number;
  text: string;
  /** The boss's name key, which a line may use as `{boss}`. */
  name: string;
  map: string;
}

interface BossUi {
  bars: BossBarState[];
  lines: BossLine[];
  setBar(bar: Omit<BossBarState, 'at'> & { shown: boolean }): void;
  say(line: Omit<BossLine, 'id'>): void;
  expire(id: number): void;
  clear(): void;
}

let nextLine = 1;

/** How many lines stay on screen at once. */
const LINES = 3;

/**
 * The boss HP bar, shouts and field boss announcements (B8.4): the server sends them, the
 * HUD draws them. A bar closes with `shown: false`.
 */
export const useBoss = create<BossUi>((set, get) => ({
  bars: [],
  lines: [],
  setBar({ shown, ...bar }) {
    const rest = get().bars.filter((b) => b.entity !== bar.entity);
    set({ bars: shown ? [...rest, { ...bar, at: performance.now() }] : rest });
  },
  say(line) {
    set({ lines: [...get().lines, { ...line, id: nextLine++ }].slice(-LINES) });
  },
  expire(id) {
    set({ lines: get().lines.filter((l) => l.id !== id) });
  },
  clear() {
    set({ bars: [], lines: [] });
  },
}));

/** Listens for the boss messages on a connection; returns what stops it. */
export function attachBoss(client: GameClient): () => void {
  const ui = useBoss.getState();
  const stops = [
    client.on(bossBar, (m) => ui.setBar(m)),
    client.on(bossShout, (m) => ui.say({ text: m.text, name: m.name, map: '' })),
    client.on(announce, (m) => ui.say({ text: m.text, name: m.name, map: m.map })),
  ];
  return () => stops.forEach((stop) => stop());
}

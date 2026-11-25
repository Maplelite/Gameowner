import { create } from 'zustand';
import type { GameClient } from '@mmorpg/client-core';
import {
  chestMessage,
  fogMessage,
  RUN_STATES,
  statusMessage,
} from '@mmorpg/module-dungeons/client';

/** The dungeon run the player is in, as the server last told it (B7.2). */
export interface DungeonStatus {
  /** A string key. */
  name: string;
  state: (typeof RUN_STATES)[number];
  /** Milliseconds left on the clock; -1 for none. After a clear, until everyone leaves. */
  remainingMs: number;
  members: number;
  /** When the server told us, so the clock counts down between updates. */
  at: number;
}

/** What a reward chest held. */
export interface DungeonChest {
  name: string;
  gold: number;
  exp: number;
  items: { item: number; quantity: number }[];
}

interface DungeonUi {
  status: DungeonStatus | null;
  chest: DungeonChest | null;
  setStatus(s: Omit<DungeonStatus, 'at' | 'state'> & { state: number }): void;
  setChest(chest: DungeonChest | null): void;
  clear(): void;
}

export const useDungeon = create<DungeonUi>((set) => ({
  status: null,
  chest: null,
  setStatus(s) {
    // An empty name says the player is not in a run (any more).
    set({
      status: s.name
        ? { ...s, state: RUN_STATES[s.state] ?? 'running', at: performance.now() }
        : null,
      ...(s.name ? {} : { chest: null }),
    });
  },
  setChest(chest) {
    set({ chest });
  },
  clear() {
    set({ status: null, chest: null });
  },
}));

/** Listens for the dungeon messages; `onFog` applies a fog change to the map. */
export function attachDungeon(
  client: GameClient,
  onFog: (fog: { color: string; density: number; ground: number } | null) => void,
): () => void {
  const ui = useDungeon.getState();
  const stops = [
    client.on(statusMessage, (m) => {
      ui.setStatus(m);
      // Out of the run, the map's own fog is back.
      if (!m.name) onFog(null);
    }),
    client.on(chestMessage, (m) => ui.setChest(m)),
    client.on(fogMessage, (m) =>
      onFog(m.color ? { color: m.color, density: m.density, ground: m.ground } : null),
    ),
  ];
  return () => stops.forEach((stop) => stop());
}

import { create } from 'zustand';

/** One first-time hint as the server sent it: `text` is a string key. */
export interface Hint {
  id: number;
  text: string;
}

interface HintsUi {
  /** Hints waiting to be read, the first one showing. */
  queue: Hint[];
  /** The server sent hints: they wait behind those already there (each id once). */
  add(hints: readonly Hint[]): void;
  /** The player read the one showing (its button), or it timed out. */
  next(): void;
  clear(): void;
}

/**
 * First-time hints (B9.0, the hints module): the server sends each once per character, and
 * the HUD shows them one at a time until the player dismisses them.
 */
export const useHints = create<HintsUi>((set, get) => ({
  queue: [],
  add(hints) {
    const have = new Set(get().queue.map((h) => h.id));
    const fresh = hints.filter((h) => !have.has(h.id));
    if (fresh.length > 0) set({ queue: [...get().queue, ...fresh] });
  },
  next() {
    set({ queue: get().queue.slice(1) });
  },
  clear() {
    set({ queue: [] });
  },
}));

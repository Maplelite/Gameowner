import { create } from 'zustand';
import { isTyping } from '../controls.js';
import { useUi } from '../store.js';

/** Where the player left each window, in interface pixels (kept on this device). */
type Spots = Record<string, { x: number; y: number }>;

/** The screen's orientation: windows keep a place for each (B5.9e). */
export type Orientation = 'landscape' | 'portrait';

const KEY = 'mmorpg.window-spots';

/** The orientation the screen has now. */
export function orientationNow(): Orientation {
  return typeof window === 'undefined' || window.innerWidth >= window.innerHeight
    ? 'landscape'
    : 'portrait';
}

function keyOf(orientation: Orientation): string {
  return `${KEY}.${orientation}`;
}

function load(orientation: Orientation): Spots {
  try {
    // Before B5.9e one set of places was kept for every shape of screen: it is the landscape's.
    const raw = JSON.parse(
      localStorage.getItem(keyOf(orientation)) ??
        (orientation === 'landscape' ? localStorage.getItem(KEY) : null) ??
        '{}',
    ) as Spots;
    const out: Spots = {};
    for (const [name, at] of Object.entries(raw)) {
      if (typeof at?.x === 'number' && typeof at.y === 'number') out[name] = at;
    }
    return out;
  } catch {
    return {};
  }
}

function save(orientation: Orientation, spots: Spots): void {
  try {
    localStorage.setItem(keyOf(orientation), JSON.stringify(spots));
  } catch {
    // Private mode or a full store: the spot lasts until the page closes.
  }
}

/**
 * Where the arranger put a window (B2.19c review, `ui/window-arrange.ts`), in interface
 * pixels: its left and top, and the most height it may grow to there. Never kept: it is
 * worked out again whenever a window opens or the screen changes.
 */
export interface Arranged {
  x: number;
  y: number;
  h: number;
}

interface Windows {
  /** The open windows, back to front. */
  order: string[];
  /** The screen's orientation now, and the places kept for it. */
  orientation: Orientation;
  spots: Spots;
  /** The places the arranger gave windows that would otherwise overlap (or cover the HUD). */
  arranged: Record<string, Arranged>;
  open(name: string): void;
  close(name: string): void;
  raise(name: string): void;
  place(name: string, at: { x: number; y: number }): void;
  arrange(name: string, at: Arranged | undefined): void;
  /** Puts every window back where it opens (both orientations). */
  reset(): void;
}

/** Without one window's arranged place. */
function without(arranged: Record<string, Arranged>, name: string): Record<string, Arranged> {
  if (!(name in arranged)) return arranged;
  const rest = { ...arranged };
  delete rest[name];
  return rest;
}

/** The windows' layers and places, shared by every in-game window. */
export const useWindows = create<Windows>((set, get) => {
  const orientation = orientationNow();
  return {
    order: [],
    orientation,
    spots: load(orientation),
    arranged: {},
    open: (name) => set((s) => ({ order: [...s.order.filter((n) => n !== name), name] })),
    close: (name) =>
      set((s) => ({
        order: s.order.filter((n) => n !== name),
        arranged: without(s.arranged, name),
      })),
    raise(name) {
      const { order } = get();
      if (order.at(-1) !== name && order.includes(name)) {
        set({ order: [...order.filter((n) => n !== name), name] });
      }
    },
    place(name, at) {
      const spots = { ...get().spots, [name]: at };
      // Where the player puts it wins over the arranger's place.
      set({ spots, arranged: without(get().arranged, name) });
      save(get().orientation, spots);
    },
    arrange(name, at) {
      const arranged = get().arranged;
      if (at === undefined) {
        if (name in arranged) set({ arranged: without(arranged, name) });
        return;
      }
      const was = arranged[name];
      if (was && was.x === at.x && was.y === at.y && was.h === at.h) return;
      set({ arranged: { ...arranged, [name]: at } });
    },
    reset() {
      try {
        localStorage.removeItem(KEY);
        localStorage.removeItem(keyOf('landscape'));
        localStorage.removeItem(keyOf('portrait'));
      } catch {
        // Nothing was kept.
      }
      set({ spots: {}, arranged: {} });
    },
  };
});

if (typeof window !== 'undefined') {
  // Turning the screen brings the places kept for the other orientation.
  const turned = () => {
    const orientation = orientationNow();
    if (orientation !== useWindows.getState().orientation) {
      useWindows.setState({ orientation, spots: load(orientation) });
    }
  };
  window.addEventListener('resize', turned);
  window.addEventListener('orientationchange', turned);
}

/** How each open window closes itself (Escape closes the one in front). */
export const closers = new Map<string, () => void>();

/** Each open window's frame on the page, for the arranger (B2.19c review). */
export const frames = new Map<string, HTMLElement>();

if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || e.repeat || isTyping(e.target)) return;
      // The settings window has its own Escape (it may be waiting for a key).
      if (useUi.getState().settingsOpen) return;
      const top = useWindows.getState().order.at(-1);
      const close = top ? closers.get(top) : undefined;
      if (!close) return;
      e.stopImmediatePropagation();
      close();
    },
    true,
  );
}

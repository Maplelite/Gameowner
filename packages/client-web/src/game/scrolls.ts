import { create } from 'zustand';
import type { EnhancementClient, EnhancementState } from '@mmorpg/module-enhancement/client';
import { keyBindings } from '../store.js';

/** A pick: the instance the player chose (by id, so it holds if the item moves). */
export type PickId = number | null;

interface ScrollUi {
  /** The connection's scroll client; undefined out of the world or without enhancement. */
  client: EnhancementClient | undefined;
  /** What the server last said: odds, result, refusal, gear levels and what is a scroll. */
  state: EnhancementState | undefined;
  open: boolean;
  /** The scroll (or a restoring or reset scroll), the gear and the helpers picked. */
  scroll: PickId;
  gear: PickId;
  helpers: number[];
  use(client: EnhancementClient | undefined): void;
  toggle(open?: boolean): void;
  pickScroll(id: PickId): void;
  pickGear(id: PickId): void;
  toggleHelper(id: number): void;
  clearPicks(): void;
}

let stop: (() => void) | undefined;
/** Whether the server said the window is open, last time: only a change of it moves the window. */
let serverOpen = false;

/**
 * The key that opens the scroll window from the menu (owner, pc-layout-and-keys: any key can
 * hold anything). Defined only once the `menuButton` setting is on, so a game that keeps the
 * button off does not list a key that does nothing.
 */
const defineKey = () => {
  if (keyBindings.has('scrolls')) return;
  keyBindings.define({
    id: 'scrolls',
    label: 'enhancement.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyN'],
  });
};

/** The scroll window's state (B6.5), apart from the other screens' stores. */
export const useScrolls = create<ScrollUi>((set, get) => ({
  client: undefined,
  state: undefined,
  open: false,
  scroll: null,
  gear: null,
  helpers: [],
  use(client) {
    if (get().client === client) return;
    stop?.();
    serverOpen = client?.current.open ?? false;
    stop = client?.onChange((state) => {
      if (state.menuButton) defineKey();
      // A scroll smith opens the window and walking away shuts it, picks forgotten. A window
      // the menu button opened stays until the player closes it, or the setting goes off.
      const moved = state.open !== serverOpen;
      serverOpen = state.open;
      const shut = get().open && !state.menuButton && !state.open;
      if (moved || shut) {
        set({ state, open: state.open, scroll: null, gear: null, helpers: [] });
      } else set({ state });
    });
    set({
      client,
      state: client?.current,
      open: false,
      scroll: null,
      gear: null,
      helpers: [],
    });
  },
  toggle(open) {
    const now = open ?? !get().open;
    if (now) {
      // Only the menu button's setting lets the player open it; otherwise a scroll smith does.
      if (get().state?.menuButton) set({ open: true });
      return;
    }
    set({ open: false, scroll: null, gear: null, helpers: [] });
    get().client?.forget();
  },
  pickScroll(scroll) {
    set({ scroll });
  },
  pickGear(gear) {
    set({ gear });
  },
  toggleHelper(id) {
    const helpers = get().helpers;
    set({ helpers: helpers.includes(id) ? helpers.filter((h) => h !== id) : [...helpers, id] });
  },
  clearPicks() {
    set({ scroll: null, gear: null, helpers: [] });
  },
}));

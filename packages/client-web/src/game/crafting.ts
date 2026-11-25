import { create } from 'zustand';
import type { CraftClient, CraftState, MapNode } from '@mmorpg/module-crafting/client';

/** The crafting window's tabs. */
export type CraftTab = 'recipes' | 'take-apart';

/** The gathering node the player stands within reach of, for the context button. */
export interface NearNode {
  id: number;
  name: string;
  distance: number;
  ready: boolean;
  /** The gathering profession and the level it asks. */
  profession: number;
  level: number;
}

interface CraftUi {
  /** The connection's crafting client; undefined out of the world or without crafting. */
  client: CraftClient | undefined;
  /** What the server last said the window holds. */
  state: CraftState | undefined;
  tab: CraftTab;
  /** The recipe chosen in the list. */
  recipe: number | null;
  /** The node in reach now, if any. */
  near: NearNode | null;
  use(client: CraftClient | undefined): void;
  setTab(tab: CraftTab): void;
  pick(recipe: number | null): void;
  /** Tells the store where the player stands: the nearest node in range becomes `near`. */
  track(x: number, y: number): void;
  /** Gathers the node in reach (the HUD's button; the context key does the same). */
  gather(): void;
}

let stop: (() => void) | undefined;

/** The crafting window's and gather button's state (B6.10), apart from the other screens'. */
export const useCrafting = create<CraftUi>((set, get) => ({
  client: undefined,
  state: undefined,
  tab: 'recipes',
  recipe: null,
  near: null,
  use(client) {
    if (get().client === client) return;
    stop?.();
    stop = client?.onChange((state) => {
      // A window that opens starts on its recipes.
      if (state.open && !get().state?.open) set({ tab: 'recipes', recipe: null });
      set({ state });
    });
    set({ client, state: client?.current, tab: 'recipes', recipe: null, near: null });
  },
  setTab(tab) {
    set({ tab });
  },
  pick(recipe) {
    set({ recipe });
  },
  track(x, y) {
    const { client, near } = get();
    const node: MapNode | undefined = client?.nodeNear(x, y);
    if (!node) {
      if (near) set({ near: null });
      return;
    }
    const distance = Math.hypot(node.x - x, node.y - y);
    if (
      near?.id === node.id &&
      near.ready === node.ready &&
      near.level === node.level &&
      Math.abs(near.distance - distance) < 1
    ) {
      return;
    }
    set({
      near: {
        id: node.id,
        name: node.name,
        distance,
        ready: node.ready,
        profession: node.profession,
        level: node.level,
      },
    });
  },
  gather() {
    const { client, near } = get();
    if (client && near) client.gather(near.id);
  },
}));

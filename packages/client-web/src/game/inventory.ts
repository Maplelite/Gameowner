import { create } from 'zustand';
import type { InventoryClient, InventoryState } from '@mmorpg/module-inventory/client';

/** Which inventory window is meant. */
export type InventoryWindow = 'bag' | 'equipment';

interface InventoryUi {
  /** The connection's inventory client; undefined out of the world or without inventory. */
  client: InventoryClient | undefined;
  /** What the server last said the bag holds. */
  state: InventoryState | undefined;
  /** Which windows are open (PC: they stay open beside play, owner pc-layout-and-keys). */
  open: Record<InventoryWindow, boolean>;
  /** A stack let go over the world, waiting for how many to drop. */
  dropping: { tab: string; slot: number; max: number } | undefined;
  askDrop(dropping: { tab: string; slot: number; max: number } | undefined): void;
  use(client: InventoryClient | undefined): void;
  toggle(which: InventoryWindow, open?: boolean): void;
}

let stop: (() => void) | undefined;

/** The bag and equipment windows' state (B6.2), apart from the other screens' stores. */
export const useInventory = create<InventoryUi>((set, get) => ({
  client: undefined,
  state: undefined,
  open: { bag: false, equipment: false },
  dropping: undefined,
  askDrop(dropping) {
    set({ dropping });
  },
  use(client) {
    if (get().client === client) return;
    stop?.();
    stop = client?.onChange((state) => set({ state }));
    // A drop prompt belongs to the old connection's bag: on the next character (or a rejoin)
    // its tab, slot and maximum would drop whatever that bag now holds there.
    set({ client, state: client?.current, dropping: undefined });
  },
  toggle(which, open) {
    const now = open ?? !get().open[which];
    set((s) => ({ open: { ...s.open, [which]: now } }));
  },
}));

import { create } from 'zustand';
import type { ShopClient, ShopState } from '@mmorpg/module-shops/client';

/** The shop window's tabs. */
export type ShopTab = 'buy' | 'sell' | 'buyback';

interface ShopUi {
  /** The connection's shop client; undefined out of the world or without shops. */
  client: ShopClient | undefined;
  /** What the server last said the open shop holds. */
  state: ShopState | undefined;
  tab: ShopTab;
  use(client: ShopClient | undefined): void;
  setTab(tab: ShopTab): void;
}

let stop: (() => void) | undefined;

/** The shop window's state (B6.7), apart from the other screens' stores. */
export const useShops = create<ShopUi>((set, get) => ({
  client: undefined,
  state: undefined,
  tab: 'buy',
  use(client) {
    if (get().client === client) return;
    stop?.();
    stop = client?.onChange((state) => {
      // A shop that opens starts on its buy tab.
      if (state.open && !get().state?.open) set({ tab: 'buy' });
      set({ state });
    });
    set({ client, state: client?.current, tab: 'buy' });
  },
  setTab(tab) {
    set({ tab });
  },
}));

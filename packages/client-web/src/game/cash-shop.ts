import { create } from 'zustand';
import { NO_CASH, type CashClient, type CashState } from '@mmorpg/module-cash-shop/client';
import { t } from './api.js';

interface CashUi {
  client: CashClient | undefined;
  state: CashState;
  open: boolean;
  /** An item about to be used that asks something first (B7.11a): its bag place and prompt. */
  asking: { tab: string; slot: number; item: number; prompt: string } | undefined;
  toggle(open?: boolean): void;
}

/** The cash shop's state (B7.11): the window, the wallet, the locker, prompts and prizes. */
export const useCash = create<CashUi>((set, get) => ({
  client: undefined,
  state: NO_CASH,
  open: false,
  asking: undefined,
  toggle(open) {
    const next = open ?? !get().open;
    if (next && !get().open) get().client?.open();
    set({ open: next });
  },
}));

/** The cash shop on screen (B7.11): its client, and its notices as HUD lines. */
export class CashShop {
  private readonly stops: (() => void)[] = [];

  constructor(private readonly notice: (text: string) => void) {}

  use(client: CashClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    useCash.setState({ client, state: client?.state ?? NO_CASH });
    if (!client) return;
    this.stops.push(
      client.onState((state) => useCash.setState({ state })),
      client.onNotice((n) =>
        this.notice(t(n.messageKey, { currency: client.state.currency, ...n.params })),
      ),
    );
  }

  reset(): void {
    this.use(undefined);
    useCash.setState({ open: false, asking: undefined });
  }
}

import { create } from 'zustand';
import {
  NO_TRADE,
  type HeldTradeInvite,
  type TradeClient,
  type TradeStateView,
} from '@mmorpg/module-trade/client';
import { t } from './api.js';
import { playerActions } from './player-menu.js';

interface TradeUi {
  client: TradeClient | undefined;
  state: TradeStateView;
  invites: HeldTradeInvite[];
}

/** The trade window's state (B7.6): open while the server says a trade is open. */
export const useTrade = create<TradeUi>(() => ({
  client: undefined,
  state: NO_TRADE,
  invites: [],
}));

/**
 * Trade on screen (B7.6): Trade in the player menu, the request prompt, the window while a trade
 * is open, and the notices as HUD lines. The server decides everything.
 */
export class Trade {
  private client: TradeClient | undefined;
  private readonly stops: (() => void)[] = [];

  constructor(private readonly notice: (text: string) => void) {
    playerActions.add({
      id: 'trade.request',
      label: 'trade.menu.trade',
      order: 30,
      applies: () => !!this.client && useTrade.getState().state.id === 0,
      run: (p) => this.client?.request(p.name),
    });
  }

  use(client: TradeClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    this.client = client;
    useTrade.setState({ client, state: client?.state ?? NO_TRADE, invites: client?.live() ?? [] });
    if (!client) return;
    this.stops.push(
      client.onState((state) => useTrade.setState({ state })),
      client.onInvites((invites) => useTrade.setState({ invites })),
      client.onNotice((n) => this.notice(t(n.messageKey, n.params))),
    );
  }

  reset(): void {
    this.use(undefined);
    useTrade.setState({ state: NO_TRADE, invites: [] });
  }
}

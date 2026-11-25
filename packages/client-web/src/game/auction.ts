import { create } from 'zustand';
import { NO_AUCTION, type AuctionClient, type AuctionState } from '@mmorpg/module-auction/client';
import { t } from './api.js';

interface AuctionUi {
  client: AuctionClient | undefined;
  state: AuctionState;
}

/** The auction house window's state (B7.10): open while the server says it is. */
export const useAuction = create<AuctionUi>(() => ({ client: undefined, state: NO_AUCTION }));

/** The auction house on screen (B7.10): the window and its notices as HUD lines. */
export class Auction {
  private readonly stops: (() => void)[] = [];

  constructor(private readonly notice: (text: string) => void) {}

  use(client: AuctionClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    useAuction.setState({ client, state: client?.state ?? NO_AUCTION });
    if (!client) return;
    this.stops.push(
      client.onState((state) => useAuction.setState({ state })),
      client.onNotice((n) => this.notice(t(n.messageKey, n.params))),
    );
  }

  reset(): void {
    this.use(undefined);
  }
}

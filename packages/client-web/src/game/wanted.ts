import { create } from 'zustand';
import { NO_BOARD, type BoardView, type WantedClient } from '@mmorpg/module-wanted/client';
import { t } from './api.js';

/** The wanted board's state (B8.2c): open while the server says so. */
export const useWanted = create<{ client: WantedClient | undefined; board: BoardView }>(() => ({
  client: undefined,
  board: NO_BOARD,
}));

export class Wanted {
  private readonly stops: (() => void)[] = [];
  constructor(private readonly notice: (text: string) => void) {}
  use(client: WantedClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    useWanted.setState({ client, board: client?.board ?? NO_BOARD });
    if (!client) return;
    this.stops.push(
      client.onBoard((board) => useWanted.setState({ board })),
      client.onNotice((n) => this.notice(t(n.messageKey, n.params))),
    );
  }
  reset(): void {
    this.use(undefined);
  }
}

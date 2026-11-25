import { create } from 'zustand';
import { EMPTY_PVP, type PvpClient, type PvpStateView } from '@mmorpg/module-pvp/client';
import { t } from './api.js';

interface PvpUi {
  /** The connection's pvp client; undefined without the pvp module. */
  client: PvpClient | undefined;
  state: PvpStateView;
  /** The PvP window (honor, rank, the kill log) is open. */
  open: boolean;
  toggle(open?: boolean): void;
}

/** The PvP window's state (B8.2, B8.1b), apart from the other screens' stores. */
export const usePvp = create<PvpUi>((set, get) => ({
  client: undefined,
  state: EMPTY_PVP,
  open: false,
  toggle: (open) => set({ open: open ?? !get().open }),
}));

/**
 * The player's PvP on screen: the window's state (`usePvp`) and the server's on-screen
 * notices (the warning on entering PvP land, control of contested land) as HUD lines.
 */
export class Pvp {
  private readonly stops: (() => void)[] = [];
  /** Notices shown (tests, debugging). */
  readonly counts = { notices: 0 };

  constructor(private readonly notice: (text: string) => void) {}

  /** The connection's pvp client (a rejoin brings a new one); undefined: no pvp. */
  use(client: PvpClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    usePvp.setState({ client, state: client?.state ?? EMPTY_PVP });
    if (!client) return;
    this.stops.push(
      client.onState((state) => usePvp.setState({ state })),
      client.onNotice((key, params) => {
        this.counts.notices++;
        this.notice(t(key, params));
      }),
    );
  }

  /** Play ended: the window empties. */
  reset(): void {
    this.use(undefined);
    usePvp.setState({ open: false, state: EMPTY_PVP });
  }
}

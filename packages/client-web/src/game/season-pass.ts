import { create } from 'zustand';
import {
  NO_PASS,
  type SeasonPassClient,
  type SeasonPassView,
} from '@mmorpg/module-season-pass/client';

/** The seasonal pass window (owner, 18 November): the server's state, and its client. */
export const useSeasonPass = create<{
  view: SeasonPassView;
  client: SeasonPassClient | undefined;
}>(() => ({ view: NO_PASS, client: undefined }));

export class SeasonPass {
  private stop: (() => void) | undefined;
  use(client: SeasonPassClient | undefined): void {
    this.stop?.();
    this.stop = undefined;
    useSeasonPass.setState({ view: client?.view ?? NO_PASS, client });
    if (client) this.stop = client.onState((view) => useSeasonPass.setState({ view }));
  }
  reset(): void {
    this.use(undefined);
  }
}

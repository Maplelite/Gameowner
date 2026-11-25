import { create } from 'zustand';
import { NO_TITLES, type TitlesClient, type TitlesView } from '@mmorpg/module-titles/client';

/** The player's titles (C5): each earned one and the one shown under the name. */
export const useTitles = create<{ view: TitlesView; client: TitlesClient | undefined }>(() => ({
  view: NO_TITLES,
  client: undefined,
}));

export class Titles {
  private stop: (() => void) | undefined;
  use(client: TitlesClient | undefined): void {
    this.stop?.();
    this.stop = undefined;
    useTitles.setState({ view: client?.view ?? NO_TITLES, client });
    if (client) this.stop = client.onState((view) => useTitles.setState({ view }));
  }
  reset(): void {
    this.use(undefined);
  }
}

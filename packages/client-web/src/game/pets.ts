import { create } from 'zustand';
import { NO_PETS, type PetsClient, type PetsView } from '@mmorpg/module-pets/client';

/** The pet window (B7.9): the server's list, and its client. */
export const usePets = create<{ view: PetsView; client: PetsClient | undefined }>(() => ({
  view: NO_PETS,
  client: undefined,
}));

export class Pets {
  private stop: (() => void) | undefined;
  use(client: PetsClient | undefined): void {
    this.stop?.();
    this.stop = undefined;
    usePets.setState({ view: client?.view ?? NO_PETS, client });
    if (client) this.stop = client.onState((view) => usePets.setState({ view }));
  }
  reset(): void {
    this.use(undefined);
  }
}

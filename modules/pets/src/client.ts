import type { CodecType, MessageDef } from '@mmorpg/sdk';
import {
  dismissMessage,
  listMessage,
  noticeMessage,
  openMessage,
  renameMessage,
  summonMessage,
  turnInMessage,
  upgradeMessage,
} from './messages.js';

/** The browser half of pets (B7.9). The server decides everything. */
export * from './messages.js';
export { PETS_STRINGS } from './strings.js';

export type PetsList = CodecType<typeof listMessage.codec>;
export interface PetsView extends PetsList {
  open: boolean;
  notice: { key: string; refused: boolean; params: Record<string, string> } | null;
}
export const NO_PETS: PetsView = {
  open: false,
  pets: [],
  upgradeCost: [],
  successPercent: 0,
  notice: null,
};

export interface PetsNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  register?(...defs: MessageDef<unknown>[]): unknown;
}

export class PetsClient {
  view: PetsView = NO_PETS;
  private readonly fns = new Set<(v: PetsView) => void>();

  constructor(private readonly net: PetsNet) {
    net.register?.(
      ...([
        openMessage,
        summonMessage,
        dismissMessage,
        renameMessage,
        upgradeMessage,
        turnInMessage,
      ] as MessageDef<unknown>[]),
    );
    net.on(listMessage, (m) => this.set({ ...m, open: true }));
    net.on(noticeMessage, (m) =>
      this.set({
        notice: {
          key: m.messageKey,
          refused: m.refused,
          params: Object.fromEntries(m.params.map((p) => [p.key, p.value])),
        },
      }),
    );
  }

  private set(part: Partial<PetsView>): void {
    this.view = { ...this.view, ...part };
    for (const fn of this.fns) fn(this.view);
  }

  onState(fn: (v: PetsView) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }

  open(): void {
    this.net.send(openMessage, undefined);
  }
  close(): void {
    this.set({ open: false, notice: null });
  }
  summon(pet: number): void {
    this.net.send(summonMessage, { pet });
  }
  dismiss(): void {
    this.net.send(dismissMessage, undefined);
  }
  rename(pet: number, name: string): void {
    this.net.send(renameMessage, { pet, name });
  }
  upgrade(pet: number, size: number, support = false, saver = false): void {
    this.net.send(upgradeMessage, { pet, size, support, saver });
  }
  turnIn(pet: number): void {
    this.net.send(turnInMessage, { pet });
  }
}

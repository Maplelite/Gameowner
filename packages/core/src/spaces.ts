import { randomUUID } from 'node:crypto';
import type { Space, SpaceManager } from '@mmorpg/sdk';
import { CoreWorld, type EntityIds } from './ecs.js';

class CoreSpace implements Space {
  readonly world: CoreWorld;
  readonly createdAt = Date.now();

  constructor(
    readonly id: string,
    readonly kind: string,
    readonly contentVersion: number,
    ids: EntityIds,
  ) {
    this.world = new CoreWorld(ids);
  }
}

export class CoreSpaces implements SpaceManager {
  private readonly spaces = new Map<string, CoreSpace>();
  /** Called when a space is created or destroyed so other services can track per-space state. */
  onCreate: ((space: Space) => void)[] = [];
  onDestroy: ((space: Space) => void)[] = [];

  constructor(
    private readonly ids: EntityIds,
    private readonly contentVersion: () => number,
  ) {}

  create(kind: string, options: { id?: string; contentVersion?: number } = {}): Space {
    const id = options.id ?? randomUUID();
    if (this.spaces.has(id)) throw new Error(`space ${id} already exists`);
    const version = options.contentVersion ?? this.contentVersion();
    const space = new CoreSpace(id, kind, version, this.ids);
    this.spaces.set(id, space);
    for (const cb of this.onCreate) cb(space);
    return space;
  }

  get(id: string): Space | undefined {
    return this.spaces.get(id);
  }

  list(kind?: string): Space[] {
    const all = [...this.spaces.values()];
    return kind === undefined ? all : all.filter((s) => s.kind === kind);
  }

  destroy(id: string): void {
    const space = this.spaces.get(id);
    if (!space) return;
    this.spaces.delete(id);
    for (const cb of this.onDestroy) cb(space);
  }
}

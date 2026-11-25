import type { ComponentType, EntityId, World } from '@mmorpg/sdk';

export class ComponentRegistry {
  private nextId = 1;
  private readonly byName = new Map<string, ComponentType<unknown>>();

  /** Returns the existing type on re-definition so hot reload keeps entity data. */
  define<T>(name: string): ComponentType<T> {
    const existing = this.byName.get(name);
    if (existing) return existing as ComponentType<T>;
    const type: ComponentType<T> = { id: this.nextId++, name };
    this.byName.set(name, type as ComponentType<unknown>);
    return type;
  }

  get(name: string): ComponentType<unknown> | undefined {
    return this.byName.get(name);
  }
}

/** Entity ids are unique per process, so an entity can move between spaces. */
export class EntityIds {
  private next = 1;
  allocate(): EntityId {
    return this.next++;
  }
}

/** Sparse component storage: one map per component type. */
export class CoreWorld implements World {
  private readonly entities = new Set<EntityId>();
  private readonly stores = new Map<number, Map<EntityId, unknown>>();

  constructor(private readonly ids: EntityIds) {}

  get size(): number {
    return this.entities.size;
  }

  create(): EntityId {
    const id = this.ids.allocate();
    this.entities.add(id);
    return id;
  }

  destroy(entity: EntityId): void {
    if (!this.entities.delete(entity)) return;
    for (const store of this.stores.values()) store.delete(entity);
  }

  exists(entity: EntityId): boolean {
    return this.entities.has(entity);
  }

  moveTo(entity: EntityId, target: World): void {
    if (!(target instanceof CoreWorld))
      throw new Error('can only move entities between core worlds');
    if (target === this) return;
    if (!this.entities.has(entity))
      throw new Error(`entity ${entity} does not exist in this space`);
    target.entities.add(entity);
    for (const [typeId, store] of this.stores) {
      if (!store.has(entity)) continue;
      let to = target.stores.get(typeId);
      if (!to) target.stores.set(typeId, (to = new Map()));
      to.set(entity, store.get(entity));
      store.delete(entity);
    }
    this.entities.delete(entity);
  }

  add<T>(entity: EntityId, type: ComponentType<T>, value: T): void {
    if (!this.entities.has(entity))
      throw new Error(`entity ${entity} does not exist in this space`);
    let store = this.stores.get(type.id);
    if (!store) {
      store = new Map();
      this.stores.set(type.id, store);
    }
    store.set(entity, value);
  }

  get<T>(entity: EntityId, type: ComponentType<T>): T | undefined {
    return this.stores.get(type.id)?.get(entity) as T | undefined;
  }

  has(entity: EntityId, type: ComponentType<unknown>): boolean {
    return this.stores.get(type.id)?.has(entity) ?? false;
  }

  remove(entity: EntityId, type: ComponentType<unknown>): void {
    this.stores.get(type.id)?.delete(entity);
  }

  query(...types: ComponentType<unknown>[]): EntityId[] {
    if (types.length === 0) return [...this.entities];
    const stores = types.map((t) => this.stores.get(t.id));
    if (stores.some((s) => !s)) return [];
    const sorted = (stores as Map<EntityId, unknown>[]).sort((a, b) => a.size - b.size);
    const [smallest, ...rest] = sorted;
    const out: EntityId[] = [];
    for (const e of smallest!.keys()) {
      if (rest.every((s) => s.has(e))) out.push(e);
    }
    return out;
  }
}

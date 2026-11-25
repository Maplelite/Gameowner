export type EntityId = number;

/** Components carry no behaviour. The core ships no component types (design 2.9.1). */
export interface ComponentType<T> {
  readonly id: number;
  /** Fully qualified as `<module>.<name>`. */
  readonly name: string;
  readonly __value?: T;
}

export interface World {
  create(): EntityId;
  destroy(entity: EntityId): void;
  exists(entity: EntityId): boolean;
  add<T>(entity: EntityId, type: ComponentType<T>, value: T): void;
  get<T>(entity: EntityId, type: ComponentType<T>): T | undefined;
  has(entity: EntityId, type: ComponentType<unknown>): boolean;
  remove(entity: EntityId, type: ComponentType<unknown>): void;
  /** Entities that have every listed component. */
  query(...types: ComponentType<unknown>[]): EntityId[];
  /**
   * Moves an entity with all its components into another space's world, keeping its id
   * (portals, map changes). Entity ids are unique per process, so nothing collides.
   */
  moveTo(entity: EntityId, target: World): void;
  readonly size: number;
}

export interface Ecs {
  defineComponent<T>(name: string): ComponentType<T>;
}

/**
 * A generic container that hosts entities and ticks them in isolation. Modules decide
 * what a space is: a map, an instance, a lobby (design 2.9.1).
 */
export interface Space {
  /** Globally unique uuid, never a process-local counter (design 2.26.1). */
  readonly id: string;
  readonly kind: string;
  readonly world: World;
  /** Content version this space was created on. It keeps it until it closes (design 2.7). */
  readonly contentVersion: number;
  readonly createdAt: number;
}

export interface SpaceManager {
  /**
   * A new space, on the active content version unless `contentVersion` says another: a test
   * play's copy of the world runs on the drafts, a version below zero (B4.8b).
   */
  create(kind: string, options?: { id?: string; contentVersion?: number }): Space;
  get(id: string): Space | undefined;
  list(kind?: string): Space[];
  destroy(id: string): void;
}

export type TickPhase = 'input' | 'simulate' | 'post-simulate' | 'replicate';
export const TICK_PHASES: readonly TickPhase[] = [
  'input',
  'simulate',
  'post-simulate',
  'replicate',
];

export interface TickInfo {
  tick: number;
  /** Fixed step in seconds. */
  dt: number;
  /** Server time in ms when the tick started. */
  time: number;
}

export interface SystemDef {
  name: string;
  phase: TickPhase;
  /** Lower runs first within a phase. Ties keep registration order. */
  order?: number;
  /** When set, the system runs once per space of these kinds. Otherwise once per tick. */
  spaceKinds?: string[] | 'all';
  /**
   * Non-critical work the system does (`fx`, `cosmetic`, `ai`). Under sustained overload
   * the scheduler skips these categories in the configured order (design 2.26.3). Systems
   * that handle input, simulation and replication leave it unset and are never skipped.
   */
  shed?: string;
  run(tick: TickInfo, space: Space | undefined): void;
}

export interface Scheduler {
  addSystem(system: SystemDef): () => void;
  readonly tickRate: number;
  readonly currentTick: number;
}

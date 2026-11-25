import type { ComponentType, EntityId } from './ecs.js';

export interface Point {
  x: number;
  y: number;
}

/**
 * Generic spatial hash and interest management (design 2.6, 2.9.1). The core knows
 * nothing about maps; a module tells it which component holds a position.
 */
export interface Interest {
  trackPositions<T>(component: ComponentType<T>, read: (value: T) => Point): void;
  /** Entities in the same space within the interest radius of the connection's view. */
  visibleTo(connectionId: string): EntityId[];
  /** Entities within `radius` pixels of a point. */
  near(spaceId: string, point: Point, radius: number): EntityId[];
}

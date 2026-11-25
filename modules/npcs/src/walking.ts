import { moveCircle, type EntityId } from '@mmorpg/sdk';
import type { MapInstance } from '@mmorpg/module-core-world';
import type { NpcsService } from './service.js';

/** 0 up, 1 left, 2 down, 3 right (movement's facing) for a direction. */
export function facingToward(dx: number, dy: number): number {
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 3 : 1) : dy > 0 ? 2 : 0;
}

export interface Point {
  x: number;
  y: number;
}

/** What one step of a walk did. */
export interface Stepped {
  /** It is already as near as it was asked to get. */
  arrived: boolean;
  /** The pixels it really moved. */
  moved: number;
  /** The pixels it meant to move. */
  wanted: number;
}

/** Angles tried, in radians off the straight way, when a wall stops the step. */
const AROUND = [Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2];

/**
 * One step of a fighting or escorting NPC towards a point, with movement's collision (walls,
 * object shapes, the map's edge and, with p2d, cliffs). The straight way first; when a wall
 * stops most of it, the way 45 or 90 degrees to either side that gets it on the furthest. It
 * stops `stopShort` pixels before the point. Facing follows the way it goes.
 */
export function walkToward(
  svc: NpcsService,
  inst: MapInstance,
  entity: EntityId,
  radius: number,
  goal: Point,
  speed: number,
  dt: number,
  stopShort = 0,
): Stepped {
  const at = svc.world().position(entity);
  if (!at) return { arrived: true, moved: 0, wanted: 0 };
  const dx = goal.x - at.x;
  const dy = goal.y - at.y;
  const dist = Math.hypot(dx, dy);
  const wanted = Math.min(speed * dt, dist - stopShort);
  if (wanted <= 0.01) return { arrived: true, moved: 0, wanted: 0 };
  const movement = svc.movement();
  const cliffs = movement.cliffs();
  const obstacles = movement.obstaclesOf(inst.space.id);
  const straight = Math.atan2(dy, dx);
  /** How good a step along an angle is: the way it gets towards the goal, and a little for any way at all. */
  const score = (angle: number) => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const r = moveCircle(inst.grid, at, c * wanted, s * wanted, { radius, cliffs, obstacles });
    const mx = r.x - at.x;
    const my = r.y - at.y;
    return mx * Math.cos(straight) + my * Math.sin(straight) + 0.25 * Math.hypot(mx, my);
  };
  let best = straight;
  let bestScore = score(straight);
  if (bestScore < wanted * 0.9) {
    for (const off of AROUND) {
      const s = score(straight + off);
      if (s > bestScore + 0.01) {
        best = straight + off;
        bestScore = s;
      }
    }
  }
  const to = movement.tryMove(entity, Math.cos(best) * wanted, Math.sin(best) * wanted);
  movement.setFacing(entity, facingToward(Math.cos(best), Math.sin(best)));
  return { arrived: false, moved: Math.hypot(to.x - at.x, to.y - at.y), wanted };
}

/** The distance between two points. */
export const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

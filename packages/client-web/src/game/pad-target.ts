/**
 * The controller's cursor (B5.9g), apart from the page: which of the things drawn the right
 * stick moves the target to.
 */

/** Something drawn that the cursor can move the target to. */
export interface CursorSpot {
  x: number;
  y: number;
}

/** How far from the starting point the cursor looks (map pixels), and how wide (cosine). */
export const CURSOR_RANGE = 420;
const CURSOR_CONE = Math.cos((65 * Math.PI) / 180);

/**
 * The right stick as a target cursor: of `entities` (monsters, NPCs, players), the nearest
 * one in the stick's direction from `from` (the target now, else the player), within the
 * range and a cone of 65 degrees either side. 0 when there is none, and the target stays.
 */
export function entityInDirection(
  from: CursorSpot,
  dir: { x: number; y: number },
  entities: ReadonlyMap<number, CursorSpot>,
  skip: ReadonlySet<number>,
): number {
  const dl = Math.hypot(dir.x, dir.y);
  if (dl === 0) return 0;
  let best = 0;
  let bestScore = Infinity;
  for (const [entity, at] of entities) {
    if (skip.has(entity)) continue;
    const dx = at.x - from.x;
    const dy = at.y - from.y;
    const d = Math.hypot(dx, dy);
    if (d === 0 || d > CURSOR_RANGE) continue;
    const cos = (dx * dir.x + dy * dir.y) / (d * dl);
    if (cos < CURSOR_CONE) continue;
    // Nearer wins, and straighter ahead wins between two at the same distance.
    const score = d * (2 - cos);
    if (score < bestScore) {
      best = entity;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Hit shapes (design 9.5): circle, rectangle oriented to facing, cone or arc, line, ring,
 * a box around the origin (design 2.18), and a union of several. Coordinates are map pixels, y down; `facing` is an angle in
 * radians (0 right, PI/2 down). A target is a circle: it is hit when it overlaps the shape.
 */
export type HitShape =
  | { kind: 'circle'; radius: number }
  /** A cone centred on facing; `angle` is the full opening in degrees. */
  | { kind: 'arc'; radius: number; angle: number }
  /** From the origin forward, `length` long and `width` wide. A line is a thin rectangle. */
  | { kind: 'rectangle'; length: number; width: number }
  | { kind: 'line'; length: number; width: number }
  | { kind: 'ring'; inner: number; outer: number }
  /**
   * A rectangle around the origin, turned with the facing (design 2.18): `left` to `right`
   * along the facing (negative is behind), `top` to `bottom` across it (negative is to the
   * facing's left, up when facing right).
   */
  | { kind: 'box'; left: number; top: number; right: number; bottom: number }
  | { kind: 'union'; shapes: HitShape[] };

export interface Point {
  x: number;
  y: number;
}

/** Facing as the movement module sends it (0 up, 1 left, 2 down, 3 right) to an angle. */
export function facingAngle(facing: number): number {
  return [-Math.PI / 2, Math.PI, Math.PI / 2, 0][facing & 3]!;
}

/** The angle from one point to another, or `fallback` when they are the same point. */
export function angleFrom(from: Point, to: Point, fallback: number): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return dx === 0 && dy === 0 ? fallback : Math.atan2(dy, dx);
}

/** Whether a target circle at `target` with radius `r` overlaps the shape. */
export function overlaps(
  shape: HitShape,
  origin: Point,
  facing: number,
  target: Point,
  r = 0,
): boolean {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dist = Math.hypot(dx, dy);
  switch (shape.kind) {
    case 'circle':
      return dist <= shape.radius + r;
    case 'ring':
      return dist + r >= shape.inner && dist - r <= shape.outer;
    case 'arc': {
      if (dist > shape.radius + r) return false;
      if (dist <= r) return true;
      let diff = Math.abs(Math.atan2(dy, dx) - facing) % (2 * Math.PI);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      // The target's own size widens the cone a little at close range.
      return diff <= (shape.angle * Math.PI) / 360 + Math.asin(Math.min(1, r / dist));
    }
    case 'rectangle':
    case 'line': {
      const forward = dx * Math.cos(facing) + dy * Math.sin(facing);
      const side = -dx * Math.sin(facing) + dy * Math.cos(facing);
      return forward >= -r && forward <= shape.length + r && Math.abs(side) <= shape.width / 2 + r;
    }
    case 'box': {
      const forward = dx * Math.cos(facing) + dy * Math.sin(facing);
      const side = -dx * Math.sin(facing) + dy * Math.cos(facing);
      return (
        forward >= shape.left - r &&
        forward <= shape.right + r &&
        side >= shape.top - r &&
        side <= shape.bottom + r
      );
    }
    case 'union':
      return shape.shapes.some((s) => overlaps(s, origin, facing, target, r));
  }
}

/** The farthest any part of the shape reaches from its origin, to find candidates. */
export function reach(shape: HitShape): number {
  switch (shape.kind) {
    case 'circle':
    case 'arc':
      return shape.radius;
    case 'ring':
      return shape.outer;
    case 'rectangle':
    case 'line':
      return Math.hypot(shape.length, shape.width / 2);
    case 'box':
      return Math.hypot(
        Math.max(Math.abs(shape.left), Math.abs(shape.right)),
        Math.max(Math.abs(shape.top), Math.abs(shape.bottom)),
      );
    case 'union':
      return Math.max(0, ...shape.shapes.map(reach));
  }
}

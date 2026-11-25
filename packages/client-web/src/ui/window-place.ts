/**
 * Where a window may open (B2.19c review): the free place nearest the one it opens at, so no
 * two windows overlap and, where there is room, no window covers the HUD. Pure geometry on
 * screen boxes, so it is tested without a page.
 */

/** A box on the screen, in screen pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How far two boxes go into each other: the smaller of the two overlaps, 0 when apart. */
export function depth(a: Rect, b: Rect): number {
  const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return x > 0 && y > 0 ? Math.min(x, y) : 0;
}

/** Whether two boxes go into each other by more than `slack` pixels. */
export function overlaps(a: Rect, b: Rect, slack = 0): boolean {
  return depth(a, b) > slack;
}

/** A place found: the window's box, and the most it may grow to below its top. */
export interface Place extends Rect {
  /** The free height below its top in its column: its largest height there. */
  room: number;
}

/**
 * The free place for a window of the size of `want` nearest to `want` (where it opens):
 * inside `area`, clear of every box in `taken` by `gap`, its top at its own, the area's or
 * just below a box in the way, its left at its own, at either edge or just beside a box in
 * the way. It must have at least `least` (or its own height, if smaller) of free height
 * below its top; it is given its own height or the free height, whichever is less. Null when
 * no place is free.
 */
export function freePlace(
  want: Rect,
  area: Rect,
  taken: readonly Rect[],
  least: number,
  gap: number,
): Place | null {
  const right = area.x + area.w;
  const bottom = area.y + area.h;
  if (want.w > area.w) return null;
  const need = Math.min(want.h, least, area.h);
  const xs = new Set<number>([want.x, area.x, right - want.w]);
  const ys = new Set<number>([want.y, area.y]);
  for (const t of taken) {
    xs.add(t.x + t.w + gap);
    xs.add(t.x - gap - want.w);
    ys.add(t.y + t.h + gap);
  }
  const candidates: { x: number; y: number; cost: number }[] = [];
  for (const x of xs) {
    if (x < area.x - 0.5 || x + want.w > right + 0.5) continue;
    for (const y of ys) {
      if (y < area.y - 0.5 || y + need > bottom + 0.5) continue;
      // Up or down costs more than sideways: a window keeps to its row where it can.
      candidates.push({ x, y, cost: Math.abs(x - want.x) + 2 * Math.abs(y - want.y) });
    }
  }
  candidates.sort((a, b) => a.cost - b.cost || a.y - b.y || a.x - b.x);
  for (const { x, y } of candidates) {
    // The free height below the top, in the window's column.
    let room = bottom - y;
    let clear = true;
    for (const t of taken) {
      if (t.x >= x + want.w + gap || t.x + t.w + gap <= x) continue;
      if (t.y + t.h + gap <= y) continue;
      if (t.y - gap <= y) {
        clear = false;
        break;
      }
      room = Math.min(room, t.y - gap - y);
    }
    if (!clear || room < need) continue;
    return { x, y, w: want.w, h: Math.min(want.h, room), room };
  }
  return null;
}

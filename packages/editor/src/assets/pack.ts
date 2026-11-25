/** A packed image's place in the atlas. */
export interface Placed {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Shelf packing for an object atlas (design 21: atlas packing): images sorted by height,
 * placed left to right in rows no wider than `maxWidth`, with `pad` pixels between them so
 * filtering never bleeds a neighbour in. Returns the places, in input order, and the size.
 */
export function packShelves(
  sizes: readonly { w: number; h: number }[],
  maxWidth = 2048,
  pad = 2,
): { placed: Placed[]; width: number; height: number } {
  const order = sizes.map((s, index) => ({ ...s, index })).sort((a, b) => b.h - a.h || b.w - a.w);
  const placed: Placed[] = [];
  let x = 0;
  let y = 0;
  let shelf = 0;
  let width = 0;
  for (const s of order) {
    if (s.w > maxWidth)
      throw new Error(`an image ${s.w} pixels wide does not fit an atlas ${maxWidth} wide`);
    if (x > 0 && x + s.w > maxWidth) {
      y += shelf + pad;
      x = 0;
      shelf = 0;
    }
    placed.push({ index: s.index, x, y, w: s.w, h: s.h });
    x += s.w + pad;
    shelf = Math.max(shelf, s.h);
    width = Math.max(width, x - pad);
  }
  placed.sort((a, b) => a.index - b.index);
  return { placed, width: Math.max(1, width), height: Math.max(1, y + shelf) };
}

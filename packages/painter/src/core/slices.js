// Slices: named rectangles of a sprite, as Aseprite has them. A slice can say which part
// stretches when the picture is resized (its 9-slice centre) and where its pivot is. Its
// bounds can change from a frame on: each key holds the bounds from its frame until the
// next key.
//
// sprite.slices = [{ id, name, color, keys: [{ frame, x, y, w, h, center, pivot }] }]
//   center: { x, y, w, h } inside the slice, or null; pivot: { x, y } from the slice's
//   top left, or null.
import { rgba } from './color.js';

let nextSliceId = 1;
const COLORS = [rgba(0, 0, 255), rgba(230, 60, 60), rgba(40, 170, 80), rgba(220, 150, 20), rgba(150, 70, 210), rgba(20, 160, 190)];

export function makeSlice(name, bounds, props = {}) {
  const { x, y, w, h } = bounds;
  return {
    id: nextSliceId++,
    name,
    color: props.color ?? rgba(0, 0, 255),
    keys: [{ frame: 0, x, y, w, h, center: props.center || null, pivot: props.pivot || null }],
  };
}

// A colour for the next slice, so neighbours differ.
export const sliceColor = (n) => COLORS[n % COLORS.length];

// The name the next new slice gets: "Slice 1", "Slice 2", … skipping names in use.
export function nextSliceName(slices) {
  const used = new Set(slices.map((s) => s.name));
  let n = slices.length + 1;
  while (used.has(`Slice ${n}`)) n++;
  return `Slice ${n}`;
}

// The key in effect at a frame: the last one that starts at or before it (or the first).
export function sliceKey(slice, frame = 0) {
  let k = slice.keys[0];
  for (const key of slice.keys) if (key.frame <= frame && key.frame >= k.frame) k = key;
  return k;
}

// The key to edit for a frame: the one in effect, so a change shows from where it starts.
export const editKey = sliceKey;

// The topmost slice whose bounds hold sprite point (x, y) at a frame.
export function sliceAt(slices, frame, x, y) {
  for (let i = slices.length - 1; i >= 0; i--) {
    const k = sliceKey(slices[i], frame);
    if (x >= k.x && y >= k.y && x < k.x + k.w && y < k.y + k.h) return slices[i];
  }
  return null;
}

// Keep a key whole and inside sensible limits: at least 1 × 1, its centre inside it.
export function normalizeKey(k) {
  k.x = Math.round(k.x); k.y = Math.round(k.y);
  k.w = Math.max(1, Math.round(k.w)); k.h = Math.max(1, Math.round(k.h));
  if (k.center) {
    const c = k.center;
    c.x = Math.max(0, Math.min(k.w - 1, Math.round(c.x)));
    c.y = Math.max(0, Math.min(k.h - 1, Math.round(c.y)));
    c.w = Math.max(1, Math.min(k.w - c.x, Math.round(c.w)));
    c.h = Math.max(1, Math.min(k.h - c.y, Math.round(c.h)));
  }
  if (k.pivot) { k.pivot.x = Math.round(k.pivot.x); k.pivot.y = Math.round(k.pivot.y); }
  return k;
}

// Change every key's bounds with fn({ x, y, w, h }) -> { x, y, w, h }, for the sprite-wide
// edits (resize, crop, canvas size, rotate, flip). The centre and pivot follow: they are
// mapped as rectangles and points inside the slice.
export function transformSlices(sprite, fn) {
  for (const s of sprite.slices || []) {
    for (const k of s.keys) {
      const nb = fn({ x: k.x, y: k.y, w: k.w, h: k.h });
      if (k.center) {
        const c = fn({ x: k.x + k.center.x, y: k.y + k.center.y, w: k.center.w, h: k.center.h });
        k.center = { x: c.x - nb.x, y: c.y - nb.y, w: c.w, h: c.h };
      }
      if (k.pivot) {
        // A point (between pixels), mapped as an empty rectangle so turns and flips are exact.
        const p = fn({ x: k.x + k.pivot.x, y: k.y + k.pivot.y, w: 0, h: 0 });
        k.pivot = { x: p.x - nb.x, y: p.y - nb.y };
      }
      Object.assign(k, nb);
      normalizeKey(k);
    }
  }
}

// Rectangle mappings for transformSlices.
export const shiftRect = (dx, dy) => (r) => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h });
export const scaleRect = (kx, ky) => (r) => {
  const x0 = Math.round(r.x * kx), y0 = Math.round(r.y * ky);
  return { x: x0, y: y0, w: Math.max(1, Math.round((r.x + r.w) * kx) - x0), h: Math.max(1, Math.round((r.y + r.h) * ky) - y0) };
};
export const flipRect = (W, H, horizontal) => (r) => (horizontal ? { x: W - r.x - r.w, y: r.y, w: r.w, h: r.h } : { x: r.x, y: H - r.y - r.h, w: r.w, h: r.h });
// Turn by 90, 180 or 270 degrees clockwise in a W × H sprite (as rotateImage does).
export function rotateRect(W, H, deg) {
  const d = ((deg % 360) + 360) % 360;
  return (r) => {
    if (d === 90) return { x: H - r.y - r.h, y: r.x, w: r.h, h: r.w };
    if (d === 180) return { x: W - r.x - r.w, y: H - r.y - r.h, w: r.w, h: r.h };
    if (d === 270) return { x: r.y, y: W - r.x - r.w, w: r.h, h: r.w };
    return { ...r };
  };
}

// Deep copy (for undo and clone).
export const copySlices = (slices) => (slices || []).map((s) => ({
  ...s,
  keys: s.keys.map((k) => ({ ...k, center: k.center ? { ...k.center } : null, pivot: k.pivot ? { ...k.pivot } : null })),
}));

// The slices of a sprite as Aseprite's sprite sheet JSON writes them (meta.slices).
export function slicesJson(slices, hex) {
  return (slices || []).map((s) => ({
    name: s.name,
    color: hex(s.color) + 'ff',
    keys: s.keys.map((k) => ({
      frame: k.frame,
      bounds: { x: k.x, y: k.y, w: k.w, h: k.h },
      ...(k.center ? { center: { ...k.center } } : {}),
      ...(k.pivot ? { pivot: { ...k.pivot } } : {}),
    })),
  }));
}

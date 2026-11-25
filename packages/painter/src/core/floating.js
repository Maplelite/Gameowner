// Floating pixels: pasted, lifted or typed pixels that can be moved, scaled and rotated
// before they are dropped onto the layer. The source pixels are kept, so repeated
// scaling or rotating never loses detail; `image`, `mask`, `x`, `y` are what it looks
// like now.
import { PixelImage } from './image.js';
import { scaleImage } from './transform.js';

export function makeFloating(image, mask, x, y) {
  const f = {
    src: { image: image.clone(), mask: mask.slice() },
    cx: x + image.width / 2,
    cy: y + image.height / 2,
    w: image.width,
    h: image.height,
    angle: 0,
  };
  return deriveFloating(f);
}

const maskImage = (mask, w, h) => new PixelImage(w, h, Uint32Array.from(mask));

// Recompute image, mask and position from the source and the transform.
export function deriveFloating(f) {
  const { src } = f;
  const w = Math.max(1, Math.round(f.w)), h = Math.max(1, Math.round(f.h));
  let img = src.image, mask = src.mask;
  if (w !== src.image.width || h !== src.image.height) {
    img = scaleImage(src.image, w, h);
    mask = Uint8Array.from(scaleImage(maskImage(src.mask, src.image.width, src.image.height), w, h).data);
  }
  const a = (((f.angle % 360) + 360) % 360);
  if (a === 0) {
    f.image = img === src.image ? img.clone() : img;
    f.mask = mask === src.mask ? mask.slice() : mask;
    f.x = Math.round(f.cx - w / 2);
    f.y = Math.round(f.cy - h / 2);
    return f;
  }
  // Rotate about the centre into the bounding box. RotSprite (the default, as in
  // Aseprite) samples an 8× Scale2x enlargement, which keeps pixel-art lines whole;
  // 'nearest' samples the pixels themselves.
  const rad = (a * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const W = Math.max(1, Math.ceil(Math.abs(w * cos) + Math.abs(h * sin) - 1e-9));
  const H = Math.max(1, Math.ceil(Math.abs(w * sin) + Math.abs(h * cos) - 1e-9));
  const out = new PixelImage(W, H);
  const om = new Uint8Array(W * H);
  const exact = a % 90 === 0;
  const smooth = !exact && (f.algo || 'rotsprite') === 'rotsprite';
  let up = null, k8 = 1;
  if (smooth) {
    const key = `${w}x${h}`;
    if (f._up?.key !== key || f._up.src !== src) {
      const masked = new PixelImage(w, h, img.data.map((c, i) => (mask[i] ? c : 0)));
      f._up = { key, src, img: scale2x(scale2x(scale2x(masked))) };
    }
    up = f._up.img;
    k8 = 8;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = x + 0.5 - W / 2, dy = y + 0.5 - H / 2;
    const uf = dx * cos + dy * sin + w / 2, vf = -dx * sin + dy * cos + h / 2;
    if (smooth) {
      const u = Math.floor(uf * k8 + 1e-9), v = Math.floor(vf * k8 + 1e-9);
      if (u < 0 || v < 0 || u >= up.width || v >= up.height) continue;
      const c = up.data[v * up.width + u];
      if (!(c >>> 24)) continue;
      out.data[y * W + x] = c;
      om[y * W + x] = 1;
      continue;
    }
    const u = Math.floor(uf + 1e-9), v = Math.floor(vf + 1e-9);
    if (u < 0 || v < 0 || u >= w || v >= h) continue;
    const k = v * w + u;
    if (!mask[k]) continue;
    out.data[y * W + x] = img.data[k];
    om[y * W + x] = 1;
  }
  f.image = out;
  f.mask = om;
  f.x = Math.round(f.cx - W / 2);
  f.y = Math.round(f.cy - H / 2);
  return f;
}

// Scale2x (EPX): doubles an image, rounding diagonal steps instead of making blocks.
export function scale2x(img) {
  const { width: w, height: h } = img;
  const out = new PixelImage(w * 2, h * 2);
  const at = (x, y) => img.data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const P = img.data[y * w + x];
    const A = at(x, y - 1), B = at(x + 1, y), C = at(x - 1, y), D = at(x, y + 1);
    const o = (2 * y) * (w * 2) + 2 * x;
    out.data[o] = C === A && C !== D && A !== B ? A : P;
    out.data[o + 1] = A === B && A !== C && B !== D ? B : P;
    out.data[o + w * 2] = D === C && D !== B && C !== A ? C : P;
    out.data[o + w * 2 + 1] = B === D && B !== A && D !== C ? D : P;
  }
  return out;
}

// The corners of the (rotated) transform box, in sprite coordinates.
export function floatingCorners(f) {
  const rad = (f.angle * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const lx = (sx * f.w) / 2, ly = (sy * f.h) / 2;
    return [f.cx + lx * cos - ly * sin, f.cy + lx * sin + ly * cos];
  });
}

// A point in the box's own (unrotated, centred) coordinates.
export function toLocal(f, x, y) {
  const rad = (-f.angle * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = x - f.cx, dy = y - f.cy;
  return [dx * cos - dy * sin, dx * sin + dy * cos];
}

export function fromLocal(f, lx, ly) {
  const rad = (f.angle * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  return [f.cx + lx * cos - ly * sin, f.cy + lx * sin + ly * cos];
}

/**
 * Drag handle (hx, hy) of the box (each -1, 0 or 1) from the box `start` to the
 * point (x, y): the opposite side stays put. `keepAspect` scales both sides together.
 */
export function scaleByHandle(start, hx, hy, x, y, keepAspect = false) {
  const f = { ...start };
  const [lx, ly] = toLocal(start, x, y);
  const ax = (-hx * start.w) / 2, ay = (-hy * start.h) / 2; // the fixed side
  let w = hx ? Math.max(1, Math.round(hx * (lx - ax))) : start.w;
  let h = hy ? Math.max(1, Math.round(hy * (ly - ay))) : start.h;
  if (keepAspect) {
    const k = hx && hy ? Math.max(w / start.w, h / start.h) : hx ? w / start.w : h / start.h;
    w = Math.max(1, Math.round(start.w * k));
    h = Math.max(1, Math.round(start.h * k));
  }
  const clx = hx ? ax + (hx * w) / 2 : 0, cly = hy ? ay + (hy * h) / 2 : 0;
  const [cx, cy] = fromLocal(start, clx, cly);
  return Object.assign(f, { w, h, cx, cy });
}

export function rotateBy(start, x0, y0, x, y, snap = false) {
  const a0 = Math.atan2(y0 - start.cy, x0 - start.cx), a1 = Math.atan2(y - start.cy, x - start.cx);
  let angle = start.angle + ((a1 - a0) * 180) / Math.PI;
  if (snap) angle = Math.round(angle / 15) * 15;
  angle = ((angle % 360) + 360) % 360;
  return { ...start, angle: Math.round(angle * 10) / 10 };
}

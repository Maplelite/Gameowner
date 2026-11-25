// Drawing primitives: shapes as point lists, fills, and a Painter that applies
// brush, ink, selection mask, symmetry and pixel-perfect strokes to an image.
import { alpha, colorsMatch, red, green, blue, rgba } from './color.js';
import { blendPixel } from './blend.js';

// ---- Shapes -----------------------------------------------------------------

export function linePoints(x0, y0, x1, y1) {
  const pts = [];
  x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
  const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    pts.push([x0, y0]);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return pts;
}

const norm = (x0, y0, x1, y1) => [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];

export function rectPoints(x0, y0, x1, y1, filled = false) {
  [x0, y0, x1, y1] = norm(x0, y0, x1, y1);
  const pts = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (filled || y === y0 || y === y1 || x === x0 || x === x1) pts.push([x, y]);
    }
  }
  return pts;
}

// Ellipse inscribed in a pixel rectangle (Alois Zingl's algorithm, as Aseprite uses).
export function ellipsePoints(x0, y0, x1, y1, filled = false) {
  [x0, y0, x1, y1] = norm(x0, y0, x1, y1);
  const set = new Set();
  const out = [];
  const add = (x, y) => { const k = y * 65536 + x; if (!set.has(k)) { set.add(k); out.push([x, y]); } };
  const rows = new Map();
  const mark = (x, y) => {
    add(x, y);
    const r = rows.get(y);
    if (!r) rows.set(y, [x, x]);
    else { if (x < r[0]) r[0] = x; if (x > r[1]) r[1] = x; }
  };
  let a = x1 - x0, b = y1 - y0, b1 = b & 1;
  let dx = 4 * (1 - a) * b * b, dy = 4 * (b1 + 1) * a * a;
  let err = dx + dy + b1 * a * a, e2;
  y0 += (b + 1) >> 1; y1 = y0 - b1;
  a *= 8 * a; b1 = 8 * b * b;
  do {
    mark(x1, y0); mark(x0, y0); mark(x0, y1); mark(x1, y1);
    e2 = 2 * err;
    if (e2 <= dy) { y0++; y1--; err += dy += a; }
    if (e2 >= dx || 2 * err > dy) { x0++; x1--; err += dx += b1; }
  } while (x0 <= x1);
  while (y0 - y1 <= b) {
    mark(x0 - 1, y0); mark(x1 + 1, y0++); mark(x0 - 1, y1); mark(x1 + 1, y1--);
  }
  if (filled) {
    for (const [y, [xa, xb]] of rows) for (let x = xa; x <= xb; x++) add(x, y);
  }
  return out;
}

// Fill a closed polygon (even-odd, pixel centres). Used by contour fill and lasso.
export function polygonPoints(poly) {
  if (poly.length < 3) return poly.map(([x, y]) => [x, y]);
  let ymin = Infinity, ymax = -Infinity;
  for (const [, y] of poly) { ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); }
  const pts = [];
  for (let y = Math.floor(ymin); y <= Math.ceil(ymax); y++) {
    const cy = y + 0.5;
    const xs = [];
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
      const Ay = ay + 0.5, By = by + 0.5;
      if ((Ay <= cy && By > cy) || (By <= cy && Ay > cy)) {
        xs.push(ax + 0.5 + ((cy - Ay) / (By - Ay)) * (bx - ax));
      }
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let x = Math.ceil(xs[i] - 0.5); x < xs[i + 1] - 0.5; x++) pts.push([x, y]);
    }
  }
  // Include the outline itself so thin shapes are not lost.
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    for (const p of linePoints(ax, ay, bx, by)) pts.push(p);
  }
  return dedupe(pts);
}

export function dedupe(pts) {
  const seen = new Set();
  return pts.filter(([x, y]) => { const k = y * 65536 + x; if (seen.has(k)) return false; seen.add(k); return true; });
}

// Random points in a circle; `rng` returns [0,1).
export function sprayPoints(cx, cy, radius, count, rng = Math.random) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    const ang = rng() * Math.PI * 2, r = Math.sqrt(rng()) * radius;
    pts.push([Math.round(cx + Math.cos(ang) * r), Math.round(cy + Math.sin(ang) * r)]);
  }
  return pts;
}

// Pixel-perfect: drop the corner pixel of every L-shaped step.
export function pixelPerfect(pts) {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    out.push(p);
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3);
      const lshape = (a[0] === b[0] || a[1] === b[1]) && (b[0] === c[0] || b[1] === c[1]) &&
        a[0] !== c[0] && a[1] !== c[1] && Math.abs(a[0] - c[0]) === 1 && Math.abs(a[1] - c[1]) === 1;
      if (!lshape) break;
      out.splice(out.length - 2, 1);
    }
  }
  return out;
}

// ---- Fills ------------------------------------------------------------------

// Returns a Uint8Array mask of the pixels a bucket fill at (x,y) would cover.
export function fillRegion(image, x, y, { tolerance = 0, contiguous = true, diagonal = false, mask = null } = {}) {
  const { width: w, height: h } = image;
  const region = new Uint8Array(w * h);
  if (!image.inBounds(x, y)) return region;
  const target = image.get(x, y);
  const ok = (i) => (!mask || mask[i]) && colorsMatch(image.data[i], target, tolerance);
  if (!contiguous) {
    for (let i = 0; i < w * h; i++) if (ok(i)) region[i] = 1;
    return region;
  }
  if (!ok(y * w + x)) return region;
  const stack = [y * w + x];
  region[y * w + x] = 1;
  while (stack.length) {
    const i = stack.pop();
    const px = i % w, py = (i - px) / w;
    const visit = (nx, ny) => {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
      const j = ny * w + nx;
      if (!region[j] && ok(j)) { region[j] = 1; stack.push(j); }
    };
    visit(px + 1, py); visit(px - 1, py); visit(px, py + 1); visit(px, py - 1);
    if (diagonal) { visit(px + 1, py + 1); visit(px - 1, py - 1); visit(px + 1, py - 1); visit(px - 1, py + 1); }
  }
  return region;
}

export function maskToPoints(region, w) {
  const pts = [];
  for (let i = 0; i < region.length; i++) if (region[i]) pts.push([i % w, (i / w) | 0]);
  return pts;
}

// 4x4 Bayer matrix, values 0..15.
export const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
export const BAYER2 = [0, 2, 3, 1];
export const BAYER8 = (() => {
  const m = new Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    let v = 0, xc = x ^ y, yc = y, bit = 0;
    for (let k = 2; k >= 0; k--) {
      v |= ((yc >> k) & 1) << bit++;
      v |= ((xc >> k) & 1) << bit++;
    }
    m[y * 8 + x] = v;
  }
  return m;
})();

// For each point, pick colour A or B using an ordered dither along the line
// from (x0,y0) (all A) to (x1,y1) (all B).
export function ditherGradient(points, x0, y0, x1, y1, colorA, colorB, matrixSize = 4) {
  const m = matrixSize === 2 ? BAYER2 : matrixSize === 8 ? BAYER8 : BAYER4;
  const n = matrixSize * matrixSize;
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy || 1;
  return points.map(([x, y]) => {
    let t = ((x - x0) * dx + (y - y0) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const thr = (m[(((y % matrixSize) + matrixSize) % matrixSize) * matrixSize + (((x % matrixSize) + matrixSize) % matrixSize)] + 0.5) / n;
    return [x, y, t > thr ? colorB : colorA];
  });
}

// ---- Brushes ----------------------------------------------------------------

// Returns [[dx, dy, colour|null], ...] offsets relative to the cursor.
export function brushOffsets(brush) {
  if (!brush || brush.type === 'custom') {
    if (brush?.image) {
      const { image } = brush;
      const ox = brush.originX ?? (image.width >> 1), oy = brush.originY ?? (image.height >> 1);
      const out = [];
      for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
        const c = image.get(x, y);
        if (alpha(c)) out.push([x - ox, y - oy, c]);
      }
      return out;
    }
    return [[0, 0, null]];
  }
  const size = Math.max(1, brush.size | 0);
  const off = -((size - 1) >> 1);
  const out = [];
  if (brush.type === 'round' && size > 2) {
    const r = size / 2;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const fx = x + 0.5 - r, fy = y + 0.5 - r;
      if (fx * fx + fy * fy <= r * r) out.push([x + off, y + off, null]);
    }
  } else {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) out.push([x + off, y + off, null]);
  }
  return out;
}

// ---- Inks -------------------------------------------------------------------

export const INKS = ['simple', 'alpha-compositing', 'lock-alpha', 'shading'];

export function applyInk(ink, dst, color, opts = {}) {
  switch (ink) {
    case 'erase':
      return 0;
    case 'alpha-compositing':
      return blendPixel(dst, color, 'normal', 255);
    case 'lock-alpha': {
      const a = alpha(dst);
      if (!a) return dst;
      const mixed = blendPixel(dst & 0x00ffffff | 0xff000000, color, 'normal', 255);
      return ((mixed & 0x00ffffff) | (a << 24)) >>> 0;
    }
    case 'shading': {
      const ramp = opts.shadeRamp || [];
      if (!alpha(dst) || ramp.length < 2) return dst;
      const i = ramp.findIndex((c) => colorsMatch(c, dst, 0));
      if (i < 0) return dst;
      const j = Math.max(0, Math.min(ramp.length - 1, i + (opts.shadeBackward ? -1 : 1)));
      return ramp[j];
    }
    case 'simple':
    default: {
      const a = alpha(color);
      if (a === 255 || a === 0) return color;
      return blendPixel(dst, color, 'normal', 255);
    }
  }
}

// ---- Painter ----------------------------------------------------------------

export class Painter {
  /**
   * @param {import('./image.js').PixelImage} target
   * opts: { color, ink, brush, mask, symmetry: {horizontal, vertical, x, y}, shadeRamp, shadeBackward, pixelPerfect }
   */
  constructor(target, opts = {}) {
    this.target = target;
    this.base = target.clone();
    this.opts = { ink: 'simple', ...opts };
    this.painted = new Uint8Array(target.width * target.height);
    this.offsets = brushOffsets(this.opts.brush);
    this.trail = []; // for pixel-perfect
  }

  mirrors(x, y) {
    const out = [[x, y]];
    const s = this.opts.symmetry;
    if (!s) return out;
    const mx = (px) => Math.floor(2 * (s.x ?? this.target.width / 2)) - 1 - px;
    const my = (py) => Math.floor(2 * (s.y ?? this.target.height / 2)) - 1 - py;
    if (s.horizontal) out.push([mx(x), y]);
    if (s.vertical) out.push([x, my(y)]);
    if (s.horizontal && s.vertical) out.push([mx(x), my(y)]);
    return out;
  }

  plot(x, y, color = this.opts.color) {
    const t = this.target;
    if (this.opts.wrap) { // seamless tiles: what leaves one edge comes in at the other
      x = ((x % t.width) + t.width) % t.width;
      y = ((y % t.height) + t.height) % t.height;
    }
    if (!t.inBounds(x, y)) return;
    const i = y * t.width + x;
    if (this.opts.mask && !this.opts.mask[i]) return;
    if (this.painted[i]) return;
    this.painted[i] = 1;
    t.data[i] = applyInk(this.opts.ink, this.base.data[i], color, this.opts);
  }

  unplot(x, y) {
    const t = this.target;
    if (this.opts.wrap) {
      x = ((x % t.width) + t.width) % t.width;
      y = ((y % t.height) + t.height) % t.height;
    }
    if (!t.inBounds(x, y)) return;
    const i = y * t.width + x;
    this.painted[i] = 0;
    t.data[i] = this.base.data[i];
  }

  // Stamp the brush at (x,y), with symmetry.
  stamp(x, y) {
    for (const [sx, sy] of this.mirrors(x, y)) {
      for (const [dx, dy, c] of this.offsets) this.plot(sx + dx, sy + dy, c ?? this.opts.color);
    }
  }

  unstamp(x, y) {
    for (const [sx, sy] of this.mirrors(x, y)) for (const [dx, dy] of this.offsets) this.unplot(sx + dx, sy + dy);
  }

  // Freehand: add a point (connects to the previous with a line).
  strokeTo(x, y) {
    const last = this.trail[this.trail.length - 1];
    const seg = last ? linePoints(last[0], last[1], x, y).slice(1) : [[x, y]];
    for (const p of seg) {
      this.trail.push(p);
      if (this.opts.pixelPerfect && this.trail.length >= 3) {
        const [a, b, c] = this.trail.slice(-3);
        const lshape = (a[0] === b[0] || a[1] === b[1]) && (b[0] === c[0] || b[1] === c[1]) &&
          Math.abs(a[0] - c[0]) === 1 && Math.abs(a[1] - c[1]) === 1;
        if (lshape) {
          this.trail.splice(this.trail.length - 2, 1);
          this.unstamp(b[0], b[1]);
          // Re-stamp neighbours that the brush may have shared with the removed pixel.
          this.stamp(a[0], a[1]);
        }
      }
      this.stamp(p[0], p[1]);
    }
  }

  // Draw a list of points with the brush.
  stampAll(points) {
    for (const [x, y] of points) this.stamp(x, y);
  }

  // Fill a list of points directly (no brush), optionally each with its own colour.
  fillPoints(points) {
    for (const p of points) {
      for (const [mx, my] of this.mirrors(p[0], p[1])) this.plot(mx, my, p[2] ?? this.opts.color);
    }
  }

  // Restart from the base image (used to preview shapes while dragging).
  reset() {
    this.target.data.set(this.base.data);
    this.painted.fill(0);
    this.trail = [];
  }
}

// Helper: average colour of points, used by the eyedropper "sample average".
export function averageColor(colors) {
  if (!colors.length) return 0;
  let r = 0, g = 0, b = 0, a = 0;
  for (const c of colors) { r += red(c); g += green(c); b += blue(c); a += alpha(c); }
  const n = colors.length;
  return rgba(Math.round(r / n), Math.round(g / n), Math.round(b / n), Math.round(a / n));
}

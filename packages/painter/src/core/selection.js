// A selection is a per-pixel mask over the sprite's canvas.
import { rectPoints, ellipsePoints, polygonPoints, fillRegion } from './draw.js';

export class Selection {
  constructor(width, height, mask = null) {
    this.width = width;
    this.height = height;
    this.mask = mask || new Uint8Array(width * height);
  }

  static all(w, h) {
    const s = new Selection(w, h);
    s.mask.fill(1);
    return s;
  }

  clone() {
    return new Selection(this.width, this.height, this.mask.slice());
  }

  isEmpty() {
    for (let i = 0; i < this.mask.length; i++) if (this.mask[i]) return false;
    return true;
  }

  has(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height && !!this.mask[y * this.width + x];
  }

  bounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
      if (this.mask[y * this.width + x]) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  invert() {
    for (let i = 0; i < this.mask.length; i++) this.mask[i] = this.mask[i] ? 0 : 1;
  }

  // Combine a shape mask into this selection. mode: replace | add | subtract | intersect
  combine(shape, mode = 'replace') {
    const m = this.mask;
    for (let i = 0; i < m.length; i++) {
      const s = shape[i];
      if (mode === 'replace') m[i] = s ? 1 : 0;
      else if (mode === 'add') m[i] = m[i] || s ? 1 : 0;
      else if (mode === 'subtract') m[i] = m[i] && !s ? 1 : 0;
      else if (mode === 'intersect') m[i] = m[i] && s ? 1 : 0;
    }
    return this;
  }

  // Translate the mask by (dx, dy).
  offset(dx, dy) {
    const out = new Uint8Array(this.mask.length);
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
      const nx = x + dx, ny = y + dy;
      if (this.mask[y * this.width + x] && nx >= 0 && ny >= 0 && nx < this.width && ny < this.height) out[ny * this.width + nx] = 1;
    }
    this.mask = out;
    return this;
  }

  // Edges for drawing marching ants: list of [x0,y0,x1,y1] unit segments in pixel-corner space.
  edges() {
    const segs = [];
    const { width: w, height: h } = this;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!this.mask[y * w + x]) continue;
      if (!this.has(x, y - 1)) segs.push([x, y, x + 1, y]);
      if (!this.has(x, y + 1)) segs.push([x, y + 1, x + 1, y + 1]);
      if (!this.has(x - 1, y)) segs.push([x, y, x, y + 1]);
      if (!this.has(x + 1, y)) segs.push([x + 1, y, x + 1, y + 1]);
    }
    return segs;
  }
}

function pointsToMask(points, w, h) {
  const m = new Uint8Array(w * h);
  for (const [x, y] of points) if (x >= 0 && y >= 0 && x < w && y < h) m[y * w + x] = 1;
  return m;
}

export const shapeRect = (w, h, x0, y0, x1, y1) => pointsToMask(rectPoints(x0, y0, x1, y1, true), w, h);
export const shapeEllipse = (w, h, x0, y0, x1, y1) => pointsToMask(ellipsePoints(x0, y0, x1, y1, true), w, h);
export const shapeLasso = (w, h, poly) => pointsToMask(polygonPoints(poly), w, h);
export const shapeWand = (image, x, y, opts) => fillRegion(image, x, y, opts);

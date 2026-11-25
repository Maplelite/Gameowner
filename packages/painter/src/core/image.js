// A pixel image stored as packed RGBA (see color.js).
export class PixelImage {
  constructor(width, height, data) {
    this.width = width | 0;
    this.height = height | 0;
    this.data = data || new Uint32Array(this.width * this.height);
    if (this.data.length !== this.width * this.height) throw new Error('Image data size mismatch');
  }

  static fromRGBA(width, height, bytes) {
    const copy = new Uint8Array(width * height * 4);
    copy.set(bytes.subarray ? bytes.subarray(0, copy.length) : bytes);
    return new PixelImage(width, height, new Uint32Array(copy.buffer));
  }

  toRGBA() {
    return new Uint8ClampedArray(this.data.buffer.slice(this.data.byteOffset, this.data.byteOffset + this.data.byteLength));
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  get(x, y) {
    if (!this.inBounds(x, y)) return 0;
    return this.data[y * this.width + x];
  }

  set(x, y, c) {
    if (!this.inBounds(x, y)) return;
    this.data[y * this.width + x] = c >>> 0;
  }

  clone() {
    return new PixelImage(this.width, this.height, this.data.slice());
  }

  clear(c = 0) {
    this.data.fill(c >>> 0);
  }

  isEmpty() {
    for (let i = 0; i < this.data.length; i++) if (this.data[i] >>> 24) return false;
    return true;
  }

  equals(other) {
    if (!other || other.width !== this.width || other.height !== this.height) return false;
    for (let i = 0; i < this.data.length; i++) if (this.data[i] !== other.data[i]) return false;
    return true;
  }

  // Copy a region out (pixels outside the image become transparent).
  crop(x, y, w, h) {
    const out = new PixelImage(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out.data[j * w + i] = this.get(x + i, y + j);
    return out;
  }

  // Paste another image (replacing pixels, transparent pixels skipped if `skipTransparent`).
  paste(src, dx, dy, skipTransparent = false, mask = null) {
    for (let j = 0; j < src.height; j++) {
      const y = dy + j;
      if (y < 0 || y >= this.height) continue;
      for (let i = 0; i < src.width; i++) {
        const x = dx + i;
        if (x < 0 || x >= this.width) continue;
        if (mask && !mask[j * src.width + i]) continue;
        const c = src.data[j * src.width + i];
        if (skipTransparent && !(c >>> 24)) continue;
        this.data[y * this.width + x] = c;
      }
    }
  }

  // Bounding box of non-transparent pixels, or null if empty.
  bounds() {
    let x0 = this.width, y0 = this.height, x1 = -1, y1 = -1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.data[y * this.width + x] >>> 24) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
}

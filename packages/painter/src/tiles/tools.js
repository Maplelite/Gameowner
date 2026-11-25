// Tile and palette tools: wrap-around offset, snapping colours to a palette, hue-shifted
// colour ramps, and slicing a sheet into tiles.
import { PixelImage } from '../core/image.js';
import { rgba, red, green, blue, alpha, rgbToHsv, hsvToRgb } from '../core/color.js';
import { BAYER4 } from '../core/draw.js';

// Shift an image by (dx, dy), wrapping what leaves one edge round to the other.
// Shifting by half a tile shows the seams in the middle, where they are easy to fix.
export function offsetImage(img, dx, dy, mask = null) {
  const { width: w, height: h } = img;
  const out = img.clone();
  const mod = (v, n) => ((v % n) + n) % n;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (mask && !mask[i]) continue;
    out.data[i] = img.data[mod(y - dy, h) * w + mod(x - dx, w)];
  }
  return out;
}

// Weighted RGB distance (redmean), good enough for picking the nearest palette colour.
function dist(r1, g1, b1, r2, g2, b2) {
  const rm = (r1 + r2) / 2, dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
}

export function nearestColor(c, palette) {
  let best = palette[0], bd = Infinity;
  const R = red(c), G = green(c), B = blue(c);
  for (const p of palette) {
    if (alpha(p) === 0) continue;
    const d = dist(R, G, B, red(p), green(p), blue(p));
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/**
 * Map every pixel to the nearest palette colour. `dither: 'ordered'` mixes the two
 * nearest colours with a 4×4 Bayer pattern, for smooth areas.
 */
export function snapToPalette(img, palette, { dither = 'none', mask = null, strength = 1 } = {}) {
  const pal = palette.filter((p) => alpha(p) > 0);
  if (!pal.length) return img.clone();
  const out = img.clone();
  const cache = new Map();
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const i = y * img.width + x;
    if (mask && !mask[i]) continue;
    const c = img.data[i];
    const a = alpha(c);
    if (!a) continue;
    if (dither !== 'ordered') {
      const k = c & 0xffffff;
      let n = cache.get(k);
      if (n === undefined) { n = nearestColor(c, pal); cache.set(k, n); }
      out.data[i] = ((n & 0xffffff) | (a << 24)) >>> 0;
      continue;
    }
    // Ordered dither: mix the two nearest palette colours in proportion, using a 4×4
    // Bayer pattern to decide which one each pixel gets.
    const k = c & 0xffffff;
    let pair = cache.get(k);
    if (pair === undefined) {
      const R = red(c), G = green(c), B = blue(c);
      const c1 = nearestColor(c, pal);
      const rest = pal.filter((p) => p !== c1);
      const c2 = rest.length ? nearestColor(c, rest) : c1;
      // Where c sits on the line from c1 to c2 (0 = c1, 1 = c2).
      const dx = red(c2) - red(c1), dy = green(c2) - green(c1), dz = blue(c2) - blue(c1);
      const len = dx * dx + dy * dy + dz * dz;
      const t = len ? Math.max(0, Math.min(1, ((R - red(c1)) * dx + (G - green(c1)) * dy + (B - blue(c1)) * dz) / len)) : 0;
      pair = [c1, c2, t * strength];
      cache.set(k, pair);
    }
    const thr = (BAYER4[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
    const n = pair[2] > thr ? pair[1] : pair[0];
    out.data[i] = ((n & 0xffffff) | (a << 24)) >>> 0;
  }
  return out;
}

/**
 * A colour ramp around a base colour, from dark to light. Following common pixel-art
 * practice, shadows shift hue one way (towards blue/purple by default) and highlights the
 * other (towards yellow), so no ramp is a single hue.
 * opts: steps (2–16), hueShift (degrees across the ramp), contrast (0–1), saturationShift (-1–1)
 */
export function makeRamp(base, { steps = 5, hueShift = 40, contrast = 0.7, saturationShift = 0.15 } = {}) {
  const { h, s, v } = rgbToHsv(red(base), green(base), blue(base));
  const n = Math.max(2, Math.min(16, steps | 0));
  const out = [];
  // Hue moves toward 240° (blue) in the shadows and toward 60° (yellow) in the lights,
  // whichever way round the circle is shorter.
  const towards = (from, to, amount) => {
    let d = to - from;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return from + Math.sign(d) * Math.min(Math.abs(d), amount);
  };
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : (i / (n - 1)) * 2 - 1; // -1 darkest .. 1 lightest
    const hh = t < 0 ? towards(h, 240, (-t * hueShift) / 2) : towards(h, 60, (t * hueShift) / 2);
    const vv = Math.max(0.04, Math.min(1, v + t * contrast * (t < 0 ? v : 1 - v) * 1.1));
    const ss = Math.max(0, Math.min(1, s + (t < 0 ? -t : -t) * saturationShift * (t < 0 ? 1 : 1.5)));
    const c = hsvToRgb(hh, ss, vv);
    out.push(rgba(c.r, c.g, c.b));
  }
  return out;
}

/**
 * Cut a sheet into tiles of tw×th. `margin` is the border round the sheet, `spacing`
 * the gap between tiles. Empty tiles are left out when skipEmpty is set.
 * Returns [{ image, col, row }].
 */
export function sliceSheet(img, tw, th, { margin = 0, spacing = 0, skipEmpty = false } = {}) {
  const out = [];
  for (let row = 0, y = margin; y + th <= img.height - margin + 0.0001; row++, y += th + spacing) {
    for (let col = 0, x = margin; x + tw <= img.width - margin + 0.0001; col++, x += tw + spacing) {
      const t = img.crop(x, y, tw, th);
      if (skipEmpty && t.isEmpty()) continue;
      out.push({ image: t, col, row });
    }
  }
  return out;
}

// Images that are pixel-for-pixel the same are kept once (for building a tileset).
export function uniqueImages(images) {
  const seen = new Map();
  const out = [];
  for (const im of images) {
    let hsh = 2166136261;
    for (const c of im.data) { hsh ^= c; hsh = Math.imul(hsh, 16777619); }
    const list = seen.get(hsh) || [];
    if (list.some((o) => o.equals(im))) continue;
    list.push(im);
    seen.set(hsh, list);
    out.push(im);
  }
  return out;
}

// The tile forge's RGBA buffers as images.
export const bufToImage = (buf) => PixelImage.fromRGBA(buf.w, buf.h, buf.d);

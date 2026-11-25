// Image edits: resize, rotate, flip, outline, colour replace/adjust, invert.
// Functions take a PixelImage and an optional selection mask, and return a new image
// (or modify in place when noted).
import { PixelImage } from './image.js';
import { rgba, red, green, blue, alpha, rgbToHsl, hslToRgb, colorsMatch } from './color.js';
import { transformSlices, shiftRect, scaleRect, rotateRect, flipRect } from './slices.js';
import { untileAll, moveTilemaps } from './tilemap.js';

// Nearest-neighbour scale.
export function scaleImage(img, w, h) {
  const out = new PixelImage(w, h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y * img.height) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x * img.width) / w));
      out.data[y * w + x] = img.data[sy * img.width + sx];
    }
  }
  return out;
}

export function flipImage(img, horizontal = true) {
  const out = new PixelImage(img.width, img.height);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const sx = horizontal ? img.width - 1 - x : x;
    const sy = horizontal ? y : img.height - 1 - y;
    out.data[y * img.width + x] = img.data[sy * img.width + sx];
  }
  return out;
}

// Rotate by 90, 180 or 270 degrees clockwise.
export function rotateImage(img, deg) {
  deg = ((deg % 360) + 360) % 360;
  if (deg === 0) return img.clone();
  const swap = deg === 90 || deg === 270;
  const w = swap ? img.height : img.width, h = swap ? img.width : img.height;
  const out = new PixelImage(w, h);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    let nx, ny;
    if (deg === 90) { nx = img.height - 1 - y; ny = x; }
    else if (deg === 180) { nx = img.width - 1 - x; ny = img.height - 1 - y; }
    else { nx = y; ny = img.width - 1 - x; }
    out.data[ny * w + nx] = img.data[y * img.width + x];
  }
  return out;
}

// Add an outline of `color` around opaque pixels. `shape` 'circle' (4 neighbours) or 'square' (8).
export function outlineImage(img, color, { shape = 'circle', place = 'outside', mask = null } = {}) {
  const out = img.clone();
  const { width: w, height: h } = img;
  const opaque = (x, y) => x >= 0 && y >= 0 && x < w && y < h && alpha(img.data[y * w + x]) > 0;
  const n4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const n8 = n4.concat([[1, 1], [-1, -1], [1, -1], [-1, 1]]);
  const nb = shape === 'square' ? n8 : n4;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (mask && !mask[i]) continue;
    if (place === 'outside') {
      if (!opaque(x, y) && nb.some(([dx, dy]) => opaque(x + dx, y + dy))) out.data[i] = color;
    } else if (opaque(x, y) && nb.some(([dx, dy]) => !opaque(x + dx, y + dy))) {
      out.data[i] = color;
    }
  }
  return out;
}

// Per-pixel map over a selection mask.
export function mapPixels(img, fn, mask = null) {
  const out = img.clone();
  for (let i = 0; i < out.data.length; i++) {
    if (mask && !mask[i]) continue;
    out.data[i] = fn(out.data[i]) >>> 0;
  }
  return out;
}

export function replaceColor(img, from, to, tolerance = 0, mask = null) {
  return mapPixels(img, (c) => (colorsMatch(c, from, tolerance) ? to : c), mask);
}

export function invertImage(img, mask = null) {
  return mapPixels(img, (c) => (alpha(c) ? rgba(255 - red(c), 255 - green(c), 255 - blue(c), alpha(c)) : c), mask);
}

// hue in degrees (-180..180), saturation/lightness in -100..100, alpha in -100..100.
export function adjustHsl(img, { hue = 0, saturation = 0, lightness = 0, alphaShift = 0 } = {}, mask = null) {
  return mapPixels(img, (c) => {
    const a = alpha(c);
    if (!a) return c;
    const hsl = rgbToHsl(red(c), green(c), blue(c));
    const h = hsl.h + hue;
    const adj = (v, d) => (d >= 0 ? v + (1 - v) * (d / 100) : v * (1 + d / 100));
    const s = Math.max(0, Math.min(1, adj(hsl.s, saturation)));
    const l = Math.max(0, Math.min(1, adj(hsl.l, lightness)));
    const na = Math.max(0, Math.min(255, Math.round(adj(a / 255, alphaShift) * 255)));
    const { r, g, b } = hslToRgb(h, s, l);
    return rgba(r, g, b, na);
  }, mask);
}

// Brightness/contrast in -100..100.
export function brightnessContrast(img, brightness = 0, contrast = 0, mask = null) {
  const f = (259 * (contrast * 2.55 + 255)) / (255 * (259 - contrast * 2.55));
  const adj = (v) => Math.max(0, Math.min(255, Math.round(f * (v - 128) + 128 + brightness * 2.55)));
  return mapPixels(img, (c) => (alpha(c) ? rgba(adj(red(c)), adj(green(c)), adj(blue(c)), alpha(c)) : c), mask);
}

// Union bounds of non-transparent pixels over several images.
export function unionBounds(images) {
  let b = null;
  for (const img of images) {
    const r = img.bounds();
    if (!r) continue;
    if (!b) b = { ...r };
    else {
      const x1 = Math.max(b.x + b.w, r.x + r.w), y1 = Math.max(b.y + b.h, r.y + r.h);
      b.x = Math.min(b.x, r.x); b.y = Math.min(b.y, r.y);
      b.w = x1 - b.x; b.h = y1 - b.y;
    }
  }
  return b;
}

// Sprite-wide edits --------------------------------------------------------------

// Scaling, turning and flipping cannot keep tiles in their grid: tilemap layers become
// image layers first (these return how many did).
export function spriteResize(sprite, w, h) {
  const untiled = untileAll(sprite);
  sprite.forEachCel((cel) => { cel.image = scaleImage(cel.image, w, h); });
  transformSlices(sprite, scaleRect(w / sprite.width, h / sprite.height));
  sprite.width = w;
  sprite.height = h;
  return untiled;
}

export function spriteCrop(sprite, x, y, w, h) {
  sprite.forEachCel((cel) => { cel.image = cel.image.crop(x, y, w, h); });
  transformSlices(sprite, shiftRect(-x, -y));
  sprite.width = w;
  sprite.height = h;
  moveTilemaps(sprite, -x, -y);
}

export function spriteTrim(sprite) {
  const imgs = [];
  for (let f = 0; f < sprite.frames.length; f++) imgs.push(sprite.renderFrame(f));
  const b = unionBounds(imgs);
  if (!b) return false;
  spriteCrop(sprite, b.x, b.y, b.w, b.h);
  return true;
}

export function spriteRotate(sprite, deg) {
  const untiled = untileAll(sprite);
  sprite.forEachCel((cel) => { cel.image = rotateImage(cel.image, deg); });
  transformSlices(sprite, rotateRect(sprite.width, sprite.height, deg));
  if (deg % 180) [sprite.width, sprite.height] = [sprite.height, sprite.width];
  return untiled;
}

export function spriteFlip(sprite, horizontal) {
  const untiled = untileAll(sprite);
  sprite.forEachCel((cel) => { cel.image = flipImage(cel.image, horizontal); });
  transformSlices(sprite, flipRect(sprite.width, sprite.height, horizontal));
  return untiled;
}

// Flip/rotate only the masked pixels inside their bounding box (for selections on a cel).
export function transformRegion(img, mask, bounds, fn) {
  const region = img.crop(bounds.x, bounds.y, bounds.w, bounds.h);
  const regionMask = new Uint8Array(bounds.w * bounds.h);
  for (let y = 0; y < bounds.h; y++) for (let x = 0; x < bounds.w; x++) {
    regionMask[y * bounds.w + x] = mask[(bounds.y + y) * img.width + bounds.x + x] || 0;
    if (!regionMask[y * bounds.w + x]) region.data[y * bounds.w + x] = 0;
  }
  const out = img.clone();
  for (let y = 0; y < bounds.h; y++) for (let x = 0; x < bounds.w; x++) {
    if (regionMask[y * bounds.w + x]) out.set(bounds.x + x, bounds.y + y, 0);
  }
  const t = fn(region);
  const ox = bounds.x + ((bounds.w - t.width) >> 1), oy = bounds.y + ((bounds.h - t.height) >> 1);
  out.paste(t, ox, oy, true);
  return out;
}

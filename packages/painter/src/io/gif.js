// Animated GIF encoder (GIF89a, global palette, LZW, looping, transparency).
import { ByteWriter } from './bytes.js';
import { red, green, blue, alpha } from '../core/color.js';

// Median-cut quantisation of [r,g,b] colours to at most `max` entries.
export function quantize(colors, max) {
  let boxes = [colors];
  while (boxes.length < max) {
    let bi = -1, bestRange = -1, bestCh = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      for (let ch = 0; ch < 3; ch++) {
        let lo = 255, hi = 0;
        for (const c of box) { if (c[ch] < lo) lo = c[ch]; if (c[ch] > hi) hi = c[ch]; }
        if (hi - lo > bestRange) { bestRange = hi - lo; bi = i; bestCh = ch; }
      }
    });
    if (bi < 0 || bestRange <= 0) break;
    const box = boxes[bi].slice().sort((a, b) => a[bestCh] - b[bestCh]);
    const mid = box.length >> 1;
    boxes.splice(bi, 1, box.slice(0, mid), box.slice(mid));
  }
  return boxes.map((box) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (const c of box) { const wgt = c[3] || 1; r += c[0] * wgt; g += c[1] * wgt; b += c[2] * wgt; n += wgt; }
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  });
}

function lzwEncode(indices, minCodeSize) {
  const out = [];
  let cur = 0, bits = 0;
  const clear = 1 << minCodeSize, eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let dict = new Map();
  let next = eoi + 1;
  const emit = (code) => {
    cur |= code << bits;
    bits += codeSize;
    while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = prefix * 4096 + k;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map();
      next = eoi + 1;
      codeSize = minCodeSize + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}

/**
 * frames: [{ image: PixelImage, duration: ms }]
 * opts: { loop = 0 (forever), scale = 1 }
 */
export function encodeGIF(frames, { loop = 0 } = {}) {
  if (!frames.length) throw new Error('No frames');
  const { width, height } = frames[0].image;
  // Collect colours.
  const counts = new Map();
  let hasTransparent = false;
  for (const { image } of frames) {
    for (const c of image.data) {
      if (alpha(c) < 128) { hasTransparent = true; continue; }
      const k = c & 0xffffff;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  const maxColors = hasTransparent ? 255 : 256;
  let palette; // [[r,g,b]]
  const exact = counts.size <= maxColors;
  if (exact) palette = [...counts.keys()].map((k) => [k & 255, (k >> 8) & 255, (k >> 16) & 255]);
  else palette = quantize([...counts.entries()].map(([k, n]) => [k & 255, (k >> 8) & 255, (k >> 16) & 255, n]), maxColors);
  if (!palette.length) palette.push([0, 0, 0]);
  const transparentIndex = hasTransparent ? palette.length : -1;
  if (hasTransparent) palette.push([0, 0, 0]);
  let bitsPer = 1;
  while ((1 << bitsPer) < palette.length) bitsPer++;
  const tableSize = 1 << bitsPer;

  const lookup = new Map();
  if (exact) palette.forEach((p, i) => { if (i !== transparentIndex) lookup.set(p[0] | (p[1] << 8) | (p[2] << 16), i); });
  const nearest = (c) => {
    const k = c & 0xffffff;
    let v = lookup.get(k);
    if (v !== undefined) return v;
    let best = 0, bd = Infinity;
    const R = red(c), G = green(c), B = blue(c);
    for (let i = 0; i < palette.length; i++) {
      if (i === transparentIndex) continue;
      const p = palette[i];
      const d = (p[0] - R) ** 2 + (p[1] - G) ** 2 + (p[2] - B) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    lookup.set(k, best);
    return best;
  };

  const w = new ByteWriter(width * height * frames.length + 1024);
  w.bytes(new TextEncoder().encode('GIF89a'));
  w.u16(width).u16(height);
  w.u8(0x80 | ((bitsPer - 1) << 4) | (bitsPer - 1)); // global table, colour resolution, size
  w.u8(hasTransparent ? transparentIndex : 0); // background colour index
  w.u8(0);
  for (let i = 0; i < tableSize; i++) {
    const p = palette[i] || [0, 0, 0];
    w.u8(p[0]).u8(p[1]).u8(p[2]);
  }
  if (frames.length > 1) {
    w.u8(0x21).u8(0xff).u8(11).bytes(new TextEncoder().encode('NETSCAPE2.0')).u8(3).u8(1).u16(loop).u8(0);
  }
  const minCode = Math.max(2, bitsPer);
  for (const { image, duration } of frames) {
    // Graphic control extension
    const disposal = hasTransparent ? 2 : 1;
    w.u8(0x21).u8(0xf9).u8(4).u8((disposal << 2) | (hasTransparent ? 1 : 0));
    w.u16(Math.max(2, Math.round((duration || 100) / 10)));
    w.u8(hasTransparent ? transparentIndex : 0).u8(0);
    // Image descriptor
    w.u8(0x2c).u16(0).u16(0).u16(width).u16(height).u8(0);
    const idx = new Array(image.data.length);
    for (let i = 0; i < image.data.length; i++) {
      const c = image.data[i];
      idx[i] = alpha(c) < 128 ? transparentIndex : nearest(c);
    }
    w.u8(minCode);
    const data = lzwEncode(idx, minCode);
    for (let i = 0; i < data.length; i += 255) {
      const n = Math.min(255, data.length - i);
      w.u8(n).bytes(data.slice(i, i + n));
    }
    w.u8(0);
  }
  w.u8(0x3b);
  return w.result();
}

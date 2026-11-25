// PNG encoding/decoding (8-bit RGBA, non-interlaced) without the DOM, so it works
// in tests and workers.
import { ByteWriter, ByteReader, deflate, inflate, crc32 } from './bytes.js';
import { PixelImage } from '../core/image.js';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

function chunk(w, type, data) {
  const t = new TextEncoder().encode(type);
  const len = data.length;
  w.bytes([len >>> 24, (len >>> 16) & 255, (len >>> 8) & 255, len & 255]);
  const td = new Uint8Array(4 + data.length);
  td.set(t);
  td.set(data, 4);
  w.bytes(td);
  const c = crc32(td);
  w.bytes([c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]);
}

const be32 = (v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

export async function encodePNG(image) {
  const { width: w, height: h } = image;
  const rgba = new Uint8Array(image.data.buffer, image.data.byteOffset, w * h * 4);
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  const out = new ByteWriter(raw.length / 2 + 128);
  out.bytes(SIG);
  chunk(out, 'IHDR', new Uint8Array([...be32(w), ...be32(h), 8, 6, 0, 0, 0]));
  chunk(out, 'IDAT', await deflate(raw));
  chunk(out, 'IEND', new Uint8Array(0));
  return out.result();
}

// Decodes 8-bit greyscale/RGB/RGBA/indexed PNGs (non-interlaced). Returns a PixelImage.
export async function decodePNG(bytes) {
  const r = new ByteReader(bytes);
  for (const b of SIG) if (r.u8() !== b) throw new Error('Not a PNG file');
  const be = () => { const v = (r.u8() << 24 | r.u8() << 16 | r.u8() << 8 | r.u8()) >>> 0; return v; };
  let w = 0, h = 0, depth = 0, ctype = 0, interlace = 0, palette = null, trns = null;
  const idat = [];
  while (r.remaining > 0) {
    const len = be();
    const type = String.fromCharCode(...r.take(4));
    const data = r.take(len);
    r.skip(4);
    if (type === 'IHDR') {
      const d = new ByteReader(data);
      w = (d.u8() << 24 | d.u8() << 16 | d.u8() << 8 | d.u8()) >>> 0;
      h = (d.u8() << 24 | d.u8() << 16 | d.u8() << 8 | d.u8()) >>> 0;
      depth = d.u8(); ctype = d.u8(); d.u8(); d.u8(); interlace = d.u8();
    } else if (type === 'PLTE') palette = data.slice();
    else if (type === 'tRNS') trns = data.slice();
    else if (type === 'IDAT') idat.push(data.slice());
    else if (type === 'IEND') break;
  }
  if (depth !== 8 || interlace) throw new Error('Only 8-bit non-interlaced PNGs can be read without the browser');
  const total = idat.reduce((n, d) => n + d.length, 0);
  const joined = new Uint8Array(total);
  let o = 0;
  for (const d of idat) { joined.set(d, o); o += d.length; }
  const raw = await inflate(joined);
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  const stride = w * bpp;
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let R, G, B, A = 255;
    if (ctype === 6) { R = px[i * 4]; G = px[i * 4 + 1]; B = px[i * 4 + 2]; A = px[i * 4 + 3]; }
    else if (ctype === 2) { R = px[i * 3]; G = px[i * 3 + 1]; B = px[i * 3 + 2]; }
    else if (ctype === 0) { R = G = B = px[i]; }
    else if (ctype === 4) { R = G = B = px[i * 2]; A = px[i * 2 + 1]; }
    else { const k = px[i]; R = palette[k * 3]; G = palette[k * 3 + 1]; B = palette[k * 3 + 2]; A = trns && k < trns.length ? trns[k] : 255; }
    out.set([R, G, B, A], i * 4);
  }
  return PixelImage.fromRGBA(w, h, out);
}

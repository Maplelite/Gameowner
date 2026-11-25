import { deflateSync, inflateSync } from 'node:zlib';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Encodes RGBA pixels as a PNG, for test artifacts. */
export function encodePng(width: number, height: number, rgba: Uint8ClampedArray): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(
      raw,
      y * (width * 4 + 1) + 1,
    );
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/**
 * Decodes a non-interlaced PNG: 8-bit RGB or RGBA (what Chromium screenshots produce), or
 * an indexed one at any bit depth with its alpha table (what the LPC importer writes).
 */
export function decodePng(png: Buffer): { width: number; height: number; rgba: Uint8Array } {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 4;
  let depth = 8;
  let indexed = false;
  let palette = Buffer.alloc(0);
  let alpha = Buffer.alloc(0);
  const idat: Buffer[] = [];
  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.toString('ascii', pos + 4, pos + 8);
    const data = png.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8]!;
      indexed = data[9] === 3;
      if (data[12] !== 0 || (!indexed && depth !== 8)) {
        throw new Error('only non-interlaced PNGs, 8-bit unless indexed');
      }
      channels = indexed ? 1 : data[9] === 6 ? 4 : data[9] === 2 ? 3 : 0;
      if (!channels) throw new Error('only RGB, RGBA and indexed PNGs');
    } else if (type === 'PLTE') palette = Buffer.from(data);
    else if (type === 'tRNS') alpha = Buffer.from(data);
    else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  // Filters work on bytes `channels` apart (one for indexed images, even when packed).
  const stride = Math.ceil((width * channels * depth) / 8);
  const step = indexed ? 1 : channels;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= step ? out[y * stride + x - step]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= step && y > 0 ? out[(y - 1) * stride + x - step]! : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const pred = [0, a, b, (a + b) >> 1, paeth][filter]!;
      out[y * stride + x] = (v + pred) & 0xff;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (indexed) {
        const per = 8 / depth;
        const byte = out[y * stride + Math.floor(x / per)]!;
        const i = (byte >> (8 - depth - (x % per) * depth)) & ((1 << depth) - 1);
        rgba[o] = palette[i * 3]!;
        rgba[o + 1] = palette[i * 3 + 1]!;
        rgba[o + 2] = palette[i * 3 + 2]!;
        rgba[o + 3] = i < alpha.length ? alpha[i]! : 255;
      } else {
        const i = y * stride + x * channels;
        rgba[o] = out[i]!;
        rgba[o + 1] = out[i + 1]!;
        rgba[o + 2] = out[i + 2]!;
        rgba[o + 3] = channels === 4 ? out[i + 3]! : 255;
      }
    }
  }
  return { width, height, rgba };
}

/** Mean absolute difference between horizontal neighbours: high for detail, low for blur. */
export function edgeEnergy(img: { width: number; height: number; rgba: Uint8Array }): number {
  let sum = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 1; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(img.rgba[i + c]! - img.rgba[i - 4 + c]!);
    }
  }
  return sum / (img.height * (img.width - 1) * 3);
}

/** Mean of the colour channels, to catch brightness or colour-space shifts. */
export function meanBrightness(img: { rgba: Uint8Array }): number {
  let sum = 0;
  for (let i = 0; i < img.rgba.length; i += 4)
    sum += img.rgba[i]! + img.rgba[i + 1]! + img.rgba[i + 2]!;
  return sum / ((img.rgba.length / 4) * 3);
}

// Little-endian byte reading/writing, zlib via the platform's CompressionStream,
// CRC-32 and base64 helpers.

export class ByteReader {
  constructor(bytes, pos = 0) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    this.pos = pos;
  }
  get remaining() { return this.bytes.length - this.pos; }
  u8() { return this.view.getUint8(this.pos++); }
  u16() { const v = this.view.getUint16(this.pos, true); this.pos += 2; return v; }
  i16() { const v = this.view.getInt16(this.pos, true); this.pos += 2; return v; }
  u32() { const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }
  i32() { const v = this.view.getInt32(this.pos, true); this.pos += 4; return v; }
  skip(n) { this.pos += n; }
  take(n) { const v = this.bytes.subarray(this.pos, this.pos + n); this.pos += n; return v; }
  string() { const n = this.u16(); return new TextDecoder().decode(this.take(n)); }
}

export class ByteWriter {
  constructor(size = 1024) {
    this.buf = new Uint8Array(size);
    this.pos = 0;
  }
  ensure(n) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const nb = new Uint8Array(size);
    nb.set(this.buf.subarray(0, this.pos));
    this.buf = nb;
  }
  u8(v) { this.ensure(1); this.buf[this.pos++] = v & 255; return this; }
  u16(v) { this.ensure(2); this.buf[this.pos++] = v & 255; this.buf[this.pos++] = (v >> 8) & 255; return this; }
  i16(v) { return this.u16(v & 0xffff); }
  u32(v) { this.ensure(4); for (let i = 0; i < 4; i++) this.buf[this.pos++] = (v >>> (8 * i)) & 255; return this; }
  i32(v) { return this.u32(v >>> 0); }
  bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.pos); this.pos += arr.length; return this; }
  zeros(n) { this.ensure(n); this.buf.fill(0, this.pos, this.pos + n); this.pos += n; return this; }
  string(s) { const b = new TextEncoder().encode(s); this.u16(b.length); return this.bytes(b); }
  // Overwrite a u32 at an earlier position.
  patchU32(at, v) { for (let i = 0; i < 4; i++) this.buf[at + i] = (v >>> (8 * i)) & 255; }
  patchU16(at, v) { this.buf[at] = v & 255; this.buf[at + 1] = (v >> 8) & 255; }
  result() { return this.buf.slice(0, this.pos); }
}

async function streamBytes(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

// zlib (RFC 1950) compress/decompress.
export const deflate = (bytes) => streamBytes(bytes, new CompressionStream('deflate'));
export const inflate = (bytes) => streamBytes(bytes, new DecompressionStream('deflate'));

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes, crc = 0) {
  crc = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

export function bytesToBase64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}

export function base64ToBytes(b64) {
  const s = atob(String(b64).replace(/\s+/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const textToBytes = (s) => new TextEncoder().encode(s);
export const bytesToText = (b) => new TextDecoder().decode(b);

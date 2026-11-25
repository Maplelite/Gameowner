import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { deflateSync } from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { PNG } from 'pngjs';

/**
 * Writing the sheets (B2.16b). Each sheet is written as a lossless palette PNG (an indexed
 * image with an alpha table) when it has 256 colours or fewer, which every LPC sheet has,
 * and as a plain RGBA PNG otherwise. Sheets are independent, so a pool of worker threads
 * can write them side by side (`writeSheets`).
 */

export const FRAME = 64;
export const COLUMNS = 13;
export const ROWS = 21;

/** One sheet to write: the generator art it comes from and where it goes. */
export type SheetJob =
  | {
      /** A universal sheet: each animation's art goes at its first row of the layout. */
      kind: 'universal';
      out: string;
      from: { file: string; row: number; rows: number }[];
    }
  | { kind: 'copy'; out: string; file: string };

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(...parts: Buffer[]): number {
  let c = 0xffffffff;
  for (const part of parts) for (const byte of part) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(head.subarray(4), data), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * Encodes RGBA pixels as a PNG. With 256 colours or fewer (counting the colour of fully
 * transparent pixels, so nothing changes) it is an indexed PNG at the smallest bit depth
 * that holds them, with the translucent colours first so the alpha table stays short.
 */
export function encodePng(width: number, height: number, rgba: Uint8Array | Buffer): Buffer {
  // 32-bit words need an aligned start; a pooled buffer may not have one.
  if (rgba.byteOffset % 4 !== 0) rgba = Buffer.from(rgba);
  const words = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
  const index = new Map<number, number>();
  const colors: number[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (!index.has(w)) {
      if (colors.length === 256) return rgbaPng(width, height, rgba);
      index.set(w, colors.length);
      colors.push(w);
    }
  }
  // Bytes in memory are r, g, b, a: the alpha is the byte at offset 3 of each word.
  const bytes = Buffer.alloc(4);
  const alphaOf = (w: number) => {
    bytes.writeUInt32LE(w, 0);
    return bytes[3]!;
  };
  const order = colors
    .map((w, i) => ({ w, i, a: alphaOf(w) }))
    .sort((x, y) => (x.a === 255 ? 1 : 0) - (y.a === 255 ? 1 : 0) || x.i - y.i);
  const slot = new Map(order.map((c, n) => [c.w, n]));
  const depth = order.length <= 2 ? 1 : order.length <= 4 ? 2 : order.length <= 16 ? 4 : 8;
  const plte = Buffer.alloc(order.length * 3);
  order.forEach((c, n) => {
    bytes.writeUInt32LE(c.w, 0);
    plte[n * 3] = bytes[0]!;
    plte[n * 3 + 1] = bytes[1]!;
    plte[n * 3 + 2] = bytes[2]!;
  });
  let translucent = 0;
  order.forEach((c, n) => {
    if (c.a !== 255) translucent = n + 1;
  });
  const trns = Buffer.from(order.slice(0, translucent).map((c) => c.a));
  const stride = Math.ceil((width * depth) / 8);
  const raw = Buffer.alloc((stride + 1) * height);
  const perByte = 8 / depth;
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1) + 1;
    for (let x = 0; x < width; x++) {
      const v = slot.get(words[y * width + x]!)!;
      if (depth === 8) raw[o + x] = v;
      else raw[o + Math.floor(x / perByte)]! |= v << (8 - depth - (x % perByte) * depth);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth;
  ihdr[9] = 3;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('PLTE', plte),
    ...(trns.length > 0 ? [chunk('tRNS', trns)] : []),
    chunk('IDAT', deflateSync(raw, { level: 9, memLevel: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function rgbaPng(width: number, height: number, rgba: Uint8Array | Buffer): Buffer {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.length);
  return PNG.sync.write(png, { colorType: 6 });
}

/** The pixels of a PNG file, as 8-bit RGBA. */
export async function readPixels(file: string): Promise<PNG> {
  return PNG.sync.read(await readFile(file));
}

/** Builds one sheet and writes it. Returns the bytes written. */
export async function writeSheet(root: string, job: SheetJob): Promise<number> {
  const path = `${root}/${job.out}`;
  let png: Buffer;
  if (job.kind === 'copy') {
    const src = await readPixels(job.file);
    png = encodePng(src.width, src.height, src.data);
  } else {
    const width = COLUMNS * FRAME;
    const height = ROWS * FRAME;
    const sheet = Buffer.alloc(width * height * 4);
    for (const f of job.from) {
      const src = await readPixels(f.file);
      const w = Math.min(src.width, width);
      const h = Math.min(src.height, f.rows * FRAME);
      for (let y = 0; y < h; y++) {
        src.data.copy(
          sheet,
          (f.row * FRAME + y) * width * 4,
          y * src.width * 4,
          (y * src.width + w) * 4,
        );
      }
    }
    png = encodePng(width, height, sheet);
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, png);
  return png.length;
}

/** How many sheets a worker is given at a time. */
const BATCH = 24;

/**
 * Writes the sheets under `root`, on `threads` worker threads when there are many (the
 * workers load the same TypeScript loader as the caller). Returns the bytes written.
 */
export async function writeSheets(
  root: string,
  jobs: readonly SheetJob[],
  threads = 1,
): Promise<number> {
  if (threads <= 1 || jobs.length < BATCH * 2) {
    let bytes = 0;
    for (const job of jobs) bytes += await writeSheet(root, job);
    return bytes;
  }
  const queue = [...jobs];
  let bytes = 0;
  const run = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./sheet-worker.ts', import.meta.url), {
        workerData: { root },
      });
      const next = () => {
        const batch = queue.splice(0, BATCH);
        if (batch.length === 0) void worker.terminate().then(() => resolve());
        else worker.postMessage(batch);
      };
      worker.on('message', (m: { bytes: number } | { error: string }) => {
        if ('error' in m) {
          void worker.terminate();
          reject(new Error(m.error));
        } else {
          bytes += m.bytes;
          next();
        }
      });
      worker.on('error', reject);
      next();
    });
  await Promise.all(Array.from({ length: threads }, run));
  return bytes;
}

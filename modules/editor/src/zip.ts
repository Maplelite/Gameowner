import { crc32, deflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** Forward slashes, no leading slash. */
  path: string;
  data: Uint8Array;
}

const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};

/** DOS time and date of a moment (a zip keeps them as two 16-bit numbers). */
function dosTime(at: Date): { time: number; date: number } {
  const year = Math.max(1980, at.getUTCFullYear());
  return {
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
  };
}

/**
 * A zip file (deflate) of the entries, in the order given. Small and plain on purpose: no
 * zip64, so it holds up to 65,535 files of 4 GB each, far more than a game.
 */
export function makeZip(entries: ZipEntry[], at: Date = new Date()): Buffer {
  if (entries.length > 0xffff) throw new Error('Too many files for a zip.');
  const { time, date } = dosTime(at);
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.path, 'utf8');
    const data = Buffer.from(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    // Text is deflated; pictures and sounds are already compressed, so they are stored as
    // they are (deflating them again costs the server's thread time and saves nothing).
    const deflate = /\.(json|txt|md|csv)$/i.test(e.path);
    const packed = deflate ? deflateRawSync(data) : data;
    const crc = crc32(data);
    // 0x0800: names are UTF-8.
    const common = [
      u16(20),
      u16(0x0800),
      u16(deflate ? 8 : 0),
      u16(time),
      u16(date),
      u32(crc),
      u32(packed.length),
      u32(data.length),
      u16(name.length),
      u16(0),
    ];
    const local = Buffer.concat([u32(0x04034b50), ...common, name, packed]);
    central.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(20),
        ...common,
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ]),
    );
    parts.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(directory.length),
    u32(offset),
    u16(0),
  ]);
  return Buffer.concat([...parts, directory, end]);
}

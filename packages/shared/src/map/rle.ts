import { BinaryReader, BinaryWriter } from '../binary.js';

/**
 * Run-length encoding for tile layers (design 2.5: map chunks are stored compressed).
 * Tile data is long runs of one value, so RLE beats general compression here, and it
 * runs the same in Node, browsers and the editor with no dependencies.
 *
 * Format: varuint value count, then pairs of (varuint run length, varuint value).
 */
export function rleEncode(values: ArrayLike<number>): Uint8Array {
  const w = new BinaryWriter(64);
  w.varuint(values.length);
  let i = 0;
  while (i < values.length) {
    const v = values[i]!;
    let run = 1;
    while (i + run < values.length && values[i + run] === v) run++;
    w.varuint(run).varuint(v);
    i += run;
  }
  return w.finish();
}

export function rleDecode<T extends Uint8Array | Uint16Array>(
  data: Uint8Array,
  make: (length: number) => T,
  maxLength: number,
): T {
  const r = new BinaryReader(data);
  const length = r.varuint();
  if (length > maxLength) throw new RangeError(`layer of ${length} values exceeds ${maxLength}`);
  const out = make(length);
  let i = 0;
  while (i < length) {
    const run = r.varuint();
    const value = r.varuint();
    if (run === 0 || i + run > length) throw new RangeError('corrupt run length');
    out.fill(value, i, i + run);
    i += run;
  }
  if (r.remaining !== 0) throw new RangeError('trailing bytes after layer');
  return out;
}

import { BinaryReader, BinaryWriter } from './binary.js';

/** Encodes and decodes one value type to the binary protocol. */
export interface Codec<T> {
  encode(w: BinaryWriter, value: T): void;
  decode(r: BinaryReader): T;
}

export type CodecType<C> = C extends Codec<infer T> ? T : never;

const prim = <T>(encode: Codec<T>['encode'], decode: Codec<T>['decode']): Codec<T> => ({
  encode,
  decode,
});

/** Positions are quantized to 1/8 pixel on the wire (design 2.6). */
export const POSITION_QUANTUM = 8;

export const c = {
  u8: prim<number>(
    (w, v) => w.u8(v),
    (r) => r.u8(),
  ),
  u16: prim<number>(
    (w, v) => w.u16(v),
    (r) => r.u16(),
  ),
  u32: prim<number>(
    (w, v) => w.u32(v),
    (r) => r.u32(),
  ),
  i32: prim<number>(
    (w, v) => w.i32(v),
    (r) => r.i32(),
  ),
  f32: prim<number>(
    (w, v) => w.f32(v),
    (r) => r.f32(),
  ),
  f64: prim<number>(
    (w, v) => w.f64(v),
    (r) => r.f64(),
  ),
  varuint: prim<number>(
    (w, v) => w.varuint(v),
    (r) => r.varuint(),
  ),
  bool: prim<boolean>(
    (w, v) => w.u8(v ? 1 : 0),
    (r) => r.u8() !== 0,
  ),
  string: prim<string>(
    (w, v) => w.string(v),
    (r) => r.string(),
  ),
  /** A pixel coordinate quantized to 1/8 pixel as a signed 32-bit integer. */
  position: prim<number>(
    (w, v) => w.i32(Math.round(v * POSITION_QUANTUM)),
    (r) => r.i32() / POSITION_QUANTUM,
  ),
  bytes: prim<Uint8Array>(
    (w, v) => w.varuint(v.length).bytes(v),
    (r) => r.bytes(r.varuint()).slice(),
  ),
  empty: prim<void>(
    () => {},
    () => undefined,
  ),

  array<T>(item: Codec<T>): Codec<T[]> {
    return {
      encode(w, v) {
        w.varuint(v.length);
        for (const x of v) item.encode(w, x);
      },
      decode(r) {
        const n = r.varuint();
        if (n > r.remaining) throw new RangeError('array length exceeds buffer');
        const out: T[] = [];
        for (let i = 0; i < n; i++) out.push(item.decode(r));
        return out;
      },
    };
  },

  optional<T>(item: Codec<T>): Codec<T | undefined> {
    return {
      encode(w, v) {
        if (v === undefined) {
          w.u8(0);
        } else {
          w.u8(1);
          item.encode(w, v);
        }
      },
      decode(r) {
        return r.u8() ? item.decode(r) : undefined;
      },
    };
  },

  /** Fields are written in declaration order; both sides must share the definition. */
  object<S extends Record<string, Codec<unknown>>>(
    shape: S,
  ): Codec<{ [K in keyof S]: CodecType<S[K]> }> {
    const keys = Object.keys(shape) as (keyof S & string)[];
    return {
      encode(w, v) {
        for (const k of keys) shape[k]!.encode(w, v[k]);
      },
      decode(r) {
        const out = {} as Record<string, unknown>;
        for (const k of keys) out[k] = shape[k]!.decode(r);
        return out as { [K in keyof S]: CodecType<S[K]> };
      },
    };
  },
};

export function encodeValue<T>(codec: Codec<T>, value: T): Uint8Array {
  const w = new BinaryWriter();
  codec.encode(w, value);
  return w.finish();
}

export function decodeValue<T>(codec: Codec<T>, data: Uint8Array): T {
  const r = new BinaryReader(data);
  const value = codec.decode(r);
  if (r.remaining !== 0) throw new RangeError(`${r.remaining} trailing bytes after decode`);
  return value;
}

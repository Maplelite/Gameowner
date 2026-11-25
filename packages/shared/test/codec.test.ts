import { describe, expect, it } from 'vitest';
import {
  c,
  CoreMessageId,
  coreCodecs,
  decodeFrame,
  decodeValue,
  encodeFrame,
  encodeValue,
  FrameError,
} from '../src/index.js';

describe('codecs', () => {
  it('round-trips nested objects', () => {
    const codec = c.object({
      id: c.u32,
      name: c.string,
      tags: c.array(c.string),
      hp: c.optional(c.i32),
      alive: c.bool,
    });
    const value = { id: 7, name: 'Slime ✨', tags: ['a', 'b'], hp: -3, alive: true };
    expect(decodeValue(codec, encodeValue(codec, value))).toEqual(value);
    const noHp = { ...value, hp: undefined };
    expect(decodeValue(codec, encodeValue(codec, noHp))).toEqual(noHp);
  });

  it('quantizes positions to 1/8 pixel', () => {
    expect(decodeValue(c.position, encodeValue(c.position, 10.06))).toBe(10);
    expect(decodeValue(c.position, encodeValue(c.position, -3.125))).toBe(-3.125);
  });

  it('round-trips large varuints', () => {
    for (const n of [0, 127, 128, 300, 2 ** 31, Number.MAX_SAFE_INTEGER]) {
      expect(decodeValue(c.varuint, encodeValue(c.varuint, n))).toBe(n);
    }
  });

  it('rejects trailing bytes', () => {
    const data = encodeValue(c.object({ a: c.u8, b: c.u8 }), { a: 1, b: 2 });
    expect(() => decodeValue(c.u8, data)).toThrow(/trailing/);
  });
});

describe('frames', () => {
  it('batches several messages in one frame', () => {
    const hello = encodeValue(coreCodecs.hello, {
      protocolVersion: 1,
      clientBuild: 3,
      contentVersion: 0,
      token: '',
    });
    const frame = encodeFrame([
      { typeId: CoreMessageId.hello, payload: hello },
      { typeId: 42, payload: new Uint8Array([1, 2, 3]) },
    ]);
    const decoded = decodeFrame(frame);
    expect(decoded).toHaveLength(2);
    expect(decoded[1]).toEqual({ typeId: 42, payload: new Uint8Array([1, 2, 3]) });
    expect(decodeValue(coreCodecs.hello, decoded[0]!.payload).clientBuild).toBe(3);
  });

  it('rejects malformed frames with FrameError', () => {
    expect(() => decodeFrame(new Uint8Array([9, 0, 0, 0]))).toThrow(FrameError);
    expect(() => decodeFrame(new Uint8Array([1, 0, 1, 0, 5]))).toThrow(FrameError);
  });
});

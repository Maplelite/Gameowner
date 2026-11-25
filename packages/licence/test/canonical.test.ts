import { describe, expect, it } from 'vitest';
import { canonicalize } from '../src/index.js';

describe('canonical JSON (RFC 8785)', () => {
  it('sorts keys by UTF-16 code units and leaves out white space', () => {
    expect(canonicalize({ b: 1, a: { d: [3, 2, 1], c: null }, '€': 'x', '😀': 'y' })).toBe(
      '{"a":{"c":null,"d":[3,2,1]},"b":1,"€":"x","😀":"y"}',
    );
    // The emoji's high surrogate (U+D83D) sorts before U+FB33, though its code point is larger.
    expect(canonicalize({ דּ: 1, '😀': 2 })).toBe('{"😀":2,"דּ":1}');
  });

  it('prints numbers and strings as the RFC says', () => {
    expect(canonicalize([1e21, 0.000001, 1e-7, -0, 4.5, 333333333.3333333])).toBe(
      '[1e+21,0.000001,1e-7,0,4.5,333333333.3333333]',
    );
    expect(canonicalize('a\u0001\n"\\\u007f')).toBe('"a\\u0001\\n\\"\\\\\u007f"');
  });

  it('gives one text to equal values whatever the key order', () => {
    expect(canonicalize({ a: 1, b: [{ y: 1, x: 2 }] })).toBe(
      canonicalize({ b: [{ x: 2, y: 1 }], a: 1 }),
    );
  });

  it('refuses what JSON cannot say', () => {
    expect(() => canonicalize({ a: undefined })).toThrow();
    expect(() => canonicalize(Number.NaN)).toThrow();
    expect(() => canonicalize(Infinity)).toThrow();
    expect(() => canonicalize(10n)).toThrow();
    expect(() => canonicalize(() => 1)).toThrow();
    expect(() => canonicalize(new Date())).toThrow();
    expect(() => canonicalize('\ud800')).toThrow();
    expect(() => canonicalize({ '\udc00': 1 })).toThrow();
    // eslint-disable-next-line no-sparse-arrays
    expect(() => canonicalize([1, , 3])).toThrow();
  });
});

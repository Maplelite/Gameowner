import { describe, expect, it } from 'vitest';
import {
  clampSize,
  hasSize,
  readSize,
  resetSize,
  sizeKey,
  writeSize,
  type SizeRange,
} from '../src/ui/splitSizes.js';

/** A bare in-memory Storage, so the tests need no browser. */
function memory(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (n) => [...data.keys()][n] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  };
}

const range: SizeRange = { default: 240, min: 120, max: 520 };

describe('saved panel sizes', () => {
  it('starts at the default, unfolded', () => {
    expect(readSize('maps', range, 'a@x.test', memory())).toEqual({ size: 240, folded: false });
  });

  it('clamps to the minimum and the maximum when saving and when reading', () => {
    const store = memory();
    writeSize('maps', { size: 5, folded: false }, range, 'a@x.test', store);
    expect(readSize('maps', range, 'a@x.test', store).size).toBe(120);
    writeSize('maps', { size: 9000, folded: false }, range, 'a@x.test', store);
    expect(readSize('maps', range, 'a@x.test', store).size).toBe(520);
    // A value saved under a wider range is pulled in by the narrower one now in force.
    store.setItem(sizeKey('a@x.test', 'maps'), JSON.stringify({ size: 400 }));
    expect(readSize('maps', { ...range, max: 300 }, 'a@x.test', store).size).toBe(300);
  });

  it('remembers the size and the fold, and forgets both on reset', () => {
    const store = memory();
    writeSize('maps', { size: 333, folded: true }, range, 'a@x.test', store);
    expect(readSize('maps', range, 'a@x.test', store)).toEqual({ size: 333, folded: true });
    resetSize('maps', 'a@x.test', store);
    expect(readSize('maps', range, 'a@x.test', store)).toEqual({ size: 240, folded: false });
  });

  it('keeps one size per account and per panel', () => {
    const store = memory();
    writeSize('maps', { size: 400, folded: false }, range, 'a@x.test', store);
    expect(readSize('maps', range, 'b@x.test', store).size).toBe(240);
    expect(readSize('items', range, 'a@x.test', store).size).toBe(240);
    writeSize('maps', { size: 150, folded: false }, range, 'b@x.test', store);
    expect(readSize('maps', range, 'a@x.test', store).size).toBe(400);
  });

  it('ignores junk and survives missing storage', () => {
    const store = memory();
    store.setItem(sizeKey('a@x.test', 'maps'), 'not json');
    expect(readSize('maps', range, 'a@x.test', store).size).toBe(240);
    store.setItem(sizeKey('a@x.test', 'maps'), JSON.stringify({ size: 'wide', folded: 1 }));
    expect(readSize('maps', range, 'a@x.test', store)).toEqual({ size: 240, folded: false });
    expect(readSize('maps', range, 'a@x.test', null).size).toBe(240);
    expect(() =>
      writeSize('maps', { size: 1, folded: false }, range, 'a@x.test', null),
    ).not.toThrow();
    expect(clampSize(Number.NaN, range)).toBe(240);
  });
});

describe('whether a size is saved', () => {
  it('is false until written and false again after a reset', () => {
    const from = memory();
    expect(hasSize('maps', 'a@x.test', from)).toBe(false);
    writeSize('maps', { size: 300, folded: false }, range, 'a@x.test', from);
    expect(hasSize('maps', 'a@x.test', from)).toBe(true);
    expect(hasSize('maps', 'b@x.test', from)).toBe(false);
    resetSize('maps', 'a@x.test', from);
    expect(hasSize('maps', 'a@x.test', from)).toBe(false);
  });
});

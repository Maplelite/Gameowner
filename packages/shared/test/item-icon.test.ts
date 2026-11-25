import { describe, expect, it } from 'vitest';
import { formatIcon, iconUrl, parseIcon } from '../src/ui/item-icon.js';

const HASH = 'a'.repeat(64);

describe('item icons (owner, 7 November: the item creator)', () => {
  it('reads an uploaded image or a shipped one, whole or one cell', () => {
    expect(parseIcon(HASH)).toEqual({ kind: 'asset', ref: HASH });
    expect(parseIcon(`${HASH}#32,64,32`)).toEqual({
      kind: 'asset',
      ref: HASH,
      cell: { x: 32, y: 64, size: 32 },
    });
    expect(parseIcon('assets/lpc-items/items.png#64,96,32')).toEqual({
      kind: 'path',
      ref: 'assets/lpc-items/items.png',
      cell: { x: 64, y: 96, size: 32 },
    });
    expect(parseIcon('')).toBeNull();
    expect(parseIcon('a sword')).toBeNull();
    // A malformed cell is ignored: the whole image.
    expect(parseIcon(`${HASH}#nope`)).toEqual({ kind: 'asset', ref: HASH });
  });

  it('writes the icon back and gives the address to load', () => {
    const cell = { x: 64, y: 96, size: 32 };
    expect(formatIcon('assets/lpc-items/items.png', cell)).toBe(
      'assets/lpc-items/items.png#64,96,32',
    );
    expect(formatIcon(HASH)).toBe(HASH);
    expect(iconUrl(parseIcon(HASH)!)).toBe(`/assets/${HASH}`);
    expect(iconUrl(parseIcon('assets/lpc-items/items.png#0,0,32')!, '/game/')).toBe(
      '/game/assets/lpc-items/items.png',
    );
  });
});

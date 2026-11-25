import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ITEM_SHEET, parseIconSheets } from '../src/items/icon-sheets.js';
import { parseIcon } from '@mmorpg/shared';

const ASSETS = resolve(import.meta.dirname, '../../client-web/public');
const shipped = JSON.parse(readFileSync(resolve(ASSETS, 'assets/icon-sheets.json'), 'utf8'));

describe('the icon sheets the game ships (E15)', () => {
  it('lists the item sheet first, and every sheet exists and is credited in its folder', () => {
    const sheets = parseIconSheets(shipped);
    expect(sheets[0]).toEqual(ITEM_SHEET);
    expect(sheets).toHaveLength(shipped.sheets.length);
    for (const s of sheets) {
      expect(parseIcon(`${s.file}#0,0,${s.cell}`)?.kind, s.file).toBe('path');
      expect(existsSync(resolve(ASSETS, s.file)), s.file).toBe(true);
      const credits = resolve(ASSETS, dirname(s.file), 'CREDITS.md');
      expect(existsSync(credits), `${s.file} is credited`).toBe(true);
      expect(readFileSync(credits, 'utf8'), s.file).toContain(s.file.split('/').pop()!);
    }
  });

  it('reads the index, leaving out entries that are not a sheet and falling back to the item sheet', () => {
    const sheets = parseIconSheets({
      sheets: [
        { file: 'assets/a/b.png', name: 'B', cell: 16 },
        { file: 'assets/a/b.png', name: 'again' },
        { file: 'assets/a/c.png' },
        { file: '../etc/passwd' },
        { file: 'assets/a/d.png#1,2,3' },
        { name: 'no file' },
        null,
      ],
    });
    expect(sheets).toEqual([
      { file: 'assets/a/b.png', name: 'B', cell: 16 },
      { file: 'assets/a/c.png', name: 'assets/a/c.png', cell: 32 },
    ]);
    expect(parseIconSheets({ sheets: [] })).toEqual([ITEM_SHEET]);
    expect(parseIconSheets(null)).toEqual([ITEM_SHEET]);
  });
});

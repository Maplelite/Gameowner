import { describe, expect, it } from 'vitest';
import { SYMBOL_PALETTE, SymbolCanvas } from '../src/game/symbol-canvas.js';

/** The canvas as rows of '#' (drawn) and '.' (clear). */
const rows = (c: SymbolCanvas) =>
  Array.from({ length: 16 }, (_, y) =>
    Array.from({ length: 16 }, (_, x) => (c.at(x, y) ? '#' : '.')).join(''),
  );
const RED: [number, number, number] = [200, 0, 0];

describe('the symbol canvas (b77i)', () => {
  it('has 32 colours to start from, each a different colour', () => {
    expect(SYMBOL_PALETTE).toHaveLength(32);
    expect(new Set(SYMBOL_PALETTE).size).toBe(32);
  });

  it('plots and clears pixels as RGBA, fully drawn or fully clear', () => {
    const c = new SymbolCanvas();
    c.plot(3, 4, RED);
    const i = (4 * 16 + 3) * 4;
    expect([...c.px.slice(i, i + 4)]).toEqual([200, 0, 0, 255]);
    c.plot(3, 4, null);
    expect([...c.px.slice(i, i + 4)]).toEqual([0, 0, 0, 0]);
    c.plot(-1, 20, RED);
    expect(c.px.every((v) => v === 0)).toBe(true);
  });

  it('mirrors every plot left-right and top-bottom', () => {
    const c = new SymbolCanvas(undefined, true, true);
    c.plot(1, 2, RED);
    expect([c.at(1, 2), c.at(14, 2), c.at(1, 13), c.at(14, 13)].every(Boolean)).toBe(true);
    expect(rows(c).join('').split('#').length - 1).toBe(4);
  });

  it('draws lines, boxes and ellipses', () => {
    const c = new SymbolCanvas();
    c.line(0, 0, 15, 15, RED);
    for (let i = 0; i < 16; i++) expect(c.at(i, i)).not.toBeNull();
    c.clear();
    c.rect(2, 2, 5, 4, RED, false);
    expect(
      rows(c)
        .slice(2, 5)
        .map((r) => r.slice(2, 6)),
    ).toEqual(['####', '#..#', '####']);
    c.clear();
    c.rect(2, 2, 5, 4, RED, true);
    expect(rows(c)[3]!.slice(2, 6)).toBe('####');
    c.clear();
    c.ellipse(0, 0, 15, 15, RED);
    expect(c.at(7, 0)).not.toBeNull();
    expect(c.at(0, 7)).not.toBeNull();
    expect(c.at(7, 7)).toBeNull();
    expect(c.at(0, 0)).toBeNull();
  });

  it('fills one area of one colour, and nothing beyond its edge', () => {
    const c = new SymbolCanvas();
    c.rect(4, 4, 11, 11, RED, false);
    c.fill(7, 7, [0, 0, 200]);
    expect(c.at(7, 7)).toEqual([0, 0, 200]);
    expect(c.at(4, 4)).toEqual(RED);
    expect(c.at(0, 0)).toBeNull();
    c.fill(0, 0, [0, 200, 0]);
    expect(c.at(15, 15)).toEqual([0, 200, 0]);
    expect(c.at(7, 7)).toEqual([0, 0, 200]);
  });
});

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as Layout from '../src/ui/layout.js';

let keyboardLift: typeof Layout.keyboardLift;
let statsRow: typeof Layout.statsRow;
let STATS_ROW: number;

beforeAll(async () => {
  // The layout measures the page as it loads: a bare page, as node has none.
  const listeners = { addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('window', { ...listeners, innerWidth: 800, innerHeight: 600 });
  vi.stubGlobal('document', { ...listeners, getElementById: () => null });
  ({ keyboardLift, statsRow, STATS_ROW } = await import('../src/ui/layout.js'));
});

describe('the phone keyboard over the chat (B5.9d)', () => {
  it('is how far the visual viewport is shorter than the page, in interface pixels', () => {
    // A 390 px page with a 150 px keyboard.
    expect(keyboardLift(390, 240, 0, 1)).toBe(150);
    // At 150% the overlay's pixels are bigger: the same cover is fewer of them.
    expect(keyboardLift(390, 240, 0, 1.5)).toBe(100);
  });
  it('is nothing when the browser shrank the page itself, or scrolled the viewport down', () => {
    expect(keyboardLift(240, 240, 0, 1)).toBe(0);
    // The viewport scrolled down 40 px with 40 px less above it: nothing covers the bottom.
    expect(keyboardLift(390, 350, 40, 1)).toBe(0);
    expect(keyboardLift(390, 400, 0, 1)).toBe(0);
    expect(keyboardLift(390, 240, 0, 0)).toBe(0);
  });
});

describe('the stats row of the phone HUD beside the gold (B5.9j)', () => {
  // In interface pixels: the room from the row's start to 8 short of the gold, and the
  // layout's fit there. The row holds the level and the HP and MP bars with their numbers,
  // which keep their own size (408 layout pixels as measured, STATS_ROW with a margin).
  const drawn = (free: number, fit: number) => {
    const row = statsRow(free, fit, 520);
    return STATS_ROW * fit * (row.scale ?? 1);
  };

  it('shrinks on a 1024x768 tablet at Interface 150 and Controls 200, where it met the gold', () => {
    // 1024 / 1.5 wide; the row starts 86 in (the Menu button at Controls 200); the gold is
    // 120 x 1.1356 wide at the right edge.
    const fit = 1.1356;
    const free = 1024 / 1.5 - 120 * fit - 8 - 86;
    expect(drawn(free, fit)).toBeLessThanOrEqual(free);
    expect(statsRow(free, fit, 520).scale).toBeLessThan(1);
  });

  it('shrinks on a 1180x820 tablet at Interface 150 and Controls 200', () => {
    const fit = 1.3149;
    const free = 1180 / 1.5 - 120 * fit - 8 - 143 / 1.5;
    expect(drawn(free, fit)).toBeLessThanOrEqual(free);
  });

  it('keeps its own size and width wherever its content fits, as on every phone', () => {
    // 844x390 at Interface 100 and Controls 100: the room is 635.
    expect(statsRow(635, 1, 520)).toEqual({ w: 520 });
    // 740x360 at Interface 150 and Controls 200 (fit 0.7714): the row stops short of the gold.
    const free = 740 / 1.5 - 120 * 0.7714 - 8 - 85 / 1.5;
    expect(statsRow(free, 0.7714, 520)).toEqual({ w: free / 0.7714 });
  });
});

describe('the stats row sized from its real content (b59j2)', () => {
  // The row's content as the HUD measures it (layout pixels): the level-1 numbers, then a
  // level-60 character with five-digit HP and MP and a shield up ("Lv. 60", "99999/99999 +999").
  const contents = () => [STATS_ROW, 520, 640, 760];
  const SCREENS: [string, number, number][] = [
    // [where, the room to 8 short of the gold, the layout's fit]
    ['844x390, Interface 100, Controls 100', 635, 1],
    ['740x360, Interface 150, Controls 200', 740 / 1.5 - 120 * 0.7714 - 8 - 85 / 1.5, 0.7714],
    ['1024x768, Interface 150, Controls 200', 1024 / 1.5 - 120 * 1.1356 - 8 - 86, 1.1356],
    ['1180x820, Interface 150, Controls 100', 1180 / 1.5 - 120 * 1.3149 - 8 - 72 / 1.5, 1.3149],
  ];

  it('never reaches the gold, whatever the numbers', () => {
    for (const [where, free, fit] of SCREENS) {
      for (const content of contents()) {
        const row = statsRow(free, fit, 520, content);
        const drawn = content * fit * (row.scale ?? 1);
        expect(drawn, `${where}, content ${content}`).toBeLessThanOrEqual(free + 0.01);
      }
    }
  });

  it('is never narrower than its content, so the numbers stay inside the row', () => {
    for (const [where, free, fit] of SCREENS) {
      for (const content of contents()) {
        expect(statsRow(free, fit, 520, content).w, `${where}, ${content}`).toBeGreaterThanOrEqual(
          content,
        );
      }
    }
  });
});

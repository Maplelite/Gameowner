import { describe, expect, it } from 'vitest';
import { depth, freePlace, overlaps, type Rect } from '../src/ui/window-place.js';

// Where a window may open (B2.19c review): never over another window, and clear of the HUD
// where there is room.

const AREA: Rect = { x: 12, y: 52, w: 1256, h: 656 };
const GAP = 8;

describe('free places for windows (B2.19c)', () => {
  it('measures how far two boxes go into each other', () => {
    expect(depth({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 8, w: 10, h: 10 })).toBe(2);
    expect(depth({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(0);
    expect(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 8, y: 0, w: 10, h: 10 }, 2)).toBe(false);
    expect(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 7, y: 0, w: 10, h: 10 }, 2)).toBe(true);
  });

  it('keeps a window where it opens when that place is free', () => {
    const want = { x: 868, y: 52, w: 400, h: 500 };
    expect(freePlace(want, AREA, [], 200, GAP)).toEqual({ ...want, room: 656 });
  });

  it('puts a window beside the one in the way, in the same row', () => {
    // The settings window at the top right; the quests window opens in the middle, over it.
    const settings = { x: 868, y: 52, w: 400, h: 656 };
    const want = { x: 410, y: 52, w: 460, h: 300 };
    const at = freePlace(want, AREA, [settings], 200, GAP)!;
    expect(at).toEqual({ x: 868 - GAP - 460, y: 52, w: 460, h: 300, room: 656 });
    expect(overlaps(at, settings)).toBe(false);
  });

  it('finds nothing when there is no room beside the window in the way', () => {
    // 1280x720 at Interface 150: two windows of 600 and 840 cannot stand side by side.
    const area = { x: 18, y: 78, w: 1244, h: 624 };
    const settings = { x: 662, y: 78, w: 600, h: 624 };
    expect(freePlace({ x: 30, y: 78, w: 840, h: 380 }, area, [settings], 300, 12)).toBeNull();
  });

  it('goes below a HUD part in the way and is cut to the height free under it', () => {
    // A tracker at the top right, the bottom bar under everything.
    const tracker = { x: 1038, y: 88, w: 230, h: 160 };
    const bar = { x: 0, y: 656, w: 1280, h: 64 };
    const want = { x: 868, y: 52, w: 400, h: 656 };
    const at = freePlace(want, AREA, [tracker, bar], 200, GAP)!;
    expect(at).toEqual({ x: 1038 - GAP - 400, y: 52, w: 400, h: 656 - GAP - 52, room: 596 });
    for (const part of [tracker, bar]) expect(overlaps(at, part)).toBe(false);
  });

  it('needs the least height free below its top, or its own height when that is smaller', () => {
    const shelf = { x: 12, y: 200, w: 1256, h: 20 };
    // 140 free above the shelf: too little for 200, enough for a window of 120.
    const tall = freePlace({ x: 12, y: 52, w: 400, h: 500 }, AREA, [shelf], 200, GAP)!;
    expect(tall.y).toBe(200 + 20 + GAP);
    const short = freePlace({ x: 12, y: 52, w: 400, h: 120 }, AREA, [shelf], 200, GAP)!;
    expect(short).toEqual({ x: 12, y: 52, w: 400, h: 120, room: 200 - GAP - 52 });
  });

  it('never leaves the area, and finds nothing for a window wider than it', () => {
    const at = freePlace({ x: 1000, y: 30, w: 400, h: 300 }, AREA, [], 200, GAP)!;
    expect(at.x + at.w).toBeLessThanOrEqual(AREA.x + AREA.w);
    expect(at.y).toBeGreaterThanOrEqual(AREA.y);
    expect(freePlace({ x: 0, y: 52, w: 1300, h: 300 }, AREA, [], 200, GAP)).toBeNull();
  });
});

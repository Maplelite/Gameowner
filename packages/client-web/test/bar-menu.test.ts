import { beforeEach, describe, expect, it, vi } from 'vitest';
import { phoneLayout as phoneTable } from '@mmorpg/shared';

const sent: string[] = [];
vi.mock('../src/game/actions.js', () => ({
  putSkill: (slot: number, ref: number) => void sent.push(`skill ${slot} ${ref}`),
  putItem: (slot: number, ref: number) => void sent.push(`item ${slot} ${ref}`),
  clearSlot: (slot: number) => void sent.push(`clear ${slot}`),
}));

const menu = await import('../src/game/bar-menu.js');
const {
  barScale,
  barShape,
  barSlots,
  closeBarMenu,
  openBarMenu,
  tapSlot,
  toggleTakeOff,
  useBarMenu,
} = menu;

/** The bar menu (B5.9k): three bars of five, as they sit on the phone's screen. */

beforeEach(() => {
  sent.length = 0;
  closeBarMenu(true);
});

describe('the bars', () => {
  it('bar n, button i is slot 5n + i, and the 15 slots appear once each', () => {
    const bars = barSlots(15);
    expect(bars).toHaveLength(3);
    bars.forEach((slots, n) => slots.forEach((s, i) => expect(s).toBe(5 * n + i)));
    expect(bars.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: 15 }, (_, i) => i));
  });

  it('stands as the arc does around Action on the screen, the label where the page switch is', () => {
    const shape = barShape();
    const table = phoneTable().elements;
    const mid = (id: string) => {
      const e = table.find((x) => x.id === id)!;
      const w = e.w as number;
      return { x: -(e.dx + w / 2), y: -(e.dy + e.h / 2) };
    };
    const action = mid('action');
    shape.buttons.forEach((b, i) => {
      const arc = mid(`arc-${i}`);
      expect(b.x - shape.action.x).toBeCloseTo(arc.x - action.x, 6);
      expect(b.y - shape.action.y).toBeCloseTo(arc.y - action.y, 6);
    });
    const page = mid('page');
    expect(shape.label.x + shape.label.w / 2 - shape.action.x).toBeCloseTo(page.x - action.x, 6);
    expect(shape.label.y + shape.label.h / 2 - shape.action.y).toBeCloseTo(page.y - action.y, 6);
    // The bar's box holds the circles, the ring and the label, with no spare edge.
    const circles = [shape.action, ...shape.buttons];
    const left = Math.min(...circles.map((c) => c.x - c.d / 2), shape.label.x);
    const top = Math.min(...circles.map((c) => c.y - c.d / 2), shape.label.y);
    const right = Math.max(...circles.map((c) => c.x + c.d / 2), shape.label.x + shape.label.w);
    const bottom = Math.max(...circles.map((c) => c.y + c.d / 2), shape.label.y + shape.label.h);
    expect([left, top]).toEqual([0, 0]);
    expect([right, bottom]).toEqual([shape.w, shape.h]);
  });

  it('fits the room it has, a round button never over 80 screen pixels', () => {
    const shape = barShape();
    const button = Math.max(...shape.buttons.map((b) => b.d));
    for (const [w, h, ui] of [
      [740, 360, 1.5],
      [1366, 1024, 0.5],
      [844, 390, 1],
    ] as const) {
      // The room in interface pixels: the screen less a title bar and margins.
      const room = { w: w / ui - 24, h: h / ui - 120 };
      const size = barScale(room, 3, ui);
      expect(size.w, `${w}x${h} at ${ui}`).toBeLessThanOrEqual(room.w + 0.001);
      expect(size.h, `${w}x${h} at ${ui}`).toBeLessThanOrEqual(room.h + 0.001);
      expect(button * size.scale * ui).toBeLessThanOrEqual(80.001);
    }
  });
});

describe('a tap', () => {
  it('with a skill in hand puts it on the slot; with an item, the item', () => {
    openBarMenu('skills', { kind: 'skill', id: 7, name: 'Slash' });
    tapSlot(3, { kind: 'empty' }, true);
    openBarMenu('bag', { kind: 'item', id: 40, name: 'Potion' });
    tapSlot(14, { kind: 'skill' }, true);
    expect(sent).toEqual(['skill 3 7', 'item 14 40']);
  });

  it('in take-off mode empties a filled slot, and does nothing on an empty or missing one', () => {
    openBarMenu('skills', { kind: 'skill', id: 7, name: 'Slash' });
    toggleTakeOff();
    expect(useBarMenu.getState().takeOff).toBe(true);
    tapSlot(2, { kind: 'item' }, true);
    tapSlot(4, { kind: 'empty' }, true);
    tapSlot(5, undefined, true);
    tapSlot(13, { kind: 'skill' }, false);
    expect(sent).toEqual(['clear 2']);
    // Back to putting.
    toggleTakeOff();
    tapSlot(4, { kind: 'empty' }, true);
    expect(sent).toEqual(['clear 2', 'skill 4 7']);
  });

  it('opened with nothing in hand is in take-off mode and cannot leave it', () => {
    openBarMenu('skills');
    expect(useBarMenu.getState().takeOff).toBe(true);
    toggleTakeOff();
    expect(useBarMenu.getState().takeOff).toBe(true);
    tapSlot(1, { kind: 'skill' }, true);
    expect(sent).toEqual(['clear 1']);
  });

  it('closed by the player gives its window back; closed by another window, nothing', () => {
    openBarMenu('bag', { kind: 'item', id: 40, name: 'Potion' });
    expect(closeBarMenu(false)).toBe('bag');
    expect(useBarMenu.getState().open).toBe(false);
    openBarMenu('skills');
    expect(closeBarMenu(true)).toBeUndefined();
  });
});

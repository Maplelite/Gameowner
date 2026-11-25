import { describe, expect, it } from 'vitest';
import {
  ANCHORS,
  overlaps,
  pcLayout,
  phoneLayout,
  place,
  placeAll,
  type Anchor,
  type Layout,
  type LayoutElement,
} from '../src/ui/layout.js';

const SCREEN = { w: 800, h: 400 };
const NO_SAFE = { top: 0, right: 0, bottom: 0, left: 0 };
const SAFE = { top: 10, right: 20, bottom: 30, left: 40 };

function one(anchor: Anchor, extra: Partial<LayoutElement> = {}): Layout {
  return {
    profile: 'phone',
    groups: {},
    elements: [
      {
        id: 'a',
        anchor,
        dx: 5,
        dy: 7,
        w: 100,
        h: 50,
        scale: 1,
        opacity: 1,
        visible: true,
        ...extra,
      },
    ],
  };
}

describe('place', () => {
  // The box's x and y for each anchor: dx and dy move it towards the inside.
  const cases: [Anchor, number, number][] = [
    ['tl', 40 + 5, 10 + 7],
    ['t', 40 + (740 - 100) / 2 + 5, 10 + 7],
    ['tr', 800 - 20 - 100 - 5, 10 + 7],
    ['l', 40 + 5, 10 + (360 - 50) / 2 + 7],
    ['c', 40 + (740 - 100) / 2 + 5, 10 + (360 - 50) / 2 + 7],
    ['r', 800 - 20 - 100 - 5, 10 + (360 - 50) / 2 + 7],
    ['bl', 40 + 5, 400 - 30 - 50 - 7],
    ['b', 40 + (740 - 100) / 2 + 5, 400 - 30 - 50 - 7],
    ['br', 800 - 20 - 100 - 5, 400 - 30 - 50 - 7],
  ];
  it.each(cases)('anchor %s', (anchor, x, y) => {
    const p = place(one(anchor), 'a', SCREEN, SAFE)!;
    expect([p.x, p.y, p.w, p.h]).toEqual([x, y, 100, 50]);
  });

  it('covers every anchor', () => {
    expect(cases.map((c) => c[0]).sort()).toEqual([...ANCHORS].sort());
  });

  it('keeps a box inside the safe area, whatever the layout says', () => {
    for (const anchor of ANCHORS) {
      for (const [dx, dy] of [
        [-5000, -5000],
        [5000, 5000],
        [-5000, 5000],
      ] as const) {
        const p = place(one(anchor, { dx, dy }), 'a', SCREEN, SAFE)!;
        expect(p.x).toBeGreaterThanOrEqual(SAFE.left);
        expect(p.y).toBeGreaterThanOrEqual(SAFE.top);
        expect(p.x + p.w).toBeLessThanOrEqual(SCREEN.w - SAFE.right);
        expect(p.y + p.h).toBeLessThanOrEqual(SCREEN.h - SAFE.bottom);
      }
    }
  });

  it('a box bigger than the room sticks to the top left of the safe area', () => {
    const p = place(one('c', { w: 5000, h: 5000 }), 'a', SCREEN, SAFE)!;
    expect([p.x, p.y]).toEqual([SAFE.left, SAFE.top]);
  });

  it('scale grows the box, and the anchor edge stays where it was', () => {
    const p = place(one('br', { scale: 2 }), 'a', SCREEN, NO_SAFE)!;
    expect([p.w, p.h, p.scale]).toEqual([200, 100, 2]);
    expect(p.x + p.w).toBe(800 - 5);
    expect(p.y + p.h).toBe(400 - 7);
  });

  it('fill is the safe area wide', () => {
    const p = place(one('b', { w: 'fill', dx: 0 }), 'a', SCREEN, SAFE)!;
    expect([p.x, p.w]).toEqual([SAFE.left, 740]);
  });

  it('carries opacity and visibility', () => {
    const p = place(one('tl', { opacity: 0.4, visible: false }), 'a', SCREEN, SAFE)!;
    expect([p.opacity, p.visible]).toEqual([0.4, false]);
  });

  it('ignores an id the layout does not have', () => {
    expect(place(one('tl'), 'nope', SCREEN, SAFE)).toBeNull();
    // An override for it changes nothing else.
    const before = place(one('tl'), 'a', SCREEN, SAFE);
    expect(place(one('tl'), 'a', SCREEN, SAFE, { nope: { dx: 99 } })).toEqual(before);
  });

  it('applies a player override, clamped, and ignores nonsense in it', () => {
    const layout = one('tl');
    const moved = place(layout, 'a', SCREEN, SAFE, { a: { dx: 100, dy: 60, scale: 0.5 } })!;
    expect([moved.x, moved.y, moved.w, moved.h]).toEqual([140, 70, 50, 25]);
    const far = place(layout, 'a', SCREEN, SAFE, { a: { dx: 99999, dy: -99999 } })!;
    expect([far.x, far.y]).toEqual([800 - 20 - 100, 10]);
    const bad = place(layout, 'a', SCREEN, SAFE, {
      a: { dx: Number.NaN, anchor: 'zz' as Anchor, scale: -3, opacity: 7 },
    })!;
    expect(bad.x).toBe(45);
    expect(bad.opacity).toBe(1);
    expect(bad.scale).toBeGreaterThan(0);
  });

  it('shrinks a layout drawn for a roomy screen on a small one (fit), keeping sizes in step', () => {
    const layout: Layout = { ...one('br'), ref: { w: 1480, h: 720 } };
    const p = place(layout, 'a', SCREEN, SAFE)!;
    const fit = Math.min(740 / 1480, 360 / 720);
    expect(p.w).toBeCloseTo(100 * fit);
    expect(p.scale).toBeCloseTo(fit);
    expect(800 - 20 - (p.x + p.w)).toBeCloseTo(5 * fit);
  });
});

describe('a group', () => {
  function grouped(): Layout {
    return {
      profile: 'phone',
      groups: {},
      elements: [
        {
          id: 'a',
          anchor: 'tl',
          dx: 0,
          dy: 0,
          w: 50,
          h: 50,
          scale: 1,
          opacity: 1,
          visible: true,
          group: 'g',
        },
        {
          id: 'b',
          anchor: 'tl',
          dx: 60,
          dy: 10,
          w: 50,
          h: 50,
          scale: 1,
          opacity: 1,
          visible: true,
          group: 'g',
        },
        {
          id: 'c',
          anchor: 'tl',
          dx: 0,
          dy: 200,
          w: 50,
          h: 50,
          scale: 1,
          opacity: 1,
          visible: true,
        },
      ],
    };
  }

  it('moves its members together', () => {
    const layout = grouped();
    const a = place(layout, 'a', SCREEN, NO_SAFE, { g: { dx: 30, dy: 20 } })!;
    const b = place(layout, 'b', SCREEN, NO_SAFE, { g: { dx: 30, dy: 20 } })!;
    expect([a.x, a.y]).toEqual([30, 20]);
    expect([b.x, b.y]).toEqual([90, 30]);
    // Not an element outside the group.
    expect(place(layout, 'c', SCREEN, NO_SAFE, { g: { dx: 30, dy: 20 } })!.x).toBe(0);
  });

  it('keeps every member on the screen: the one nearest the edge stops the move', () => {
    const layout = grouped();
    const b = place(layout, 'b', SCREEN, SAFE, { g: { dx: 9999, dy: 9999 } })!;
    const a = place(layout, 'a', SCREEN, SAFE, { g: { dx: 9999, dy: 9999 } })!;
    expect(b.x + b.w).toBe(800 - SAFE.right);
    expect(b.y + b.h).toBe(400 - SAFE.bottom);
    // They stayed the same distance apart.
    expect([b.x - a.x, b.y - a.y]).toEqual([60, 10]);
  });

  it("takes the layout's own group move too", () => {
    const layout = grouped();
    layout.groups['g'] = { dx: 10, dy: 5 };
    expect(place(layout, 'a', SCREEN, NO_SAFE)!.x).toBe(10);
    expect(place(layout, 'a', SCREEN, NO_SAFE, { g: { dx: 10 } })!.x).toBe(20);
  });
});

describe('the default layouts', () => {
  const insets = { top: 12, right: 12, bottom: 12, left: 12 };

  it('the phone layout stays on the screen and apart at the sizes phones come in', () => {
    // Overlay sizes: 844x390 and 780x360 at 100%, the same at 150%, a notched 932x430.
    const sizes: [number, number, typeof insets][] = [
      [844, 390, insets],
      [780, 360, insets],
      [520, 240, insets],
      [563, 260, insets],
      [932, 430, { top: 12, right: 47, bottom: 21, left: 47 }],
    ];
    // What may overlap on purpose: shown one at a time or at different moments.
    const sometimes = new Set([
      'chat-open',
      // The toast takes the test server pill's row while it shows.
      'toast',
      'boss',
      'target',
      'clear',
      'hint',
      'dungeon',
      'quest-tracker',
      'world',
    ]);
    for (const [w, h, safe] of sizes) {
      const layout = phoneLayout();
      const all = placeAll(layout, { w, h }, safe);
      for (const p of all) {
        expect(p.x, `${p.id} at ${w}x${h}`).toBeGreaterThanOrEqual(safe.left - 1e-6);
        expect(p.y, `${p.id} at ${w}x${h}`).toBeGreaterThanOrEqual(safe.top - 1e-6);
        expect(p.x + p.w).toBeLessThanOrEqual(w - safe.right + 1e-6);
        expect(p.y + p.h).toBeLessThanOrEqual(h - safe.bottom + 1e-6);
      }
      const always = all.filter((p) => !sometimes.has(p.id));
      // The round buttons are circles: their boxes' corners may meet without the buttons.
      const round = (id: string) => id === 'action' || id.startsWith('arc-') || id === 'pick';
      for (let i = 0; i < always.length; i++) {
        for (let j = i + 1; j < always.length; j++) {
          const a = always[i]!;
          const b = always[j]!;
          const touch =
            round(a.id) && round(b.id)
              ? Math.hypot(a.x + a.w / 2 - (b.x + b.w / 2), a.y + a.h / 2 - (b.y + b.h / 2)) <
                (a.w + b.w) / 2 - 1e-6
              : overlaps(a, b);
          expect(touch, `${a.id} meets ${b.id} at ${w}x${h}`).toBe(false);
        }
      }
    }
  });

  it('a skill button is never smaller than 44 interface pixels at full size', () => {
    const layout = phoneLayout();
    for (const id of ['action', 'pick', 'arc-0', 'arc-4']) {
      const p = place(
        layout,
        id,
        { w: 844, h: 390 },
        { top: 12, right: 12, bottom: 12, left: 12 },
      )!;
      expect(p.w, id).toBeGreaterThanOrEqual(44);
    }
  });

  it("chat lines set the chat's height and lift the world bar over it", () => {
    const none = phoneLayout({ chatLines: 0 });
    expect(place(none, 'chat', SCREEN, NO_SAFE)!.visible).toBe(false);
    const eight = phoneLayout({ chatLines: 8 });
    const five = phoneLayout();
    const h = (l: Layout) => place(l, 'chat', SCREEN, NO_SAFE)!.h;
    expect(h(eight)).toBeGreaterThan(h(five));
    expect(place(eight, 'world', SCREEN, NO_SAFE)!.y).toBeLessThan(
      place(five, 'world', SCREEN, NO_SAFE)!.y,
    );
    // Out of range counts are brought into range.
    expect(h(phoneLayout({ chatLines: 99 }))).toBe(h(eight));
  });

  it("the computer layout holds today's places", () => {
    const pc = pcLayout();
    const get = (id: string) => pc.elements.find((e) => e.id === id)!;
    expect([get('chat').anchor, get('chat').dx, get('chat').dy]).toEqual(['bl', 0, 72]);
    expect([get('world').anchor, get('world').dy]).toEqual(['br', 64]);
    expect([get('target').anchor, get('target').dy]).toEqual(['t', 34]);
    expect([get('quest-tracker').anchor, get('quest-tracker').dy]).toEqual(['tr', 76]);
    // The test server's pill stands left of the Settings button at the top right.
    expect([get('banner').anchor, get('banner').dx, get('banner').dy]).toEqual(['tr', 130, 0]);
  });
});

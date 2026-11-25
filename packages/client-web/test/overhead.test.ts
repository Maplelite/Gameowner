import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { P2DCamera, toWorld } from '@mmorpg/render-core';

// The game's modules read the page's address as they load.
vi.hoisted(() => {
  const g = globalThis as { location?: unknown };
  g.location ??= { search: '', protocol: 'http:', host: 'localhost' };
});

import { Overheads } from '../src/game/overhead.js';

/**
 * Name tags (owner, 6 November: "they should always display same size and stay in a fixed
 * location of the NPC"): a tag keeps its size in screen pixels at every zoom, distance and
 * tilt, and stands a fixed number of pixels over the point above its entity's head.
 */

interface Fake {
  style: Record<string, string>;
  children: Fake[];
  lastChild?: Fake;
  textContent: string;
  className: string;
  dataset: Record<string, string>;
  append(...nodes: Fake[]): void;
  prepend(...nodes: Fake[]): void;
  before(): void;
  remove(): void;
  querySelector(): null;
}

function element(): Fake {
  const el: Fake = {
    style: {},
    children: [],
    textContent: '',
    className: '',
    dataset: {},
    append(...nodes) {
      el.children.push(...nodes);
      el.lastChild = el.children[el.children.length - 1];
    },
    prepend(...nodes) {
      el.children.unshift(...nodes);
    },
    before() {},
    remove() {},
    querySelector: () => null,
  };
  return el;
}

const W = 960;
const H = 600;
const STATE = {
  x: 400,
  y: 300,
  z: 0,
  text: 'Stranger',
  hp: 1,
  bar: false,
  height: 48,
  boss: false,
  dead: false,
};

let tags: Overheads;
let view: P2DCamera;

/** Where the tag sits on screen, and the size-bearing styles it was given. */
function placed(entity: number) {
  const el = (tags.root as unknown as Fake).children.at(0)!;
  void entity;
  const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) translate\(-50%, -100%\)/.exec(
    el.style.transform ?? '',
  );
  return { x: Number(m![1]), y: Number(m![2]), el };
}

function head(): { x: number; y: number } {
  view.camera.updateMatrixWorld();
  const p = toWorld(STATE.x, STATE.y, STATE.z + STATE.height).project(view.camera);
  return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H };
}

beforeEach(() => {
  vi.stubGlobal('document', { createElement: element, body: element() });
  view = new P2DCamera();
  view.setAspect(W, H);
  tags = new Overheads(view, document.body as unknown as HTMLElement);
});

afterEach(() => vi.unstubAllGlobals());

function draw(): { x: number; y: number; sized: string } {
  view.goal.x = 400;
  view.goal.y = 340;
  view.focus.x = 400;
  view.focus.y = 340;
  view.update(0.016);
  view.camera.updateMatrixWorld();
  tags.begin();
  tags.show(1, STATE, W, H);
  tags.end();
  const { x, y, el } = placed(1);
  const name = el.lastChild!;
  return { x, y, sized: JSON.stringify([el.style.height, el.style.width, name.style.font]) };
}

describe('name tags', () => {
  it("hangs an NPC's name under its feet at every tilt, with its marker over the head", () => {
    // Owner, 15 November: NPC names floated with the camera; now fixed to the body like a player's.
    for (const pitch of [40, 50, 65]) {
      view.setPitch(pitch);
      draw();
      tags.begin();
      tags.show(1, { ...STATE, height: 0, below: true, markHeight: 48, marker: 'available' }, W, H);
      tags.end();
      const el = (tags.root as unknown as Fake).children.at(0)!;
      const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) translate\(-50%, 0\)/.exec(
        el.style.transform ?? '',
      );
      view.camera.updateMatrixWorld();
      const p = toWorld(STATE.x, STATE.y, STATE.z).project(view.camera);
      const fx = ((p.x + 1) / 2) * W;
      const fy = ((1 - p.y) / 2) * H;
      expect(Number(m![1])).toBeCloseTo(fx, 0);
      expect(Number(m![2])).toBeCloseTo(fy + 4, 0);
      const mark = el.children.find((c) => c.className === 'marker')!;
      expect(mark.style.position).toBe('absolute');
      // The marker's bottom stands 4 px over the head point.
      const h = head();
      expect(fy + Number.parseFloat(mark.style.top ?? '') + 4).toBeCloseTo(h.y - 4, 0);
    }
  });

  it('keep the same size at every zoom and tilt, and the same offset from the head', () => {
    const results: { dx: number; dy: number; sized: string }[] = [];
    for (const pitch of [40, 50, 65]) {
      view.setPitch(pitch);
      for (const zoom of [0.75, 1, 1.25]) {
        view.setZoom(zoom);
        const r = draw();
        const h = head();
        results.push({ dx: r.x - h.x, dy: r.y - h.y, sized: r.sized });
      }
    }
    expect(results).toHaveLength(9);
    for (const r of results) {
      // The tag's bottom edge is 4 px over the head point, centred on it.
      expect(r.dx).toBeCloseTo(0, 0);
      expect(r.dy).toBeCloseTo(-4, 0);
      // No height, width or font that follows the camera.
      expect(r.sized).toBe(results[0]!.sized);
    }
    expect(results[0]!.sized).not.toContain('px","');
  });

  it('stays put when the entity does not move, even if the camera shakes a little', () => {
    draw();
    const before = placed(1);
    view.shake.x = 0.2;
    const again = draw();
    expect(Math.abs(again.x - before.x)).toBeLessThan(1);
    expect(Math.abs(again.y - before.y)).toBeLessThan(1);
  });
});

import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { P2DCamera } from '@mmorpg/render-core';
import { DamageNumbers, LIFE_MS, MAX_ROWS } from '../src/game/numbers.js';

/**
 * The numbers over a fight (B5.9; owner, combat-hit-tiers-display: multi-hit skills show a
 * stack of numbers), on stand-in page elements: a burst stacks row on row, and the stack
 * starts again at the bottom once its numbers are gone, so a long fight never climbs off
 * the screen.
 */

interface FakeElement {
  style: Record<string, string>;
  dataset: Record<string, string>;
  textContent: string;
  children: FakeElement[];
  append(child: FakeElement): void;
  before(): void;
  remove(): void;
  querySelector(): null;
}

function element(): FakeElement {
  return {
    style: {},
    dataset: {},
    textContent: '',
    children: [],
    append(child) {
      this.children.push(child);
    },
    before() {},
    remove() {},
    querySelector: () => null,
  };
}

let parent: FakeElement;
let numbers: DamageNumbers;
const at = { x: 100, y: 100, z: 0 };

beforeEach(() => {
  parent = element();
  vi.stubGlobal('document', { createElement: element });
  const camera = new THREE.OrthographicCamera(-400, 400, 240, -240, 0.1, 5000);
  camera.position.set(0, 0, 1000);
  camera.updateMatrixWorld();
  numbers = new DamageNumbers(
    { camera } as unknown as P2DCamera,
    undefined,
    parent as unknown as HTMLElement,
  );
});

afterEach(() => {
  numbers.dispose();
  vi.unstubAllGlobals();
});

/** The rows of the numbers showing now over the layer's pool, by text. */
const rows = () =>
  parent.children[0]!.children.filter((el) => el.style.display === 'block').map((el) => ({
    text: el.textContent,
    row: Number(el.dataset.row),
  }));

describe('damage numbers (B5.9)', () => {
  it('a multi-hit stacks row on row over its target; another target has its own stack', () => {
    numbers.show(1, at, '10', 'normal');
    numbers.show(1, at, '11', 'normal');
    numbers.show(1, at, '12', 'critical');
    numbers.show(2, at, '5', 'taken');
    expect(rows()).toEqual([
      { text: '10', row: 0 },
      { text: '11', row: 1 },
      { text: '12', row: 2 },
      { text: '5', row: 0 },
    ]);
    expect(numbers.count).toBe(4);
    expect(numbers.shown).toMatchObject({ normal: 2, critical: 1, taken: 1 });
  });

  it('once a stack has faded the next number starts at the bottom again', () => {
    numbers.show(1, at, '10', 'normal');
    numbers.show(1, at, '11', 'normal');
    numbers.update(LIFE_MS, 800, 480);
    expect(numbers.count).toBe(0);
    numbers.show(1, at, '12', 'normal');
    expect(rows()).toEqual([{ text: '12', row: 0 }]);
  });

  it('a steady fight (a held attack, a party on one boss) stays low: rows free again as numbers fade', () => {
    let highest = 0;
    // A hit every 150 ms (the held main attack's pace) for ten seconds.
    for (let i = 0; i < 67; i++) {
      numbers.show(1, at, String(i), 'normal');
      highest = Math.max(highest, ...rows().map((r) => r.row));
      numbers.update(150, 800, 480);
    }
    // No more rows than numbers can show at once at that pace (1000 / 150, rounded up).
    expect(highest).toBeLessThanOrEqual(Math.ceil(LIFE_MS / 150));
    // Each new number takes the lowest row free: the bottom comes back over and over.
    numbers.update(LIFE_MS, 800, 480);
    numbers.show(1, at, 'last', 'normal');
    expect(rows()).toEqual([{ text: 'last', row: 0 }]);
  });

  it('a burst of more hits than rows never stacks past the top row', () => {
    for (let i = 0; i < MAX_ROWS + 4; i++) numbers.show(1, at, String(i), 'normal');
    const all = rows();
    expect(all).toHaveLength(MAX_ROWS + 4);
    expect(Math.max(...all.map((r) => r.row))).toBe(MAX_ROWS - 1);
  });

  it('a critical hit is told apart: the player deals it with a mark and a pop, takes it in its own style (B5.1e)', () => {
    const el = () => parent.children[0]!.children.filter((e) => e.style.display === 'block');
    numbers.show(1, at, '38!', 'critical');
    numbers.show(2, at, '12!', 'taken_critical');
    numbers.show(3, at, '12', 'taken');
    expect(numbers.shown).toMatchObject({ critical: 1, taken_critical: 1, taken: 1 });
    const [dealt, took, plain] = el();
    expect(dealt!.dataset.style).toBe('critical');
    expect(took!.dataset.style).toBe('taken_critical');
    // The taken critical is its own look: bigger than a plain hit taken, in its own colours.
    expect(took!.style.color).not.toBe(plain!.style.color);
    expect(took!.style.font).not.toBe(plain!.style.font);
    // The pop: a critical starts bigger and settles to its size; a plain number never pops.
    numbers.update(20, 800, 480);
    expect(dealt!.style.transform).toMatch(/scale\(1\.\d+\)/);
    expect(took!.style.transform).toMatch(/scale\(1\.\d+\)/);
    expect(plain!.style.transform).not.toMatch(/scale/);
    numbers.update(400, 800, 480);
    expect(dealt!.style.transform).not.toMatch(/scale\(1\.\d+\)/);
  });

  it('the pop is left out while reduce flashes is on, and the mark stays', () => {
    numbers.popWhen = () => false;
    numbers.show(1, at, '38!', 'critical');
    numbers.update(20, 800, 480);
    const [dealt] = parent.children[0]!.children.filter((e) => e.style.display === 'block');
    expect(dealt!.textContent).toBe('38!');
    expect(dealt!.style.transform).not.toMatch(/scale/);
  });
});

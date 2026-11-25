import { describe, expect, it } from 'vitest';
import type { HudSkill, HudSlot } from '../src/game/hud.js';
import {
  dpadVector,
  Inputs,
  pageSlot,
  Pinch,
  QUICK_SLOTS,
  RING_SLOTS,
  skillPages,
  slotExists,
  STICK_DEAD,
  stickVector,
  TouchInput,
  touchMode,
} from '../src/game/touch.js';

/** A skill as the skill bar knows it, an attack with no cost unless given. */
const skill = (over: Partial<HudSkill> = {}): HudSkill => ({
  skill: 1,
  level: 1,
  name: 'Slash',
  icon: '',
  resource: 'mp',
  cost: 0,
  costPercent: 0,
  hpCost: 0,
  cooldownMs: 0,
  charges: 1,
  rechargeMs: 0,
  group: '',
  hold: 0,
  category: 'active',
  ...over,
});
const slot = (kind: HudSlot['kind'], ref = 1): HudSlot => ({ slot: 0, kind, ref });

/** A pointer event as the browser sends it, on a stand-in target. */
const pointer = (type: string, id: number, x: number, y: number, pointerType = 'touch') =>
  Object.assign(new Event(type), { pointerId: id, clientX: x, clientY: y, pointerType });

describe('the stick (B5.9c)', () => {
  it('walks nowhere near its middle, then rises evenly to full speed at the rim', () => {
    expect(stickVector(0, 0, 50)).toEqual({ x: 0, y: 0 });
    // A resting thumb inside the dead zone.
    expect(stickVector(50 * STICK_DEAD, 0, 50)).toEqual({ x: 0, y: 0 });
    expect(stickVector(50, 0, 50)).toEqual({ x: 1, y: 0 });
    // Half way out is less than half speed (the dead zone is taken off first): analog.
    const half = stickVector(0, -25, 50);
    expect(half.x).toBeCloseTo(0);
    expect(half.y).toBeCloseTo(-(0.5 - STICK_DEAD) / (1 - STICK_DEAD));
    // Past the rim it keeps steering, never faster than full speed.
    const past = stickVector(300, 400, 50);
    expect(Math.hypot(past.x, past.y)).toBeCloseTo(1);
    expect(past.x / past.y).toBeCloseTo(0.75);
    // Any direction (design 8.1: free 360-degree movement).
    const diagonal = stickVector(-40, 40, 50);
    expect(diagonal.x).toBeCloseTo(-diagonal.y);
    expect(diagonal.x).toBeLessThan(0);
    // No reach, no walking.
    expect(stickVector(10, 10, 0)).toEqual({ x: 0, y: 0 });
  });

  it('writes into the object it is given, as it is read every move', () => {
    const out = { x: 9, y: 9 };
    expect(stickVector(50, 0, 50, out)).toBe(out);
    expect(out).toEqual({ x: 1, y: 0 });
  });
});

describe('the skill arc and its pages (B5.9c, B5.9d)', () => {
  it("holds five buttons, and the potions are the next two slots, never one of the arc's", () => {
    expect(RING_SLOTS).toEqual([0, 1, 2, 3, 4]);
    expect(QUICK_SLOTS).toEqual([5, 6]);
  });

  it("page n shows the slots from n times the arc size, up to the bar's size", () => {
    expect(pageSlot(0, 0)).toBe(0);
    expect(pageSlot(0, 4)).toBe(4);
    expect(pageSlot(1, 0)).toBe(5);
    expect(pageSlot(2, 4)).toBe(14);
    // A bar of 15 slots (the default, B5.9k) has three pages of five; slots past the bar do
    // not exist.
    expect(skillPages(15)).toBe(3);
    expect(skillPages(5)).toBe(1);
    expect(skillPages(6)).toBe(2);
    expect(slotExists(14, 15)).toBe(true);
    expect(slotExists(11, 12)).toBe(true);
    expect(slotExists(12, 12)).toBe(false);
    expect(slotExists(7, 6)).toBe(false);
    // The server's bar can be longer than the keys reach: touch stops at the fifteen with actions.
    expect(skillPages(64)).toBe(3);
    // Not known yet: the default fifteen.
    expect(skillPages(0)).toBe(3);
    expect(slotExists(14, 0)).toBe(true);
  });

  it('acts as the finger goes down for attacks, charges and channels; on a tap otherwise', () => {
    // Held: an attack repeats (owner, combat-fight-rhythm), a charge or channel is let go.
    expect(touchMode(slot('skill'), skill())).toBe('hold');
    expect(touchMode(slot('skill'), skill({ category: 'buff', hold: 1 }))).toBe('hold');
    expect(touchMode(slot('skill'), skill({ hold: 2 }))).toBe('hold');
    // Not known yet: as the key treats it, an attack.
    expect(touchMode(slot('skill'), undefined)).toBe('hold');
    // A tap: buffs, toggles and potions act once; a held finger only reads the tooltip.
    expect(touchMode(slot('skill'), skill({ category: 'buff' }))).toBe('tap');
    expect(touchMode(slot('skill'), skill({ category: 'toggle' }))).toBe('tap');
    expect(touchMode(slot('skill'), skill({ category: 'passive' }))).toBe('tap');
    expect(touchMode(slot('item'), undefined)).toBe('tap');
    expect(touchMode(slot('empty'), undefined)).toBe('tap');
    expect(touchMode(undefined, undefined)).toBe('tap');
  });
});

describe('the D-pad (B5.9d)', () => {
  const half = 50;
  const at = (dx: number, dy: number) => dpadVector(dx, dy, half);
  it('walks nowhere in the middle', () => {
    expect(at(0, 0)).toEqual({ x: 0, y: 0 });
    expect(at(5, -5)).toEqual({ x: 0, y: 0 });
  });
  it('gives the four straight ways on the arrows', () => {
    expect(at(40, 0)).toEqual({ x: 1, y: 0 });
    expect(at(-40, 3)).toEqual({ x: -1, y: 0 });
    expect(at(2, -40)).toEqual({ x: 0, y: -1 });
    expect(at(-4, 40)).toEqual({ x: 0, y: 1 });
  });
  it('gives the diagonal between two arrows or on a corner, as long as a straight walk', () => {
    for (const [dx, dy] of [
      [35, 35],
      [-35, 35],
      [35, -35],
      [-35, -35],
      [40, 25],
    ] as const) {
      const v = at(dx, dy);
      expect(Math.hypot(v.x, v.y)).toBeCloseTo(1);
      expect(Math.abs(v.x)).toBeGreaterThan(0.5);
      expect(Math.abs(v.y)).toBeGreaterThan(0.5);
      expect(Math.sign(v.x)).toBe(Math.sign(dx));
      expect(Math.sign(v.y)).toBe(Math.sign(dy));
    }
  });
  it('turns the walk as the thumb slides round the pad, with no gap between ways', () => {
    const ways = new Set<string>();
    for (let deg = 0; deg < 360; deg += 5) {
      const v = at(Math.cos((deg * Math.PI) / 180) * 45, Math.sin((deg * Math.PI) / 180) * 45);
      expect(Math.hypot(v.x, v.y)).toBeCloseTo(1);
      ways.add(`${v.x.toFixed(1)},${v.y.toFixed(1)}`);
    }
    expect(ways.size).toBe(8);
  });
  it('writes into the object it is given', () => {
    const out = { x: 9, y: 9 };
    expect(dpadVector(40, 0, 50, out)).toBe(out);
  });
});

describe('the touch screen as an input device (B5.9c)', () => {
  it('feeds actions as the keys do: the first finger starts one, the last ends it', () => {
    const input = new TouchInput();
    const seen: string[] = [];
    input.onPress('attack', () => seen.push('down'));
    const stop = input.onRelease('attack', () => seen.push('up'));
    input.press('attack');
    input.press('attack');
    expect(input.isDown('attack')).toBe(true);
    input.release('attack');
    expect(seen).toEqual(['down']);
    input.release('attack');
    expect(seen).toEqual(['down', 'up']);
    expect(input.isDown('attack')).toBe(false);
    // A release with nothing held ends nothing.
    input.release('attack');
    expect(seen).toEqual(['down', 'up']);
    // A tap starts and ends at once.
    input.tap('attack');
    expect(seen).toEqual(['down', 'up', 'down', 'up']);
    stop();
    input.tap('attack');
    expect(seen).toEqual(['down', 'up', 'down', 'up', 'down']);
  });

  it('steers at most at full speed, and every finger lost ends what it held', () => {
    const input = new TouchInput();
    input.steer(3, 4);
    expect(input.move().x).toBeCloseTo(0.6);
    expect(input.move().y).toBeCloseTo(0.8);
    input.steer(0.2, -0.1);
    expect(input.move()).toEqual({ x: 0.2, y: -0.1 });
    // The same object each frame.
    expect(input.move()).toBe(input.move());
    const ended: string[] = [];
    for (const a of ['hotbar.1', 'target.engage']) input.onRelease(a, () => ended.push(a));
    input.press('hotbar.1');
    input.press('hotbar.1');
    input.press('target.engage');
    input.releaseAll();
    expect(ended.sort()).toEqual(['hotbar.1', 'target.engage']);
    expect(input.move()).toEqual({ x: 0, y: 0 });
    expect(input.isDown('hotbar.1')).toBe(false);
    // Nothing is left to end.
    input.releaseAll();
    expect(ended).toHaveLength(2);
  });

  it('adds the keys and the stick into one input: one press for a key and a finger', () => {
    const keys = new TouchInput();
    const touch = new TouchInput();
    const input = new Inputs([keys, touch]);
    const seen: string[] = [];
    input.onPress('hotbar.1', () => seen.push('down'));
    const stop = input.onRelease('hotbar.1', () => seen.push('up'));
    keys.press('hotbar.1');
    touch.press('hotbar.1');
    expect(seen).toEqual(['down']);
    expect(input.isDown('hotbar.1')).toBe(true);
    keys.release('hotbar.1');
    expect(seen).toEqual(['down']);
    expect(input.isDown('hotbar.1')).toBe(true);
    touch.release('hotbar.1');
    expect(seen).toEqual(['down', 'up']);
    expect(input.isDown('hotbar.1')).toBe(false);
    stop();
    touch.tap('hotbar.1');
    expect(seen).toEqual(['down', 'up', 'down']);
    // Walking: the vectors add up, never past full speed.
    keys.steer(1, 0);
    touch.steer(0, 0);
    expect(input.move()).toEqual({ x: 1, y: 0 });
    touch.steer(0, 1);
    expect(Math.hypot(input.move().x, input.move().y)).toBeCloseTo(1);
    expect(input.move().x).toBeCloseTo(input.move().y);
    touch.steer(-1, 0);
    keys.steer(0, 0);
    expect(input.move()).toEqual({ x: -1, y: 0 });
  });
});

describe('pinch to zoom (B5.9c)', () => {
  function stage() {
    const view = {
      zoom: 1,
      setZoom(z: number) {
        view.zoom = Math.min(1.25, Math.max(0.75, z));
      },
    };
    return { canvas: new EventTarget(), view };
  }

  it('two fingers spread on the game bring the camera nearer, pinched take it away', () => {
    const s = stage();
    const page = new EventTarget();
    const pinch = new Pinch(s, page);
    pinch.bind();
    s.canvas.dispatchEvent(pointer('pointerdown', 1, 100, 100));
    // One finger is no pinch: it moves nothing (it may be a tap).
    page.dispatchEvent(pointer('pointermove', 1, 140, 100));
    expect(s.view.zoom).toBe(1);
    expect(pinch.pinching).toBe(false);
    s.canvas.dispatchEvent(pointer('pointerdown', 2, 240, 100));
    expect(pinch.pinching).toBe(true);
    // 100 apart, then 110: the camera comes nearer by as much.
    page.dispatchEvent(pointer('pointermove', 2, 250, 100));
    expect(s.view.zoom).toBeCloseTo(100 / 110);
    // Pinched in, it goes farther, within the camera's own range.
    page.dispatchEvent(pointer('pointermove', 2, 150, 100));
    expect(s.view.zoom).toBe(1.25);
    // A finger lifts: the other alone zooms nothing.
    page.dispatchEvent(pointer('pointerup', 2, 150, 100));
    expect(pinch.pinching).toBe(false);
    page.dispatchEvent(pointer('pointermove', 1, 400, 100));
    expect(s.view.zoom).toBe(1.25);
    page.dispatchEvent(pointer('pointercancel', 1, 400, 100));
    pinch.unbind();
    s.canvas.dispatchEvent(pointer('pointerdown', 3, 0, 0));
    expect(pinch.pinching).toBe(false);
  });

  it('a mouse never pinches', () => {
    const s = stage();
    const page = new EventTarget();
    const pinch = new Pinch(s, page);
    pinch.bind();
    s.canvas.dispatchEvent(pointer('pointerdown', 1, 0, 0, 'mouse'));
    s.canvas.dispatchEvent(pointer('pointerdown', 2, 100, 0, 'mouse'));
    page.dispatchEvent(pointer('pointermove', 2, 300, 0, 'mouse'));
    expect(pinch.pinching).toBe(false);
    expect(s.view.zoom).toBe(1);
  });
});

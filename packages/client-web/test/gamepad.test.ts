import { describe, expect, it } from 'vitest';
import { GamepadInput, PadBindings, defaultPadLayout, type PadLayout } from '@mmorpg/client-core';
import { GamepadPoller, frameOf, type PadSource } from '../src/platform/gamepad.js';
import {
  actionButton,
  buttonName,
  mergeGameLayout,
  padName,
  padStyle,
  slotName,
} from '../src/game/pad.js';
import { CURSOR_RANGE, entityInDirection } from '../src/game/pad-target.js';
import { SETTINGS_STRINGS } from '@mmorpg/shared';

/** A fake browser pad: the test sets its buttons and axes. */
function fake(index: number, id = 'Xbox 360 Controller (STANDARD GAMEPAD)') {
  const pad = {
    id,
    index,
    connected: true,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0, 0, 0],
  };
  return {
    pad: pad as PadSource,
    press(i: number, value = 1) {
      pad.buttons[i] = { pressed: value >= 1, value };
    },
    release(i: number) {
      pad.buttons[i] = { pressed: false, value: 0 };
    },
  };
}

const t = (key: string, params?: Record<string, unknown>) => {
  let text = SETTINGS_STRINGS[key] ?? key;
  for (const [k, v] of Object.entries(params ?? {})) text = text.replace(`{${k}}`, String(v));
  return text;
};

function poller(pads: (PadSource | null)[]) {
  const bindings = new PadBindings(undefined, defaultPadLayout());
  const input = new GamepadInput(() => bindings.layout);
  const events: string[] = [];
  const p = new GamepadPoller(
    input,
    {
      onChange: (c) => events.push(`${c.kind}:${c.count}`),
      onUse: (u) => events.push(`use:${u.index}`),
      onActive: () => events.push('active'),
    },
    () => pads,
  );
  return { p, input, events, bindings, pads };
}

describe('the browser pad (B5.9g)', () => {
  it('reads the standard mapping, a trigger by half its travel', () => {
    const f = fake(0);
    f.press(0);
    f.press(6, 0.7);
    f.press(7, 0.2);
    const frame = frameOf(f.pad);
    expect(frame.pressed[0]).toBe(true);
    expect(frame.pressed[6]).toBe(true);
    expect(frame.pressed[7]).toBe(false);
    expect(frame.pressed[16]).toBeUndefined();
    expect(frame.axes).toHaveLength(4);
  });

  it('walks, attacks and uses a quick slot through the poller', () => {
    const a = fake(0);
    const { p, input } = poller([a.pad]);
    const seen: string[] = [];
    input.onPress('attack', () => seen.push('attack'));
    input.onPress('hotbar.7', () => seen.push('hotbar.7'));
    a.pad.axes = [1, 0, 0, 0];
    p.poll(0, () => false);
    expect(input.move()).toEqual({ x: 1, y: 0 });
    a.pad.axes = [0, 0, 0, 0];
    a.press(0);
    p.poll(16, () => false);
    expect(seen).toEqual(['attack']);
    a.release(0);
    p.poll(32, () => false);
    // LT (trigger button 6) with X (button 2).
    a.press(6, 1);
    a.press(2);
    p.poll(48, () => false);
    expect(seen).toEqual(['attack', 'hotbar.7']);
  });

  it('tells of a pad that connects and one that goes', () => {
    const a = fake(0);
    const { p, events, pads } = poller([null]);
    p.poll(0, () => false);
    expect(events).toEqual([]);
    pads[0] = a.pad;
    p.poll(1, () => false);
    expect(events).toEqual(['connected:1', 'use:0']);
    a.pad.connected = false;
    p.poll(2, () => false);
    expect(events.at(-1)).toBe('disconnected:0');
  });

  it('ends what a pad held when it is unplugged', () => {
    const a = fake(0);
    const { p, input } = poller([a.pad]);
    a.press(0);
    p.poll(0, () => false);
    expect(input.isDown('attack')).toBe(true);
    a.pad.connected = false;
    p.poll(1, () => false);
    expect(input.isDown('attack')).toBe(false);
  });

  it('lets the pad used last drive, and lets go of the first', () => {
    const a = fake(0);
    const b = fake(1, 'DualSense Wireless Controller (STANDARD GAMEPAD)');
    const { p, input, events } = poller([a.pad, b.pad]);
    a.press(0);
    p.poll(0, () => false);
    expect(input.isDown('attack')).toBe(true);
    // The second pad is pushed while the first is still: the first keeps driving.
    b.pad.axes = [0, 1, 0, 0];
    p.poll(16, () => false);
    expect(input.move()).toEqual({ x: 0, y: 0 });
    // The first lets go and the second is pushed: it takes over, and the first ends.
    a.release(0);
    p.poll(32, () => false);
    expect(events.filter((e) => e.startsWith('use'))).toEqual(['use:0', 'use:1']);
    expect(input.isDown('attack')).toBe(false);
    expect(input.move()).toEqual({ x: 0, y: 1 });
  });

  it('reports activity, and puts the pad in its menu mode when asked', () => {
    const a = fake(0);
    const { p, input, events } = poller([a.pad]);
    p.poll(0, () => false);
    expect(events).not.toContain('active');
    a.press(1);
    p.poll(1, () => false);
    expect(events).toContain('active');
    a.release(1);
    p.poll(2, () => true);
    expect(input.mode).toBe('menu');
    p.poll(3, () => false);
    expect(input.mode).toBe('play');
  });

  it('survives a browser with no pads, or one that throws', () => {
    const { p } = poller([]);
    p.poll(0, () => false);
    const throwing = new GamepadPoller(
      new GamepadInput(() => defaultPadLayout()),
      { onChange: () => {}, onUse: () => {}, onActive: () => {} },
      () => {
        throw new Error('blocked');
      },
    );
    expect(() => throwing.poll(0, () => false)).not.toThrow();
  });
});

describe('controller names (B5.9g)', () => {
  it('tells the kind of controller from the browser id', () => {
    expect(padStyle('Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)')).toBe(
      'xbox',
    );
    expect(padStyle('054c-0ce6-DualSense Wireless Controller')).toBe('playstation');
    expect(padStyle('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe(
      'playstation',
    );
    expect(padStyle('Nintendo Switch Pro Controller (STANDARD GAMEPAD Vendor: 057e)')).toBe(
      'nintendo',
    );
    expect(padStyle('USB Gamepad')).toBe('xbox');
  });

  it('shortens the name and falls back when there is none', () => {
    expect(padName('Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)', '?')).toBe(
      'Xbox 360 Controller',
    );
    expect(padName('054c-0ce6-DualSense Wireless Controller', '?')).toBe(
      'DualSense Wireless Controller',
    );
    expect(padName('(STANDARD GAMEPAD)', 'Controller')).toBe('Controller');
    expect(padName('x'.repeat(80), '?')).toHaveLength(40);
  });

  it('names buttons by the kind of controller, with strings for every one', () => {
    for (const style of ['xbox', 'playstation', 'nintendo'] as const) {
      for (const b of defaultButtons) expect(buttonName(b, style, t)).not.toContain('core.pad');
    }
    expect(buttonName('a', 'xbox', t)).toBe('A');
    expect(buttonName('a', 'playstation', t)).toBe('Cross');
    expect(buttonName('lt', 'nintendo', t)).toBe('ZL');
  });

  it('names a quick slot with the trigger to hold, and finds an action', () => {
    const layout = defaultPadLayout();
    expect(slotName(layout, 'base.a', 'xbox', t)).toBe('A');
    expect(slotName(layout, 'l.x', 'xbox', t)).toBe('LT+X');
    expect(slotName(layout, 'r.up', 'playstation', t)).toBe('R2+D-pad up');
    expect(actionButton(layout, 'attack', 'xbox', t)).toBe('A');
    expect(actionButton(layout, 'hotbar.7', 'xbox', t)).toBe('LT+X');
    expect(actionButton(layout, 'nothing', 'xbox', t)).toBeUndefined();
    // A bumper that holds the switch is the one named.
    layout.base.lb = 'pad.quick.l';
    layout.base.lt = '';
    expect(slotName(layout, 'l.x', 'xbox', t)).toBe('LB+X');
  });
});

const defaultButtons = [
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'back',
  'start',
  'l3',
  'r3',
  'up',
  'down',
  'left',
  'right',
];

describe("the game's own layout (B5.9g)", () => {
  it('keeps the engine slot for an empty one, empties a "none", and takes the rest', () => {
    const base = defaultPadLayout();
    const merged: PadLayout = mergeGameLayout({
      base: { a: 'hotbar.1', b: '', x: 'none', bogus: 'attack' },
      l: { up: 'skills' },
      dpad: 'fixed',
    });
    expect(merged.base.a).toBe('hotbar.1');
    expect(merged.base.b).toBe(base.base.b);
    expect(merged.base.x).toBe('');
    expect(merged.l.up).toBe('skills');
    expect(merged.l.a).toBe(base.l.a);
    expect(merged.dpad).toBe('fixed');
    expect('bogus' in merged.base).toBe(false);
    expect(mergeGameLayout(undefined)).toEqual(base);
    expect(mergeGameLayout({ dpad: 'sideways' }).dpad).toBe('auto');
  });
});

describe('the cursor (B5.9g)', () => {
  const at = (x: number, y: number) => ({ x, y });
  const things = new Map([
    [1, at(100, 100)], // you
    [2, at(160, 100)], // east, near
    [3, at(300, 100)], // east, far
    [4, at(100, 40)], // north
    [5, at(100, 190)], // south
    [6, at(20, 100)], // west
    [7, at(100 + CURSOR_RANGE + 50, 100)], // east, out of range
  ]);
  const none = new Set<number>([1]);

  it('picks the nearest in the direction pushed', () => {
    const from = at(100, 100);
    expect(entityInDirection(from, { x: 1, y: 0 }, things, none)).toBe(2);
    expect(entityInDirection(from, { x: 0, y: -1 }, things, none)).toBe(4);
    expect(entityInDirection(from, { x: 0, y: 1 }, things, none)).toBe(5);
    expect(entityInDirection(from, { x: -1, y: 0 }, things, none)).toBe(6);
  });

  it('moves on from the target, skipping it', () => {
    expect(entityInDirection(at(160, 100), { x: 1, y: 0 }, things, new Set([1, 2]))).toBe(3);
    // Nothing further that way: the target stays.
    expect(entityInDirection(at(300, 100), { x: 1, y: 0 }, things, new Set([1, 3, 7]))).toBe(0);
  });

  it('leaves out what is behind, off to the side, out of range or on the spot', () => {
    // Straight up from a thing to the east, and one behind.
    expect(
      entityInDirection(at(100, 100), { x: 0, y: -1 }, new Map([[2, at(160, 100)]]), none),
    ).toBe(0);
    expect(
      entityInDirection(at(100, 100), { x: -1, y: 0 }, new Map([[2, at(160, 100)]]), none),
    ).toBe(0);
    expect(entityInDirection(at(100, 100), { x: 0, y: 0 }, things, none)).toBe(0);
    expect(
      entityInDirection(at(100, 100), { x: 1, y: 0 }, new Map([[7, at(900, 100)]]), none),
    ).toBe(0);
    expect(
      entityInDirection(at(100, 100), { x: 1, y: 0 }, new Map([[9, at(100, 100)]]), none),
    ).toBe(0);
  });
});

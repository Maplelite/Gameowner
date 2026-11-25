import { describe, expect, it } from 'vitest';
import {
  CURSOR_REPEAT_MS,
  GamepadInput,
  MemoryStorage,
  PAD_BUTTONS,
  PAD_DEAD_ZONE,
  PAD_KEY,
  PadBindings,
  QUICK_BUTTONS,
  REPEAT_FIRST_MS,
  REPEAT_MS,
  activeSet,
  allSlots,
  defaultPadLayout,
  emptyPadLayout,
  menuDirection,
  parsePadLayout,
  resolveButton,
  slotAction,
  slotsOf,
  stickDirection,
  type PadButton,
  type PadFrame,
  type PadNav,
} from '../src/index.js';

/** A frame with these buttons down and these axes. */
function frame(buttons: PadButton[] = [], axes: number[] = [0, 0, 0, 0]): PadFrame {
  return { pressed: PAD_BUTTONS.map((b) => buttons.includes(b)), axes };
}

function setup(layout = defaultPadLayout()) {
  const bindings = new PadBindings(undefined, layout);
  const pad = new GamepadInput(() => bindings.layout);
  const log: string[] = [];
  const watch = (...actions: string[]) => {
    for (const a of actions) {
      pad.onPress(a, () => log.push(`+${a}`));
      pad.onRelease(a, () => log.push(`-${a}`));
    }
  };
  return { bindings, pad, log, watch };
}

describe('the left stick (B5.9g)', () => {
  it('rests inside the dead zone', () => {
    expect(stickDirection(0, 0)).toEqual({ x: 0, y: 0 });
    expect(stickDirection(PAD_DEAD_ZONE - 0.01, 0)).toEqual({ x: 0, y: 0 });
    expect(stickDirection(0.2, 0.2)).toEqual({ x: 0, y: 0 });
    expect(stickDirection(NaN, 1)).toEqual({ x: 0, y: 0 });
    expect(stickDirection(PAD_DEAD_ZONE + 0.1, 0).x).toBe(1);
  });

  it('points in eight directions at full length, as the keyboard does', () => {
    const d = Math.SQRT1_2;
    const cases: [number, number, number, number][] = [
      [1, 0, 1, 0],
      [0.9, 0.8, d, d],
      [0, 1, 0, 1],
      [-0.7, 0.9, -d, d],
      [-1, 0, -1, 0],
      [-0.9, -0.8, -d, -d],
      [0, -1, 0, -1],
      [0.5, -0.9, d, -d],
      // A half push is still full speed.
      [0.4, 0, 1, 0],
    ];
    for (const [x, y, ex, ey] of cases) {
      const out = stickDirection(x, y);
      expect(out.x).toBeCloseTo(ex, 5);
      expect(out.y).toBeCloseTo(ey, 5);
    }
  });

  it('is a menu direction on the stronger axis', () => {
    expect(menuDirection(0.9, 0.5)).toEqual([1, 0]);
    expect(menuDirection(-0.2, 0.8)).toEqual([0, 1]);
    expect(menuDirection(0.1, 0.1)).toEqual([0, 0]);
  });

  it('walks the movement vector, and the D-pad can hold Move too', () => {
    const { pad, bindings } = setup();
    pad.update(frame([], [1, 0, 0, 0]), 0);
    expect(pad.move()).toEqual({ x: 1, y: 0 });
    pad.update(frame([], [0, -1, 0, 0]), 16);
    expect(pad.move()).toEqual({ x: 0, y: -1 });
    pad.update(frame(), 32);
    expect(pad.move()).toEqual({ x: 0, y: 0 });
    // A D-pad button given Move left and up walks diagonally.
    bindings.bind('base.left', 'left');
    bindings.bind('base.up', 'up');
    pad.update(frame(['left', 'up']), 48);
    expect(pad.move().x).toBeCloseTo(-Math.SQRT1_2);
    expect(pad.move().y).toBeCloseTo(-Math.SQRT1_2);
    expect(pad.isDown('left')).toBe(true);
    pad.update(frame(), 64);
    expect(pad.isDown('left')).toBe(false);
    expect(pad.move()).toEqual({ x: 0, y: 0 });
  });
});

describe('buttons are actions (B5.9g)', () => {
  it('presses on the way down and releases on the way up, once', () => {
    const { pad, log, watch } = setup();
    watch('attack');
    pad.update(frame(['a']), 0);
    pad.update(frame(['a']), 16);
    expect(pad.isDown('attack')).toBe(true);
    expect(log).toEqual(['+attack']);
    pad.update(frame(), 32);
    expect(pad.isDown('attack')).toBe(false);
    expect(log).toEqual(['+attack', '-attack']);
  });

  it('reports activity only for a button or a stick', () => {
    const { pad } = setup();
    expect(pad.update(frame(), 0)).toBe(false);
    expect(pad.update(frame([], [0.1, 0.1, 0, 0]), 1)).toBe(false);
    expect(pad.update(frame([], [0.9, 0, 0, 0]), 2)).toBe(true);
    expect(pad.update(frame(['x']), 3)).toBe(true);
    // Held is not new.
    expect(pad.update(frame(['x']), 4)).toBe(false);
  });

  it('uses a quick slot while a trigger is held with a face button', () => {
    const { pad, log, watch } = setup();
    watch('hotbar.7', 'hotbar.11', 'pickup');
    // LT with X is the L set's X.
    pad.update(frame(['lt']), 0);
    pad.update(frame(['lt', 'x']), 16);
    expect(log).toEqual(['+hotbar.7']);
    pad.update(frame(['lt']), 32);
    expect(log).toEqual(['+hotbar.7', '-hotbar.7']);
    pad.update(frame(), 48);
    // RT with X is the R set's X.
    pad.update(frame(['rt', 'x']), 64);
    expect(log.at(-1)).toBe('+hotbar.11');
    pad.update(frame(), 80);
    // X alone is its own.
    pad.update(frame(['x']), 96);
    expect(log.at(-1)).toBe('+pickup');
  });

  it('treats a trigger and a face button in one frame as a chord', () => {
    const { pad, log, watch } = setup();
    watch('hotbar.5');
    pad.update(frame(['a', 'lt']), 0);
    expect(log).toEqual(['+hotbar.5']);
  });

  it('ends what a button started even when the trigger was let go first', () => {
    const { pad, log, watch } = setup();
    watch('hotbar.6');
    pad.update(frame(['lt', 'b']), 0);
    pad.update(frame(['b']), 16);
    expect(pad.isDown('hotbar.6')).toBe(true);
    pad.update(frame(), 32);
    expect(log).toEqual(['+hotbar.6', '-hotbar.6']);
  });

  it('keeps a button on its own action when the trigger comes after it', () => {
    const { pad, log, watch } = setup();
    watch('attack', 'hotbar.5');
    pad.update(frame(['a']), 0);
    pad.update(frame(['a', 'lt']), 16);
    pad.update(frame(['lt']), 32);
    expect(log).toEqual(['+attack', '-attack']);
  });

  it('does nothing for a trigger alone, and holds both triggers as no set', () => {
    const { pad, log, watch } = setup();
    watch('hotbar.5', 'hotbar.9', 'attack');
    pad.update(frame(['lt', 'rt', 'a']), 0);
    expect(log).toEqual(['+attack']);
  });

  it('makes OK and Cancel do Interact and Clear target', () => {
    const { pad, log, watch, bindings } = setup();
    watch('interact', 'target.clear');
    bindings.bind('base.a', 'pad.ok');
    pad.update(frame(['a']), 0);
    pad.update(frame(), 1);
    pad.update(frame(['b']), 2);
    expect(log).toEqual(['+interact', '-interact', '+target.clear']);
  });

  it('lets two buttons on one action make one press', () => {
    const { pad, log, watch, bindings } = setup();
    watch('attack');
    bindings.bind('base.y', 'attack');
    pad.update(frame(['a', 'y']), 0);
    pad.update(frame(['y']), 1);
    expect(log).toEqual(['+attack']);
    pad.update(frame(), 2);
    expect(log).toEqual(['+attack', '-attack']);
  });

  it('ends every start when the pad is let go of', () => {
    const { pad, log, watch } = setup();
    watch('attack');
    pad.update(frame(['a']), 0);
    pad.releaseAll();
    expect(log).toEqual(['+attack', '-attack']);
    // The button is still down on the next frame: it starts again, as a new press.
    pad.update(frame(['a']), 1);
    expect(log).toEqual(['+attack', '-attack', '+attack']);
  });
});

describe('the quick-slot sets (B5.9g)', () => {
  const held = (...b: PadButton[]) => new Set<PadButton>(b);

  it('picks the set of the held button that holds the switch', () => {
    const layout = defaultPadLayout();
    expect(activeSet(layout, held())).toBe('base');
    expect(activeSet(layout, held('lt'))).toBe('l');
    expect(activeSet(layout, held('rt'))).toBe('r');
    expect(activeSet(layout, held('lt', 'rt'))).toBe('base');
    // A bumper can hold the switch too.
    layout.base.lb = 'pad.quick.l';
    expect(activeSet(layout, held('lb'))).toBe('l');
  });

  it('Auto-Switch gives the D-pad the held trigger set, Fixed its own', () => {
    const layout = defaultPadLayout();
    expect(resolveButton(layout, 'up', held())).toBe('hotbar.1');
    expect(resolveButton(layout, 'up', held('lt'))).toBe('inventory');
    expect(resolveButton(layout, 'left', held('rt'))).toBe('mail');
    layout.dpad = 'fixed';
    expect(resolveButton(layout, 'up', held('lt'))).toBe('hotbar.1');
    // Fixed leaves the face buttons on the sets.
    expect(resolveButton(layout, 'a', held('lt'))).toBe('hotbar.5');
  });

  it('does not switch the sets for the bumpers, sticks or centre buttons', () => {
    const layout = defaultPadLayout();
    expect(resolveButton(layout, 'rb', held('lt'))).toBe('target.cycle');
    expect(resolveButton(layout, 'back', held('rt'))).toBe('settings');
    expect(resolveButton(layout, 'lt', held('rt'))).toBe('pad.quick.l');
  });

  it('runs a bumper as the switch when it holds it', () => {
    const { pad, log, watch, bindings } = setup();
    watch('hotbar.8', 'target.cycle_back');
    bindings.bind('base.lb', 'pad.quick.l');
    bindings.bind('base.lt', '');
    pad.update(frame(['lb', 'y']), 0);
    expect(log).toEqual(['+hotbar.8']);
  });

  it('leaves an empty quick slot empty', () => {
    const { pad, log, watch, bindings } = setup();
    watch('attack', 'hotbar.5');
    bindings.bind('l.a', '');
    pad.update(frame(['lt', 'a']), 0);
    expect(log).toEqual([]);
    expect(slotAction(bindings.layout, 'l.a')).toBe('');
  });

  it('always lets Start open the menu when no button holds it', () => {
    const layout = emptyPadLayout();
    expect(resolveButton(layout, 'start', held())).toBe('menu');
    expect(resolveButton(layout, 'back', held())).toBe('');
    layout.base.back = 'menu';
    expect(resolveButton(layout, 'start', held())).toBe('');
  });

  it('lists the slots of an action', () => {
    const layout = defaultPadLayout();
    expect(slotsOf(layout, 'hotbar.7')).toEqual(['l.x']);
    expect(slotsOf(layout, 'attack')).toEqual(['base.a']);
    expect(slotsOf(layout, 'nothing')).toEqual([]);
    expect(allSlots()).toHaveLength(PAD_BUTTONS.length + QUICK_BUTTONS.length * 2);
  });
});

describe('the menu mode (B5.9g)', () => {
  function menuSetup() {
    const s = setup();
    const navs: string[] = [];
    s.pad.onNav((n: PadNav) =>
      navs.push(n.kind === 'dir' || n.kind === 'cursor' ? `${n.kind}:${n.x},${n.y}` : n.kind),
    );
    s.watch('attack');
    return { ...s, navs };
  }

  it('sends A, B, the bumpers and Start as interface moves, and no game action', () => {
    const { pad, navs, log } = menuSetup();
    pad.mode = 'menu';
    pad.update(frame(), 0);
    for (const [i, b] of (['a', 'b', 'lb', 'rb', 'start'] as PadButton[]).entries()) {
      pad.update(frame([b]), 10 + i * 10);
      pad.update(frame(), 15 + i * 10);
    }
    expect(navs).toEqual(['ok', 'cancel', 'tab-prev', 'tab-next', 'menu']);
    expect(log).toEqual([]);
  });

  it('moves the focus with the D-pad and both sticks, repeating while held', () => {
    const { pad, navs } = menuSetup();
    pad.mode = 'menu';
    pad.update(frame(), 0);
    pad.update(frame(['down']), 1);
    pad.update(frame(['down']), REPEAT_FIRST_MS);
    expect(navs).toEqual(['dir:0,1']);
    pad.update(frame(['down']), REPEAT_FIRST_MS + 1);
    pad.update(frame(['down']), REPEAT_FIRST_MS + 1 + REPEAT_MS);
    expect(navs).toEqual(['dir:0,1', 'dir:0,1', 'dir:0,1']);
    pad.update(frame(), 1000);
    pad.update(frame([], [-0.9, 0.2, 0, 0]), 1010);
    pad.update(frame([], [0, 0, 0, -0.9]), 1020);
    expect(navs.slice(3)).toEqual(['dir:-1,0', 'dir:0,-1']);
    // Back at rest, the next push is a new move at once.
    pad.update(frame(), 1030);
    pad.update(frame([], [-0.9, 0, 0, 0]), 1040);
    expect(navs.at(-1)).toBe('dir:-1,0');
  });

  it('does not walk or fire the layout in the menu mode', () => {
    const { pad, log } = menuSetup();
    pad.mode = 'menu';
    pad.update(frame(['x'], [1, 0, 0, 0]), 0);
    expect(pad.move()).toEqual({ x: 0, y: 0 });
    expect(log).toEqual([]);
  });

  it('waits for buttons held across a mode change to be let go', () => {
    const { pad, navs, log } = menuSetup();
    pad.update(frame(['a']), 0);
    expect(log).toEqual(['+attack']);
    // A window opens while A is held: the attack ends, and A is not an OK.
    pad.mode = 'menu';
    pad.update(frame(['a']), 16);
    expect(log).toEqual(['+attack', '-attack']);
    expect(navs).toEqual([]);
    pad.update(frame(), 32);
    pad.update(frame(['a']), 48);
    expect(navs).toEqual(['ok']);
    // And back: B held as the window closes does not press its game action.
    pad.update(frame(['b']), 64);
    pad.mode = 'play';
    pad.update(frame(['b']), 80);
    expect(navs).toEqual(['ok', 'cancel']);
    pad.update(frame(), 96);
    pad.update(frame(['a']), 112);
    expect(log.at(-1)).toBe('+attack');
  });
});

describe('the cursor in play (B5.9g)', () => {
  it('sends the right stick as cursor moves, one per push and slowly while held', () => {
    const { pad } = setup();
    const navs: string[] = [];
    pad.onNav((n) =>
      navs.push(n.kind === 'cursor' ? `${n.x.toFixed(2)},${n.y.toFixed(2)}` : n.kind),
    );
    pad.update(frame([], [0, 0, 1, 0]), 0);
    pad.update(frame([], [0, 0, 1, 0]), 100);
    expect(navs).toEqual(['1.00,0.00']);
    pad.update(frame([], [0, 0, 1, 0]), REPEAT_FIRST_MS);
    pad.update(frame([], [0, 0, 1, 0]), REPEAT_FIRST_MS + CURSOR_REPEAT_MS);
    expect(navs).toHaveLength(3);
    pad.update(frame([], [0, 0, -0.9, -0.9]), REPEAT_FIRST_MS * 3);
    expect(navs.at(-1)).toBe('-0.71,-0.71');
  });
});

describe('the controller layout (B5.9g)', () => {
  it('starts on the game defaults and keeps nothing', () => {
    const storage = new MemoryStorage();
    const b = new PadBindings(storage);
    expect(b.isDefault).toBe(true);
    expect(b.action('base.a')).toBe('attack');
    expect(b.action('l.x')).toBe('hotbar.7');
    expect(b.action('nope')).toBe('');
    expect(storage.get(PAD_KEY)).toBeUndefined();
  });

  it('rebinds a slot, saves it, and loads it back', () => {
    const storage = new MemoryStorage();
    const b = new PadBindings(storage);
    let changes = 0;
    b.onChange(() => changes++);
    b.bind('base.x', 'hotbar.3');
    b.bind('r.up', 'skills');
    b.setDpad('fixed');
    expect(changes).toBe(3);
    expect(b.isDefault).toBe(false);
    const again = new PadBindings(storage);
    expect(again.action('base.x')).toBe('hotbar.3');
    expect(again.action('r.up')).toBe('skills');
    expect(again.layout.dpad).toBe('fixed');
    expect(again.action('base.a')).toBe('attack');
    expect(() => b.bind('base.zz', 'attack')).toThrow();
  });

  it('is the defaults again after Default, and stores nothing for it', () => {
    const storage = new MemoryStorage();
    const b = new PadBindings(storage);
    b.bind('base.a', 'pickup');
    expect(storage.get(PAD_KEY)).toBeDefined();
    b.reset();
    expect(b.action('base.a')).toBe('attack');
    expect(b.isDefault).toBe(true);
    expect(storage.get(PAD_KEY)).toBeUndefined();
    // Putting a change back by hand is the defaults too.
    b.bind('base.a', 'pickup');
    b.bind('base.a', 'attack');
    expect(b.isDefault).toBe(true);
    expect(storage.get(PAD_KEY)).toBeUndefined();
  });

  it('empties every slot with Clear all, and keeps the D-pad choice', () => {
    const storage = new MemoryStorage();
    const b = new PadBindings(storage);
    b.setDpad('fixed');
    b.clearAll();
    for (const s of allSlots()) expect(b.action(s)).toBe('');
    expect(b.layout.dpad).toBe('fixed');
    const again = new PadBindings(storage);
    expect(again.action('base.a')).toBe('');
    expect(again.action('r.y')).toBe('');
  });

  it('follows the game defaults until the player changes something', () => {
    const storage = new MemoryStorage();
    const b = new PadBindings(storage);
    const game = defaultPadLayout();
    game.base.a = 'hotbar.1';
    b.setDefaults(game);
    expect(b.action('base.a')).toBe('hotbar.1');
    expect(b.isDefault).toBe(true);
    b.bind('base.x', 'attack');
    // A layout the player chose stays as it is when the game's defaults change.
    const other = defaultPadLayout();
    other.base.a = 'hotbar.2';
    b.setDefaults(other);
    expect(b.action('base.a')).toBe('hotbar.1');
    expect(b.action('base.x')).toBe('attack');
  });

  it('reads damaged storage as the defaults, slot by slot', () => {
    const fallback = defaultPadLayout();
    expect(parsePadLayout('not json', fallback)).toEqual(fallback);
    expect(parsePadLayout('[1]', fallback)).toEqual(fallback);
    const mixed = parsePadLayout(
      JSON.stringify({ base: { a: 'hotbar.1', b: 5, x: 'bad action!' }, dpad: 'sideways' }),
      fallback,
    );
    expect(mixed.base.a).toBe('hotbar.1');
    expect(mixed.base.b).toBe(fallback.base.b);
    expect(mixed.base.x).toBe(fallback.base.x);
    expect(mixed.dpad).toBe('auto');
    const broken = new MemoryStorage();
    broken.set(PAD_KEY, '{');
    expect(new PadBindings(broken).isDefault).toBe(true);
    expect(new PadBindings(broken).action('base.a')).toBe('attack');
  });
});

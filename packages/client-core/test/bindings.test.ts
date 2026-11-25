import { describe, expect, it } from 'vitest';
import {
  BINDINGS_KEY,
  KeyBindings,
  MemoryStorage,
  ScriptedInput,
  type KeyAction,
  type Storage,
} from '../src/index.js';

const ACTIONS: KeyAction[] = [
  { id: 'up', label: 'core.settings.action.up', keys: ['KeyW', 'ArrowUp'] },
  { id: 'down', label: 'core.settings.action.down', keys: ['KeyS', 'ArrowDown'] },
  { id: 'interact', label: 'core.settings.action.interact', keys: ['KeyE'] },
  { id: 'overlay', label: 'core.settings.action.overlay', keys: ['F3'] },
];

describe('key bindings (B2.19b)', () => {
  it('starts with each action on its default keys, one action per key', () => {
    const keys = new KeyBindings(ACTIONS);
    expect(keys.keys('up')).toEqual(['KeyW', 'ArrowUp']);
    expect(keys.action('ArrowDown')).toBe('down');
    expect(keys.action('KeyQ')).toBeUndefined();
    expect(keys.keys('nothing')).toEqual([]);
    expect(keys.isDefault).toBe(true);
    // The same array each time until something changes (read every frame).
    expect(keys.keys('up')).toBe(keys.keys('up'));
  });

  it('binds any key to any action, moving it from the action that had it', () => {
    const storage = new MemoryStorage();
    const keys = new KeyBindings(ACTIONS, storage);
    let changes = 0;
    keys.onChange(() => changes++);
    // A key nothing uses replaces the slot's key.
    expect(keys.bind('overlay', 0, 'KeyO')).toBeUndefined();
    expect(keys.keys('overlay')).toEqual(['KeyO']);
    expect(keys.action('F3')).toBeUndefined();
    // The second slot adds a key.
    keys.bind('overlay', 1, 'Backquote');
    expect(keys.keys('overlay')).toEqual(['KeyO', 'Backquote']);
    // Another action's key leaves it, and the window is told whose it was.
    expect(keys.bind('up', 1, 'KeyE')).toBe('interact');
    expect(keys.keys('up')).toEqual(['KeyW', 'KeyE']);
    expect(keys.keys('interact')).toEqual([]);
    expect(keys.action('KeyE')).toBe('up');
    // The action's own other key: the two change places.
    expect(keys.bind('up', 0, 'KeyE')).toBeUndefined();
    expect(keys.keys('up')).toEqual(['KeyE', 'KeyW']);
    // A slot past the last is the second.
    keys.bind('down', 7, 'KeyJ');
    expect(keys.keys('down')).toEqual(['KeyS', 'KeyJ']);
    expect(changes).toBe(5);
    expect(keys.version).toBe(5);

    // Kept on the device, and read back the same.
    const again = new KeyBindings(ACTIONS, storage);
    for (const a of ACTIONS) expect(again.keys(a.id)).toEqual(keys.keys(a.id));
  });

  it('unbinds a slot and resets every action', () => {
    const storage = new MemoryStorage();
    const keys = new KeyBindings(ACTIONS, storage);
    keys.unbind('up', 0);
    expect(keys.keys('up')).toEqual(['ArrowUp']);
    keys.unbind('up', 0);
    expect(keys.keys('up')).toEqual([]);
    expect(new KeyBindings(ACTIONS, storage).keys('up')).toEqual([]);
    keys.set('interact', ['KeyF', 'KeyF', 'KeyG', 'KeyH']);
    expect(keys.keys('interact')).toEqual(['KeyF', 'KeyG']);
    keys.reset();
    expect(keys.keys('up')).toEqual(['KeyW', 'ArrowUp']);
    expect(keys.keys('interact')).toEqual(['KeyE']);
    expect(storage.get(BINDINGS_KEY)).toBeUndefined();
  });

  it('lists actions a later block defines, which never take a key the player uses', () => {
    const storage = new MemoryStorage();
    const keys = new KeyBindings(ACTIONS, storage);
    keys.bind('interact', 0, 'Digit1');
    let changes = 0;
    keys.onChange(() => changes++);
    // The hotbar (B5.9) defines its keys on top of the client's.
    keys.define({ id: 'hotbar.1', label: 'x.hotbar', keys: ['Digit1'] });
    keys.define({ id: 'hotbar.2', label: 'x.hotbar', keys: ['Digit2'] });
    expect(changes).toBe(2);
    expect(keys.actions.map((a) => a.id)).toEqual([
      ...ACTIONS.map((a) => a.id),
      'hotbar.1',
      'hotbar.2',
    ]);
    expect(keys.keys('hotbar.1')).toEqual([]);
    expect(keys.keys('hotbar.2')).toEqual(['Digit2']);
    expect(() => keys.define({ id: 'up', label: 'x', keys: [] })).toThrow(/already defined/);
    // Keys kept for an action this build does not define (yet) wait for it.
    keys.bind('hotbar.2', 0, 'KeyZ');
    const older = new KeyBindings(ACTIONS, storage);
    expect(older.action('KeyZ')).toBeUndefined();
    older.define({ id: 'hotbar.2', label: 'x.hotbar', keys: ['Digit2'] });
    expect(older.keys('hotbar.2')).toEqual(['KeyZ']);
  });

  it('refuses an action nobody defined and a key code that is not one', () => {
    const keys = new KeyBindings(ACTIONS);
    expect(() => keys.bind('fly', 0, 'KeyF')).toThrow(/no key action "fly"/);
    expect(() => keys.set('fly', ['KeyF'])).toThrow(/no key action/);
    expect(() => keys.bind('up', 0, '')).toThrow(/not a key code/);
    expect(keys.isDefault).toBe(true);
  });

  it('reads what it cannot understand as the defaults, and works with blocked storage', () => {
    for (const raw of ['not json', '[1,2]', 'null', '"up"']) {
      const storage = new MemoryStorage();
      storage.set(BINDINGS_KEY, raw);
      expect(new KeyBindings(ACTIONS, storage).keys('up')).toEqual(['KeyW', 'ArrowUp']);
    }
    const storage = new MemoryStorage();
    storage.set(
      BINDINGS_KEY,
      JSON.stringify({ up: 'KeyW', down: [1, 2], interact: ['KeyR', ''], overlay: ['F4', 'F4'] }),
    );
    const keys = new KeyBindings(ACTIONS, storage);
    expect(keys.keys('up')).toEqual(['KeyW', 'ArrowUp']);
    expect(keys.keys('down')).toEqual(['KeyS', 'ArrowDown']);
    expect(keys.keys('interact')).toEqual(['KeyE']);
    expect(keys.keys('overlay')).toEqual(['F4']);
    // The same key kept for two actions (edited by hand): the first defined has it.
    storage.set(BINDINGS_KEY, JSON.stringify({ up: ['KeyQ'], down: ['KeyQ'] }));
    const twice = new KeyBindings(ACTIONS, storage);
    expect(twice.keys('up')).toEqual(['KeyQ']);
    expect(twice.keys('down')).toEqual([]);

    const blocked: Storage = { get: () => undefined, set: () => {}, remove: () => {} };
    const live = new KeyBindings(ACTIONS, blocked);
    live.bind('overlay', 0, 'F4');
    expect(live.action('F4')).toBe('overlay');
    expect(new KeyBindings(ACTIONS, blocked).action('F4')).toBeUndefined();
  });
});

describe('scripted input', () => {
  it('runs press and release handlers like a keyboard', () => {
    const input = new ScriptedInput();
    const seen: string[] = [];
    const stop = input.onPress('attack', () => seen.push('press'));
    input.onRelease('attack', () => seen.push('release'));
    input.press('attack');
    expect(input.isDown('attack')).toBe(true);
    input.release('attack');
    stop();
    input.press('attack');
    expect(seen).toEqual(['press', 'release']);
  });
});

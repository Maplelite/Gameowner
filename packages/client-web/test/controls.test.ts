import { describe, expect, it, vi } from 'vitest';
import { KeyBindings } from '@mmorpg/client-core';
import { SETTINGS_STRINGS } from '@mmorpg/shared';
import { CLIENT_ACTIONS, isTyping, keyName, movesFocus, refusal } from '../src/controls.js';
import { KeyboardInput } from '../src/platform/browser.js';

/** The window's English, as `t` gives it before the string table loads. */
const t = (key: string, params: Record<string, unknown> = {}) =>
  (SETTINGS_STRINGS[key] ?? key).replace(/\{(\w+)\}/g, (_, n: string) => String(params[n]));

/** A window stand-in: key events with a code, dispatched as the browser would. */
function keyboard() {
  const target = new EventTarget();
  const send = (type: 'keydown' | 'keyup', code: string, repeat = false) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { code, repeat });
    target.dispatchEvent(e);
    return e;
  };
  return { target: target as unknown as Window, send };
}

describe('the keyboard (B2.19b)', () => {
  it('reads actions through the bindings, live, with press and release handlers', () => {
    const keys = new KeyBindings(CLIENT_ACTIONS);
    const { target, send } = keyboard();
    const input = new KeyboardInput(keys, target);
    const seen: string[] = [];
    input.onPress('overlay', () => seen.push('overlay'));
    input.onPress('interact', () => seen.push('interact'));
    const stop = input.onRelease('interact', () => seen.push('interact up'));

    // A bound key does its action instead of what the browser would do (F3 finds text);
    // a movement key too, so a focused slider or list does not step with it.
    expect(send('keydown', 'F3').defaultPrevented).toBe(true);
    expect(send('keydown', 'KeyW').defaultPrevented).toBe(true);
    expect(send('keydown', 'KeyW', true).defaultPrevented).toBe(true);
    expect(input.isDown('up')).toBe(true);
    expect(input.move()).toEqual({ x: 0, y: -1 });
    expect(send('keyup', 'KeyW').defaultPrevented).toBe(true);
    // A key no action has is the browser's (Tab moves the focus, Enter clicks).
    expect(send('keydown', 'Tab').defaultPrevented).toBe(false);
    expect(send('keyup', 'Tab').defaultPrevented).toBe(false);
    // Held keys repeat: one press.
    send('keydown', 'KeyE');
    send('keydown', 'KeyE', true);
    send('keyup', 'KeyE');
    stop();
    send('keydown', 'KeyE');
    send('keyup', 'KeyE');
    expect(seen).toEqual(['overlay', 'interact', 'interact up', 'interact']);

    // Rebound in the window: the new key works at once, the old one does nothing.
    seen.length = 0;
    keys.bind('overlay', 0, 'KeyO');
    expect(send('keydown', 'F3').defaultPrevented).toBe(false);
    send('keydown', 'KeyO');
    expect(seen).toEqual(['overlay']);
    // Every movement key taken away: move() reads still, it does not break.
    for (const a of ['up', 'down', 'left', 'right']) keys.set(a, []);
    send('keydown', 'KeyD');
    expect(input.move()).toEqual({ x: 0, y: 0 });
    send('keyup', 'KeyD');
    // rebind() (tests, tools) is the same change.
    input.rebind('right', ['KeyD']);
    send('keydown', 'KeyD');
    expect(input.move()).toEqual({ x: 1, y: 0 });
    input.dispose();
  });

  it('starts an action once and ends it once, whatever its keys do (B5.4c skills.release)', () => {
    const keys = new KeyBindings([
      ...CLIENT_ACTIONS,
      // Not Space: that is the jump now, and a key belongs to one action.
      { id: 'charge', label: 'charge', keys: ['KeyQ', 'KeyG'] },
    ]);
    const { target, send } = keyboard();
    const input = new KeyboardInput(keys, target);
    const seen: string[] = [];
    input.onPress('charge', () => seen.push('start'));
    input.onRelease('charge', () => seen.push('end'));

    // Both keys of one action: it starts with the first and ends with the last.
    send('keydown', 'KeyQ');
    send('keydown', 'KeyG');
    send('keyup', 'KeyQ');
    expect(input.isDown('charge')).toBe(true);
    expect(seen).toEqual(['start']);
    send('keyup', 'KeyG');
    expect(input.isDown('charge')).toBe(false);
    expect(seen).toEqual(['start', 'end']);

    // The page loses the keyboard (Alt-Tab, another tab): no key-up comes, it ends now.
    seen.length = 0;
    send('keydown', 'KeyQ');
    send('keydown', 'KeyW');
    target.dispatchEvent(new Event('blur'));
    expect(seen).toEqual(['start', 'end']);
    expect(input.isDown('charge')).toBe(false);
    expect(input.move()).toEqual({ x: 0, y: 0 });
    // The key-up that comes later does nothing more.
    send('keyup', 'KeyQ');
    expect(seen).toEqual(['start', 'end']);

    // A held key given to another action ends the one it started, and starts the new one
    // only when pressed again; its key-up then ends nothing twice.
    seen.length = 0;
    const interact: string[] = [];
    input.onPress('interact', () => interact.push('start'));
    input.onRelease('interact', () => interact.push('end'));
    send('keydown', 'KeyQ');
    keys.bind('interact', 0, 'KeyQ');
    expect(seen).toEqual(['start', 'end']);
    expect(input.isDown('charge')).toBe(false);
    expect(input.isDown('interact')).toBe(false);
    send('keyup', 'KeyQ');
    send('keydown', 'KeyQ');
    send('keyup', 'KeyQ');
    expect(seen).toEqual(['start', 'end']);
    expect(interact).toEqual(['start', 'end']);
    // Reset with a key held: an action that keeps the key keeps going.
    send('keydown', 'KeyW');
    keys.reset();
    expect(input.isDown('up')).toBe(true);
    send('keyup', 'KeyW');
    input.dispose();
  });

  it('refuses the keys the browser keeps, and Escape', () => {
    for (const code of ['F5', 'F11', 'F12', 'MetaLeft', 'OSRight']) {
      expect(refusal(code)).toBe('reserved');
    }
    for (const code of ['Escape', '', 'Unidentified']) expect(refusal(code)).toBe('unknown');
    // Any other key holds an action: letters, Shift, Ctrl, Alt, Tab, the number pad.
    for (const code of ['KeyQ', 'ShiftLeft', 'ControlRight', 'AltLeft', 'Tab', 'Numpad7', 'F1']) {
      expect(refusal(code)).toBeUndefined();
    }
  });

  it('names keys plainly, on the player keyboard where the browser says', () => {
    expect(keyName('KeyW', t)).toBe('W');
    expect(keyName('Digit1', t)).toBe('1');
    expect(keyName('Space', t)).toBe('Space');
    expect(keyName('ShiftLeft', t)).toBe('Left Shift');
    expect(keyName('ArrowUp', t)).toBe('Up arrow');
    expect(keyName('Numpad4', t)).toBe('Num 4');
    expect(keyName('NumpadAdd', t)).toBe('Num +');
    expect(keyName('BracketLeft', t)).toBe('[');
    expect(keyName('F3', t)).toBe('F3');
    // On a French keyboard the key in W's place types Z.
    expect(keyName('KeyW', t, new Map([['KeyW', 'z']]))).toBe('Z');
  });

  it('tells typing from playing outside a page', () => {
    // No DOM here: nothing is a text box.
    expect(isTyping(null)).toBe(false);
    expect(isTyping(new EventTarget())).toBe(false);
  });

  it('counts text boxes as typing and every other control as playing', () => {
    // The page's element classes, as far as isTyping looks at them.
    class Element extends EventTarget {
      isContentEditable = false;
    }
    class Input extends Element {
      constructor(readonly type: string) {
        super();
      }
    }
    class TextArea extends Element {}
    class Select extends Element {}
    vi.stubGlobal('HTMLElement', Element);
    vi.stubGlobal('HTMLInputElement', Input);
    vi.stubGlobal('HTMLTextAreaElement', TextArea);
    vi.stubGlobal('HTMLSelectElement', Select);
    try {
      for (const type of ['text', 'password', 'email', 'search', 'number', 'tel', 'url']) {
        expect(isTyping(new Input(type))).toBe(true);
      }
      expect(isTyping(new TextArea())).toBe(true);
      const editable = Object.assign(new Element(), { isContentEditable: true });
      expect(isTyping(editable)).toBe(true);
      // A slider, a switch, a choice, a list or a button the player clicked keeps the
      // game's keys (and KeyboardInput stops the control stepping with them).
      for (const type of ['range', 'checkbox', 'radio', 'button', 'submit', 'color']) {
        expect(isTyping(new Input(type))).toBe(false);
      }
      expect(isTyping(new Select())).toBe(false);
      expect(isTyping(new Element())).toBe(false);
      // Typing in a text box: no action, nothing held, the key types.
      const keys = new KeyBindings(CLIENT_ACTIONS);
      const target = new EventTarget();
      const input = new KeyboardInput(keys, target as unknown as Window);
      const box = new Input('text');
      const e = Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyW' });
      Object.defineProperty(e, 'target', { value: box });
      target.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
      expect(input.isDown('up')).toBe(false);
      input.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lets Tab move the focus while a control has it, and gives it to the game otherwise (B5.5)', () => {
    class Element extends EventTarget {
      isContentEditable = false;
      constructor(readonly tagName: string) {
        super();
      }
    }
    vi.stubGlobal('HTMLElement', Element);
    vi.stubGlobal('HTMLInputElement', class extends Element {});
    vi.stubGlobal('HTMLTextAreaElement', class extends Element {});
    try {
      expect(movesFocus('Tab', new Element('BUTTON'))).toBe(true);
      expect(movesFocus('Tab', new Element('INPUT'))).toBe(true);
      expect(movesFocus('Tab', new Element('BODY'))).toBe(false);
      expect(movesFocus('Tab', null)).toBe(false);
      expect(movesFocus('KeyW', new Element('BUTTON'))).toBe(false);
      // The target cycle key is Tab: on a focused button the browser moves the focus and
      // nothing cycles; with the page itself focused (the game) Tab cycles.
      const keys = new KeyBindings([
        ...CLIENT_ACTIONS,
        { id: 'target.cycle', label: 'cycle', keys: ['Tab'] },
      ]);
      const target = new EventTarget();
      const input = new KeyboardInput(keys, target as unknown as Window);
      let cycled = 0;
      input.onPress('target.cycle', () => cycled++);
      const press = (on: Element) => {
        const down = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Tab' });
        Object.defineProperty(down, 'target', { value: on });
        target.dispatchEvent(down);
        const up = Object.assign(new Event('keyup', { cancelable: true }), { code: 'Tab' });
        Object.defineProperty(up, 'target', { value: on });
        target.dispatchEvent(up);
        return down.defaultPrevented;
      };
      expect([press(new Element('BUTTON')), cycled]).toEqual([false, 0]);
      expect([press(new Element('BODY')), cycled]).toEqual([true, 1]);
      input.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

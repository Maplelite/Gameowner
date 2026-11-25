import type { KeyAction } from '@mmorpg/client-core';

/**
 * The actions the browser client reads (design 8.1), with their default keys
 * (`KeyboardEvent.code`, so a key keeps its place on any keyboard layout). Only actions
 * something reads are listed; later blocks define theirs on the same bindings (the target
 * keys, B5.5; the attack and the skill bar keys 1 to =, B5.9: `HUD_ACTIONS`).
 */
export const CLIENT_ACTIONS: readonly KeyAction[] = [
  {
    id: 'up',
    label: 'core.settings.action.up',
    group: 'core.settings.group.move',
    keys: ['KeyW', 'ArrowUp'],
  },
  {
    id: 'down',
    label: 'core.settings.action.down',
    group: 'core.settings.group.move',
    keys: ['KeyS', 'ArrowDown'],
  },
  {
    id: 'left',
    label: 'core.settings.action.left',
    group: 'core.settings.group.move',
    keys: ['KeyA', 'ArrowLeft'],
  },
  {
    id: 'right',
    label: 'core.settings.action.right',
    group: 'core.settings.group.move',
    keys: ['KeyD', 'ArrowRight'],
  },
  /**
   * The jump (side view). Space is the one every hand reaches for; C is there for the left
   * hand, so a player can jump while the right hand is on the attack keys.
   */
  {
    id: 'jump',
    label: 'core.settings.action.jump',
    group: 'core.settings.group.move',
    keys: ['Space', 'KeyC'],
  },
  /** Portals (B3.14); later the nearest thing to talk to or pick up. */
  {
    id: 'interact',
    label: 'core.settings.action.interact',
    group: 'core.settings.group.game',
    keys: ['KeyE'],
  },
  /** The frame-rate overlay (B2.19). */
  {
    id: 'overlay',
    label: 'core.settings.action.overlay',
    group: 'core.settings.group.game',
    keys: ['F3'],
  },
];

/**
 * Keys a page cannot have: the browser or the system acts on them first (reload, full
 * screen, the developer tools, the system key). Escape is not bindable either: it cancels
 * and closes windows.
 */
const RESERVED = new Set(['F5', 'F11', 'F12', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight']);

/** Why a key cannot be bound, or undefined when it can be. */
export function refusal(code: string): 'reserved' | 'unknown' | undefined {
  if (code === '' || code === 'Unidentified' || code === 'Escape') return 'unknown';
  return RESERVED.has(code) ? 'reserved' : undefined;
}

/** Key names that are words, as string keys (so they can be translated). */
const NAMED: Record<string, string> = {
  Space: 'core.settings.key.space',
  Enter: 'core.settings.key.enter',
  NumpadEnter: 'core.settings.key.enter',
  Tab: 'core.settings.key.tab',
  Backspace: 'core.settings.key.backspace',
  CapsLock: 'core.settings.key.caps_lock',
  ShiftLeft: 'core.settings.key.shift_left',
  ShiftRight: 'core.settings.key.shift_right',
  ControlLeft: 'core.settings.key.control_left',
  ControlRight: 'core.settings.key.control_right',
  AltLeft: 'core.settings.key.alt_left',
  AltRight: 'core.settings.key.alt_right',
  ArrowUp: 'core.settings.key.arrow_up',
  ArrowDown: 'core.settings.key.arrow_down',
  ArrowLeft: 'core.settings.key.arrow_left',
  ArrowRight: 'core.settings.key.arrow_right',
  Insert: 'core.settings.key.insert',
  Delete: 'core.settings.key.delete',
  Home: 'core.settings.key.home',
  End: 'core.settings.key.end',
  PageUp: 'core.settings.key.page_up',
  PageDown: 'core.settings.key.page_down',
};

/** Keys that type a sign on a US keyboard, by code. */
const SIGNS: Record<string, string> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  IntlBackslash: '\\',
  NumpadAdd: '+',
  NumpadSubtract: '-',
  NumpadMultiply: '*',
  NumpadDivide: '/',
  NumpadDecimal: '.',
};

/**
 * A key's name for the settings window: what it types on this keyboard where the browser
 * says (`layout`, from `navigator.keyboard.getLayoutMap()`), else its name on a US
 * keyboard. `t` turns the word names' string keys into text.
 */
export function keyName(
  code: string,
  t: (key: string, params?: Record<string, unknown>) => string,
  layout?: ReadonlyMap<string, string>,
): string {
  const named = NAMED[code];
  if (named) return t(named);
  const typed = layout?.get(code);
  if (typed && typed.trim() !== '') return typed.toUpperCase();
  let m = /^Key([A-Z])$/.exec(code) ?? /^Digit(\d)$/.exec(code);
  if (m) return m[1]!;
  m = /^Numpad(\d)$/.exec(code);
  if (m) return t('core.settings.key.numpad', { key: m[1] });
  if (SIGNS[code])
    return code.startsWith('Numpad')
      ? t('core.settings.key.numpad', { key: SIGNS[code] })
      : SIGNS[code];
  return code;
}

/** Input types that take no typed text: keys pressed on them are the game's. */
const NOT_TYPING = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * Whether a key event comes from something the player types text in (a text box, a text
 * area, editable text): those keys are typing, not actions. Anything else the player
 * clicked (a checkbox, a slider, a list, a button) keeps the game's keys working, and
 * `KeyboardInput` stops the control's own use of them (a slider's step, a list's next
 * item), so a settings window left open never takes over the keyboard or changes with it.
 */
export function isTyping(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !NOT_TYPING.has(target.type);
}

/**
 * Whether a key press moves the page's focus instead of doing a game action: Tab while a
 * control has the focus (a button, a choice, a link), so the sign-in screens and the
 * windows work from the keyboard. With nothing focused (the player clicked the game) Tab
 * is the game's when it is bound: the target cycle key (B5.5).
 */
export function movesFocus(code: string, target: EventTarget | null): boolean {
  if (code !== 'Tab') return false;
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return target.tagName !== 'BODY' && target.tagName !== 'HTML';
}

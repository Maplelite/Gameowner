import { KeyBindings, type Clock, type Input, type Storage } from '@mmorpg/client-core';
import { CLIENT_ACTIONS, isTyping, movesFocus } from '../controls.js';

export const browserClock: Clock = {
  now: () => performance.timeOrigin + performance.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (h) => window.clearTimeout(h as number),
};

/**
 * localStorage (kept on the device), or sessionStorage (kept for this tab, across a
 * reload). Either can be missing or throw (private windows, blocked storage).
 */
export class BrowserStorage implements Storage {
  constructor(
    private readonly prefix = 'mmorpg:',
    private readonly area: 'local' | 'session' = 'local',
  ) {}

  private get store(): globalThis.Storage {
    return this.area === 'local' ? window.localStorage : window.sessionStorage;
  }

  get(key: string): string | undefined {
    try {
      return this.store.getItem(this.prefix + key) ?? undefined;
    } catch {
      return undefined;
    }
  }

  set(key: string, value: string): void {
    try {
      this.store.setItem(this.prefix + key, value);
    } catch {
      // Settings simply do not persist in this browser.
    }
  }

  remove(key: string): void {
    try {
      this.store.removeItem(this.prefix + key);
    } catch {
      // Ignored for the same reason as set.
    }
  }
}

/**
 * A phone or a tablet (B3.10b): its main pointer is a finger. Going to the background
 * there counts as a disconnect, and held upright it asks to be turned (phones only).
 */
export function isTouchDevice(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/** A phone or tablet browser, by its name: it gets less decoded audio (design 2.25). */
export function onPhone(): boolean {
  try {
    return /Android|iPhone|iPad/i.test(navigator.userAgent);
  } catch {
    return false;
  }
}

/**
 * Action-based keyboard input (design 2.8): keys feed actions, game code reads actions.
 * Which key does which action is `bindings` (client-core's `KeyBindings`, kept on the
 * device and changed in the settings window), read at each key press, so a change applies
 * at once. A key bound to an action does that action and nothing else: the browser's own
 * use of it (a slider's step, a list's next item, F3's find) is stopped, so a control
 * left focused in an open window never changes with the game's keys. Keys typed into a
 * text box are typing, not actions, and Tab moves the focus while a control has it
 * (`movesFocus`). Gamepad and touch feed the same actions later.
 *
 * An action starts when the first of its keys goes down and ends when the last of them
 * goes up, when the page loses the keyboard (another window or tab), or when the bindings
 * change so a held key no longer does it: every start has its end (a charged skill's
 * `skills.release`).
 */
export class KeyboardInput implements Input {
  /** Each key held, and the action it started (undefined: none, now). */
  private readonly held = new Map<string, string | undefined>();
  /** How many held keys hold each action. */
  private readonly holding = new Map<string, number>();
  private readonly presses = new Map<string, (() => void)[]>();
  private readonly releases = new Map<string, (() => void)[]>();
  /** Reused by move(), which is read every frame. */
  private readonly vector = { x: 0, y: 0 };
  private readonly stopBindings: () => void;
  private readonly onDown = (e: KeyboardEvent) => {
    if (isTyping(e.target) || movesFocus(e.code, e.target)) return;
    if (e.repeat) {
      // A held key's repeats are the game's too (a slider would step on each).
      if (this.held.has(e.code)) e.preventDefault();
      return;
    }
    const action = this.bindings.action(e.code);
    if (action === undefined) return;
    e.preventDefault();
    if (this.held.has(e.code)) return;
    this.held.set(e.code, action);
    const n = (this.holding.get(action) ?? 0) + 1;
    this.holding.set(action, n);
    if (n === 1) run(this.presses.get(action));
  };
  private readonly onUp = (e: KeyboardEvent) => {
    if (!this.held.has(e.code)) return;
    // Its release is the game's as well (Space would click a focused button).
    if (!isTyping(e.target)) e.preventDefault();
    const action = this.held.get(e.code);
    this.held.delete(e.code);
    this.end(action);
  };
  /** The page lost the keyboard: no key-up comes for the keys held, so they end now. */
  private readonly onBlur = () => {
    const actions = [...this.held.values()];
    this.held.clear();
    for (const action of actions) this.end(action);
  };

  constructor(
    readonly bindings: KeyBindings = new KeyBindings(CLIENT_ACTIONS),
    private readonly target: Window = window,
  ) {
    target.addEventListener('keydown', this.onDown);
    target.addEventListener('keyup', this.onUp);
    target.addEventListener('blur', this.onBlur);
    // A held key given to another action (or none) ends the one it started.
    this.stopBindings = bindings.onChange(() => {
      for (const [code, action] of this.held) {
        if (action === undefined || bindings.action(code) === action) continue;
        this.held.set(code, undefined);
        this.end(action);
      }
    });
  }

  private end(action: string | undefined): void {
    if (action === undefined) return;
    const n = (this.holding.get(action) ?? 0) - 1;
    if (n > 0) {
      this.holding.set(action, n);
      return;
    }
    this.holding.delete(action);
    run(this.releases.get(action));
  }

  /** Gives an action exactly these keys (as the settings window does, and kept the same). */
  rebind(action: string, codes: string[]): void {
    this.bindings.set(action, codes);
  }

  isDown(action: string): boolean {
    return this.holding.has(action);
  }

  /** Runs `fn` each time the action starts (toggles, such as the overlay). */
  onPress(action: string, fn: () => void): () => void {
    return listen(this.presses, action, fn);
  }

  /** Runs `fn` each time the action ends (a charged skill's release). */
  onRelease(action: string, fn: () => void): () => void {
    return listen(this.releases, action, fn);
  }

  /** The movement vector; the same object each call (it is read every frame). */
  move(): { x: number; y: number } {
    const x = Number(this.isDown('right')) - Number(this.isDown('left'));
    const y = Number(this.isDown('down')) - Number(this.isDown('up'));
    const len = Math.hypot(x, y);
    this.vector.x = len > 0 ? x / len : 0;
    this.vector.y = len > 0 ? y / len : 0;
    return this.vector;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onDown);
    this.target.removeEventListener('keyup', this.onUp);
    this.target.removeEventListener('blur', this.onBlur);
    this.stopBindings();
  }
}

function run(handlers: (() => void)[] | undefined): void {
  if (handlers) for (const fn of [...handlers]) fn();
}

function listen(map: Map<string, (() => void)[]>, action: string, fn: () => void): () => void {
  const handlers = map.get(action) ?? [];
  handlers.push(fn);
  map.set(action, handlers);
  return () => {
    const i = handlers.indexOf(fn);
    if (i >= 0) handlers.splice(i, 1);
  };
}

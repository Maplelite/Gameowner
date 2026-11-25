import type { Storage } from './platform.js';

/**
 * An action a key can do (design 2.8: input is action-based; 8.1: everything is
 * rebindable). Game code reads actions, never keys. Any key can hold any action (owner,
 * pc-layout-and-keys: "any key can hold a skill or an item"), so the list is open: later
 * blocks define theirs (the hotbar's `hotbar.1` and up) with `KeyBindings.define`, and the
 * settings window lists them with no change of its own.
 */
export interface KeyAction {
  /** What game code asks for (`up`, `interact`, `overlay`). */
  id: string;
  /** A string key: its name in the settings window. */
  label: string;
  /** A string key: the heading it is listed under. */
  group?: string;
  /** Its keys until the player changes them: `KeyboardEvent.code` values, at most two. */
  keys: readonly string[];
}

/** Keys an action can hold. */
export const KEY_SLOTS = 2;

/** Where the player's keys are kept on the device. */
export const BINDINGS_KEY = 'controls.keys';

const NONE: readonly string[] = Object.freeze([]);

/** A key code as the browser names it (`KeyW`, `F3`, `ShiftLeft`). */
const isCode = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 32;

/** Keeps each code once, at most `KEY_SLOTS`. */
function tidy(codes: readonly string[]): string[] {
  return [...new Set(codes.filter(isCode))].slice(0, KEY_SLOTS);
}

/**
 * The player's own keys as kept: only the actions they changed, each with its whole list.
 * Anything unreadable is dropped, so that action keeps its defaults.
 */
function parse(raw: string | undefined): Record<string, string[]> {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return {};
  const out: Record<string, string[]> = {};
  for (const [action, codes] of Object.entries(data)) {
    if (Array.isArray(codes) && codes.every(isCode)) out[action] = tidy(codes);
  }
  return out;
}

/**
 * Which keys do which action, kept on the device (B2.19b). Each key does one action at
 * most. The player's choices come first; an action they did not change has its default
 * keys, less any key they gave to another action (so an action a later block adds never
 * takes a key the player already uses). An action can be left with no key; `move()` and
 * the rest simply read it as not pressed.
 */
export class KeyBindings {
  private readonly defs: KeyAction[] = [];
  private chosen: Record<string, string[]>;
  private byAction = new Map<string, readonly string[]>();
  private byKey = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  /** Goes up on every change, for views that redraw on it. */
  version = 0;

  constructor(
    actions: readonly KeyAction[] = [],
    private readonly storage?: Storage,
  ) {
    this.chosen = parse(storage?.get(BINDINGS_KEY));
    for (const a of actions) this.add(a);
    this.resolve();
  }

  private add(action: KeyAction): void {
    if (this.defs.some((d) => d.id === action.id)) {
      throw new Error(`key action "${action.id}" is already defined`);
    }
    this.defs.push({ ...action, keys: tidy(action.keys) });
  }

  /** Adds an action (a later block's: the hotbar keys, quick slots). */
  define(action: KeyAction): void {
    this.add(action);
    this.changed(false);
  }

  /** Every action, in the order they were defined. */
  get actions(): readonly KeyAction[] {
    return this.defs;
  }

  has(action: string): boolean {
    return this.byAction.has(action);
  }

  /** The action's keys now (the same array until something changes). */
  keys(action: string): readonly string[] {
    return this.byAction.get(action) ?? NONE;
  }

  /** The action a key does, if any. */
  action(code: string): string | undefined {
    return this.byKey.get(code);
  }

  /** Whether every action has its default keys. */
  get isDefault(): boolean {
    return Object.keys(this.chosen).length === 0;
  }

  /**
   * Puts `code` in one of the action's slots (0 or 1; past its keys, it is added). A key
   * another action held leaves that action; its id is returned, for the window to say so.
   */
  bind(action: string, slot: number, code: string): string | undefined {
    this.need(action);
    if (!isCode(code)) throw new Error(`"${code}" is not a key code`);
    const from = this.byKey.get(code);
    const keys = [...this.keys(action)];
    const at = Math.min(Math.max(0, Math.floor(slot)), KEY_SLOTS - 1);
    const was = keys.indexOf(code);
    // Already the action's other key: the two change places.
    if (was >= 0) [keys[was], keys[at]] = [keys[at]!, code];
    else if (at < keys.length) keys[at] = code;
    else keys.push(code);
    this.give(
      action,
      keys.filter((c) => c !== undefined),
    );
    return from === action ? undefined : from;
  }

  /** Takes the key out of one of the action's slots. */
  unbind(action: string, slot: number): void {
    this.need(action);
    this.give(
      action,
      this.keys(action).filter((_, i) => i !== slot),
    );
  }

  /** Gives the action exactly these keys (taking them from any other action). */
  set(action: string, codes: readonly string[]): void {
    this.need(action);
    this.give(action, tidy(codes));
  }

  /** Every action back to its default keys. */
  reset(): void {
    this.chosen = {};
    this.changed(true);
  }

  /** Calls `fn` after every change. Gives the function that stops it. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private need(action: string): void {
    if (!this.defs.some((d) => d.id === action)) {
      throw new Error(`no key action "${action}"`);
    }
  }

  private give(action: string, keys: string[]): void {
    const taken = new Set(keys);
    // The keys leave every other action: one changed by the player, or one on its defaults
    // (which then counts as changed, without them).
    for (const d of this.defs) {
      if (d.id === action) continue;
      const theirs = this.keys(d.id);
      if (theirs.some((c) => taken.has(c))) this.chosen[d.id] = theirs.filter((c) => !taken.has(c));
    }
    for (const [id, codes] of Object.entries(this.chosen)) {
      if (id !== action && codes.some((c) => taken.has(c))) {
        this.chosen[id] = codes.filter((c) => !taken.has(c));
      }
    }
    this.chosen[action] = keys;
    this.changed(true);
  }

  private resolve(): void {
    const byKey = new Map<string, string>();
    const byAction = new Map<string, readonly string[]>();
    const assign = (id: string, codes: readonly string[]) => {
      const free = codes.filter((c) => !byKey.has(c));
      for (const c of free) byKey.set(c, id);
      byAction.set(id, Object.freeze(free));
    };
    // The player's keys first, then the defaults of the actions they did not change. Keys
    // kept for an action this build does not define wait for it and hold nothing now.
    for (const d of this.defs) if (this.chosen[d.id]) assign(d.id, this.chosen[d.id]!);
    for (const d of this.defs) if (!this.chosen[d.id]) assign(d.id, d.keys);
    this.byKey = byKey;
    this.byAction = byAction;
  }

  private changed(save: boolean): void {
    if (save) {
      if (this.isDefault) this.storage?.remove(BINDINGS_KEY);
      else this.storage?.set(BINDINGS_KEY, JSON.stringify(this.chosen));
    }
    this.resolve();
    this.version++;
    for (const fn of [...this.listeners]) fn();
  }
}

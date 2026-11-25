import type { Storage } from './platform.js';

/**
 * The controller's layout (B5.9g), like MapleStory classic's Controller key bindings: every
 * button holds one action. Two extra sets, the L quick slots and the R quick slots, are used
 * while the button that holds `pad.quick.l` (or `.r`) is held, with the face buttons and the
 * D-pad, so a controller reaches many skill bar slots. Actions are the ids of `KeyBindings`
 * (game code reads actions, never buttons), plus the few only a controller has.
 */

/** Every button of the standard gamepad mapping, by its place in `Gamepad.buttons`. */
export const PAD_BUTTONS = [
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
] as const;
export type PadButton = (typeof PAD_BUTTONS)[number];

/** The buttons a quick slot set holds: the face buttons and the D-pad. */
export const QUICK_BUTTONS = ['a', 'b', 'x', 'y', 'up', 'down', 'left', 'right'] as const;
export type QuickButton = (typeof QUICK_BUTTONS)[number];

/** The D-pad's four buttons. */
export const DPAD_BUTTONS = ['up', 'down', 'left', 'right'] as const;

/** The face buttons. */
export const FACE_BUTTONS = ['a', 'b', 'x', 'y'] as const;

/** Actions only a controller has: holding the button that holds one switches the quick slots. */
export const QUICK_L = 'pad.quick.l';
export const QUICK_R = 'pad.quick.r';
/** OK and Cancel (the screenshot's tiles): in play they do what Interact and Clear target do. */
export const PAD_OK = 'pad.ok';
export const PAD_CANCEL = 'pad.cancel';
/** The menu and the settings window: opened by buttons, with no key by default. */
export const MENU = 'menu';
export const SETTINGS = 'settings';

/** What the layout's actions turn into when game code asks for them. */
export const PAD_ALIASES: Readonly<Record<string, string>> = {
  [PAD_OK]: 'interact',
  [PAD_CANCEL]: 'target.clear',
};

/** The controller-only actions the palette lists after the keys' actions. */
export const PAD_ONLY_ACTIONS: readonly { id: string; label: string; group: string }[] = [
  { id: QUICK_L, label: 'core.pad.action.quick_l', group: 'core.pad.group.pad' },
  { id: QUICK_R, label: 'core.pad.action.quick_r', group: 'core.pad.group.pad' },
  { id: PAD_OK, label: 'core.pad.action.ok', group: 'core.pad.group.pad' },
  { id: PAD_CANCEL, label: 'core.pad.action.cancel', group: 'core.pad.group.pad' },
];

/** A slot of the layout: `base.a`, `l.x`, `r.up`. */
export type PadSet = 'base' | 'l' | 'r';
export type PadSlotId = `${PadSet}.${string}`;

/** How the D-pad picks its slots: the held trigger's set (`auto`), or its own always. */
export type DpadMode = 'auto' | 'fixed';

/** One action id per slot; '' is an empty slot. */
export interface PadLayout {
  base: Record<PadButton, string>;
  l: Record<QuickButton, string>;
  r: Record<QuickButton, string>;
  dpad: DpadMode;
}

function emptySet<K extends string>(keys: readonly K[]): Record<K, string> {
  return Object.fromEntries(keys.map((k) => [k, ''])) as Record<K, string>;
}

/** A layout with nothing on any button. */
export function emptyPadLayout(): PadLayout {
  return {
    base: emptySet(PAD_BUTTONS),
    l: emptySet(QUICK_BUTTONS),
    r: emptySet(QUICK_BUTTONS),
    dpad: 'auto',
  };
}

/**
 * The layout a game starts with, for an action game: A attacks, B cancels, X picks up, Y
 * interacts, Start is the menu and Back the settings, the bumpers pick the previous and next
 * target, the triggers switch to the quick slots (the L set: skill bar slots 5 to 8 and the
 * main windows; the R set: slots 9 to 12 and the other windows), the D-pad has slots 1 to 4.
 */
export function defaultPadLayout(): PadLayout {
  return {
    base: {
      a: 'attack',
      b: PAD_CANCEL,
      x: 'pickup',
      y: 'interact',
      lb: 'target.cycle_back',
      rb: 'target.cycle',
      lt: QUICK_L,
      rt: QUICK_R,
      back: SETTINGS,
      start: MENU,
      l3: '',
      r3: 'target.clear',
      up: 'hotbar.1',
      right: 'hotbar.2',
      down: 'hotbar.3',
      left: 'hotbar.4',
    },
    l: {
      a: 'hotbar.5',
      b: 'hotbar.6',
      x: 'hotbar.7',
      y: 'hotbar.8',
      up: 'inventory',
      right: 'skills',
      down: 'quests',
      left: 'party',
    },
    r: {
      a: 'hotbar.9',
      b: 'hotbar.10',
      x: 'hotbar.11',
      y: 'hotbar.12',
      up: 'stats',
      right: 'equipment',
      down: 'friends',
      left: 'mail',
    },
    dpad: 'auto',
  };
}

/** Where the player's layout is kept on the device (apart from the keyboard's `controls.keys`). */
export const PAD_KEY = 'controls.pad';

/** An action id as the layout holds it. */
const isAction = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 48 && /^[A-Za-z0-9._-]*$/.test(v);

function readSet<K extends string>(
  keys: readonly K[],
  raw: unknown,
  from: Record<K, string>,
): Record<K, string> {
  const out = { ...from };
  if (typeof raw !== 'object' || raw === null) return out;
  for (const k of keys) {
    const v = (raw as Record<string, unknown>)[k];
    if (isAction(v)) out[k] = v;
  }
  return out;
}

/** A layout out of kept text: anything missing or unreadable comes from `from`. */
export function parsePadLayout(raw: string | undefined, from: PadLayout): PadLayout {
  if (!raw) return clonePadLayout(from);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return clonePadLayout(from);
  }
  if (typeof data !== 'object' || data === null) return clonePadLayout(from);
  const d = data as Record<string, unknown>;
  return {
    base: readSet(PAD_BUTTONS, d.base, from.base),
    l: readSet(QUICK_BUTTONS, d.l, from.l),
    r: readSet(QUICK_BUTTONS, d.r, from.r),
    dpad: d.dpad === 'fixed' ? 'fixed' : d.dpad === 'auto' ? 'auto' : from.dpad,
  };
}

/** A copy nothing else shares. */
export function clonePadLayout(l: PadLayout): PadLayout {
  return { base: { ...l.base }, l: { ...l.l }, r: { ...l.r }, dpad: l.dpad };
}

/** Whether two layouts hold the same everywhere. */
export function samePadLayout(a: PadLayout, b: PadLayout): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The button a slot is on, and its set. */
export function splitSlot(slot: string): { set: PadSet; button: string } | undefined {
  const [set, button] = slot.split('.');
  if (set !== 'base' && set !== 'l' && set !== 'r') return undefined;
  const list: readonly string[] = set === 'base' ? PAD_BUTTONS : QUICK_BUTTONS;
  return button !== undefined && list.includes(button) ? { set, button } : undefined;
}

/** Every slot, in the order the page lists them. */
export function allSlots(): PadSlotId[] {
  return [
    ...PAD_BUTTONS.map((b) => `base.${b}` as const),
    ...QUICK_BUTTONS.map((b) => `l.${b}` as const),
    ...QUICK_BUTTONS.map((b) => `r.${b}` as const),
  ];
}

/** The action a slot holds ('' for an empty slot or one that does not exist). */
export function slotAction(layout: PadLayout, slot: string): string {
  const s = splitSlot(slot);
  if (!s) return '';
  const set = layout[s.set] as Record<string, string>;
  return set[s.button] ?? '';
}

/** The layout with a slot changed (a copy); a slot that does not exist changes nothing. */
export function withSlot(layout: PadLayout, slot: string, action: string): PadLayout {
  const s = splitSlot(slot);
  const out = clonePadLayout(layout);
  if (s) (out[s.set] as Record<string, string>)[s.button] = action;
  return out;
}

/** Which quick set a held button chooses: the first holder of `pad.quick.l` or `.r`. */
export type Held = ReadonlySet<PadButton>;

/** The set the quick slots use now: `l`, `r`, or `base` (none held, or both). */
export function activeSet(layout: PadLayout, held: Held): PadSet {
  let l = false;
  let r = false;
  for (const b of held) {
    if (layout.base[b] === QUICK_L) l = true;
    else if (layout.base[b] === QUICK_R) r = true;
  }
  return l === r ? 'base' : l ? 'l' : 'r';
}

/**
 * What a button does as it goes down, with `held` the buttons already down: its own action,
 * or the active quick set's for a face button (and for the D-pad when it is on auto). A
 * button holding a quick-slot switch does that and nothing else. Start always opens the menu
 * when no button holds it, so the page that changes the layout stays reachable.
 */
export function resolveButton(layout: PadLayout, button: PadButton, held: Held): string {
  const own = layout.base[button];
  if (own === QUICK_L || own === QUICK_R) return own;
  const quick = (QUICK_BUTTONS as readonly string[]).includes(button);
  const dpad = (DPAD_BUTTONS as readonly string[]).includes(button);
  if (quick && !(dpad && layout.dpad === 'fixed')) {
    const set = activeSet(layout, held);
    if (set !== 'base') return layout[set][button as QuickButton];
  }
  if (own === '' && button === 'start' && !PAD_BUTTONS.some((b) => layout.base[b] === MENU)) {
    return MENU;
  }
  return own;
}

/**
 * The slots that hold an action in this layout, base slots first (the HUD names a skill bar
 * slot by its button). Each is `{ slot, via }`: `via` is the trigger button that must be
 * held for a quick slot.
 */
export function slotsOf(layout: PadLayout, action: string): string[] {
  return allSlots().filter((s) => slotAction(layout, s) === action);
}

/**
 * The controller keeps one layout on the device, like `KeyBindings` keeps the keyboard's:
 * the game's defaults (the editor's Controls settings) until the player changes a slot.
 * Only a layout that differs from the defaults is kept; the defaults can change later
 * (they arrive from the server) and a player who never changed anything follows them.
 */
export class PadBindings {
  private defaults: PadLayout;
  private chosen: PadLayout | undefined;
  private readonly listeners = new Set<() => void>();
  /** Goes up on every change, for views that redraw on it. */
  version = 0;

  constructor(
    private readonly storage?: Storage,
    defaults: PadLayout = defaultPadLayout(),
  ) {
    this.defaults = clonePadLayout(defaults);
    const raw = storage?.get(PAD_KEY);
    const kept = raw ? parsePadLayout(raw, this.defaults) : undefined;
    this.chosen = kept && !samePadLayout(kept, this.defaults) ? kept : undefined;
  }

  /** The layout in use now (the same object until something changes). */
  get layout(): PadLayout {
    return this.chosen ?? this.defaults;
  }

  /** The game's own layout. */
  get gameDefaults(): PadLayout {
    return this.defaults;
  }

  /** Whether the player has changed nothing. */
  get isDefault(): boolean {
    return this.chosen === undefined;
  }

  /** A new default layout (the game's settings): players who changed nothing get it. */
  setDefaults(layout: PadLayout): void {
    this.defaults = clonePadLayout(layout);
    if (this.chosen && samePadLayout(this.chosen, this.defaults)) this.chosen = undefined;
    this.changed(false);
  }

  /** The action in a slot. */
  action(slot: string): string {
    return slotAction(this.layout, slot);
  }

  /** Puts an action in a slot ('' empties it). */
  bind(slot: string, action: string): void {
    if (!splitSlot(slot)) throw new Error(`no controller slot "${slot}"`);
    this.replace(withSlot(this.layout, slot, action));
  }

  /** Sets the D-pad's slot choice. */
  setDpad(mode: DpadMode): void {
    const next = clonePadLayout(this.layout);
    next.dpad = mode;
    this.replace(next);
  }

  /** Keeps a whole layout (the page's Confirm). One that equals the defaults is not kept. */
  replace(layout: PadLayout): void {
    const next = clonePadLayout(layout);
    this.chosen = samePadLayout(next, this.defaults) ? undefined : next;
    this.changed(true);
  }

  /** The game's layout again. */
  reset(): void {
    this.chosen = undefined;
    this.changed(true);
  }

  /** Nothing on any button. */
  clearAll(): void {
    const empty = emptyPadLayout();
    empty.dpad = this.layout.dpad;
    this.replace(empty);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private changed(save: boolean): void {
    if (save) {
      if (this.chosen) this.storage?.set(PAD_KEY, JSON.stringify(this.chosen));
      else this.storage?.remove(PAD_KEY);
    }
    this.version++;
    for (const fn of [...this.listeners]) fn();
  }
}

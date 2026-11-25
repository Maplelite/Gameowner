import { create } from 'zustand';
import {
  QUICK_L,
  QUICK_R,
  clonePadLayout,
  defaultPadLayout,
  splitSlot,
  slotsOf,
  type PadButton,
  type PadBindings,
  type PadLayout,
  type PadSet,
} from '@mmorpg/client-core';

/**
 * The browser's side of the controller (B5.9g), apart from the page: which controller is in
 * use and what it is called, button names by the kind of controller, the game's own default
 * layout merged over the engine's, and the cursor's choice among the things nearby.
 */

/** The kind of controller, for the names of its buttons. */
export type PadStyle = 'xbox' | 'playstation' | 'nintendo';

/** What the controller in use is, from the browser's id string ("054c-0ce6-DualSense..."). */
export function padStyle(id: string): PadStyle {
  if (/054c|playstation|dualshock|dualsense|sony/i.test(id)) return 'playstation';
  if (/057e|nintendo|switch|joy-?con|pro controller/i.test(id)) return 'nintendo';
  return 'xbox';
}

/** A controller's name without the vendor and product numbers the browser puts in it. */
export function padName(id: string, fallback: string): string {
  const name = id
    .replace(/\((?:standard gamepad )?(?:vendor|stick|product)?[^)]*\)/gi, '')
    .replace(/\b(?:vendor|product):\s*[0-9a-f]{4}\b/gi, '')
    .replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return name === '' ? fallback : name.length > 40 ? `${name.slice(0, 39)}…` : name;
}

interface PadState {
  /** The last thing the player used was a controller (the HUD shows its button names). */
  using: boolean;
  /** The controller in use, once one was. */
  style: PadStyle;
  name: string;
  /** How many controllers are connected. */
  connected: number;
  /** The controller's menu (Start) is open. */
  menuOpen: boolean;
  set(change: Partial<Omit<PadState, 'set'>>): void;
}

export const usePad = create<PadState>((set) => ({
  using: false,
  style: 'xbox',
  name: '',
  connected: 0,
  menuOpen: false,
  set: (change) => set(change),
}));

type T = (key: string, params?: Record<string, unknown>) => string;

/** A button's name on the controller in use ("A", "Cross", "ZL"). */
export function buttonName(button: string, style: PadStyle, t: T): string {
  return t(`core.pad.btn.${style}.${button}`);
}

/**
 * A slot's name: its button, with the trigger that must be held for a quick slot ("LT+X").
 * The trigger is the button that holds the quick-slot switch in this layout.
 */
export function slotName(layout: PadLayout, slot: string, style: PadStyle, t: T): string {
  const s = splitSlot(slot);
  if (!s) return '';
  const own = buttonName(s.button, style, t);
  if (s.set === 'base') return own;
  const switchAction = s.set === 'l' ? QUICK_L : QUICK_R;
  const holder = (Object.keys(layout.base) as PadButton[]).find(
    (b) => layout.base[b] === switchAction,
  );
  return holder ? `${buttonName(holder, style, t)}+${own}` : own;
}

/**
 * Where an action is on the controller, for the HUD's key names: the first slot that holds
 * it, named like `slotName`; undefined when no button does it.
 */
export function actionButton(
  layout: PadLayout,
  action: string,
  style: PadStyle,
  t: T,
): string | undefined {
  const slot = slotsOf(layout, action)[0];
  return slot ? slotName(layout, slot, style, t) : undefined;
}

/** The game's layout (the controls settings) over the engine's: '' keeps, 'none' empties. */
export interface GameLayoutBody {
  base?: Record<string, string>;
  l?: Record<string, string>;
  r?: Record<string, string>;
  dpad?: string;
}

export function mergeGameLayout(body: GameLayoutBody | undefined): PadLayout {
  const out = clonePadLayout(defaultPadLayout());
  if (!body) return out;
  for (const set of ['base', 'l', 'r'] as PadSet[]) {
    const given = body[set];
    if (!given) continue;
    for (const [button, action] of Object.entries(given)) {
      if (typeof action !== 'string' || action === '') continue;
      if (!splitSlot(`${set}.${button}`)) continue;
      (out[set] as Record<string, string>)[button] = action === 'none' ? '' : action;
    }
  }
  if (body.dpad === 'fixed' || body.dpad === 'auto') out.dpad = body.dpad;
  return out;
}

/** Asks the server for the game's controller layout (a game without it keeps the engine's). */
export async function loadGameLayout(bindings: PadBindings): Promise<void> {
  try {
    const res = await fetch('/api/controls/layout');
    if (!res.ok) return;
    const body = (await res.json()) as { layout?: GameLayoutBody };
    bindings.setDefaults(mergeGameLayout(body.layout));
  } catch {
    // No server answer: the engine's layout stands.
  }
}

import { PAD_BUTTONS, type GamepadInput, type PadFrame } from '@mmorpg/client-core';

/**
 * The browser's gamepads (B5.9g): read once a frame through the Gamepad API (the standard
 * mapping: Xbox, PlayStation, Switch Pro and generic pads) and handed to the page's
 * `GamepadInput`. The pad used last drives. Connecting and disconnecting is told to
 * `onChange`, which the page shows as a toast.
 */

/** The part of a browser `Gamepad` that is read. */
export interface PadSource {
  id: string;
  index: number;
  connected: boolean;
  buttons: readonly { pressed: boolean; value: number }[];
  axes: readonly number[];
}

/** How far a trigger goes before it counts as pressed. */
const TRIGGER_PRESSED = 0.5;

/** A pad's buttons and sticks as one frame of the standard mapping. */
export function frameOf(pad: PadSource): PadFrame {
  const pressed = PAD_BUTTONS.map((_, i) => {
    const b = pad.buttons[i];
    if (!b) return false;
    return b.pressed || b.value > TRIGGER_PRESSED;
  });
  return { pressed, axes: pad.axes.slice(0, 4) };
}

/** Whether a frame has a button down or a stick pushed (a pad that is being used). */
function busy(frame: PadFrame): boolean {
  return frame.pressed.some(Boolean) || frame.axes.some((a) => Math.abs(a) > 0.5);
}

export interface PadEvents {
  /** A pad appeared, or went; `count` pads are connected now. */
  onChange(change: { kind: 'connected' | 'disconnected'; id: string; count: number }): void;
  /** The pad in use is a different one (or the first). */
  onUse(pad: { id: string; index: number }): void;
  /** The player did something on the pad in use. */
  onActive(): void;
}

export class GamepadPoller {
  private known = new Map<number, string>();
  private current = -1;

  constructor(
    private readonly input: GamepadInput,
    private readonly events: PadEvents,
    private readonly read: () => readonly (PadSource | null)[] = browserPads,
  ) {}

  /** Reads the pads and feeds the one in use. `menu`: a window has the controller. */
  poll(now: number, menu: () => boolean): void {
    let pads: PadSource[];
    try {
      pads = this.read().filter((p): p is PadSource => p !== null && p.connected);
    } catch {
      pads = [];
    }
    this.track(pads);
    if (pads.length === 0) return;
    const frames = new Map<number, PadFrame>(pads.map((p) => [p.index, frameOf(p)]));
    // The pad in use stays until it is idle and another is pushed: the last one used drives.
    let use = pads.find((p) => p.index === this.current);
    if (!use || !busy(frames.get(use.index)!)) {
      const other = pads.find((p) => p.index !== use?.index && busy(frames.get(p.index)!));
      if (other) use = other;
    }
    use ??= pads[0]!;
    if (use.index !== this.current) {
      this.input.releaseAll();
      this.current = use.index;
      this.events.onUse({ id: use.id, index: use.index });
    }
    this.input.mode = menu() ? 'menu' : 'play';
    if (this.input.update(frames.get(use.index)!, now)) this.events.onActive();
  }

  private track(pads: PadSource[]): void {
    const now = new Map(pads.map((p) => [p.index, p.id]));
    for (const [index, id] of now) {
      if (this.known.has(index)) continue;
      this.known.set(index, id);
      this.events.onChange({ kind: 'connected', id, count: now.size });
    }
    for (const [index, id] of [...this.known]) {
      if (now.has(index)) continue;
      this.known.delete(index);
      if (index === this.current) {
        this.input.releaseAll();
        this.current = -1;
      }
      this.events.onChange({ kind: 'disconnected', id, count: now.size });
    }
  }
}

/** The browser's pads; none where the API is missing. */
function browserPads(): readonly (PadSource | null)[] {
  const get = (navigator as { getGamepads?: () => (Gamepad | null)[] }).getGamepads;
  return typeof get === 'function' ? get.call(navigator) : [];
}

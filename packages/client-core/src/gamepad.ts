import type { Input } from './platform.js';
import {
  PAD_ALIASES,
  PAD_BUTTONS,
  QUICK_L,
  QUICK_R,
  resolveButton,
  type PadButton,
  type PadLayout,
} from './pad-layout.js';

/**
 * Gamepads as an input device (B5.9g; design 2.8: devices feed actions, game code reads
 * actions). The page reads the browser's Gamepad API once a frame and hands this class a
 * `PadFrame`; the class turns buttons into the same actions the keys send (the layout says
 * which), the left stick into the movement vector and the right stick into cursor moves. It
 * knows nothing of the browser, so tests drive it with plain frames.
 */

/** What one frame of a pad says, in the standard mapping. */
export interface PadFrame {
  /** Whether each button is down, by its place in `PAD_BUTTONS` (triggers past half). */
  pressed: readonly boolean[];
  /** Left stick x, y, right stick x, y: -1 to 1, y down. */
  axes: readonly number[];
}

/** A stick this near its middle is at rest (a worn stick never quite is). */
export const PAD_DEAD_ZONE = 0.3;

/** The eight ways a stick or a D-pad points, as unit vectors (y down). */
const EIGHT: readonly { x: number; y: number }[] = (() => {
  const d = Math.SQRT1_2;
  return [
    { x: 1, y: 0 },
    { x: d, y: d },
    { x: 0, y: 1 },
    { x: -d, y: d },
    { x: -1, y: 0 },
    { x: -d, y: -d },
    { x: 0, y: -1 },
    { x: d, y: -d },
  ];
})();

const NO_MOVE = Object.freeze({ x: 0, y: 0 });

/**
 * A stick's direction: nothing inside the dead zone, else the nearest of eight directions
 * at full length (as the keyboard and the phone's D-pad give).
 */
export function stickDirection(
  x: number,
  y: number,
  dead = PAD_DEAD_ZONE,
): { readonly x: number; readonly y: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.hypot(x, y) <= dead) return NO_MOVE;
  const sector = Math.round(Math.atan2(y, x) / (Math.PI / 4));
  return EIGHT[(sector + 8) % 8]!;
}

/** A stick as a menu direction: the stronger axis, or none inside the dead zone. */
export function menuDirection(x: number, y: number, dead = PAD_DEAD_ZONE): [number, number] {
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.hypot(x, y) <= dead) return [0, 0];
  return Math.abs(x) > Math.abs(y) ? [Math.sign(x), 0] : [0, Math.sign(y)];
}

/** How the pad is used now: playing, or moving through windows. */
export type PadMode = 'play' | 'menu';

/** What the pad asks of the interface: the right stick in play, buttons in the windows. */
export type PadNav =
  | { kind: 'cursor'; x: number; y: number }
  | { kind: 'dir'; x: number; y: number }
  | { kind: 'ok' | 'cancel' | 'tab-prev' | 'tab-next' | 'menu' };

/** A held direction moves again after this long, then at the shorter pace. */
export const REPEAT_FIRST_MS = 380;
export const REPEAT_MS = 130;
/** The cursor in play moves the target slower than a menu's focus. */
export const CURSOR_REPEAT_MS = 320;

const FIXED_MENU: Partial<Record<PadButton, PadNav['kind']>> = {
  a: 'ok',
  b: 'cancel',
  lb: 'tab-prev',
  rb: 'tab-next',
  start: 'menu',
};

interface Repeat {
  key: string;
  next: number;
}

export class GamepadInput implements Input {
  /** Playing, or moving through windows (the page decides, every frame). */
  mode: PadMode = 'play';
  private lastMode: PadMode = 'play';
  /** Buttons physically down now (not counting those waiting for their release). */
  private readonly down = new Set<PadButton>();
  /** Buttons that were down as the mode changed: they do nothing until they go up. */
  private readonly ignored = new Set<PadButton>();
  /** The action each button started (undefined: it started none). */
  private readonly started = new Map<PadButton, string | undefined>();
  private readonly holding = new Map<string, number>();
  private readonly presses = new Map<string, (() => void)[]>();
  private readonly releases = new Map<string, (() => void)[]>();
  private readonly navs = new Set<(nav: PadNav) => void>();
  private readonly vector = { x: 0, y: 0 };
  private stick: { x: number; y: number } = NO_MOVE;
  private readonly repeats: Record<'dpad' | 'left' | 'right', Repeat | undefined> = {
    dpad: undefined,
    left: undefined,
    right: undefined,
  };

  constructor(private readonly layout: () => PadLayout) {}

  /** The buttons down now. */
  get buttons(): ReadonlySet<PadButton> {
    return this.down;
  }

  /**
   * One frame of the pad. `now` is the page clock in milliseconds (direction repeats).
   * Gives whether the player did anything with it (a button went down, a stick is out of
   * its dead zone): the page treats that pad as the one in use.
   */
  update(frame: PadFrame, now: number): boolean {
    const pressed = new Set<PadButton>();
    PAD_BUTTONS.forEach((b, i) => {
      if (frame.pressed[i]) pressed.add(b);
    });
    const axis = (i: number) => frame.axes[i] ?? 0;
    const left = [axis(0), axis(1)] as const;
    const right = [axis(2), axis(3)] as const;
    let active = false;
    for (const b of pressed) if (!this.down.has(b)) active = true;
    if (Math.hypot(...left) > PAD_DEAD_ZONE || Math.hypot(...right) > PAD_DEAD_ZONE) active = true;

    if (this.mode !== this.lastMode) {
      // Buttons held across the change belong to the old mode: wait for their release.
      this.releaseAll();
      this.lastMode = this.mode;
      for (const b of pressed) this.ignored.add(b);
    }
    for (const b of [...this.ignored]) if (!pressed.has(b)) this.ignored.delete(b);
    for (const b of this.ignored) pressed.delete(b);

    if (this.mode === 'play') this.play(pressed, left, right, now);
    else this.menu(pressed, left, right, now);
    return active;
  }

  private play(
    pressed: Set<PadButton>,
    left: readonly [number, number],
    right: readonly [number, number],
    now: number,
  ): void {
    // Ends first: a button let go ends what it started, whatever the triggers do now.
    for (const b of [...this.down]) {
      if (pressed.has(b)) continue;
      this.down.delete(b);
      const action = this.started.get(b);
      this.started.delete(b);
      if (action !== undefined) this.end(action);
    }
    const layout = this.layout();
    // Buttons that went down: the others held (and those down in this frame) pick the set.
    const rising = PAD_BUTTONS.filter((b) => pressed.has(b) && !this.down.has(b));
    for (const b of rising) {
      const held = new Set<PadButton>(pressed);
      held.delete(b);
      const action = resolveButton(layout, b, held);
      for (const other of rising) this.down.add(other);
      const real = action === '' || action === QUICK_L || action === QUICK_R ? undefined : action;
      this.started.set(b, real);
      if (real !== undefined) this.begin(real);
    }
    this.stick = stickDirection(left[0], left[1]);
    this.cursor(right, now);
  }

  private menu(
    pressed: Set<PadButton>,
    left: readonly [number, number],
    right: readonly [number, number],
    now: number,
  ): void {
    for (const b of [...this.down]) if (!pressed.has(b)) this.down.delete(b);
    for (const b of pressed) {
      if (this.down.has(b)) continue;
      this.down.add(b);
      const kind = FIXED_MENU[b];
      if (kind) this.nav({ kind } as PadNav);
    }
    this.stick = NO_MOVE;
    let [dx, dy] = [0, 0];
    for (const [b, x, y] of [
      ['left', -1, 0],
      ['right', 1, 0],
      ['up', 0, -1],
      ['down', 0, 1],
    ] as const) {
      if (!pressed.has(b)) continue;
      dx += x;
      dy += y;
    }
    // Opposite buttons cancel; up and down win over left and right.
    if (dy !== 0) dx = 0;
    this.direct('dpad', dx, dy, now, REPEAT_MS, (x, y) => this.nav({ kind: 'dir', x, y }));
    const l = menuDirection(left[0], left[1]);
    this.direct('left', l[0], l[1], now, REPEAT_MS, (x, y) => this.nav({ kind: 'dir', x, y }));
    const r = menuDirection(right[0], right[1]);
    this.direct('right', r[0], r[1], now, REPEAT_MS, (x, y) => this.nav({ kind: 'dir', x, y }));
  }

  /** The right stick in play: the cursor, one move at a time. */
  private cursor(right: readonly [number, number], now: number): void {
    const d = stickDirection(right[0], right[1]);
    this.direct('right', d.x, d.y, now, CURSOR_REPEAT_MS, (x, y) =>
      this.nav({ kind: 'cursor', x, y }),
    );
  }

  /** Fires `fn` when a direction starts and again while it is held. */
  private direct(
    source: 'dpad' | 'left' | 'right',
    x: number,
    y: number,
    now: number,
    every: number,
    fn: (x: number, y: number) => void,
  ): void {
    if (x === 0 && y === 0) {
      this.repeats[source] = undefined;
      return;
    }
    const key = `${x.toFixed(2)},${y.toFixed(2)}`;
    const r = this.repeats[source];
    if (r && r.key === key && now < r.next) return;
    const first = !r || r.key !== key;
    this.repeats[source] = { key, next: now + (first ? REPEAT_FIRST_MS : every) };
    fn(x, y);
  }

  private nav(nav: PadNav): void {
    for (const fn of [...this.navs]) fn(nav);
  }

  /** Runs `fn` for what the pad asks of the interface (the cursor, the windows' moves). */
  onNav(fn: (nav: PadNav) => void): () => void {
    this.navs.add(fn);
    return () => {
      this.navs.delete(fn);
    };
  }

  private begin(action: string): void {
    const name = PAD_ALIASES[action] ?? action;
    const n = (this.holding.get(name) ?? 0) + 1;
    this.holding.set(name, n);
    if (n === 1) run(this.presses.get(name));
  }

  private end(action: string): void {
    const name = PAD_ALIASES[action] ?? action;
    const n = (this.holding.get(name) ?? 0) - 1;
    if (n > 0) {
      this.holding.set(name, n);
      return;
    }
    if (!this.holding.delete(name)) return;
    run(this.releases.get(name));
  }

  /** Every button and stick lets go (another pad takes over, play ends): each start ends. */
  releaseAll(): void {
    this.stick = NO_MOVE;
    const actions = [...this.started.values()];
    this.started.clear();
    this.down.clear();
    this.repeats.dpad = this.repeats.left = this.repeats.right = undefined;
    for (const a of actions) if (a !== undefined) this.end(a);
  }

  isDown(action: string): boolean {
    return this.holding.has(action);
  }

  onPress(action: string, fn: () => void): () => void {
    return listen(this.presses, action, fn);
  }

  onRelease(action: string, fn: () => void): () => void {
    return listen(this.releases, action, fn);
  }

  /**
   * The movement vector, the same object each call: the left stick's eight directions, or,
   * with the stick at rest, the buttons that hold Move up, down, left and right.
   */
  move(): { x: number; y: number } {
    let x = this.stick.x;
    let y = this.stick.y;
    if (x === 0 && y === 0) {
      x = Number(this.isDown('right')) - Number(this.isDown('left'));
      y = Number(this.isDown('down')) - Number(this.isDown('up'));
      const len = Math.hypot(x, y);
      if (len > 0) {
        x /= len;
        y /= len;
      }
    }
    this.vector.x = x;
    this.vector.y = y;
    return this.vector;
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

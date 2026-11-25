import type { Input } from '@mmorpg/client-core';
import type { Stage } from '../render/stage.js';
import type { HudSkill, HudSlot } from './hud.js';

/**
 * The touch controls' rules (B5.9c), apart from the page: the stick's vector, the skill
 * ring's places, which buttons act as the finger goes down, and the touch input that feeds
 * the same actions as the keys (design 2.8: devices feed actions, game code reads actions).
 */

/**
 * The skill bar's slots the arc around the attack button holds on its first page: slots 1
 * to 5. The page switch moves the arc on through the bar (`pageSlot`).
 */
export const RING_SLOTS = [0, 1, 2, 3, 4] as const;
/**
 * The bar slots that have a key action (`hotbar.1` to `hotbar.15`), so a touch button can press
 * them: three arc pages of five (B5.9k).
 */
export const REACHABLE_SLOTS = 15;

/** How many arc pages the skill bar has, for a bar of `size` slots (0: not known yet: the default 15). */
export function skillPages(size: number): number {
  const reach = Math.min(size > 0 ? size : REACHABLE_SLOTS, REACHABLE_SLOTS);
  return Math.max(1, Math.ceil(reach / RING_SLOTS.length));
}

/** The bar slot the arc's `position`th button holds on `page` (page n starts at n times the arc size). */
export function pageSlot(page: number, position: number): number {
  return page * RING_SLOTS.length + position;
}

/** Whether a bar slot exists for a touch button (the bar has it and it has a key action). */
export function slotExists(index: number, size: number): boolean {
  return index < Math.min(size > 0 ? size : REACHABLE_SLOTS, REACHABLE_SLOTS);
}
/**
 * The quick slots for potions beside the ring (an HP and an MP potion, as MapleStory's
 * phone games): slots 6 and 7 of the skill bar. Two, so they and the pick-up button fit
 * between the stick and the ring on a small phone at the largest interface size.
 */
export const QUICK_SLOTS = [5, 6] as const;

/** Of the stick's reach, the share near its middle that walks nowhere (a resting thumb). */
export const STICK_DEAD = 0.15;
/** A finger held this long without sliding off shows the tooltip (no hover on touch). */
export const HOLD_MS = 450;
/** A finger that slides farther than this (CSS pixels) is not holding still. */
export const SLIDE_PX = 12;

/**
 * The stick's vector for a finger `dx`, `dy` from its middle, with `radius` its reach (any
 * unit, the same for all three): nothing inside the dead zone, then rising evenly to length
 * 1 at the rim, and never more (design 8.1: analog, any direction; a half push walks at
 * half speed). Writes `out` and gives it, as it is read every move.
 */
export function stickVector(
  dx: number,
  dy: number,
  radius: number,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  const reach = radius > 0 ? len / radius : 0;
  if (reach <= STICK_DEAD || len === 0) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const strength = Math.min(1, (reach - STICK_DEAD) / (1 - STICK_DEAD));
  out.x = (dx / len) * strength;
  out.y = (dy / len) * strength;
  return out;
}

/**
 * The D-pad's vector for a finger `dx`, `dy` from its middle, `half` being half the pad's
 * width: nothing in the middle, then one of the eight directions by the finger's angle (a
 * finger between two arrows, or on a corner, walks the diagonal; sliding round the pad turns
 * the walk without lifting). A diagonal is as long as a straight walk (length 1).
 */
export function dpadVector(
  dx: number,
  dy: number,
  half: number,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  out.x = 0;
  out.y = 0;
  if (half <= 0 || Math.hypot(dx, dy) < half * DPAD_DEAD) return out;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  // 22.5 degrees either side of an axis is that axis; between them is the diagonal.
  const along = Math.tan(Math.PI / 8);
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  if (ay <= ax * along) out.x = sx;
  else if (ax <= ay * along) out.y = sy;
  else {
    out.x = sx * Math.SQRT1_2;
    out.y = sy * Math.SQRT1_2;
  }
  return out;
}

/** Of the D-pad's half width, the middle that walks nowhere. */
export const DPAD_DEAD = 0.2;

/**
 * How a touch button acts on what its slot holds. `hold`: as the finger goes down, and it
 * stops as the finger lifts, as a key does: an active skill repeats while held (owner,
 * combat-fight-rhythm: hold the main attack), a charged or channelled skill is let go.
 * `tap`: on a quick tap; a finger held to read the tooltip does nothing (toggles, buffs,
 * items such as potions, empty slots).
 */
export function touchMode(slot: HudSlot | undefined, skill: HudSkill | undefined): 'hold' | 'tap' {
  if (slot?.kind !== 'skill') return 'tap';
  // Not known yet (the bar comes after the hotbar): as the key treats it, an attack.
  if (!skill) return 'hold';
  if (skill.category === 'passive') return 'tap';
  return skill.hold > 0 || skill.category === 'active' ? 'hold' : 'tap';
}

/**
 * The touch screen as an input device (design 2.8): the stick is the movement vector and
 * each button holds an action (`attack`, `hotbar.N`, `interact`, `pickup`, `target.clear`,
 * `target.engage`), so the game reads touch exactly as it reads the keys. An action starts
 * with the first finger on it and ends with the last; every start has its end
 * (`releaseAll` as a finger is lost to the system, the page is hidden or play ends).
 */
export class TouchInput implements Input {
  private readonly vector = { x: 0, y: 0 };
  private readonly holding = new Map<string, number>();
  private readonly presses = new Map<string, (() => void)[]>();
  private readonly releases = new Map<string, (() => void)[]>();

  /** The stick: a vector of length at most 1; zero when no finger is on it. */
  steer(x: number, y: number): void {
    const len = Math.hypot(x, y);
    const scale = len > 1 ? 1 / len : 1;
    this.vector.x = x * scale;
    this.vector.y = y * scale;
  }

  /** A finger went down on a button for this action. */
  press(action: string): void {
    const n = (this.holding.get(action) ?? 0) + 1;
    this.holding.set(action, n);
    if (n === 1) run(this.presses.get(action));
  }

  /** A finger on a button for this action lifted (or was lost). */
  release(action: string): void {
    const n = (this.holding.get(action) ?? 0) - 1;
    if (n > 0) {
      this.holding.set(action, n);
      return;
    }
    if (!this.holding.delete(action)) return;
    run(this.releases.get(action));
  }

  /** A quick tap: the action starts and ends at once. */
  tap(action: string): void {
    this.press(action);
    this.release(action);
  }

  /** Every finger is gone: the stick centres and each action held ends. */
  releaseAll(): void {
    this.steer(0, 0);
    const actions = [...this.holding.keys()];
    this.holding.clear();
    for (const action of actions) run(this.releases.get(action));
  }

  move(): { x: number; y: number } {
    return this.vector;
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
}

/**
 * Several devices as one input (the keyboard and the touch screen): the movement vectors
 * added up (at most length 1), and an action starts when the first device starts it and
 * ends when the last ends it, so a key and a finger on the same action make one press.
 */
export class Inputs implements Input {
  private readonly vector = { x: 0, y: 0 };

  constructor(private readonly devices: readonly Input[]) {}

  move(): { x: number; y: number } {
    let x = 0;
    let y = 0;
    for (const d of this.devices) {
      const m = d.move();
      x += m.x;
      y += m.y;
    }
    const len = Math.hypot(x, y);
    const scale = len > 1 ? 1 / len : 1;
    this.vector.x = x * scale;
    this.vector.y = y * scale;
    return this.vector;
  }

  isDown(action: string): boolean {
    return this.devices.some((d) => d.isDown(action));
  }

  private down(action: string): number {
    let n = 0;
    for (const d of this.devices) if (d.isDown(action)) n++;
    return n;
  }

  onPress(action: string, fn: () => void): () => void {
    // The device that starts it already holds it: the first of all, if it is the only one.
    const stops = this.devices.map((d) => d.onPress(action, () => this.down(action) === 1 && fn()));
    return () => stops.forEach((stop) => stop());
  }

  onRelease(action: string, fn: () => void): () => void {
    const stops = this.devices.map((d) =>
      d.onRelease(action, () => this.down(action) === 0 && fn()),
    );
    return () => stops.forEach((stop) => stop());
  }
}

/** The page's touch screen: the touch controls press it, the game reads it with the keys. */
export const touchInput = new TouchInput();

/**
 * Pinch to zoom (owner, phone-orientation: the same view as a computer, with pinch to zoom):
 * two fingers on the game picture move the camera nearer or farther, within the camera's
 * own range (the mouse wheel's on a computer). Never the interface size. Mouse pointers do
 * nothing here.
 */
export class Pinch {
  private readonly fingers = new Map<number, { x: number; y: number }>();
  /** The fingers' distance and the zoom as the second finger came down. */
  private start: { distance: number; zoom: number } | null = null;
  private readonly stops: (() => void)[] = [];

  constructor(
    private readonly stage: { canvas: EventTarget; view: Pick<Stage['view'], 'zoom' | 'setZoom'> },
    private readonly target: EventTarget = window,
  ) {}

  /** Two fingers on the game zoom it, until `unbind`. */
  bind(): void {
    this.unbind();
    const canvas = this.stage.canvas;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.begin();
    };
    const move = (e: PointerEvent) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      f.x = e.clientX;
      f.y = e.clientY;
      if (!this.start) return;
      const d = this.distance();
      if (d > 0) this.stage.view.setZoom((this.start.zoom * this.start.distance) / d);
    };
    const up = (e: PointerEvent) => {
      if (!this.fingers.delete(e.pointerId)) return;
      this.start = null;
      this.begin();
    };
    const target = this.target;
    canvas.addEventListener('pointerdown', down as EventListener);
    target.addEventListener('pointermove', move as EventListener);
    target.addEventListener('pointerup', up as EventListener);
    target.addEventListener('pointercancel', up as EventListener);
    this.stops.push(() => {
      canvas.removeEventListener('pointerdown', down as EventListener);
      target.removeEventListener('pointermove', move as EventListener);
      target.removeEventListener('pointerup', up as EventListener);
      target.removeEventListener('pointercancel', up as EventListener);
    });
  }

  unbind(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.fingers.clear();
    this.start = null;
  }

  /** Two fingers or more on the game now (a pinch, not a tap). */
  get pinching(): boolean {
    return this.fingers.size >= 2;
  }

  private begin(): void {
    if (this.fingers.size !== 2) return;
    const distance = this.distance();
    if (distance > 0) this.start = { distance, zoom: this.stage.view.zoom };
  }

  private distance(): number {
    const [a, b] = [...this.fingers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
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

import type { GamepadInput, PadNav } from '@mmorpg/client-core';
import { usePad } from '../game/pad.js';

/**
 * Moving through windows with a controller (B5.9g). While any window is open the pad is in
 * its menu mode (`GamepadInput.mode`): the D-pad and the sticks move a visible focus between
 * the controls of the front window, A uses the focused control, B asks the window to close
 * (the Escape every window already understands), LB and RB switch its tabs and Start opens
 * the menu. It works on what is on the page (buttons, boxes, sliders, lists in a
 * `role="dialog"`), so every window, present or later, is reached with no code of its own.
 */

const CONTROLS =
  'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [role="tab"]:not([disabled])';

/** The mark on the focused control, drawn by the style below (a focus ring the pad shows). */
export const FOCUS_MARK = 'data-pad-focus';

const STYLE = `[${FOCUS_MARK}] { outline: 3px solid var(--ui-accent, #ffd23f) !important; outline-offset: 2px; box-shadow: 0 0 0 6px rgba(255, 210, 63, 0.28) !important; }`;

let styled = false;
function installStyle(): void {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const style = document.createElement('style');
  style.id = 'pad-focus-style';
  style.textContent = STYLE;
  document.head.append(style);
}

const shown = (el: Element): boolean => {
  const box = el.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return false;
  return getComputedStyle(el).visibility !== 'hidden';
};

/** The windows open now (every `role="dialog"` on the page). */
export function openDialogs(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(shown);
}

/** Whether the controller is moving through windows (any is open). */
export function windowOpen(): boolean {
  return document.querySelector('[role="dialog"]') !== null && openDialogs().length > 0;
}

/** The controls of a window the focus can go to, in page order. */
function controlsOf(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (el) => shown(el) && el.getAttribute('tabindex') !== '-1',
  );
}

/**
 * The box a control is moved to and from: a box, a radio or a slider counts as the whole
 * row of its label (a wide row, not its small box), so a column of rows is a column.
 */
const rectOf = (el: Element): DOMRect => {
  const row = el instanceof HTMLInputElement && el.type !== 'text' ? el.closest('label') : null;
  return (row ?? el).getBoundingClientRect();
};

/** How far `point` lies outside the span from `a` to `b` (0 inside it). */
const outside = (point: number, a: number, b: number) =>
  point < a ? a - point : point > b ? point - b : 0;

/**
 * The control to go to from `from` in a direction (x, y each -1, 0 or 1): the nearest one
 * that way by the gap between the two, and the one most in line with it (a control whose
 * middle lies under the focused one's width, or the other way round, is in line). Undefined
 * when none lies that way.
 */
export function neighbour(
  from: Element,
  among: readonly HTMLElement[],
  x: number,
  y: number,
): HTMLElement | undefined {
  const f = rectOf(from);
  const fx = f.left + f.width / 2;
  const fy = f.top + f.height / 2;
  let best: HTMLElement | undefined;
  let bestScore = Infinity;
  for (const el of among) {
    if (el === from) continue;
    const r = rectOf(el);
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    // Strictly that way, by the middles.
    if ((x !== 0 ? (cx - fx) * x : (cy - fy) * y) < 4) continue;
    const gap = Math.max(
      0,
      x > 0
        ? r.left - f.right
        : x < 0
          ? f.left - r.right
          : y > 0
            ? r.top - f.bottom
            : f.top - r.bottom,
    );
    const across =
      x !== 0
        ? Math.min(outside(cy, f.top, f.bottom), outside(fy, r.top, r.bottom))
        : Math.min(outside(cx, f.left, f.right), outside(fx, r.left, r.right));
    const score = gap + across * 2.5;
    if (score < bestScore) {
      best = el;
      bestScore = score;
    }
  }
  return best;
}

/** Sets a box's value the way a person would, so the page's own handlers hear it. */
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(
    new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
  );
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export class PadFocus {
  private active: HTMLElement | null = null;
  private readonly known = new Set<HTMLElement>();
  private stopNav: (() => void) | undefined;

  /** Listens to the pad's interface moves, until `dispose`. */
  attach(pad: GamepadInput): void {
    installStyle();
    this.stopNav?.();
    this.stopNav = pad.onNav((nav) => this.handle(nav));
  }

  dispose(): void {
    this.stopNav?.();
    this.mark(null);
  }

  /** The control marked now, if any. */
  get marked(): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[${FOCUS_MARK}]`);
  }

  /**
   * Once a frame while a pad is in use: a window that opened takes the focus (its first
   * control), one that closed gives it to the window under it, and the mark goes when none
   * is left.
   */
  sync(): void {
    const dialogs = openDialogs();
    for (const d of [...this.known]) if (!dialogs.includes(d)) this.known.delete(d);
    let fresh: HTMLElement | undefined;
    for (const d of dialogs) {
      if (this.known.has(d)) continue;
      this.known.add(d);
      fresh = d;
    }
    if (dialogs.length === 0) {
      this.active = null;
      if (this.marked) this.mark(null);
      return;
    }
    if (fresh) {
      this.active = fresh;
      this.first();
      return;
    }
    if (!this.active || !dialogs.includes(this.active)) {
      this.active = this.front(dialogs);
      this.first();
      return;
    }
    // The marked control went (a tab's page changed): start again at the window's first.
    const marked = this.marked;
    if (!marked || !marked.isConnected || !shown(marked)) this.first();
  }

  /** The window in front: the highest layer, the later one of two. */
  private front(dialogs: HTMLElement[]): HTMLElement {
    let top = dialogs[0]!;
    let topZ = Number(getComputedStyle(top).zIndex) || 0;
    for (const d of dialogs) {
      const z = Number(getComputedStyle(d).zIndex) || 0;
      if (z >= topZ) {
        top = d;
        topZ = z;
      }
    }
    return top;
  }

  private first(): void {
    if (!this.active) return;
    const list = controlsOf(this.active);
    // Not the close button when anything else can be used.
    const closing = (el: HTMLElement) =>
      /close|exit/i.test(`${el.id} ${el.getAttribute('aria-label') ?? ''} ${el.textContent ?? ''}`);
    this.mark(list.find((el) => !closing(el)) ?? list[0] ?? null);
  }

  private mark(el: HTMLElement | null): void {
    const was = this.marked;
    if (was && was !== el) was.removeAttribute(FOCUS_MARK);
    if (!el) return;
    el.setAttribute(FOCUS_MARK, '');
    try {
      el.focus({ preventScroll: true });
    } catch {
      // Not focusable: only the mark shows.
    }
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  /** Forgets the mark (the player took the mouse or keyboard back). */
  release(): void {
    this.mark(null);
  }

  handle(nav: PadNav): void {
    if (nav.kind === 'cursor') return;
    if (nav.kind === 'menu') {
      usePad.getState().set({ menuOpen: !usePad.getState().menuOpen });
      return;
    }
    this.sync();
    if (nav.kind === 'cancel') return this.cancel();
    if (!this.active) return;
    if (nav.kind === 'dir') return this.move(nav.x, nav.y);
    if (nav.kind === 'ok') return this.use();
    this.tab(nav.kind === 'tab-next' ? 1 : -1);
  }

  /** B: the Escape every window already closes on. */
  private cancel(): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  private move(x: number, y: number): void {
    if (!this.active) return;
    const current = this.marked;
    if (!current || !this.active.contains(current)) return this.first();
    if (x !== 0 && this.adjust(current, x)) return;
    const next = neighbour(current, controlsOf(this.active), x, y);
    if (next) this.mark(next);
    else if (y !== 0) this.scroll(current, y);
  }

  /** Left and right on a slider or a list change its value. */
  private adjust(el: HTMLElement, x: number): boolean {
    if (el instanceof HTMLInputElement && el.type === 'range') {
      const step = Number(el.step) || 1;
      const next = Math.min(Number(el.max), Math.max(Number(el.min), Number(el.value) + x * step));
      setValue(el, String(next));
      return true;
    }
    if (el instanceof HTMLSelectElement && el.options.length > 0) {
      const i = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + x));
      setValue(el, el.options[i]!.value);
      return true;
    }
    return false;
  }

  private scroll(from: HTMLElement, y: number): void {
    for (let p = from.parentElement; p && p !== this.active?.parentElement; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight + 1 && getComputedStyle(p).overflowY !== 'visible') {
        p.scrollBy({ top: y * 60 });
        return;
      }
    }
  }

  /** A: uses the focused control. */
  private use(): void {
    const el = this.marked;
    if (!el || !this.active?.contains(el)) return this.first();
    if (el instanceof HTMLSelectElement) {
      const i = (el.selectedIndex + 1) % Math.max(1, el.options.length);
      if (el.options[i]) setValue(el, el.options[i].value);
      return;
    }
    if (el instanceof HTMLInputElement && (el.type === 'range' || el.type === 'text')) return;
    el.click();
  }

  /** LB and RB: the window's tabs. */
  private tab(by: 1 | -1): void {
    if (!this.active) return;
    const list = this.active.querySelector('[role="tablist"]');
    const tabs = list ? [...list.querySelectorAll<HTMLElement>('[role="tab"]')] : [];
    if (tabs.length < 2) return;
    const at = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    const next = tabs[Math.min(tabs.length - 1, Math.max(0, (at < 0 ? 0 : at) + by))];
    if (!next || next === tabs[at]) return;
    next.click();
    this.mark(next);
  }
}

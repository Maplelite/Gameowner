import { useEffect, useState } from 'react';
import { useUi } from '../store.js';
import { safe } from './theme.js';
import { useWindows } from './windows.js';

/** The menu bar's height and gap, so the windows start below it. */
export const MENU_CLEAR = `calc(${safe.top} + 40px)`;

/** The least of a window that stays on the screen when its place is out of range, in interface pixels. */
const KEEP = 120;

/**
 * The CSS top of a window the player placed (`y` in interface pixels): never under the menu
 * bar, and never so low that less than `KEEP` of it is on the screen.
 */
export function spotTop(y: number): string {
  return `max(${MENU_CLEAR}, min(${y}px, calc(100% - ${KEEP}px)))`;
}

/** The CSS left of a window the player placed; `width` (interface pixels) keeps it all in. */
export function spotLeft(x: number, width: number | undefined): string {
  return width === undefined
    ? `max(0px, min(${x}px, calc(100% - ${KEEP}px)))`
    : `max(0px, min(${x}px, calc(100% - ${width}px)))`;
}

/**
 * Drags a window by its title bar, with a mouse or a finger (B5.9e): it moves with the
 * pointer, is kept whole on the screen (under the menu bar at the top), and its place is
 * kept per window, per device and per orientation. A press on a button in the bar is the
 * button's. Give it to the bar's `onPointerDown`; the bar needs `touch-action: none`.
 */
export function dragByTitle(name: string, frame: () => HTMLElement | null) {
  return (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;
    const box = frame();
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const scale = useUi.getState().uiSize / 100;
    // Below the menu bar (12 and 40 interface pixels; a notch is added by `spotTop`).
    const least = 52 * scale;
    const from = { x: e.clientX, y: e.clientY, id: e.pointerId };
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== from.id) return;
      const left = Math.max(0, Math.min(rect.left + ev.clientX - from.x, innerWidth - rect.width));
      const upper = Math.max(
        Math.min(least, innerHeight - rect.height),
        Math.min(rect.top + ev.clientY - from.y, innerHeight - rect.height),
      );
      useWindows.getState().place(name, { x: left / scale, y: upper / scale });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== from.id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
}

/** What sits along the top edge on a computer or a phone, which a top prompt stays below. */
const TOP_ROW = [
  'menu-bar',
  'hud-bar',
  'hud-level',
  'hud-gold',
  'top-menu',
  'server-role',
  'map-coords',
];

/**
 * The CSS top of a prompt in the middle of the top edge: below everything along the top (the
 * menu bar wraps to more rows at a larger interface size; a phone's stats row is up there),
 * else `fallback`. Measured on every resize of the screen and of those boxes.
 */
export function useBelowTopRow(fallback: string): string {
  const [bottom, setBottom] = useState(0);
  const size = useUi((s) => s.uiSize);
  useEffect(() => {
    const measure = () => {
      let most = 0;
      for (const id of TOP_ROW) {
        const r = document.getElementById(id)?.getBoundingClientRect();
        // Only boxes in the top third: on a computer the stats row is at the bottom.
        if (!r || r.height === 0 || r.top > innerHeight / 3) continue;
        most = Math.max(most, r.bottom);
      }
      // Page pixels to the overlay's own (it is zoomed by the interface size).
      setBottom(Math.ceil(most / (useUi.getState().uiSize / 100)));
    };
    measure();
    const seen = new ResizeObserver(measure);
    for (const id of TOP_ROW) {
      const el = document.getElementById(id);
      if (el) seen.observe(el);
    }
    window.addEventListener('resize', measure);
    const late = setTimeout(measure, 300);
    return () => {
      seen.disconnect();
      clearTimeout(late);
      window.removeEventListener('resize', measure);
    };
  }, [size]);
  return bottom > 0 ? `max(${fallback}, ${bottom + 6}px)` : fallback;
}

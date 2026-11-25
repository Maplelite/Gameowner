import { flushSync } from 'react-dom';
import { useUi } from '../store.js';
import { useScreen } from './layout.js';
import { touchLayout } from './touch-layout.js';
import { freePlace, overlaps, type Place, type Rect } from './window-place.js';
import { closers, frames, useWindows } from './windows.js';

/**
 * Windows never overlap one another or the HUD (B2.19c review; owner: no two HUD elements,
 * controls or windows may overlap at any screen size and any Interface and Controls size).
 *
 * - A window opens where it opens (its home, or where the player put it) when that place is
 *   free; else it takes the nearest free place beside the open windows, clear of the HUD
 *   where there is room for that, with its height cut to the free height (its body scrolls).
 * - When there is no room for it beside the others (large Interface sizes), opening it
 *   closes the others: one window at a time. A phone always has room for one only, as phone
 *   MMORPGs do.
 * - After the screen or the sizes change, the window in front keeps a place and those behind
 *   it take one clear of it, or close.
 * - Whatever part of the HUD an open window still covers (on a phone, or where no place clear
 *   of the HUD was free, or a HUD part that showed up later) is hidden while it does, so it
 *   is never drawn under a window. A HUD part that shows up under an open window is hidden at
 *   once, before it is drawn.
 */

/** Between two windows, and between a window and the HUD, in interface pixels. */
const GAP = 8;
/** The least height a window opens with beside the others, in interface pixels. */
const LEAST = 200;
/** A HUD part under a window by more than this (screen pixels) is hidden. */
const SLACK = 2;

/** The parts of the HUD that are not placed from the layout table (`data-slot`). */
const HUD_PARTS = [
  '#hud-bar',
  '#hud-level',
  '.hud-resource',
  '#hud-exp',
  '#skill-bar',
  '#menu-bar',
  '#top-menu',
  '#quest-tracker',
  '#chat',
  '#chat-peek',
  '#target-panel',
  '#server-role',
  '#hot-time',
  '#map-coords',
  '#quest-toast',
  '#hint',
  '#boss-bar',
  '#hud-gold',
  '#touch-page',
  '#touch-dpad',
  '#touch-attack',
  '#touch-pickup',
].join(', ');

/** The mark on a HUD part a window covers; the style below hides it. */
export const COVERED = 'data-covered';

let styled = false;
function installStyle(): void {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const style = document.createElement('style');
  style.id = 'window-cover-style';
  style.textContent = `[${COVERED}] { visibility: hidden !important; }`;
  document.head.append(style);
}

const box = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** Every part of the HUD on the page now (inside a window is the window's, not the HUD's). */
export function hudParts(): HTMLElement[] {
  const ui = document.getElementById('ui');
  if (!ui) return [];
  const out = new Set<HTMLElement>();
  for (const el of ui.querySelectorAll<HTMLElement>('[data-slot]')) {
    // A numbered slot is a bag's or a bar's cell, part of something larger.
    if (/^[0-9]+$/.test(el.dataset.slot ?? '')) continue;
    if (el.closest('[role="dialog"]:not([data-slot])')) continue;
    out.add(el);
  }
  for (const el of ui.querySelectorAll<HTMLElement>(HUD_PARTS)) {
    if (!el.closest('[role="dialog"]:not([data-slot])')) out.add(el);
  }
  return [...out].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none';
  });
}

/** The open windows' names, back to front, with their frames on the page. */
function openWindows(): string[] {
  return useWindows.getState().order.filter((n) => frames.get(n)?.isConnected);
}

/** Where windows may be, in screen pixels: below the menu bar, inside the safe area. */
function area(scale: number): Rect {
  const { safe } = useScreen.getState();
  const top = (safe.top + 40) * scale;
  const left = safe.left * scale;
  return {
    x: left,
    y: top,
    w: window.innerWidth - left - safe.right * scale,
    h: window.innerHeight - top - safe.bottom * scale,
  };
}

/** A window's share of the screen for the others: its column, from its top to the bottom. */
const column = (r: Rect, room: Rect): Rect => ({
  x: r.x,
  y: r.y,
  w: r.w,
  h: Math.max(r.h, room.y + room.h - r.y),
});

function closeOthers(keep: string): void {
  for (const n of openWindows()) if (n !== keep) closers.get(n)?.();
}

/**
 * Finds the windows places (see above). With `opened`, that window has just opened (it is
 * in front): it takes a free place beside the others; if there is none, it opens where it
 * opens and the others move beside it, or close where they cannot. Without, after the
 * screen or the sizes changed, every open window is placed again from where it opens, the
 * one in front first.
 */
export function arrange(opened?: string): void {
  if (typeof window === 'undefined') return;
  const open = openWindows();
  if (open.length === 0) {
    cover();
    return;
  }
  const scale = useUi.getState().uiSize / 100;
  const room = area(scale);
  if (touchLayout()) {
    // A phone has room for one window: the one opened closes the others. It opens across
    // the top, below the Menu button, which stays in sight and in reach over it.
    if (opened) closeOthers(opened);
    const menu = document.getElementById('menu-button');
    const top = Math.max(room.y, menu ? menu.getBoundingClientRect().bottom + GAP * scale : 0);
    const h = Math.floor((room.y + room.h - top) / scale);
    const { spots } = useWindows.getState();
    for (const n of openWindows()) {
      // One the player dragged keeps its place (B5.9e); the HUD under it is hidden.
      useWindows.getState().arrange(n, n in spots ? undefined : { x: 0, y: top / scale, h });
    }
    requestAnimationFrame(cover);
    return;
  }
  const gap = GAP * scale;
  const least = LEAST * scale;
  if (!opened) {
    // Measured where they open themselves, without the places given before (never from
    // inside React's own updates: `opened` is the path for those).
    flushSync(() => {
      for (const n of open) useWindows.getState().arrange(n, undefined);
    });
  }
  const hud = hudParts().map(box);
  const { spots } = useWindows.getState();
  /**
   * A free place for a window: clear of the HUD too where there is room, except for one the
   * player put somewhere (B5.9e: it keeps that place; the HUD under it is hidden instead).
   */
  const find = (name: string, w: Rect, windows: Rect[]): Place | null => {
    if (name in spots) {
      // Where the player put it, unless another window is there.
      if (!windows.some((t) => overlaps(w, t))) return { ...w, room: w.h };
      return freePlace(w, room, windows, least, gap);
    }
    return (
      freePlace(w, room, [...windows, ...hud], least, gap) ??
      freePlace(w, room, windows, least, gap)
    );
  };
  const put = (name: string, want: Rect, at: Place | null) => {
    // Where the player put it, and free: nothing to arrange.
    const kept = name in spots && at !== null && at.x === want.x && at.y === want.y;
    useWindows
      .getState()
      .arrange(
        name,
        at && !kept
          ? { x: at.x / scale, y: at.y / scale, h: Math.floor(at.room / scale) }
          : undefined,
      );
  };
  /** From the front: each takes a place clear of those already placed, or closes. */
  const placeAll = (names: string[], taken: Rect[]) => {
    for (const n of names) {
      const want = box(frames.get(n)!);
      const at = find(n, want, taken);
      if (!at && taken.length > 0) {
        closers.get(n)?.();
        continue;
      }
      put(n, want, at);
      taken.push(column(at ?? want, room));
    }
  };
  if (!opened) {
    placeAll([...open].reverse(), []);
  } else {
    const want = box(frames.get(opened)!);
    const others = open.filter((n) => n !== opened);
    const beside = find(
      opened,
      want,
      others.map((n) => column(box(frames.get(n)!), room)),
    );
    if (beside || others.length === 0) {
      put(opened, want, beside);
    } else {
      // No room beside them as they are: this one where it opens, the others beside it.
      const at = find(opened, want, []);
      put(opened, want, at);
      placeAll([...others].reverse(), [column(at ?? want, room)]);
    }
  }
  // Once the windows are drawn in their places.
  requestAnimationFrame(cover);
}

/** Hides the HUD parts an open window covers, and shows again those it no longer does. */
export function cover(): void {
  if (typeof document === 'undefined') return;
  installStyle();
  const windows = openWindows().map((n) => box(frames.get(n)!));
  for (const el of hudParts()) {
    const under = windows.some((w) => overlaps(w, box(el), SLACK));
    if (under) el.setAttribute(COVERED, '');
    else el.removeAttribute(COVERED);
  }
  if (windows.length === 0) {
    for (const el of document.querySelectorAll(`[${COVERED}]`)) el.removeAttribute(COVERED);
  }
}

/** Whether any two open windows overlap now. */
function clash(): boolean {
  const boxes = openWindows().map((n) => box(frames.get(n)!));
  return boxes.some((a, i) => boxes.slice(i + 1).some((b) => overlaps(a, b, SLACK)));
}

let queued = 0;
/** Places every window again on the next frame (after a resize, a new size, a reset). */
export function rearrange(): void {
  if (typeof window === 'undefined' || queued) return;
  queued = requestAnimationFrame(() => {
    queued = 0;
    arrange();
  });
}

let watching: ReturnType<typeof setInterval> | undefined;
const resized =
  typeof ResizeObserver === 'undefined'
    ? undefined
    : new ResizeObserver(() => {
        // A window grew (the controller page is wide): into another, they are placed again.
        if (clash()) rearrange();
        else cover();
      });

/** Whether a node added to the page is a HUD part, or holds one, outside every window. */
function addsHudPart(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  if (node.closest('[role="dialog"]:not([data-slot])')) return false;
  const parts = `${HUD_PARTS}, [data-slot]`;
  return node.matches(parts) || node.querySelector(parts) !== null;
}

/**
 * While a window is open: a HUD part added to the page (a target frame, a notice, the quest
 * tracker coming back) is looked at the moment React puts it there, before the browser draws
 * it, so one under a window is hidden from its first frame. Only a change that adds a HUD part
 * outside the windows does anything (a window's own list growing does not); `cover` sets an
 * attribute, which is not watched, so it never calls itself.
 */
const added =
  typeof MutationObserver === 'undefined'
    ? undefined
    : new MutationObserver((changes) => {
        if (changes.some((c) => [...c.addedNodes].some(addsHudPart))) cover();
      });

/**
 * A window opened: it is placed (`arrange`), its size is watched, a HUD part that shows up
 * while windows are open is hidden at once if one covers it (`added`), and the HUD under them
 * is looked at four times a second for parts that move or grow under a window.
 */
export function opened(name: string, frame: HTMLElement): () => void {
  frames.set(name, frame);
  resized?.observe(frame);
  arrange(name);
  if (!watching) {
    watching = setInterval(cover, 250);
    const ui = document.getElementById('ui');
    if (ui) added?.observe(ui, { childList: true, subtree: true });
  }
  return () => {
    resized?.unobserve(frame);
    if (frames.get(name) === frame) frames.delete(name);
    if (frames.size === 0 && watching) {
      clearInterval(watching);
      watching = undefined;
      added?.disconnect();
    }
    // After the window's own removal from the page.
    requestAnimationFrame(cover);
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', rearrange);
  window.addEventListener('orientationchange', rearrange);
  useUi.subscribe((s, was) => {
    if (s.uiSize !== was.uiSize || s.controlsSize !== was.controlsSize) rearrange();
    if (s.touchControls !== was.touchControls) rearrange();
  });
  // Reset window positions: every window back home, then placed again.
  useWindows.subscribe((s, was) => {
    if (s.spots !== was.spots && Object.keys(s.spots).length === 0) rearrange();
  });
}

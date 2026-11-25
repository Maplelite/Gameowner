import { useMemo, type CSSProperties } from 'react';
import { create } from 'zustand';
import {
  fitOf,
  layoutOf,
  PHONE,
  place,
  type Anchor,
  type Layout,
  type LayoutElement,
  type Overrides,
  type Placed,
  type Safe,
} from '@mmorpg/shared';
import { useUi } from '../store.js';
import { safe as safeCss } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

/**
 * Where the HUD's elements sit (B5.9d): every component asks here, with the element's id, for
 * its place, and gets it from the layout table in packages/shared (`place()`), measured
 * against the overlay's size and safe area. Nothing else writes `left` or `bottom` for a HUD
 * element. Every placed element carries `data-slot` (its id), which the tests use.
 */

interface Area {
  w: number;
  h: number;
  safe: Safe;
}

/**
 * The screen as two spaces (B5.9e): the interface's, in interface pixels (the interface
 * size zooms it), and the controls', in controls pixels (the controls size zooms it). The
 * phone controls and the Menu button are drawn in their own space, so one size never
 * changes the other.
 */
interface Screen extends Area {
  controls: Area;
}

/**
 * The elements drawn at the controls size: the D-pad or stick, the Action button, the skill
 * arc, Pick, the page switch, and the Menu button with the Shop
 * spots under it.
 */
const CONTROL_SLOT = /^(menu|shop|dpad|action|page|pick|arc-\d+)$/;

/** Whether a layout element is drawn in the controls' space. */
export function isControl(id: string): boolean {
  return CONTROL_SLOT.test(id);
}

/**
 * The zoom that turns the controls' space into screen pixels from inside `#ui` (which is
 * already zoomed by the interface size): controls size over interface size.
 */
export const CONTROLS_ZOOM = 'calc(var(--controls-scale, 1) / var(--ui-scale, 1))';

/** The zoom that brings an interface-sized part (the Menu button's grid) back inside the controls. */
export const INTERFACE_ZOOM = 'calc(var(--ui-scale, 1) / var(--controls-scale, 1))';

/** The overlay's size and safe area now, in interface pixels (before the interface size). */
function measure(): Screen {
  const scale = useUi.getState().uiSize / 100;
  const cScale = useUi.getState().controlsSize / 100;
  const w = window.innerWidth / scale;
  const h = window.innerHeight / scale;
  const ui = document.getElementById('ui');
  const zero: Safe = { top: 12, right: 12, bottom: 12, left: 12 };
  const controlsZero: Area = {
    w: window.innerWidth / cScale,
    h: window.innerHeight / cScale,
    safe: { top: 12 / cScale, right: 12 / cScale, bottom: 12 / cScale, left: 12 / cScale },
  };
  if (!ui) return { w, h, safe: zero, controls: controlsZero };
  // The safe-area CSS (a notch's inset, never under 12) read back as numbers.
  const probe = document.createElement('div');
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;padding:${safeCss.top} ${safeCss.right} ${safeCss.bottom} ${safeCss.left}`;
  ui.appendChild(probe);
  const style = getComputedStyle(probe);
  const read = (v: string, fallback: number) => {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const safe: Safe = {
    top: read(style.paddingTop, 12),
    right: read(style.paddingRight, 12),
    bottom: read(style.paddingBottom, 12),
    left: read(style.paddingLeft, 12),
  };
  probe.remove();
  // The controls' safe area: the device's own insets (a notch), at least 12 screen pixels,
  // in controls pixels. The insets are read without the interface's 12 pixel minimum, which
  // grows with the interface size and is not the controls' to follow.
  const inner = document.createElement('div');
  inner.style.cssText =
    'position:absolute;visibility:hidden;pointer-events:none;padding:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)';
  ui.appendChild(inner);
  const raw = getComputedStyle(inner);
  const device: Safe = {
    top: read(raw.paddingTop, 0) * scale,
    right: read(raw.paddingRight, 0) * scale,
    bottom: read(raw.paddingBottom, 0) * scale,
    left: read(raw.paddingLeft, 0) * scale,
  };
  inner.remove();
  const inset = (side: keyof Safe) => Math.max(12, device[side]) / cScale;
  const controls: Area = {
    w: controlsZero.w,
    h: controlsZero.h,
    safe: {
      top: inset('top'),
      right: inset('right'),
      bottom: inset('bottom'),
      left: inset('left'),
    },
  };
  return { w, h, safe, controls };
}

export const useScreen = create<Screen>(() => measure());

/** Measures again (a resize, a new interface size, a changed inset). */
export function measureScreen(): void {
  const next = measure();
  const now = useScreen.getState();
  const sameArea = (a: Area, b: Area) =>
    a.w === b.w &&
    a.h === b.h &&
    a.safe.top === b.safe.top &&
    a.safe.right === b.safe.right &&
    a.safe.bottom === b.safe.bottom &&
    a.safe.left === b.safe.left;
  const same = sameArea(now, next) && sameArea(now.controls, next.controls);
  if (!same) useScreen.setState(next, true);
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', measureScreen);
  window.addEventListener('orientationchange', measureScreen);
  useUi.subscribe((s, was) => {
    if (s.uiSize !== was.uiSize || s.controlsSize !== was.controlsSize) measureScreen();
  });
}

/** The layout in use: the phone's or the computer's, with the player's settings in it. */
export function useLayout(): Layout {
  const phone = useTouchLayout();
  const chatLines = useUi((s) => s.chatLines);
  return useMemo(() => layoutOf(phone ? 'phone' : 'pc', { chatLines }), [phone, chatLines]);
}

/**
 * What the phone's stats row holds before the HUD has measured it, in layout pixels: the level
 * and the HP and MP bars with their numbers, which keep their own size whatever the row's
 * width (408 measured with a level-1 character's numbers, and 4 more for rounding).
 */
export const STATS_ROW = 412;

/**
 * What the stats row really holds now, in layout pixels, as the HUD measures it (b59j2): the
 * numbers grow with the level, the HP and MP and a shield, so the row is sized from them.
 */
export const useStatsContent = create<{ w: number }>(() => ({ w: STATS_ROW }));

/** The HUD's measure of the stats row's content (layout pixels), with 4 for rounding. */
export function setStatsContent(w: number): void {
  const next = Math.ceil(w) + 4;
  if (Number.isFinite(next) && Math.abs(next - useStatsContent.getState().w) >= 1) {
    useStatsContent.setState({ w: next });
  }
}

/**
 * The stats row beside the gold (B5.9j): `free` is the room from the row's start to 8 short of
 * the gold, in interface pixels, at the layout's fit `fit`. Where its content fits it keeps
 * its own size and stops short of the gold, as on every phone; where it does not (a 4:3 tablet
 * at a large Interface and Controls size, whose Menu button pushes it right), it is drawn
 * smaller, so its bars never reach the gold.
 */
export function statsRow(
  free: number,
  fit: number,
  w: number,
  content = STATS_ROW,
): { w: number; scale?: number } {
  const room = free / fit;
  // Never narrower than its content (`content`, measured), so its numbers stay inside it.
  if (room >= content) return { w: Math.max(200, content, Math.min(w, room)) };
  return { w: content, scale: Math.max(0.1, room / content) };
}

/** The elements that start where the Menu button ends (the layout's own distance is for 100%). */
const BESIDE_MENU = new Set(['stats', 'quest-tracker']);

/** Where the phone's controls stand on the screen now (B5.9h). */
interface Controls {
  /** Screen pixels per controls pixel: the controls size times the controls' own fit. */
  px: number;
  /** The controls' safe edges, in screen pixels. */
  left: number;
  right: number;
  /** The most the controls may be scaled by, so the arc stays under the Chat button and gold. */
  cap: number;
}

/** The widest the chat lines and the notices bar are (the layout's own width). */
const CHAT_WIDTH = 230;

/** From the right edge to the skill arc's third button's far side, in controls pixels. */
const ARC_REACH = 141;

/** From the right edge to the far side of the arc's lowest circle, in controls pixels. */
const ARC_LEFT = 196;

/** From the right edge to the far end of the page switch, in controls pixels. */
const CLUSTER = 200;

/**
 * The phone's distances that depend on both sizes (`ratio` is controls size over interface
 * size). The bars and the tracker start where the Menu button ends; the chat lines and the
 * notices start where the D-pad ends and stop short of the skill buttons; the tracker stops
 * short of the target frame; the controls clear the EXP bar along the bottom, which is the
 * interface's. A player's own change still wins.
 */
function phoneAdjusted(
  layout: Layout,
  id: string,
  overrides: Overrides,
  ratio: number,
  area: Area & { zoom: number },
  bar: { margin: number; scale: number },
  controls: Controls,
  screen: Area,
  base: { w: number; h: number },
  content = STATS_ROW,
): Overrides {
  if (layout.profile !== 'phone' || overrides[id]) return overrides;
  const el = layout.elements.find((e) => e.id === id);
  if (!el) return overrides;
  // The interface's own shrink on a small screen (`place()` applies it to distances and sizes).
  const fi = fitOf(
    layout,
    screen.w - screen.safe.left - screen.safe.right,
    screen.h - screen.safe.top - screen.safe.bottom,
    base,
  );
  if (BESIDE_MENU.has(id)) {
    // Right of the Menu button as drawn: in interface pixels from the screen's left edge.
    // The level starts 17 pixels (TWOM's 4.5% of the height) right of it; the tracker 8.
    const gap = id === 'stats' ? 17 : 8;
    const left = controls.left / bar.scale + (PHONE.menu * controls.px) / bar.scale + gap;
    const dx = (left - screen.safe.left) / fi;
    if (id === 'stats' && typeof el.w === 'number') {
      // The row keeps its own size (a share of the height); it only stops short of the gold.
      const free = screen.w - screen.safe.right - 120 * fi - 8 - (screen.safe.left + dx * fi);
      return { ...overrides, [id]: { dx, ...statsRow(free, fi, el.w, content) } };
    }
    // The tracker stops short of the widest thing in the top middle (the boss bar).
    const target = layout.elements.find((e) => e.id === 'boss');
    if (id !== 'quest-tracker' || !target || typeof el.w !== 'number') {
      return { ...overrides, [id]: { dx } };
    }
    // The tracker stops short of the target frame, in the middle of the top.
    const room = (screen.w - screen.safe.left - screen.safe.right) / 2;
    const targetLeft = screen.safe.left + room - ((target.w as number) * fi) / 2;
    const free = (targetLeft - 4 - (screen.safe.left + dx * fi)) / fi;
    return { ...overrides, [id]: { dx, w: Math.max(60, Math.min(el.w, free)) } };
  }
  if (id === 'fps') {
    // The frame-rate overlay: under the tracker, right of the Menu button as drawn, and shrunk
    // to the room above the D-pad and the notices, which are drawn at their own sizes.
    const u = bar.scale;
    const left = controls.left / u + (PHONE.menu * controls.px) / u + 8;
    const dx = (left - screen.safe.left) / fi;
    const top = screen.safe.top + el.dy * fi;
    const floor = (bar.margin + EXP_BAR * u + 2) / u;
    const dpadTop = screen.h - floor - (PHONE.dpad * controls.px) / u;
    // The notices bar (`world`) stands on the chat lines, from the bottom edge.
    const world = layout.elements.find((e) => e.id === 'world');
    const worldTop = world ? screen.h - screen.safe.bottom - (world.dy + world.h) * fi : screen.h;
    const room = Math.min(dpadTop, worldTop) - 6 - top;
    const scale = Math.max(0.3, Math.min(1, room / (el.h * fi)));
    return { ...overrides, [id]: { dx, scale } };
  }
  if (id === 'clear' && typeof el.w === 'number') {
    // The Clear button beside the target frame stops short of the skill arc's top button.
    const u = bar.scale;
    const area = screen.w - screen.safe.left - screen.safe.right;
    const left = screen.safe.left + (area - el.w * fi) / 2 + el.dx * fi;
    const far = controls.right / u - 4 - (ARC_REACH * controls.px) / u;
    const w = Math.max(32, Math.min(el.w, (far - left) / fi));
    return { ...overrides, [id]: { w, dx: el.dx - (el.w - w) / 2 } };
  }
  if (id === 'exp' || id === 'chat' || id === 'world') {
    // In interface pixels from the screen's left edge: right of the D-pad, short of the arc.
    const u = bar.scale;
    const left = controls.left / u + (PHONE.dpad * controls.px) / u + 8;
    const far = controls.right / u - 8 - (CLUSTER * controls.px) / u;
    if (id === 'exp') {
      // The EXP bar runs from the chat lines' left edge to just left of the arc's lowest circle.
      const end = controls.right / u - (ARC_LEFT * controls.px + 6) / u;
      return {
        ...overrides,
        [id]: { dx: (left - screen.safe.left) / fi, w: Math.max(60, (end - left) / fi) },
      };
    }
    return {
      ...overrides,
      [id]: {
        dx: (left - screen.safe.left) / fi,
        w: Math.max(60, Math.min(CHAT_WIDTH, (far - left) / fi)),
      },
    };
  }
  if (isControl(id) && el.anchor.startsWith('b')) {
    // The EXP bar is the interface's: it stands 12 interface pixels high on the interface's own
    // margin. The controls clear it by that many screen pixels, over their own margin.
    // `place()` shrinks distances by the layout's fit, which the bar's height does not follow.
    const fit = Math.min(
      fitOf(
        layout,
        area.w - area.safe.left - area.safe.right,
        area.h - area.safe.top - area.safe.bottom,
        base,
      ),
      controls.cap,
    );
    const over = (bar.margin + EXP_BAR * bar.scale + 2 - area.safe.bottom * area.zoom) / area.zoom;
    return { ...overrides, [id]: { dy: el.dy - PHONE.floor + over / fit } };
  }
  return overrides;
}

/** The parts that stand on the EXP bar's low margin: the bar, the chat lines and the notices. */
const LOW = new Set(['exp', 'chat', 'world']);

/** The EXP bar's height along the bottom edge, in interface pixels (the layout's own). */
const EXP_BAR = 7;

/** One element's place, or null for an id the layout lacks. Draws again as the screen changes. */
export function useSlot(id: string): Placed | null {
  const layout = useLayout();
  const screen = useScreen();
  const overrides = useUi((s) => s.layoutOverrides);
  const uiSize = useUi((s) => s.uiSize);
  const controlsSize = useUi((s) => s.controlsSize);
  // Only the stats row follows its own measured content (others keep their sizes).
  const content = useStatsContent((s) => (id === 'stats' ? s.w : STATS_ROW));
  const { w, h, safe } = isControl(id) ? screen.controls : screen;
  return useMemo(() => {
    const c = screen.controls;
    const zoom = controlsSize / 100;
    // The screen's own safe area at 100% size: what the layout grows by.
    const base = { w: c.w * zoom - 24, h: c.h * zoom - 24 };
    const cFit = fitOf(
      layout,
      c.w - c.safe.left - c.safe.right,
      c.h - c.safe.top - c.safe.bottom,
      base,
    );
    // The controls' height leaves room above them for the Chat button at its size at Interface
    // 100% (whatever the Interface size is): the page switch's top is 286 layout pixels up.
    const u = uiSize / 100;
    const fi100 = fitOf(layout, base.w, base.h, base);
    const room = c.h * zoom - c.safe.bottom * zoom;
    const capPx = Math.max(0.2, (room - (14 + (26 + PHONE.chat) * fi100) - 4) / 286);
    const cap = capPx / zoom;
    const controls: Controls = {
      px: Math.min(cFit, cap) * zoom,
      left: c.safe.left * zoom,
      right: (c.w - c.safe.right) * zoom,
      cap,
    };
    // The Chat button (the interface's) never grows into the controls above them.
    const top = room - 286 * controls.px;
    // The EXP bar stands 2 screen pixels from the bottom edge (a device's own inset if more).
    const expMargin = Math.max(2 / u, screen.safe.bottom > 12 ? screen.safe.bottom : 0);
    const fiNow = fitOf(
      layout,
      screen.w - screen.safe.left - screen.safe.right,
      screen.h - screen.safe.top - screen.safe.bottom,
      base,
    );
    // It stands 2 pixels under the gold, and as big as the room above the controls allows.
    const chatCap = Math.max(
      0.2,
      (top - 4 - screen.safe.top * u - (26 * fiNow + 2) * u) / (PHONE.chat * u),
    );
    const chatFit = Math.min(fiNow, chatCap);
    const own = phoneAdjusted(
      layout,
      id,
      overrides,
      controlsSize / uiSize,
      { w, h, safe, zoom },
      { margin: expMargin * u, scale: u },
      controls,
      {
        w: screen.w,
        h: screen.h,
        // (The EXP bar is placed on its own, lower bottom margin: the same one for its fit.)
        safe: LOW.has(id) ? { ...screen.safe, bottom: expMargin } : screen.safe,
      },
      base,
      content,
    );
    const fitCap = isControl(id) ? cap : id === 'chat-button' ? chatCap : undefined;
    const placed =
      id === 'chat-button' && layout.profile === 'phone' && !overrides[id]
        ? { ...own, [id]: { dy: (26 * fiNow + 2) / chatFit } }
        : own;
    const where = LOW.has(id) && layout.profile === 'phone' ? { ...safe, bottom: expMargin } : safe;
    return place(layout, id, { w, h, base, fitCap }, where, placed);
  }, [layout, id, w, h, safe, screen, overrides, controlsSize, uiSize, content]);
}

/** CSS for an anchor: the same distances from the safe edges, with no measuring. */
function anchored(el: LayoutElement): CSSProperties {
  const a: Anchor = el.anchor;
  const left = a === 'tl' || a === 'l' || a === 'bl';
  const right = a === 'tr' || a === 'r' || a === 'br';
  const top = a === 'tl' || a === 't' || a === 'tr';
  const bottom = a === 'bl' || a === 'b' || a === 'br';
  const style: CSSProperties = { position: 'absolute' };
  const moves: string[] = [];
  if (left) style.left = `calc(${safeCss.left} + ${el.dx}px)`;
  else if (right) style.right = `calc(${safeCss.right} + ${el.dx}px)`;
  else {
    style.left = `calc(50% + ${el.dx}px)`;
    moves.push('translateX(-50%)');
  }
  if (top) style.top = `calc(${safeCss.top} + ${el.dy}px)`;
  else if (bottom) style.bottom = `calc(${safeCss.bottom} + ${el.dy}px)`;
  else {
    style.top = `calc(50% + ${el.dy}px)`;
    moves.push('translateY(-50%)');
  }
  if (el.scale !== 1) {
    moves.push(`scale(${el.scale})`);
    style.transformOrigin = `${left ? 'left' : right ? 'right' : 'center'} ${top ? 'top' : bottom ? 'bottom' : 'center'}`;
  }
  if (moves.length > 0) style.transform = moves.join(' ');
  return style;
}

/** The style of a placed box: its corner, its own size, drawn at the placed scale. */
export function placedStyle(p: Placed, extra: CSSProperties = {}): CSSProperties {
  return {
    position: 'absolute',
    left: p.x,
    top: p.y,
    width: p.w / p.scale,
    height: p.h / p.scale,
    boxSizing: 'border-box',
    transform: p.scale === 1 ? undefined : `scale(${p.scale})`,
    transformOrigin: '0 0',
    opacity: p.opacity,
    ...extra,
  };
}

/**
 * What a HUD element spreads on its root: `data-slot`, and the style that puts it in its
 * place (numbers from `place()` on a phone, where every size is fixed; the computer's
 * elements grow with their text, so they get CSS anchors with the same distances). An
 * element the layout hides, or does not have, gets `display: none` (or null with `bare`).
 */
export function useSlotProps(
  id: string,
  extra: CSSProperties = {},
): { 'data-slot': string; style: CSSProperties } | null {
  const layout = useLayout();
  const p = useSlot(id);
  if (!p) return null;
  const hidden: CSSProperties = p.visible ? {} : { display: 'none' };
  if (layout.profile === 'phone') {
    // A control draws in the controls' space: zoomed to the controls size, not the interface's.
    const zoom: CSSProperties = isControl(id) ? { zoom: CONTROLS_ZOOM } : {};
    return { 'data-slot': id, style: placedStyle(p, { ...zoom, ...extra, ...hidden }) };
  }
  const el = layout.elements.find((e) => e.id === id)!;
  return {
    'data-slot': id,
    style: {
      ...anchored(el),
      opacity: p.opacity === 1 ? undefined : p.opacity,
      ...extra,
      ...hidden,
    },
  };
}

/**
 * How far a phone's keyboard covers the bottom of the page, in interface pixels: the page
 * (`pageHeight`) is taller than the browser's visual viewport (`viewHeight`, below its
 * `viewTop`) while the keyboard is up. Zero when the browser shrank the page itself, and
 * never negative.
 */
export function keyboardLift(
  pageHeight: number,
  viewHeight: number,
  viewTop: number,
  scale: number,
): number {
  if (!(scale > 0)) return 0;
  return Math.max(0, pageHeight - viewHeight - viewTop) / scale;
}

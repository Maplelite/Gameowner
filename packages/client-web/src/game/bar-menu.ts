import { create } from 'zustand';
import { ARC_SLOTS, phoneLayout as phoneTable, type LayoutElement } from '@mmorpg/shared';
import { clearSlot, putItem, putSkill } from './actions.js';
import { pageSlot, skillPages } from './touch.js';

/**
 * The bar menu (B5.9k, owner, 8 November: "when adding something to hotbar show a menu that
 * displays all 3 of them and all 5 buttons for each"): its state and the pure parts. Putting a
 * skill or an item on the touch skill bar opens it with the thing in hand; a tap on a button
 * puts it there; Take off empties buttons.
 */

/** What is in hand: a skill or an item, from the window it came from. */
export interface Held {
  kind: 'skill' | 'item';
  id: number;
  name: string;
}

/** The window the menu was opened from, which comes back when the player closes it. */
export type BarMenuFrom = 'skills' | 'bag';

interface BarMenu {
  open: boolean;
  from: BarMenuFrom;
  held: Held | undefined;
  /** A tap empties a button instead of filling it. */
  takeOff: boolean;
}

export const useBarMenu = create<BarMenu>(() => ({
  open: false,
  from: 'skills',
  held: undefined,
  takeOff: false,
}));

/** Opens the menu with a thing in hand, or with nothing (to take things off). */
export function openBarMenu(from: BarMenuFrom, held?: Held): void {
  useBarMenu.setState({ open: true, from, held, takeOff: held === undefined });
}

/** Take off on or off; with nothing in hand it stays on. */
export function toggleTakeOff(): void {
  const s = useBarMenu.getState();
  if (!s.held) return;
  useBarMenu.setState({ takeOff: !s.takeOff });
}

/** What a slot holds now, as the bar knows it. */
export interface SlotNow {
  kind: 'empty' | 'skill' | 'item';
}

/**
 * A tap on bar slot `slot`: the thing in hand goes there (the server replaces what it held),
 * or in take-off mode a filled slot empties. A slot the bar does not have does nothing.
 */
export function tapSlot(slot: number, now: SlotNow | undefined, exists: boolean): void {
  if (!exists) return;
  const s = useBarMenu.getState();
  if (s.takeOff) {
    if (now && now.kind !== 'empty') clearSlot(slot);
    return;
  }
  if (!s.held) return;
  if (s.held.kind === 'skill') putSkill(slot, s.held.id);
  else putItem(slot, s.held.id);
}

/**
 * Closes the menu. Closed by the player, it gives the window it came from to open again;
 * closed because another window opened, nothing comes back.
 */
export function closeBarMenu(anotherOpen: boolean): BarMenuFrom | undefined {
  const { from, open } = useBarMenu.getState();
  useBarMenu.setState({ open: false, held: undefined, takeOff: false });
  return open && !anotherOpen ? from : undefined;
}

/** The bars, as many as the arc pages through, and the slot of each button. */
export function barSlots(hotbarSize: number): number[][] {
  return Array.from({ length: skillPages(hotbarSize) }, (_, bar) =>
    Array.from({ length: ARC_SLOTS }, (_, i) => pageSlot(bar, i)),
  );
}

/** A circle (middle and size) or a box (top left and size), in a bar's own pixels at scale 1. */
export interface Circle {
  x: number;
  y: number;
  d: number;
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One bar as it sits on the phone's screen: the Action ring, the five buttons and the label. */
export interface BarShape {
  w: number;
  h: number;
  action: Circle;
  buttons: Circle[];
  label: Box;
}

/** An element's middle from the screen's bottom right (y down), read from the layout table. */
function middle(e: LayoutElement): { x: number; y: number } {
  const w = typeof e.w === 'number' ? e.w : 0;
  return { x: -(e.dx + w / 2), y: -(e.dy + e.h / 2) };
}

/**
 * One bar's shape at scale 1: the places of `action`, `arc-0` to `arc-4` and `page` in the
 * phone layout table, kept as they stand on the screen and cut to the box that holds them.
 */
export function barShape(): BarShape {
  const table = phoneTable().elements;
  const find = (id: string) => table.find((e) => e.id === id)!;
  const size = (e: LayoutElement) => (typeof e.w === 'number' ? e.w : 0);
  const action = find('action');
  const arcs = Array.from({ length: ARC_SLOTS }, (_, i) => find(`arc-${i}`));
  const page = find('page');
  const at = (e: LayoutElement) => middle(e);
  const circles = [action, ...arcs].map((e) => ({ ...at(e), d: e.h }));
  const label = { ...at(page), w: size(page), h: page.h };
  const left = Math.min(...circles.map((c) => c.x - c.d / 2), label.x - label.w / 2);
  const top = Math.min(...circles.map((c) => c.y - c.d / 2), label.y - label.h / 2);
  const right = Math.max(...circles.map((c) => c.x + c.d / 2), label.x + label.w / 2);
  const bottom = Math.max(...circles.map((c) => c.y + c.d / 2), label.y + label.h / 2);
  const move = (c: { x: number; y: number }) => ({ x: c.x - left, y: c.y - top });
  return {
    w: right - left,
    h: bottom - top,
    action: { ...move(circles[0]!), d: circles[0]!.d },
    buttons: circles.slice(1).map((c) => ({ ...move(c), d: c.d })),
    label: {
      ...move({ x: label.x - label.w / 2, y: label.y - label.h / 2 }),
      w: label.w,
      h: label.h,
    },
  };
}

/** The end column beside the bars (Take off and one line of help), in interface pixels. */
export const END_COLUMN = 104;
/** The gap between the bars and before the end column, in interface pixels. */
export const BAR_GAP = 8;
/**
 * The room round each bar's buttons inside its panel, in interface pixels: 6 of padding and the
 * panel's 1-pixel border, so no button touches the panel's edge.
 */
export const BAR_EDGE = 7;
/** The largest a round button gets, in screen pixels. */
export const MAX_BUTTON = 80;

/**
 * How big the bars draw in the room the menu has (interface pixels, `uiScale` the Interface
 * size over 100): as large as the room allows, a round button never over MAX_BUTTON screen
 * pixels. Everything sits in one row, so the bars get the room's whole height.
 */
export function barScale(
  room: { w: number; h: number },
  bars: number,
  uiScale: number,
): { scale: number; w: number; h: number } {
  const shape = barShape();
  const edges = 2 * BAR_EDGE;
  const across = room.w - END_COLUMN - BAR_GAP * bars - edges * bars;
  const button = Math.max(...shape.buttons.map((b) => b.d));
  const scale = Math.max(
    0.1,
    Math.min(
      across / (bars * shape.w),
      (room.h - edges) / shape.h,
      MAX_BUTTON / (button * uiScale),
    ),
  );
  return {
    scale,
    w: bars * (shape.w * scale + edges) + BAR_GAP * bars + END_COLUMN,
    h: shape.h * scale + edges,
  };
}

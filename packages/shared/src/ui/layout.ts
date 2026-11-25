/**
 * The HUD's layout table (B5.9d; owner, 8 November: one table, so the layout editor B4.11
 * can edit what the game draws). A layout holds one entry per HUD element; `place()` turns
 * an entry, the screen and its safe area into a box on the screen and keeps that box inside
 * the safe area, so a bad layout can never leave the screen. The game and the editor's
 * preview both call it, so they cannot drift apart.
 *
 * All numbers are interface pixels (the overlay's own pixels, before the player's interface
 * size zooms them), and the screen is the overlay's size in the same pixels.
 */

/** Which corner, edge middle or the centre of the safe area an element is measured from. */
export type Anchor = 'tl' | 't' | 'tr' | 'l' | 'c' | 'r' | 'bl' | 'b' | 'br';

export const ANCHORS: readonly Anchor[] = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'];

export type Profile = 'pc' | 'phone';

/** One HUD element's place. */
export interface LayoutElement {
  /** Stable name: the page's `data-slot` and the key of an override. */
  id: string;
  anchor: Anchor;
  /**
   * Interface pixels from the anchor, towards the inside of the safe area: from `l` / `tl` /
   * `bl` the box moves right, from `r` / `tr` / `br` left; from `t` / `tl` / `tr` down, from
   * `b` / `bl` / `br` up. Where the anchor is the middle of an axis (`t`, `b`, `c` for x;
   * `l`, `r`, `c` for y) a positive number moves right or down.
   */
  dx: number;
  dy: number;
  /** The box's size at scale 1 and fit 1; `'fill'` is the safe area's whole width. */
  w: number | 'fill';
  h: number;
  /** 1 is the size above. */
  scale: number;
  /** 0 to 1. */
  opacity: number;
  visible: boolean;
  /** Elements of one group move together (see `Layout.groups`). */
  group?: string;
}

export interface Layout {
  profile: Profile;
  /**
   * The safe area the table was drawn for. A smaller one shrinks every size and distance by
   * the same share (`fit`), so a layout drawn for a roomy phone still fits a small one
   * without two elements meeting. Absent: no shrinking.
   */
  ref?: { w: number; h: number };
  /**
   * The safe area the table's numbers are true to size for (they are drawn for it); a bigger
   * screen grows the layout from it (`MAX_FIT`), a smaller one shrinks it. Absent: `ref`.
   */
  design?: { w: number; h: number };
  elements: LayoutElement[];
  /** A group's own move, on top of its members: screen directions, right and down positive. */
  groups: Record<string, { dx: number; dy: number }>;
}

/** What a player (or the editor's preview) may change of one element, or of a group's move. */
export type Override = Partial<
  Pick<LayoutElement, 'anchor' | 'dx' | 'dy' | 'w' | 'scale' | 'opacity' | 'visible'>
>;
/** By element id; a group's name moves the group (`dx` and `dy`, screen directions). */
export type Overrides = Readonly<Record<string, Override>>;

export interface Screen {
  w: number;
  h: number;
  /** The screen's safe area at 100% size, in screen pixels (what the layout grows by). */
  base?: { w: number; h: number };
  /** The most the layout may be scaled by here (a part of the screen it must stay clear of). */
  fitCap?: number;
}

/** The safe area's insets in interface pixels (a notch, rounded corners, the home bar). */
export interface Safe {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Where `place()` puts an element, in interface pixels from the screen's top left. */
export interface Placed {
  id: string;
  x: number;
  y: number;
  /** The box as drawn: size times scale times fit. */
  w: number;
  h: number;
  /** Scale times fit: what the element's own size is drawn at. */
  scale: number;
  opacity: number;
  visible: boolean;
}

/** The most a layout grows on a safe area bigger than the one it was drawn for. */
export const MAX_FIT = 1.5;

/**
 * How much a layout scales on a safe area other than the one it was drawn for: smaller
 * shrinks it, bigger grows it (up to `MAX_FIT`), so its parts keep their share of the height.
 */
export function fitOf(
  layout: Layout,
  safeW: number,
  safeH: number,
  base?: { w: number; h: number },
): number {
  if (!layout.ref) return 1;
  // Growth follows the screen itself (`base`: its safe area at 100%), so a size setting that
  // zooms the drawn area never makes the layout grow; only shrinking follows the area.
  const design = layout.design ?? layout.ref;
  const grow = Math.min(MAX_FIT, (base?.w ?? safeW) / design.w, (base?.h ?? safeH) / design.h);
  const f = Math.min(grow, safeW / layout.ref.w, safeH / layout.ref.h);
  return f > 0 ? f : 1;
}

interface Resolved {
  el: LayoutElement;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
}

function num(v: number | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** The element with an override on it (an unknown anchor or a bad number is ignored). */
function withOverride(el: LayoutElement, o: Override | undefined): LayoutElement {
  if (!o) return el;
  return {
    ...el,
    anchor: o.anchor && ANCHORS.includes(o.anchor) ? o.anchor : el.anchor,
    dx: num(o.dx, el.dx),
    dy: num(o.dy, el.dy),
    // A width the element is narrowed to (a number of interface pixels) so it keeps clear of a neighbour.
    w: typeof o.w === 'number' && Number.isFinite(o.w) && o.w > 0 ? o.w : el.w,
    scale: Math.max(0.1, num(o.scale, el.scale)),
    opacity: Math.min(1, Math.max(0, num(o.opacity, el.opacity))),
    visible: typeof o.visible === 'boolean' ? o.visible : el.visible,
  };
}

/** The box before any clamping or group move. */
function resolve(
  layout: Layout,
  el: LayoutElement,
  screen: Screen,
  safe: Safe,
  fit: number,
): Resolved {
  const area = { w: screen.w - safe.left - safe.right, h: screen.h - safe.top - safe.bottom };
  const scale = el.scale * fit;
  const w = (el.w === 'fill' ? area.w / scale : el.w) * scale;
  const h = el.h * scale;
  const dx = el.dx * fit;
  const dy = el.dy * fit;
  const horizontal =
    el.anchor === 'tl' || el.anchor === 'l' || el.anchor === 'bl'
      ? 'l'
      : el.anchor === 'tr' || el.anchor === 'r' || el.anchor === 'br'
        ? 'r'
        : 'm';
  const vertical =
    el.anchor === 'tl' || el.anchor === 't' || el.anchor === 'tr'
      ? 't'
      : el.anchor === 'bl' || el.anchor === 'b' || el.anchor === 'br'
        ? 'b'
        : 'm';
  const x =
    horizontal === 'l'
      ? safe.left + dx
      : horizontal === 'r'
        ? screen.w - safe.right - w - dx
        : safe.left + (area.w - w) / 2 + dx;
  const y =
    vertical === 't'
      ? safe.top + dy
      : vertical === 'b'
        ? screen.h - safe.bottom - h - dy
        : safe.top + (area.h - h) / 2 + dy;
  void layout;
  return { el, x, y, w, h, scale };
}

function clampAxis(pos: number, size: number, lo: number, hi: number): number {
  // A box bigger than the room sticks to the low edge (top or left).
  if (size >= hi - lo) return lo;
  return Math.min(Math.max(pos, lo), hi - size);
}

/**
 * Where an element is on the screen, kept inside the safe area. `overrides` are a player's
 * own changes (by element id, or a group's name to move the group). Null for an id the
 * layout does not have.
 */
export function place(
  layout: Layout,
  id: string,
  screen: Screen,
  safe: Safe,
  overrides: Overrides = {},
): Placed | null {
  const base = layout.elements.find((e) => e.id === id);
  if (!base) return null;
  const area = { w: screen.w - safe.left - safe.right, h: screen.h - safe.top - safe.bottom };
  const fit = Math.min(fitOf(layout, area.w, area.h, screen.base), screen.fitCap ?? Infinity);
  const own = resolve(layout, withOverride(base, overrides[id]), screen, safe, fit);
  let { x, y } = own;
  const group = base.group;
  if (group) {
    // The group's move, kept so that every member stays on the screen together.
    const move = layout.groups[group] ?? { dx: 0, dy: 0 };
    const extra = overrides[group];
    let gx = (move.dx + num(extra?.dx, 0)) * fit;
    let gy = (move.dy + num(extra?.dy, 0)) * fit;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const m of layout.elements) {
      if (m.group !== group) continue;
      const r =
        m.id === id ? own : resolve(layout, withOverride(m, overrides[m.id]), screen, safe, fit);
      left = Math.min(left, r.x);
      top = Math.min(top, r.y);
      right = Math.max(right, r.x + r.w);
      bottom = Math.max(bottom, r.y + r.h);
    }
    gx = Math.min(Math.max(gx, safe.left - left), screen.w - safe.right - right);
    gy = Math.min(Math.max(gy, safe.top - top), screen.h - safe.bottom - bottom);
    // A group wider than the room has no move that fits: it stays put.
    if (!Number.isFinite(gx) || right - left > area.w) gx = 0;
    if (!Number.isFinite(gy) || bottom - top > area.h) gy = 0;
    x += gx;
    y += gy;
  }
  x = clampAxis(x, own.w, safe.left, screen.w - safe.right);
  y = clampAxis(y, own.h, safe.top, screen.h - safe.bottom);
  const o = withOverride(base, overrides[id]);
  return { id, x, y, w: own.w, h: own.h, scale: own.scale, opacity: o.opacity, visible: o.visible };
}

/** Every element of the layout placed (for the editor's preview and for tests). */
export function placeAll(
  layout: Layout,
  screen: Screen,
  safe: Safe,
  overrides: Overrides = {},
): Placed[] {
  return layout.elements.map((e) => place(layout, e.id, screen, safe, overrides)!);
}

/** Whether two placed boxes share any area (touching edges do not count). */
export function overlaps(
  a: Pick<Placed, 'x' | 'y' | 'w' | 'h'>,
  b: Pick<Placed, 'x' | 'y' | 'w' | 'h'>,
): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function el(
  id: string,
  anchor: Anchor,
  dx: number,
  dy: number,
  w: number | 'fill',
  h: number,
  group?: string,
): LayoutElement {
  return {
    id,
    anchor,
    dx,
    dy,
    w,
    h,
    scale: 1,
    opacity: 1,
    visible: true,
    ...(group && { group }),
  };
}

/** The lines the phone's chat shows at the bottom, and the line's height. */
export const CHAT_LINES = { min: 0, max: 8, default: 5, lineHeight: 14 } as const;

/** The skill arc's size: buttons in the arc (a page of the hotbar). */
export const ARC_SLOTS = 5;

export interface PhoneOptions {
  /** Lines of chat at the bottom, 0 to 8. */
  chatLines?: number;
}

/**
 * The phone layout's measurements, shared by the table and by tests. They are TWOM's, taken
 * from the owner's screenshot (docs/game/reference/twom-phone-hud.jpg) as shares of the game
 * view's height and drawn here for a screen 390 high (an 844x390 phone): Action 18.8% of the
 * height, the D-pad 35%, a skill circle 14.1%, Pick 14.3%, Menu and Chat 13.5%. A taller or
 * shorter screen scales all of them by `fit`.
 */
export const PHONE = {
  /** The size of a skill circle and of Pick. */
  button: 55,
  action: 73,
  menu: 53,
  /** The Shop spot under Menu. */
  side: 53,
  /** The round Chat button at the right edge. */
  chat: 53,
  /** From the safe area's bottom edge to the bottom of the controls (the EXP bar's room). */
  floor: 14,
  dpad: 136,
  /** From the safe area's right edge to the middle of the Action button (its gap is TWOM's). */
  actionInset: 57,
  /** The EXP bar's height along the bottom edge (TWOM's: 1.7% of the height). */
  exp: 7,
  /** From the EXP bar's margin to the bottom of the chat lines (2 px above the bar). */
  chatFloor: 9,
  /** The room the table needs: below it the layout shrinks to fit. */
  ref: { w: 580, h: 280 },
  /** The safe area the table is true to size for: the screen 844x390 less 12 all round. */
  design: { w: 700, h: 366 },
} as const;

/** Where the five skill circles are, from the Action button's middle (x right, y down). */
const ARC: readonly (readonly [number, number])[] = [
  [-112, 8],
  [-111, -53],
  [-86, -106],
  [-38, -154],
  [20, -184],
];

/**
 * The phone layout (owner, 8 November: match TWOM's arrangement and its sizes). Top left the
 * Menu button with the level and the HP and MP bars in a row beside it, the Shop spot under
 * it; top right the gold and the Chat button; bottom left the D-pad; bottom centre-left the
 * chat's last lines over the world's notices, over the thin EXP bar along the bottom edge;
 * bottom right the Action button with the five skill circles in an arc round it, Pick above
 * it, the page switch up and to the left of the arc, and Jump left of the arc's foot, where a
 * right thumb reaches it without leaving the attacks (a side-scroller's jump).
 */
export function phoneLayout(options: PhoneOptions = {}): Layout {
  const lines = Math.min(
    CHAT_LINES.max,
    Math.max(CHAT_LINES.min, Math.round(options.chatLines ?? CHAT_LINES.default)),
  );
  const chatH = lines * CHAT_LINES.lineHeight;
  const { button, action, floor } = PHONE;
  const centreRight = PHONE.actionInset;
  const centreUp = floor + action / 2;
  // An element whose middle is (ox, oy) from the Action button's middle (y down), bottom right.
  const around = (id: string, ox: number, oy: number, w: number, h: number): LayoutElement =>
    el(
      id,
      'br',
      Math.round(centreRight - ox - w / 2),
      Math.round(centreUp - oy - h / 2),
      w,
      h,
      'actions',
    );
  const elements: LayoutElement[] = [
    el('menu', 'tl', 0, 0, PHONE.menu, PHONE.menu, 'top-left'),
    el('stats', 'tl', PHONE.menu + 17, 0, 520, 16, 'top-left'),
    el('shop', 'tl', 0, PHONE.menu + 8, PHONE.side, PHONE.side),
    el('quest-tracker', 'tl', PHONE.menu + 8, 58, 150, 84),
    // The frame-rate overlay (B2.19), when it is on: under the quest tracker, left of the hint,
    // above the D-pad (owner, 15 November: it sat on the Menu button and the bars).
    el('fps', 'tl', PHONE.menu + 8, 146, 136, 50),
    // The top middle, from the top down: the bars, the test server's pill, the boss, the target.
    // The map coordinates sit just under the bars, as TWOM's; the test-play banner below them.
    el('coords', 't', 0, 17, 150, 14),
    el('banner', 't', 0, 36, 260, 22),
    el('boss', 't', 0, 56, 260, 44),
    el('target', 't', 0, 104, 190, 30),
    el('clear', 't', 95 + 4 + 28, 104, 56, 30),
    // The quest toast takes the test server pill's place while it shows; the hint is mid-screen.
    el('toast', 't', 0, 17, 300, 22),
    el('hint', 'c', 0, 24, 300, 44),
    el('gold', 'tr', 0, 0, 120, 26),
    el('chat-button', 'tr', 0, 28, PHONE.chat, PHONE.chat),
    el('dungeon', 'tr', PHONE.chat + 8, 28, 130, 52),
    el('dpad', 'bl', 0, floor, PHONE.dpad, PHONE.dpad),
    // The EXP bar and the chat lines above it start at the same place, right of the D-pad.
    el('exp', 'bl', PHONE.dpad + 8, 0, 250, PHONE.exp),
    { ...el('chat', 'bl', PHONE.dpad + 8, PHONE.chatFloor, 230, chatH), visible: lines > 0 },
    el('world', 'bl', PHONE.dpad + 8, PHONE.chatFloor + chatH + 4, 230, 34),
    el('chat-open', 'b', 0, floor, 380, 190),
    around('action', 0, 0, action, action),
  ];
  ARC.forEach(([x, y], i) => elements.push(around(`arc-${i}`, x, y, button, button)));
  // Pick stands above Action, at the right (TWOM's); the page switch is above the arc's start,
  // and Jump sits left of the arc's foot, out of its way.
  elements.push(
    around('pick', 27, -89, button, button),
    around('page', -49, -206, 70, 44),
    around('jump', -200, -20, button, button),
  );
  return {
    profile: 'phone',
    ref: { ...PHONE.ref },
    design: { ...PHONE.design },
    elements,
    groups: {},
  };
}

/**
 * The computer layout: today's places exactly (they are CSS anchors of the same kind, so
 * the page may draw them without measuring). The bottom bar's height is part of the
 * chat's and the world bar's distance from the bottom edge.
 */
export function pcLayout(): Layout {
  const bar = 64;
  return {
    profile: 'pc',
    elements: [
      el('menu-bar', 'tl', 0, 0, 'fill', 26),
      // The frame-rate overlay, when it is on: under the menu bar (59 px tall as drawn).
      el('fps', 'tl', 0, 68, 300, 170),
      el('chat', 'bl', 0, bar + 8, 420, 220),
      el('world', 'br', 0, bar, 320, 40),
      // Left of the Settings button (top right, not in this table), never under it.
      el('banner', 'tr', 130, 0, 200, 56),
      el('toast', 't', 0, 68, 360, 26),
      el('target', 't', 0, 34, 240, 28),
      el('boss', 't', 0, 0, 360, 44),
      el('hint', 't', 0, 96, 520, 44),
      el('quest-tracker', 'tr', 0, 76, 230, 160),
      el('dungeon', 'tr', 0, 64, 160, 58),
    ],
    groups: {},
  };
}

/** The layout of a profile (`options` are the phone's settings). */
export function layoutOf(profile: Profile, options: PhoneOptions = {}): Layout {
  return profile === 'phone' ? phoneLayout(options) : pcLayout();
}

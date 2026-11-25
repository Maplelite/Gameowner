import { useEffect, useRef, useState } from 'react';
import { lpcSheetFinder } from '@mmorpg/render-core';
import { iconUrl, parseIcon } from '@mmorpg/shared';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type {
  HeldItem,
  InventoryState,
  ItemView,
  StorageBoxName,
} from '@mmorpg/module-inventory/client';
import { isTyping } from '../controls.js';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useInventory, type InventoryWindow } from '../game/inventory.js';
import { ensureStatNames, refreshStats, usePlayerWindows } from '../game/player-windows.js';
import { SLIDE_PX } from '../game/touch.js';
import { HOTBAR_KEYS, useHud } from '../game/hud.js';
import { putItem } from '../game/actions.js';
import { useBagItem } from '../game/use-prompt.js';
import { paintSelf } from '../game/self-portrait.js';
import { keyBindings } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import {
  hideItemCard,
  ItemCard,
  ItemTooltip,
  showItemCard,
  tipOf,
  useItemTip,
  type CardAction,
} from './ItemInfo.js';
import { safe, theme, windowLook } from './theme.js';
import { touchLayout, useTouchLayout } from './touch-layout.js';
import { openBarMenu } from '../game/bar-menu.js';
import { GameWindow } from './GameWindow.js';
import { SkillsButton } from './SkillsWindow.js';
import { StatsButton } from './StatsWindow.js';

// The keys that open the windows (owner, pc-layout-and-keys: any key can hold anything);
// defined here so the settings window lists them, rebindable like every other.
for (const [id, label, key] of [
  ['inventory', 'inventory.ui.bag', 'KeyI'],
  ['equipment', 'inventory.ui.equipment', 'KeyU'],
] as const) {
  if (!keyBindings.has(id)) {
    keyBindings.define({ id, label, group: 'core.settings.group.game', keys: [key] });
  }
}

export const SLOT = 40;
const COLUMNS = 6;
const ART = `${import.meta.env.BASE_URL}assets/`;

export const box: React.CSSProperties = {
  position: 'absolute',
  ...windowLook.frame,
};

export const titleBar: React.CSSProperties = windowLook.titleBar;

export const small: React.CSSProperties = {
  padding: '3px 8px',
  font: `600 12px ${theme.readFont}`,
  color: theme.text,
  background: theme.field,
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

export const on: React.CSSProperties = {
  ...small,
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
};

/**
 * While another window takes bag items (an open trade, B7.6c), what a double click or the
 * card's button does with one instead of wearing or using it.
 */
let bagPut: ((tab: string, slot: number, quantity: number) => void) | null = null;
/** The string key of the card's button for it ("Trade", "Sell"). */
let bagPutLabel = '';
export function setBagPut(fn: typeof bagPut, label = ''): void {
  bagPut = fn;
  bagPutLabel = label;
}

/** Makes `el` a place a finger can let a dragged item go over (a mouse uses drag and drop). */
export function dropTarget(el: Element, fn: (from: Source) => void): () => void {
  dropTargets.set(el, fn);
  return () => dropTargets.delete(el);
}

/** Stops the drag the browser started from a slot (a drop elsewhere took the item). */
export function endDrag(): void {
  dragging = null;
}

/** The drag data a bag item carries for the skill bar (B6.3): the item's id. */
export const BAR_ITEM = 'application/x-mmorpg-item';

/** Where a dragged item came from. */
export type Source =
  | { from: 'bag'; tab: string; slot: number }
  | { from: 'worn'; slot: string }
  | { from: 'storage'; slot: number };

/** The item being dragged, for the drop targets (the browser hides its data until a drop). */
let dragging: Source | null = null;

/** The item being dragged now, for other windows' drop targets (the scroll window, B6.5). */
export const draggedItem = (): Source | null => dragging;
/**
 * Whether the drag was let go over the world (the game's canvas): only that drops the
 * item. Escape, or letting go over any other screen, puts nothing down.
 */
let onWorld = false;

// ---------------------------------------------------------------- icons

/** The LPC part sheets (the artist's art): each part's front-most plain sheet, by part id. */
const lpcSheet = lpcSheetFinder(`${ART}lpc/`);

function useSheet(part: string): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let live = true;
    if (part) void lpcSheet(part).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [part]);
  return url;
}

/**
 * One frame of an LPC sheet (walking, facing down) cut to what is drawn in it: a sword is
 * a thin line in the middle of a 64 px frame, so the frame is cropped to its opaque pixels
 * and that is scaled up, centred, to fill the slot (crisp: no smoothing). Nothing is drawn
 * in code, only a chosen block of the art is composed.
 */
function SheetIcon({ url }: { url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [fit, setFit] = useState<{ w: number; h: number }>();
  useEffect(() => {
    let live = true;
    const img = new Image();
    img.onload = () => {
      const c = canvas.current;
      if (!live || !c) return;
      const probe = document.createElement('canvas');
      probe.width = probe.height = 64;
      const px = probe.getContext('2d', { willReadFrequently: true });
      if (!px) return;
      px.drawImage(img, 0, 640, 64, 64, 0, 0, 64, 64);
      const data = px.getImageData(0, 0, 64, 64).data;
      let [x0, y0, x1, y1] = [64, 64, -1, -1];
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          if ((data[(y * 64 + x) * 4 + 3] ?? 0) < 8) continue;
          [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
        }
      }
      if (x1 < 0) [x0, y0, x1, y1] = [0, 0, 63, 63];
      const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
      c.width = w;
      c.height = h;
      const draw = c.getContext('2d');
      if (!draw) return;
      draw.imageSmoothingEnabled = false;
      draw.drawImage(probe, x0, y0, w, h, 0, 0, w, h);
      setFit({ w, h });
    };
    img.src = url;
    return () => {
      live = false;
    };
  }, [url]);
  const size = SLOT - 6;
  const scale = fit ? size / Math.max(fit.w, fit.h) : 0;
  return (
    <span
      aria-hidden
      data-icon="sheet"
      style={{ display: 'grid', placeItems: 'center', width: size, height: size }}
    >
      <canvas
        ref={canvas}
        style={{
          width: fit ? fit.w * scale : 0,
          height: fit ? fit.h * scale : 0,
          imageRendering: 'pixelated',
        }}
      />
    </span>
  );
}

/**
 * An item's icon: its own icon from the asset library when it has one, else one frame of
 * the LPC sheet its look wears (walking, facing down), else its name. Nothing is drawn in
 * code; the frame only takes the grade's colour.
 */
export function Icon({ def }: { def: Pick<ItemView, 'icon' | 'part' | 'name'> }) {
  const icon = parseIcon(def.icon);
  const sheet = useSheet(icon ? '' : def.part);
  if (icon?.cell) {
    // One cell of a sheet (the item creator's pick), scaled up to the slot.
    const size = SLOT - 6;
    const { x, y, size: cell } = icon.cell;
    return (
      <span aria-hidden style={{ display: 'block', width: size, height: size, overflow: 'hidden' }}>
        <span
          style={{
            display: 'block',
            width: cell,
            height: cell,
            backgroundImage: `url(${iconUrl(icon, import.meta.env.BASE_URL)})`,
            backgroundPosition: `${-x}px ${-y}px`,
            transform: `scale(${size / cell})`,
            transformOrigin: '0 0',
            imageRendering: 'pixelated',
          }}
        />
      </span>
    );
  }
  if (icon) {
    return (
      <img
        src={iconUrl(icon, import.meta.env.BASE_URL)}
        alt=""
        width={SLOT - 6}
        height={SLOT - 6}
      />
    );
  }
  if (sheet) return <SheetIcon url={sheet} />;
  return <span style={{ fontSize: 10, lineHeight: '11px' }}>{t(def.name).slice(0, 8)}</span>;
}

/** The drop targets a finger can let go over (a finger has no drag and drop events). */
const dropTargets = new Map<Element, (from: Source) => void>();

/** Two clicks or taps on one slot this close are a double: wear, take off or use. */
export const DOUBLE_MS = 350;

/** `DOUBLE_MS`, or what a test sets (a loaded machine takes longer between two taps). */
const doubleMs = (): number =>
  (globalThis as { mmorpgDebug?: { doubleTapMs?: number } }).mmorpgDebug?.doubleTapMs ?? DOUBLE_MS;

/**
 * One slot: its frame in the item's grade colour, the icon and the stack's size. A click or
 * tap shows the item's card (owner, 8 November), a second within `DOUBLE_MS` does what the
 * window's double click does; a mouse hovers its tooltip and drags with the browser's drag
 * and drop, a finger drags once it slides past `SLIDE_PX` (the browser's own long-press
 * drag is off for a finger, it would cancel the touch).
 */
function Slot(props: {
  item: HeldItem | undefined;
  state: InventoryState;
  label?: string;
  source: Source;
  onDropItem(from: Source): void;
  /** The double click or tap. */
  onOpen(): void;
  /** What the card offers for the item. */
  actions?: (item: HeldItem) => CardAction[];
  testId: Record<string, string | number>;
}) {
  const { item, state } = props;
  const def = item ? state.defs.get(item.item) : undefined;
  const color = item ? (state.grades.get(item.grade)?.color ?? '') : '';
  const [over, setOver] = useState(false);
  const [finger, setFinger] = useState(false);
  const [lifted, setLifted] = useState(false);
  const node = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const lastClick = useRef({ at: 0, item: 0 });
  const swallow = useRef(false);
  useEffect(() => {
    const el = node.current;
    if (!el) return;
    dropTargets.set(el, props.onDropItem);
    return () => {
      dropTargets.delete(el);
    };
  });
  return (
    <div
      ref={node}
      {...Object.fromEntries(Object.entries(props.testId).map(([k, v]) => [`data-${k}`, v]))}
      data-item={item?.item ?? ''}
      data-quantity={item?.quantity ?? 0}
      title={item ? undefined : (props.label ?? '')}
      data-tip={item ? tipOf(item, state).plain : undefined}
      onPointerEnter={(e) => {
        if (!item || e.pointerType !== 'mouse') return;
        const rect = e.currentTarget.getBoundingClientRect();
        useItemTip.setState({
          tip: { lines: tipOf(item, state).lines, x: rect.left, y: rect.bottom + 4 },
        });
      }}
      onPointerLeave={() => useItemTip.setState({ tip: null })}
      onPointerDown={(e) => {
        setFinger(e.pointerType === 'touch');
        if (e.pointerType !== 'touch' || !item) return;
        press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId || p.moved) return;
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= SLIDE_PX) return;
        p.moved = true;
        lastClick.current = { at: 0, item: 0 };
        hideItemCard();
        setLifted(true);
      }}
      onPointerUp={(e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        press.current = null;
        setLifted(false);
        if (!p.moved) return;
        // The click that follows a drag is not a tap.
        swallow.current = true;
        setTimeout(() => (swallow.current = false), 80);
        for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
          const drop = dropTargets.get(el);
          if (!drop || el === node.current) continue;
          drop(props.source);
          break;
        }
      }}
      onPointerCancel={() => {
        press.current = null;
        setLifted(false);
      }}
      onClick={() => {
        if (swallow.current) {
          swallow.current = false;
          return;
        }
        if (!item) return;
        const now = performance.now();
        if (lastClick.current.item === item.id && now - lastClick.current.at < doubleMs()) {
          lastClick.current = { at: 0, item: 0 };
          hideItemCard();
          props.onOpen();
          return;
        }
        lastClick.current = { at: now, item: item.id };
        showItemCard(item, state, props.actions?.(item) ?? []);
      }}
      draggable={item !== undefined && !finger}
      onDragStart={(e) => {
        dragging = props.source;
        onWorld = false;
        useItemTip.setState({ tip: null });
        hideItemCard();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'item');
        // A usable item can go on the skill bar (B6.3): it names the item, not the slot.
        if (item && props.source.from === 'bag' && def?.usable) {
          e.dataTransfer.setData(BAR_ITEM, String(item.item));
        }
      }}
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (dragging) props.onDropItem(dragging);
        dragging = null;
      }}
      onDragEnd={() => {
        const from = dragging;
        dragging = null;
        if (!onWorld || from?.from !== 'bag' || !item) return;
        onWorld = false;
        // Let go over the world: on the ground (refused without loot); a stack asks how many.
        if (item.quantity > 1) {
          useInventory.getState().askDrop({ tab: from.tab, slot: from.slot, max: item.quantity });
        } else {
          useInventory.getState().client?.drop(from.tab, from.slot, 1);
        }
      }}
      style={{
        position: 'relative',
        width: SLOT,
        height: SLOT,
        boxSizing: 'border-box',
        display: 'grid',
        placeItems: 'center',
        overflow: 'hidden',
        background: theme.field,
        border: `2px solid ${over ? theme.accent : color || theme.line}`,
        borderRadius: 4,
        cursor: item ? 'grab' : 'default',
        opacity: lifted ? 0.5 : 1,
        touchAction: item ? 'none' : undefined,
      }}
    >
      {def ? (
        <Icon def={def} />
      ) : (
        props.label && (
          <span style={{ fontSize: 9, color: theme.muted, textAlign: 'center' }}>
            {props.label}
          </span>
        )
      )}
      {item && item.quantity > 1 && (
        <span
          style={{
            position: 'absolute',
            right: 2,
            bottom: 0,
            font: `600 11px ${theme.titleFont}`,
            textShadow: '0 0 2px #000, 0 0 2px #000',
          }}
        >
          {item.quantity}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- windows

/** One of the bag's windows in the shared frame; `place` is where it opens at first. */
function Window(props: {
  id: string;
  which: InventoryWindow | 'storage';
  title: string;
  place: React.CSSProperties;
  width?: number;
  onClose(): void;
  children: React.ReactNode;
}) {
  return (
    <GameWindow
      id={props.id}
      name={props.id}
      title={props.title}
      width={props.width}
      home={props.place}
      onClose={props.onClose}
    >
      <div onDragOver={(e) => dragging && e.preventDefault()} onDrop={(e) => e.preventDefault()}>
        {props.children}
      </div>
    </GameWindow>
  );
}

export const TOP = `calc(${safe.top} + 40px)`;

function BagWindow({ state }: { state: InventoryState }) {
  const client = useInventory((s) => s.client)!;
  const [tab, setTab] = useState(state.tabs[0]?.key ?? '');
  const current = state.tabs.find((x) => x.key === tab) ?? state.tabs[0];
  const wearable = (item: HeldItem) => {
    const kind = state.defs.get(item.item)?.kind;
    return kind === 'equipment' || kind === 'costume';
  };
  // A refusal shows for a few seconds under the slots.
  const [note, setNote] = useState<string>();
  useEffect(() => {
    if (!state.refused) return;
    setNote(t(state.refused.messageKey, state.refused.params));
    const timer = setTimeout(() => setNote(undefined), 3000);
    return () => clearTimeout(timer);
  }, [state.refused]);
  // Items that ran out, and a token that hit its cap (B6.3b), show there too.
  useEffect(() => {
    if (!state.expired) return;
    const names = state.expired.items.map(
      (i) => t(state.defs.get(i.item)?.name ?? '') || `#${i.item}`,
    );
    setNote(t('inventory.ui.expired_notice', { items: names.join(', ') }));
    const timer = setTimeout(() => setNote(undefined), 5000);
    return () => clearTimeout(timer);
  }, [state.expired, state.defs]);
  useEffect(() => {
    const lost = state.tokensLost[0];
    if (!lost) return;
    const name = t(state.tokens.find((x) => x.key === lost.token)?.name ?? '') || lost.token;
    setNote(t('inventory.ui.token_capped', { name, amount: formatNumber(lost.amount) }));
    const timer = setTimeout(() => setNote(undefined), 4000);
    return () => clearTimeout(timer);
  }, [state.tokensLost, state.tokens]);
  /** What the card offers for a bag item: wear or use, keep at hand, store, split, drop. */
  const bagActions = (held: HeldItem, key: string, slot: number): CardAction[] => {
    const view = state.defs.get(held.item);
    const out: CardAction[] = [];
    const put = bagPut;
    if (put) {
      out.push({ id: 'put', label: t(bagPutLabel), run: () => put(key, slot, held.quantity) });
    }
    if (wearable(held)) {
      out.push({ id: 'equip', label: t('inventory.ui.equip'), run: () => client.equip(key, slot) });
    } else if (view?.usable) {
      out.push({
        id: 'use',
        label: t('inventory.ui.use'),
        run: () => useBagItem(client, key, slot),
      });
    }
    if (view?.usable) {
      out.push({
        id: 'bar',
        label: t('inventory.ui.put_on_bar'),
        run: () => {
          // A touch screen chooses the button in the bar menu (B5.9k).
          if (touchLayout()) {
            useInventory.getState().toggle('bag', false);
            openBarMenu('bag', { kind: 'item', id: held.item, name: t(view.name) });
            return;
          }
          const used = new Set(
            useHud
              .getState()
              .slots.filter((x) => x.kind !== 'empty')
              .map((x) => x.slot),
          );
          const free = HOTBAR_KEYS.findIndex((_, i) => !used.has(i));
          putItem(free < 0 ? HOTBAR_KEYS.length - 1 : free, held.item);
        },
      });
    }
    if (state.storage.open) {
      out.push({
        id: 'store',
        label: t('inventory.ui.store'),
        run: () => client.deposit(key, slot, held.quantity, useStorageBox.getState().box),
      });
    }
    if (held.quantity > 1) {
      out.push({
        id: 'split',
        label: t('inventory.ui.split'),
        run: () => client.split(key, slot, Math.floor(held.quantity / 2)),
      });
    }
    if (!held.bound) {
      out.push({
        id: 'drop',
        label: t('inventory.ui.drop'),
        run: () =>
          held.quantity > 1
            ? useInventory.getState().askDrop({ tab: key, slot, max: held.quantity })
            : client.drop(key, slot, 1),
      });
    }
    return out;
  };
  if (!current) return null;
  const slots = Array.from({ length: current.slots }, (_, slot) => slot);
  return (
    <Window
      id="inventory-bag"
      which="bag"
      title={`${t('inventory.ui.bag')} (${keyLabel(keyBindings.keys('inventory')[0])})`}
      place={{ top: TOP, right: safe.right }}
      onClose={() => useInventory.getState().toggle('bag', false)}
    >
      <div role="tablist" style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        {state.tabs.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            data-tab={x.key}
            aria-selected={x.key === current.key}
            style={x.key === current.key ? on : small}
            onClick={() => setTab(x.key)}
          >
            {t(x.name) || x.key}
          </button>
        ))}
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${COLUMNS}, ${SLOT}px)`,
          gap: 3,
          maxHeight: SLOT * 6 + 15,
          overflowY: 'auto',
        }}
      >
        {slots.map((slot) => {
          const item = client.at(current.key, slot);
          return (
            <Slot
              key={slot}
              item={item}
              state={state}
              source={{ from: 'bag', tab: current.key, slot }}
              testId={{ bag: current.key, slot }}
              onDropItem={(from) => {
                if (from.from === 'bag' && from.tab === current.key) {
                  client.move(current.key, from.slot, slot);
                } else if (from.from === 'worn') {
                  const tabOfWorn = state.defs.get(client.worn(from.slot)?.item ?? 0)?.tab;
                  client.unequip(from.slot, tabOfWorn === current.key ? slot : undefined);
                } else if (from.from === 'storage') {
                  const box = useStorageBox.getState().box;
                  const stored = state[box].items.find((i) => i.slot === from.slot);
                  if (stored) client.withdraw(from.slot, stored.quantity, box);
                }
              }}
              actions={(held) => bagActions(held, current.key, slot)}
              onOpen={() => {
                if (!item) return;
                if (bagPut) bagPut(current.key, slot, item.quantity);
                else if (wearable(item)) client.equip(current.key, slot);
                else if (state.storage.open) {
                  client.deposit(current.key, slot, item.quantity, useStorageBox.getState().box);
                }
                // A potion, a scroll, a book (B6.3): one is used, the server says the rest.
                else if (state.defs.get(item.item)?.usable) useBagItem(client, current.key, slot);
              }}
            />
          );
        })}
      </div>
      <DropAsk />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Gold />
        {/* Not a tab: a button of its own, apart from the tabs, with a tooltip. */}
        <button
          type="button"
          id="bag-sort"
          style={{ ...small, minWidth: 32, fontSize: 16, lineHeight: '16px' }}
          aria-label={t('inventory.ui.sort')}
          title={t('inventory.ui.sort_tip')}
          onClick={() => client.sort(current.key)}
        >
          {'\u21C5'}
        </button>
      </div>
      <Tokens state={state} />
      <div
        style={{ marginTop: 6, maxWidth: COLUMNS * (SLOT + 3), fontSize: 11, color: theme.muted }}
      >
        {note ? (
          <span role="alert" style={{ color: theme.notice }}>
            {note}
          </span>
        ) : (
          t('inventory.ui.hint')
        )}
      </div>
    </Window>
  );
}

/**
 * The character's tokens (B6.3b): each with its icon, the amount and the most it can hold.
 * The tooltip says what it is and where it comes from.
 */
function Tokens({ state }: { state: InventoryState }) {
  useStrings();
  if (state.tokens.length === 0) return null;
  return (
    <div
      id="bag-tokens"
      style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: '2px 12px', fontSize: 12 }}
    >
      {state.tokens.map((x) => (
        <span
          key={x.key}
          data-token={x.key}
          data-amount={x.amount}
          data-cap={x.cap}
          title={[t(x.description), x.source ? t(x.source) : ''].filter(Boolean).join('\n')}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
        >
          <span style={{ width: 16, height: 16, display: 'inline-block' }}>
            <Icon def={{ icon: x.icon, part: '', name: x.name }} />
          </span>
          {t(x.name) || x.key}{' '}
          {t(x.cap > 0 ? 'inventory.ui.token_amount' : 'inventory.ui.token_nocap', {
            amount: formatNumber(x.amount),
            cap: formatNumber(x.cap),
          })}
        </span>
      ))}
    </div>
  );
}

/** The gold the character carries, read again while the bag is open. */
function Gold() {
  const gold = usePlayerWindows((s) => s.stats.data?.gold);
  useEffect(() => {
    void refreshStats();
    const id = setInterval(() => void refreshStats(), 3000);
    return () => clearInterval(id);
  }, []);
  return (
    <div id="bag-gold" data-gold={gold ?? ''} style={{ marginTop: 6, color: theme.accent }}>
      {gold === undefined ? '' : t('inventory.ui.gold', { gold: formatNumber(gold) })}
    </div>
  );
}

/** How many of a stack let go over the world to drop (MapleStory asks). */
function DropAsk() {
  const asking = useInventory((s) => s.dropping);
  const [amount, setAmount] = useState('');
  useEffect(() => setAmount(asking ? String(asking.max) : ''), [asking]);
  if (!asking) return null;
  const n = Math.min(asking.max, Number.parseInt(amount, 10) || 0);
  const done = () => useInventory.getState().askDrop(undefined);
  return (
    <div
      id="inventory-drop"
      style={{ marginTop: 6, display: 'flex', gap: 4, alignItems: 'center', fontSize: 12 }}
    >
      <span>{t('inventory.ui.drop_how_many')}</span>
      <input
        aria-label={t('inventory.ui.quantity')}
        inputMode="numeric"
        autoFocus
        value={amount}
        onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && n > 0) {
            useInventory.getState().client?.drop(asking.tab, asking.slot, n);
            done();
          } else if (e.key === 'Escape') done();
        }}
        style={{ width: 60, font: `13px ${theme.readFont}` }}
      />
      <button
        type="button"
        style={small}
        disabled={!(n > 0)}
        onClick={() => {
          useInventory.getState().client?.drop(asking.tab, asking.slot, n);
          done();
        }}
      >
        {t('inventory.ui.drop')}
      </button>
      <button type="button" style={small} onClick={done}>
        {t('inventory.ui.cancel')}
      </button>
    </div>
  );
}

/** The character as the world draws it, redrawn as the look changes (the paper doll). */
function Doll() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const paint = () => {
      const c = canvas.current;
      if (c && paintSelf(c)) setDrawn(true);
    };
    paint();
    const id = setInterval(paint, 700);
    return () => clearInterval(id);
  }, []);
  return (
    <canvas
      id="equipment-doll"
      ref={canvas}
      data-drawn={drawn ? '1' : '0'}
      width={64}
      height={64}
      style={{
        width: 128,
        height: 128,
        imageRendering: 'pixelated',
        background: theme.field,
        border: `1px solid ${theme.line}`,
        borderRadius: 4,
      }}
    />
  );
}

function EquipmentWindow({ state }: { state: InventoryState }) {
  const client = useInventory((s) => s.client)!;
  const phone = useTouchLayout();
  // A phone shows one window at a time, all in the same place.
  const phoneClose = () => {
    if (phone) useInventory.getState().toggle('equipment', false);
  };
  const section = (kind: string) => state.slots.filter((s) => s.kind === kind);
  const slot = (s: InventoryState['slots'][number]) => (
    <Slot
      key={s.key}
      item={client.worn(s.key)}
      state={state}
      label={t(s.name) || s.key}
      source={{ from: 'worn', slot: s.key }}
      testId={{ worn: s.key }}
      onDropItem={(from) => {
        if (from.from === 'bag') client.equip(from.tab, from.slot, s.key);
      }}
      actions={() => [
        { id: 'unequip', label: t('inventory.ui.unequip'), run: () => client.unequip(s.key) },
      ]}
      onOpen={() => client.worn(s.key) && client.unequip(s.key)}
    />
  );
  const gear = section('equipment');
  const half = Math.ceil(gear.length / 2);
  const column: React.CSSProperties = { display: 'grid', gap: 3, alignContent: 'center' };
  const costumes = section('costume');
  return (
    <Window
      id="inventory-equipment"
      which="equipment"
      title={`${t('inventory.ui.equipment')} (${keyLabel(keyBindings.keys('equipment')[0])})`}
      place={{ top: TOP, right: `calc(${safe.right} + ${COLUMNS * (SLOT + 3) + 40}px)` }}
      onClose={() => useInventory.getState().toggle('equipment', false)}
    >
      <div style={{ display: 'flex', gap: 8, justifyContent: 'center', alignItems: 'stretch' }}>
        <div style={column}>{gear.slice(0, half).map(slot)}</div>
        <div style={{ display: 'grid', placeItems: 'center' }}>
          <Doll />
        </div>
        <div style={column}>{gear.slice(half).map(slot)}</div>
      </div>
      {costumes.length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(4, ${SLOT}px)`,
            gap: 3,
            marginTop: 8,
            justifyContent: 'center',
          }}
        >
          {costumes.map(slot)}
        </div>
      )}
      {/* The way to the stats and skills windows on a phone (and for a mouse). */}
      <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
        <StatsButton style={small} before={() => phoneClose()} />
        <SkillsButton style={small} before={() => phoneClose()} />
      </div>
    </Window>
  );
}

/** Which box the storage window shows: the character's storage or the account's bank. */
export const useStorageBox = create<{ box: StorageBoxName }>(() => ({ box: 'storage' }));

/**
 * Storage and the bank, while a storage keeper has them open (owner, 18 November): a tab for
 * each, then the slots, the gold and the fee of the one shown. Items and gold dropped or
 * double-clicked go to the box shown.
 */
function StorageWindow({ state }: { state: InventoryState }) {
  const client = useInventory((s) => s.client)!;
  const [amount, setAmount] = useState('');
  const box = useStorageBox((b) => b.box);
  const s = state[box];
  const gold = Number.parseInt(amount, 10);
  return (
    <Window
      id="inventory-storage"
      which="storage"
      title={t('inventory.ui.storage')}
      place={{ top: TOP, left: safe.left }}
      onClose={() => client.closeStorage()}
    >
      <div role="tablist" style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        {(['storage', 'bank'] as const).map((b) => (
          <button
            key={b}
            id={`storage-tab-${b}`}
            type="button"
            role="tab"
            aria-selected={box === b}
            style={{ ...small, ...(box === b ? { borderColor: theme.accent } : {}) }}
            onClick={() => useStorageBox.setState({ box: b })}
          >
            {t(b === 'bank' ? 'inventory.ui.bank' : 'inventory.ui.storage')}
          </button>
        ))}
      </div>
      <div id="storage-note" style={{ fontSize: 11, color: theme.muted, marginBottom: 6 }}>
        {t(box === 'bank' ? 'inventory.ui.bank_note' : 'inventory.ui.storage_note')}
      </div>
      <div
        style={{ display: 'grid', gridTemplateColumns: `repeat(${COLUMNS}, ${SLOT}px)`, gap: 3 }}
      >
        {Array.from({ length: s.slots }, (_, slot) => {
          const item = s.items.find((i) => i.slot === slot);
          return (
            <Slot
              key={slot}
              item={item}
              state={state}
              source={{ from: 'storage', slot }}
              testId={{ storage: slot }}
              onDropItem={(from) => {
                const held = from.from === 'bag' ? client.at(from.tab, from.slot) : undefined;
                if (from.from === 'bag' && held) {
                  client.deposit(from.tab, from.slot, held.quantity, box);
                }
              }}
              actions={(held) => [
                {
                  id: 'withdraw',
                  label: t('inventory.ui.take_out'),
                  run: () => client.withdraw(slot, held.quantity, box),
                },
              ]}
              onOpen={() => item && client.withdraw(slot, item.quantity, box)}
            />
          );
        })}
      </div>
      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>{t('inventory.ui.gold', { gold: formatNumber(s.gold) })}</span>
        <span style={{ fontSize: 11, color: theme.muted }}>
          {t('inventory.ui.fee', { fee: formatNumber(s.fee) })}
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <input
            aria-label={t('inventory.ui.quantity')}
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
            style={{ width: 80, font: `13px ${theme.readFont}` }}
          />
          <button
            type="button"
            style={small}
            disabled={!(gold > 0)}
            onClick={() => client.storageGold(gold, box)}
          >
            {t('inventory.ui.deposit_gold')}
          </button>
          <button
            type="button"
            style={small}
            disabled={!(gold > 0)}
            onClick={() => client.storageGold(-gold, box)}
          >
            {t('inventory.ui.withdraw_gold')}
          </button>
        </div>
      </div>
    </Window>
  );
}

/**
 * The bag, equipment and storage windows (B6.2), PC's classic layout: opened with their
 * keys (I and U at first), dragged by the title and kept open side by side. Double-click
 * or drag to wear and take off; drag between slots to move; drag out of the windows to drop.
 */
export function InventoryWindows() {
  const { client, state, open } = useInventory(
    useShallow((s) => ({ client: s.client, state: s.state, open: s.open })),
  );
  useStrings();
  useKeys();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      const action = keyBindings.action(e.code);
      if (action === 'inventory') useInventory.getState().toggle('bag');
      else if (action === 'equipment') useInventory.getState().toggle('equipment');
    };
    window.addEventListener('keydown', onKey);
    // Only the world (the game's canvas) takes an item dragged out of the bag.
    const world = (e: DragEvent) =>
      dragging?.from === 'bag' && e.target instanceof HTMLCanvasElement;
    const over = (e: DragEvent) => {
      if (world(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!world(e)) return;
      e.preventDefault();
      onWorld = true;
    };
    document.addEventListener('dragover', over);
    document.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('dragover', over);
      document.removeEventListener('drop', drop);
    };
  }, []);
  const ready = !!client && !!state && state.tabs.length > 0;
  // The stats' names for the tooltips come with the first look at the bag.
  useEffect(() => {
    if (ready) ensureStatNames();
  }, [ready]);
  if (!client || !state || state.tabs.length === 0) return null;
  // The windows' own layers stay inside this box, so they never cover the other screens.
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      {open.bag && <BagWindow state={state} />}
      {open.equipment && <EquipmentWindow state={state} />}
      {state.storage.open && <StorageWindow state={state} />}
      <ItemTooltip />
      <ItemCard />
    </div>
  );
}

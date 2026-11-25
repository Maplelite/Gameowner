import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import type { HeldItem, InventoryState, ItemView } from '@mmorpg/module-inventory/client';
import { t, useStrings } from '../game/api.js';
import { useInventory } from '../game/inventory.js';
import { itemTip, type Tone } from '../game/item-tooltip.js';
import { useScrolls } from '../game/scrolls.js';
import { statName } from '../game/player-windows.js';
import { useUi } from '../store.js';
import { safe, theme } from './theme.js';

const TONES: Record<Tone, string> = {
  plain: theme.text,
  name: theme.text,
  muted: theme.muted,
  up: theme.good,
  down: theme.danger,
  same: theme.muted,
};

/** The lines of an item's tooltip and card (B6.12): with the change against the worn piece. */
export function tipOf(item: HeldItem, state: InventoryState) {
  const scrolls = useScrolls.getState().state?.gear.get(item.id);
  return itemTip(
    item,
    state,
    { t, stat: statName },
    scrolls && { level: scrolls.level, bonuses: scrolls.bonuses },
  );
}

/** Both sit in the windows' layer, above every window (the windows count up from 10). */
const ABOVE = 1000;
const layer = () => (typeof document === 'undefined' ? null : document.getElementById('windows'));
const inLayer = (node: React.ReactElement) => {
  const host = layer();
  return host ? createPortal(node, host) : node;
};

// ---------------------------------------------------------------- hover tooltip

/** The tooltip a mouse hovers: where it is and what it says. */
export const useItemTip = create<{
  tip: { lines: { text: string; tone: Tone }[]; x: number; y: number } | null;
}>(() => ({ tip: null }));

/** The hovered item's tooltip, below the slot and over every window. */
export function ItemTooltip() {
  const tip = useItemTip((s) => s.tip);
  if (!tip) return null;
  const scale = useUi.getState().uiSize / 100;
  return inLayer(
    <div
      id="item-tip"
      role="tooltip"
      style={{
        position: 'absolute',
        left: Math.max(0, Math.min(tip.x / scale, innerWidth / scale - 230)),
        top: tip.y / scale,
        width: 220,
        boxSizing: 'border-box',
        padding: '6px 10px',
        font: `13px ${theme.readFont}`,
        color: theme.text,
        background: theme.panel,
        border: `1px solid ${theme.edge}`,
        borderRadius: 4,
        pointerEvents: 'none',
        zIndex: ABOVE,
      }}
    >
      {tip.lines.map((l, i) => (
        <div
          key={i}
          data-tone={l.tone}
          style={{
            color: TONES[l.tone],
            fontWeight: l.tone === 'name' ? 700 : 400,
            marginBottom: l.tone === 'name' ? 2 : 0,
          }}
        >
          {l.text}
        </div>
      ))}
    </div>,
  );
}

// ---------------------------------------------------------------- info card

/** What a card's buttons do (the card closes after one, but Close). */
export interface CardAction {
  id: string;
  label: string;
  run(): void;
}

interface CardState {
  card: { item: HeldItem; state: InventoryState; actions: CardAction[] } | null;
}

export const useItemCard = create<CardState>(() => ({ card: null }));

/**
 * Opens the item info card (owner, 8 November: one click or tap shows what an item is and
 * how it compares with the worn piece, a double click or tap uses it): the tooltip's
 * lines, and a button for what the item allows.
 */
export function showItemCard(item: HeldItem, state: InventoryState, actions: CardAction[]): void {
  useItemTip.setState({ tip: null });
  useItemCard.setState({ card: { item, state, actions } });
}

export function hideItemCard(): void {
  if (useItemCard.getState().card) useItemCard.setState({ card: null });
}

/**
 * The card: a panel at the bottom of the screen inside the safe area, as wide as a phone
 * allows, its lines scrolling and its buttons always in reach. A press anywhere outside it
 * closes it (and still reaches what is under, so a second tap on the slot is a double tap).
 */
export function ItemCard() {
  const card = useItemCard((s) => s.card);
  useStrings();
  const box = useRef<HTMLDivElement>(null);
  // Just opened, it lets presses through for a moment: a second tap on the slot under it
  // is a double tap, not a press on the card.
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!card) return;
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), 400);
    return () => clearTimeout(timer);
  }, [card]);
  useEffect(() => {
    if (!card) return;
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && box.current?.contains(e.target)) return;
      hideItemCard();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && hideItemCard();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key);
    };
  }, [card]);
  if (!card) return null;
  const tip = tipOf(card.item, card.state);
  const grade = card.state.grades.get(card.item.grade)?.color;
  const button: React.CSSProperties = {
    flex: '1 1 0',
    minHeight: 38,
    minWidth: 64,
    padding: '4px 8px',
    font: `600 14px ${theme.readFont}`,
    color: theme.text,
    background: theme.field,
    border: `1px solid ${theme.edge}`,
    borderRadius: 4,
    cursor: 'pointer',
  };
  return inLayer(
    <div
      id="item-card"
      ref={box}
      role="dialog"
      aria-label={tip.lines[0]?.text}
      style={{
        position: 'absolute',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: `calc(${safe.bottom} + 8px)`,
        width: `min(340px, calc(100% - ${safe.left} - ${safe.right} - 16px))`,
        maxHeight: `calc(100% - ${safe.top} - ${safe.bottom} - 16px)`,
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        padding: 8,
        gap: 8,
        font: `14px ${theme.readFont}`,
        color: theme.text,
        background: theme.panel,
        border: `1px solid ${theme.edge}`,
        borderRadius: 6,
        pointerEvents: fresh ? 'none' : 'auto',
        zIndex: ABOVE,
      }}
    >
      <div style={{ minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain' }}>
        {tip.lines.map((l, i) => (
          <div
            key={i}
            data-tone={l.tone}
            style={{
              color: l.tone === 'name' && grade ? grade : TONES[l.tone],
              fontWeight: l.tone === 'name' ? 700 : 400,
              fontSize: l.tone === 'name' ? 16 : 14,
              marginBottom: l.tone === 'name' ? 4 : 0,
            }}
          >
            {l.text}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {card.actions.map((a) => (
          <button
            key={a.id}
            type="button"
            data-action={a.id}
            style={button}
            onClick={() => {
              hideItemCard();
              a.run();
            }}
          >
            {a.label}
          </button>
        ))}
        <button type="button" data-action="close" style={button} onClick={hideItemCard}>
          {t('inventory.ui.close')}
        </button>
      </div>
    </div>,
  );
}

/**
 * The card for an item that is not in a slot (a shop's offer, a mail's attachment): its
 * definition as that window's server sent it, with the bag's own when it has one, so the
 * stats show and the comparison is with what is worn now. No buttons but Close.
 */
export function showItemCardFor(
  view: Pick<
    ItemView,
    | 'id'
    | 'name'
    | 'icon'
    | 'part'
    | 'kind'
    | 'level'
    | 'equipType'
    | 'description'
    | 'stats'
    | 'minimums'
    | 'value'
  >,
  quantity = 1,
  grade = '',
  actions: CardAction[] = [],
): void {
  const bag = useInventory.getState().state;
  if (!bag) return;
  const have = bag.defs.get(view.id);
  const full: ItemView = have ?? {
    ...view,
    tab: '',
    prompt: '',
    maxStack: 1,
    usable: false,
    group: '',
    cooldownMs: 0,
    oneOfAKind: false,
    bindOnPickup: false,
    bindOnEquip: false,
    bindTo: '',
  };
  const state: InventoryState = { ...bag, defs: new Map(bag.defs).set(view.id, full) };
  const item: HeldItem = {
    id: -view.id,
    item: view.id,
    quantity,
    place: 'storage',
    tab: '',
    slot: 0,
    grade,
    bound: false,
    boundAccount: false,
    expiresAt: 0,
    stats: [],
    upgradeSlots: -1,
    upgrades: 0,
  };
  showItemCard(item, state, actions);
}

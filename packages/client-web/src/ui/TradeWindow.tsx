import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { TradeStateView } from '@mmorpg/module-trade/client';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useInventory } from '../game/inventory.js';
import { useGuild } from '../game/guild.js';
import { useParty } from '../game/party.js';
import { useTrade } from '../game/trade.js';
import { mix, safe, theme } from './theme.js';
import { GameWindow } from './GameWindow.js';
import { touchLayout } from './touch-layout.js';
import {
  draggedItem,
  dropTarget,
  endDrag,
  Icon,
  setBagPut,
  SLOT,
  type Source,
} from './InventoryWindows.js';
import { useBelowTopRow } from './window-drag.js';

const small: CSSProperties = {
  padding: '3px 8px',
  font: `600 12px ${theme.readFont}`,
  color: theme.buttonText,
  background: theme.button,
  border: `1px solid ${theme.buttonEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const primary: CSSProperties = {
  ...small,
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
};

const field: CSSProperties = {
  minWidth: 0,
  boxSizing: 'border-box',
  padding: '4px 6px',
  font: `13px ${theme.readFont}`,
  color: theme.text,
  background: mix(theme.panel, 85),
  border: `1px solid ${theme.edge}`,
  borderRadius: 3,
};

/** One place on this player's side, with where it is in the bag. */
interface Put {
  tab: string;
  slot: number;
  quantity: number;
}

/**
 * Face-to-face trade (B7.6): the request prompt (never over a party or guild invite) and, while a
 * trade is open, the window with both sides, the gold, the tax each side's gold pays, and Lock,
 * Trade and Cancel. Any change unlocks both; the server decides everything.
 */
export function TradeWindow() {
  const { client, open, invites } = useTrade(
    useShallow((s) => ({ client: s.client, open: s.state.id !== 0, invites: s.invites })),
  );
  // Both hooks run on every render (a short-circuit here changed the hook order and crashed the HUD).
  const partyWaiting = useParty((s) => s.invites.length);
  const guildWaiting = useGuild((s) => s.invites.length);
  const otherWaiting = partyWaiting > 0 || guildWaiting > 0;
  useStrings();
  const [, tick] = useState(0);
  useEffect(() => {
    if (invites.length === 0) return;
    const id = setInterval(() => {
      client?.live();
      tick((n) => n + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [client, invites.length]);
  if (!client) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      {invites.length > 0 && !open && !otherWaiting && <InvitePrompt />}
      {open && <Window />}
    </div>
  );
}

function InvitePrompt() {
  const top = useBelowTopRow(`calc(${safe.top} + 8px)`);
  const client = useTrade((s) => s.client)!;
  const invite = useTrade((s) => s.invites.at(-1));
  if (!invite) return null;
  return (
    <div
      id="trade-invite"
      role="alertdialog"
      style={{
        position: 'absolute',
        boxSizing: 'border-box',
        font: `13px ${theme.readFont}`,
        color: theme.text,
        background: theme.panel,
        border: `1px solid ${theme.line}`,
        borderRadius: 8,
        userSelect: 'none',
        pointerEvents: 'auto',
        maxWidth: `calc(100% - ${safe.left} - ${safe.right})`,
        left: '50%',
        top,
        transform: 'translateX(-50%)',
        padding: '8px 12px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        flexWrap: 'wrap',
        zIndex: 5,
      }}
    >
      <span id="trade-invite-text">{t('trade.ui.invited', { name: invite.from })}</span>
      <button
        id="trade-accept"
        type="button"
        style={primary}
        onClick={() => client.accept(invite.id)}
      >
        {t('trade.ui.accept')}
      </button>
      <button
        id="trade-decline"
        type="button"
        style={small}
        onClick={() => client.decline(invite.id)}
      >
        {t('trade.ui.decline')}
      </button>
    </div>
  );
}

function Window() {
  const client = useTrade((s) => s.client)!;
  const state = useTrade((s) => s.state);
  const bag = useInventory((s) => s.state);
  // What this player has put in, by bag place (the server only sends the item views back).
  const [puts, setPuts] = useState<Put[]>([]);
  const [gold, setGold] = useState(0);
  const latest = useRef({ puts, gold });
  latest.current = { puts, gold };
  // A new trade starts empty and, on a computer, opens the bag beside it to drag or
  // double-click from (a touch screen's bag would cover the trade: its own bag row serves).
  useEffect(() => {
    setPuts([]);
    setGold(0);
    if (!touchLayout()) useInventory.getState().toggle('bag', true);
  }, [state.id]);
  const send = (nextPuts: Put[], nextGold: number) => {
    setPuts(nextPuts);
    setGold(nextGold);
    client.offer(nextGold, nextPuts);
  };
  const mineLocked = state.mine.locked;
  /** Puts a bag place in, once, while there is room and this side is not locked. */
  const put = (tab: string, slot: number, quantity: number) => {
    const now = latest.current;
    if (useTrade.getState().state.mine.locked) return;
    if (now.puts.some((p) => p.tab === tab && p.slot === slot)) return;
    if (now.puts.length >= useTrade.getState().state.maxItems) return;
    send([...now.puts, { tab, slot, quantity }], now.gold);
  };
  // The bag's double click and its card's button put the item here while the trade is open.
  useEffect(() => {
    setBagPut(put, 'trade.ui.put');
    return () => setBagPut(null);
  });
  const choices = (bag?.items ?? []).filter(
    (i) =>
      i.place === 'bag' &&
      i.quantity > 0 &&
      !puts.some((p) => p.tab === i.tab && p.slot === i.slot),
  );
  const bothLocked = state.mine.locked && state.theirs.locked;
  return (
    <GameWindow
      id="trade-window"
      name="trade-window"
      title={t('trade.ui.title', { name: state.theirs.name })}
      width={GRID * 2 + 50}
      phoneWidth={GRID * 2 + 50}
      home={{ left: 12, top: 160 }}
      onClose={() => client.cancel()}
    >
      <div style={{ display: 'grid', gap: 8 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <Side
            id="trade-mine"
            title={t('trade.ui.you')}
            side={state.mine}
            tax={state.myTax}
            max={state.maxItems}
            onDrop={mineLocked ? undefined : put}
            onRemove={
              mineLocked
                ? undefined
                : (i) =>
                    send(
                      puts.filter((_, n) => n !== i),
                      gold,
                    )
            }
          />
          <Side
            id="trade-theirs"
            title={state.theirs.name}
            side={state.theirs}
            tax={state.theirTax}
            max={state.maxItems}
          />
        </div>
        {!mineLocked && (
          <div style={{ display: 'grid', gap: 6 }}>
            <span style={{ color: theme.muted, fontSize: 12 }}>{t('trade.ui.bag')}</span>
            <div
              id="trade-bag"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 3,
                maxHeight: SLOT * 2 + 6,
                overflowY: 'auto',
                padding: 2,
                border: `1px solid ${theme.edge}`,
                borderRadius: 4,
              }}
            >
              {choices.length === 0 && (
                <span style={{ color: theme.muted, fontSize: 12, padding: 4 }}>
                  {t('trade.ui.empty_bag')}
                </span>
              )}
              {choices.map((i) => {
                const def = bag?.defs.get(i.item);
                return (
                  <button
                    key={`${i.tab}/${i.slot}`}
                    type="button"
                    data-trade-bag={i.item}
                    title={def ? t(def.name) : ''}
                    aria-label={def ? t(def.name) : ''}
                    style={slotLook}
                    onClick={() => put(i.tab, i.slot, i.quantity)}
                  >
                    {def && <Icon def={def} />}
                    <Count n={i.quantity} />
                  </button>
                );
              })}
            </div>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <span>{t('trade.ui.gold')}</span>
              <input
                id="trade-gold"
                type="number"
                min={0}
                inputMode="numeric"
                style={{ ...field, flex: 1 }}
                value={gold}
                onChange={(e) => setGold(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                onBlur={() => send(puts, gold)}
              />
            </label>
          </div>
        )}
        {state.taxRate > 0 && state.mine.gold > 0 && (
          <p id="trade-tax-note" style={{ margin: 0, color: theme.muted, fontSize: 12 }}>
            {t('trade.ui.tax_rate', {
              rate: (state.taxRate / 100).toFixed(2),
              name: state.theirs.name,
              get: formatNumber(state.mine.gold - state.myTax),
            })}
          </p>
        )}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {!mineLocked ? (
            <button id="trade-lock" type="button" style={small} onClick={() => client.lock()}>
              {t('trade.ui.lock')}
            </button>
          ) : (
            <button
              id="trade-confirm"
              type="button"
              style={primary}
              disabled={!bothLocked || state.mine.confirmed}
              onClick={() => client.confirm()}
            >
              {state.mine.confirmed
                ? t('trade.ui.waiting', { name: state.theirs.name })
                : t('trade.ui.confirm')}
            </button>
          )}
          <button id="trade-cancel" type="button" style={small} onClick={() => client.cancel()}>
            {t('trade.ui.cancel')}
          </button>
        </div>
      </div>
    </GameWindow>
  );
}

/** Three slots across: a side's grid, as wide as the bag's slots. */
const GRID = SLOT * 3 + 3 * 2 + 14;

const slotLook: CSSProperties = {
  position: 'relative',
  width: SLOT,
  height: SLOT,
  padding: 0,
  display: 'grid',
  placeItems: 'center',
  boxSizing: 'border-box',
  background: mix(theme.panel, 80),
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  color: theme.text,
  cursor: 'pointer',
};

function Count({ n }: { n: number }) {
  if (n <= 1) return null;
  return (
    <span
      style={{
        position: 'absolute',
        right: 2,
        bottom: 0,
        font: `700 11px ${theme.readFont}`,
        textShadow: '0 0 2px #000, 0 0 2px #000',
      }}
    >
      {formatNumber(n)}
    </span>
  );
}

/** One slot of a side: the item's icon and count, a drop place when it is this side's. */
function TradeSlot(props: {
  item: TradeStateView['mine']['items'][number] | undefined;
  index: number;
  onDrop?(tab: string, slot: number, quantity: number): void;
  onRemove?(index: number): void;
}) {
  const { item, onDrop } = props;
  const node = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const bag = useInventory((s) => s.state);
  const fromBag = (src: Source | null) => {
    if (!onDrop || src?.from !== 'bag') return;
    const held = bag?.items.find(
      (i) => i.place === 'bag' && i.tab === src.tab && i.slot === src.slot,
    );
    if (held) onDrop(src.tab, src.slot, held.quantity);
  };
  useEffect(() => {
    const el = node.current;
    if (!el || !onDrop) return;
    return dropTarget(el, fromBag);
  });
  return (
    <div
      ref={node}
      data-trade-slot={props.index}
      data-trade-item={item?.itemId}
      title={item ? t(item.name) : undefined}
      role={item && props.onRemove ? 'button' : undefined}
      aria-label={item ? t(item.name) : undefined}
      style={{
        ...slotLook,
        cursor: item && props.onRemove ? 'pointer' : 'default',
        borderColor: over ? theme.accent : theme.edge,
      }}
      onClick={() => item && props.onRemove?.(props.index)}
      onDragOver={(e) => {
        if (!onDrop || draggedItem()?.from !== 'bag') return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        fromBag(draggedItem());
        endDrag();
      }}
    >
      {item && <Icon def={{ icon: item.icon, part: item.part, name: item.name }} />}
      {item && <Count n={item.quantity} />}
    </div>
  );
}

function Side(props: {
  id: string;
  title: string;
  side: TradeStateView['mine'];
  tax: number;
  max: number;
  onDrop?(tab: string, slot: number, quantity: number): void;
  onRemove?(index: number): void;
}) {
  const { side } = props;
  return (
    <section
      id={props.id}
      data-locked={side.locked ? 'yes' : 'no'}
      style={{
        display: 'grid',
        alignContent: 'start',
        gap: 4,
        padding: 6,
        border: `2px solid ${side.locked ? theme.accent : theme.edge}`,
        borderRadius: 4,
        background: mix(theme.panel, 92),
      }}
    >
      <b style={{ overflowWrap: 'anywhere', fontSize: 13 }}>
        {props.title}
        {side.locked && (
          <span style={{ marginLeft: 6, color: theme.accent, fontSize: 11 }}>
            {side.confirmed ? t('trade.ui.ready') : t('trade.ui.locked')}
          </span>
        )}
      </b>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(3, ${SLOT}px)`, gap: 3 }}>
        {Array.from({ length: props.max }, (_, n) => (
          <TradeSlot
            key={n}
            index={n}
            item={side.items[n]}
            onDrop={props.onDrop}
            onRemove={props.onRemove}
          />
        ))}
      </div>
      <span data-trade-gold={side.gold} style={{ fontSize: 12 }}>
        {t('trade.ui.gold')}: {formatNumber(side.gold)}
        {props.tax > 0 ? ` (${t('trade.ui.tax', { tax: formatNumber(props.tax) })})` : ''}
      </span>
    </section>
  );
}

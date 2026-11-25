import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ShopEntry, ShopState } from '@mmorpg/module-shops/client';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useInventory } from '../game/inventory.js';
import { useShops, type ShopTab } from '../game/shops.js';
import { Icon, on, SLOT, small, TOP } from './InventoryWindows.js';
import { showItemCardFor } from './ItemInfo.js';
import { GameWindow } from './GameWindow.js';
import { safe, theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

/** A finger needs more room than a pointer (B5.9c): rows and buttons grow on a phone. */
const TAP: React.CSSProperties = { minHeight: 36, padding: '6px 12px' };

const row: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: `${SLOT}px 1fr`,
  gap: 8,
  alignItems: 'center',
  width: '100%',
  boxSizing: 'border-box',
  padding: 4,
  font: `13px ${theme.readFont}`,
  textAlign: 'left',
  color: theme.text,
  background: theme.field,
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
  cursor: 'pointer',
};

/** An item's name: from the shop's own list, else the bag's. */
function nameOf(item: number, shop: ShopState): string {
  const inBag = useInventory.getState().state?.defs.get(item);
  const key = shop.defs.get(item)?.name ?? inBag?.name ?? '';
  return (key && t(key)) || `#${item}`;
}

/** The shop's and the bag's picture of an item, whichever has it. */
function iconOf(item: number, shop: ShopState) {
  return shop.defs.get(item) ?? useInventory.getState().state?.defs.get(item);
}

/** A shop's picture of an item as the card takes it (a held item's has the same fields). */
const fullOf = (d: NonNullable<ReturnType<typeof iconOf>>) =>
  d as Parameters<typeof showItemCardFor>[0];

/** How an entry's price reads: gold, or tokens named by the item that pays. */
function priceText(e: ShopEntry, shop: ShopState): string {
  return e.currency === 0
    ? t('shops.ui.price', { price: formatNumber(e.price) })
    : t('shops.ui.price_tokens', { price: formatNumber(e.price), item: nameOf(e.currency, shop) });
}

/** What the latest answer says, as a line of text. */
function noticeOf(shop: ShopState): { text: string; refused: boolean } | null {
  if (shop.refused && (!shop.done || shop.refused.at >= shop.done.at)) {
    return { text: t(shop.refused.messageKey, shop.refused.params), refused: true };
  }
  const d = shop.done;
  if (!d || d.kind === 'repeated') return null;
  const key =
    d.kind === 'bought'
      ? 'shops.done.bought'
      : d.kind === 'sold'
        ? 'shops.done.sold'
        : 'shops.done.bought_back';
  return {
    text: t(key, {
      quantity: formatNumber(d.quantity),
      item: nameOf(d.item, shop),
      amount: formatNumber(d.amount),
    }),
    refused: false,
  };
}

/** How many to buy or sell: a number box kept between 1 and `max`. */
function Quantity(props: { value: number; max: number; onChange(n: number): void }) {
  return (
    <input
      id="shop-quantity"
      aria-label={t('shops.ui.quantity')}
      inputMode="numeric"
      value={props.value}
      onChange={(e) => {
        const n = Number.parseInt(e.target.value.replace(/\D/g, ''), 10);
        props.onChange(Math.min(props.max, Math.max(1, Number.isFinite(n) ? n : 1)));
      }}
      style={{ width: 64, font: `13px ${theme.readFont}` }}
    />
  );
}

function BuyTab({ shop }: { shop: ShopState }) {
  const client = useShops((s) => s.client)!;
  const tap = useTouchLayout() ? TAP : {};
  const [selected, setSelected] = useState<number | null>(null);
  const [quantity, setQuantity] = useState(1);
  const entry = shop.entries.find((e) => e.id === selected);
  const def = entry && iconOf(entry.item, shop);
  const gone = entry !== undefined && entry.stock !== 'unlimited' && entry.left <= 0;
  const most = entry
    ? Math.max(1, entry.stock === 'unlimited' ? 999 : Math.min(999, entry.left))
    : 1;
  // Gear comes one at a time; everything else asks how many.
  const stackable = entry !== undefined && def?.kind !== 'equipment';
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {shop.entries.map((e) => {
          const d = iconOf(e.item, shop);
          const out = e.stock !== 'unlimited' && e.left <= 0;
          return (
            <button
              key={e.id}
              type="button"
              data-entry={e.id}
              data-item={e.item}
              data-locked={e.ok ? '0' : '1'}
              data-selected={e.id === selected ? '1' : '0'}
              style={{
                ...row,
                ...tap,
                opacity: e.ok && !out ? 1 : 0.55,
                borderColor: e.id === selected ? theme.accent : theme.line,
              }}
              onClick={() => {
                setSelected(e.id);
                setQuantity(1);
                // The card that opens on the tap carries Buy, so a phone need not scroll for it.
                const buy =
                  e.ok && !out
                    ? [{ id: 'buy', label: t('shops.ui.buy'), run: () => client.buy(e.id, 1) }]
                    : [];
                if (d) showItemCardFor({ ...fullOf(d), id: e.item }, e.bundle, e.grade, buy);
              }}
            >
              <span style={{ display: 'grid', placeItems: 'center' }}>{d && <Icon def={d} />}</span>
              <span>
                <strong>{nameOf(e.item, shop)}</strong>
                {e.bundle > 1 && (
                  <span style={{ color: theme.muted }}>
                    {' '}
                    {t('shops.ui.bundle', { count: e.bundle })}
                  </span>
                )}
                <br />
                <span data-price>{priceText(e, shop)}</span>
                {e.stock !== 'unlimited' && (
                  <span style={{ color: theme.muted }}>
                    {' '}
                    ·{' '}
                    {t(e.stock === 'player' ? 'shops.ui.left_player' : 'shops.ui.left', {
                      left: e.left,
                    })}
                  </span>
                )}
                {!e.ok && (
                  <>
                    <br />
                    <span data-locked-text style={{ color: theme.notice }}>
                      {(e.lockedText && t(e.lockedText)) || t('shops.ui.locked')}
                    </span>
                  </>
                )}
              </span>
            </button>
          );
        })}
        {shop.entries.length === 0 && (
          <span style={{ color: theme.muted }}>{t('shops.ui.pick_buy')}</span>
        )}
      </div>
      <div
        style={{ marginTop: 8, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}
      >
        {stackable && <Quantity value={quantity} max={most} onChange={setQuantity} />}
        <button
          id="shop-buy"
          type="button"
          style={{ ...on, ...tap }}
          disabled={!entry || !entry.ok || gone}
          onClick={() => entry && client.buy(entry.id, quantity)}
        >
          {t('shops.ui.buy')}
        </button>
        {entry && (
          <span style={{ color: theme.muted }}>
            {entry.currency === 0
              ? t('shops.ui.total', { total: formatNumber(entry.price * quantity) })
              : t('shops.ui.price_tokens', {
                  price: formatNumber(entry.price * quantity),
                  item: nameOf(entry.currency, shop),
                })}
          </span>
        )}
      </div>
    </>
  );
}

function SellTab({ shop }: { shop: ShopState }) {
  const client = useShops((s) => s.client)!;
  const tap = useTouchLayout() ? TAP : {};
  const inv = useInventory((s) => s.state);
  const [selected, setSelected] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const bag = (inv?.items ?? [])
    .filter((i) => i.place === 'bag' && i.quantity > 0)
    .sort((a, b) => a.tab.localeCompare(b.tab) || a.slot - b.slot);
  // The bag changed (a pickup): ask for its prices once for each set of items.
  const known = bag.map((i) => i.item).join(',');
  const asked = useRef('');
  useEffect(() => {
    const missing = bag.some((i) => !shop.sells.has(i.item));
    if (shop.buys && missing && asked.current !== known) {
      asked.current = known;
      client.refresh();
    }
  }, [known, shop.buys, shop.sells, client, bag]);
  if (!shop.buys) return <span style={{ color: theme.muted }}>{t('shops.ui.no_sales')}</span>;
  const held = bag.find((i) => `${i.tab}/${i.slot}` === selected);
  const unit = held ? (shop.sells.get(held.item) ?? 0) : 0;
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {bag.map((i) => {
          const d = inv?.defs.get(i.item);
          const price = shop.sells.get(i.item) ?? 0;
          const key = `${i.tab}/${i.slot}`;
          return (
            <button
              key={key}
              type="button"
              data-slot={i.slot}
              data-tab={i.tab}
              data-item={i.item}
              data-unit={price}
              data-selected={key === selected ? '1' : '0'}
              style={{
                ...row,
                ...tap,
                opacity: price > 0 ? 1 : 0.55,
                borderColor: key === selected ? theme.accent : theme.line,
              }}
              onClick={() => {
                setSelected(key);
                setQuantity(1);
                // The card carries Sell (one; the box below the list sells more at once).
                const sell =
                  price > 0
                    ? [
                        {
                          id: 'sell',
                          label: t('shops.ui.sell'),
                          run: () => client.sell(i.tab, i.slot, 1),
                        },
                      ]
                    : [];
                if (d) showItemCardFor({ ...fullOf(d), id: i.item }, i.quantity, '', sell);
              }}
            >
              <span style={{ display: 'grid', placeItems: 'center' }}>{d && <Icon def={d} />}</span>
              <span>
                <strong>{nameOf(i.item, shop)}</strong>
                {i.quantity > 1 && <span style={{ color: theme.muted }}> x{i.quantity}</span>}
                <br />
                <span>
                  {price > 0
                    ? t('shops.ui.sells_for', { price: formatNumber(price) })
                    : t('shops.ui.not_wanted')}
                </span>
              </span>
            </button>
          );
        })}
        {bag.length === 0 && (
          <span style={{ color: theme.muted }}>{t('shops.ui.nothing_sell')}</span>
        )}
      </div>
      <div
        style={{ marginTop: 8, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}
      >
        {held && held.quantity > 1 && (
          <Quantity value={quantity} max={held.quantity} onChange={setQuantity} />
        )}
        <button
          id="shop-sell"
          type="button"
          style={{ ...on, ...tap }}
          disabled={!held || unit <= 0}
          onClick={() =>
            held && client.sell(held.tab, held.slot, Math.min(quantity, held.quantity))
          }
        >
          {t('shops.ui.sell')}
        </button>
        {held && unit > 0 && (
          <span style={{ color: theme.muted }}>
            {t('shops.ui.total', { total: formatNumber(unit * Math.min(quantity, held.quantity)) })}
          </span>
        )}
      </div>
    </>
  );
}

function BuybackTab({ shop }: { shop: ShopState }) {
  const client = useShops((s) => s.client)!;
  const tap = useTouchLayout() ? TAP : {};
  const [selected, setSelected] = useState<number | null>(null);
  const picked = shop.buyback.find((b) => b.id === selected);
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {shop.buyback.map((b) => {
          const d = iconOf(b.item, shop);
          return (
            <button
              key={b.id}
              type="button"
              data-buyback={b.id}
              data-item={b.item}
              data-selected={b.id === selected ? '1' : '0'}
              style={{ ...row, ...tap, borderColor: b.id === selected ? theme.accent : theme.line }}
              onClick={() => {
                setSelected(b.id);
                if (d) showItemCardFor({ ...fullOf(d), id: b.item }, b.quantity);
              }}
            >
              <span style={{ display: 'grid', placeItems: 'center' }}>{d && <Icon def={d} />}</span>
              <span>
                <strong>{nameOf(b.item, shop)}</strong>
                {b.quantity > 1 && <span style={{ color: theme.muted }}> x{b.quantity}</span>}
                <br />
                <span>{t('shops.ui.price', { price: formatNumber(b.price) })}</span>
              </span>
            </button>
          );
        })}
        {shop.buyback.length === 0 && (
          <span style={{ color: theme.muted }}>{t('shops.ui.nothing_buyback')}</span>
        )}
      </div>
      <div style={{ marginTop: 8 }}>
        <button
          id="shop-buyback"
          type="button"
          style={{ ...on, ...tap }}
          disabled={!picked}
          onClick={() => picked && client.buyBack(picked.id)}
        >
          {t('shops.ui.buy_back')}
        </button>
      </div>
    </>
  );
}

const TABS: ShopTab[] = ['buy', 'sell', 'buyback'];
const TAB_TEXT: Record<ShopTab, string> = {
  buy: 'shops.ui.tab_buy',
  sell: 'shops.ui.tab_sell',
  buyback: 'shops.ui.tab_buyback',
};

/**
 * The shop window (B6.7, MapleStory style): opened by a shopkeeper's Shop button, with the
 * shop's list to buy from, the player's bag to sell from, and what was sold, to buy back.
 * It moves by its title bar on a PC and opens in the same place on a phone. The server
 * decides every price, stock and refusal; a refusal reads under the list.
 */
export function ShopWindow() {
  const { client, state, tab } = useShops(
    useShallow((s) => ({ client: s.client, state: s.state, tab: s.tab })),
  );
  const phone = useTouchLayout();
  useStrings();
  const open = state?.open === true;
  if (!client || !state || !open) return null;
  const notice = noticeOf(state);
  const title = (state.name && t(state.name)) || t('shops.ui.title');
  return (
    <GameWindow
      id="shop"
      name="shop"
      title={title}
      titleId="shop-title"
      closeId="shop-close"
      closeLabel={t('shops.ui.close')}
      width={380}
      home={{ top: TOP, left: safe.left }}
      attrs={{ shop: state.shop, tab, busy: state.busy ? '1' : '0' }}
      onClose={() => client.close()}
    >
      <div>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginBottom: 8 }}>
          {TABS.map((k) => (
            <button
              key={k}
              type="button"
              data-tab-button={k}
              style={{ ...(k === tab ? on : small), ...(phone ? TAP : {}) }}
              onClick={() => useShops.getState().setTab(k)}
            >
              {t(TAB_TEXT[k])}
            </button>
          ))}
          <span id="shop-gold" data-gold={state.gold} style={{ marginLeft: 'auto' }}>
            {t('shops.ui.gold', { gold: formatNumber(state.gold) })}
          </span>
        </div>
        <div
          style={{
            maxHeight: phone ? undefined : 320,
            overflowY: phone ? undefined : 'auto',
            touchAction: 'pan-y',
          }}
        >
          {tab === 'buy' && <BuyTab shop={state} />}
          {tab === 'sell' && <SellTab shop={state} />}
          {tab === 'buyback' && <BuybackTab shop={state} />}
        </div>
        <div
          id="shop-notice"
          role="status"
          data-refused={notice?.refused ? '1' : '0'}
          style={{
            marginTop: 8,
            minHeight: 16,
            color: notice?.refused ? theme.notice : theme.text,
          }}
        >
          {notice?.text ?? ''}
        </div>
      </div>
    </GameWindow>
  );
}

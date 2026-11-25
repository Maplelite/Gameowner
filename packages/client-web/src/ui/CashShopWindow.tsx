import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { oneIn, type CashItemView, type EntryView } from '@mmorpg/module-cash-shop/client';
import { isTyping } from '../controls.js';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useCash } from '../game/cash-shop.js';
import { useChat } from '../game/chat.js';
import { useInventory } from '../game/inventory.js';
import { paintTryOn } from '../game/self-portrait.js';
import { keyBindings, useUi } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import { mix, safe, theme } from './theme.js';
import { GameWindow } from './GameWindow.js';
import { Icon, setBagPut, SLOT } from './InventoryWindows.js';
import { touchLayout } from './touch-layout.js';

// The key that opens the shop, rebindable like every other.
if (!keyBindings.has('cashshop')) {
  keyBindings.define({
    id: 'cashshop',
    label: 'cash-shop.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyO'],
  });
}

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
const muted: CSSProperties = { margin: 0, color: theme.muted, fontSize: 12 };
const BIG = Math.round(SLOT * 1.5);

type Look = EntryView['look'];
type Tab = EntryView['tab'] | 'wish' | 'locker' | 'history';
const SHOP_TABS: Tab[] = ['event', 'boxes', 'beauty', 'use', 'etc', 'package'];

const percent = (c: number) => (c * 100).toFixed(c >= 0.1 ? 1 : 2);

function ItemIcon(props: { def: CashItemView | undefined; size?: number; quantity?: number }) {
  const size = props.size ?? SLOT;
  return (
    <span
      style={{
        position: 'relative',
        width: size,
        height: size,
        flex: `0 0 ${size}px`,
        display: 'grid',
        placeItems: 'center',
        background: mix(theme.panel, 75),
        border: `1px solid ${theme.edge}`,
        borderRadius: 6,
        overflow: 'hidden',
      }}
    >
      {props.def && (
        <span
          style={{
            transform: `scale(${(size - 6) / SLOT})`,
            width: SLOT,
            height: SLOT,
            display: 'grid',
            placeItems: 'center',
          }}
        >
          <Icon def={props.def} />
        </span>
      )}
      {(props.quantity ?? 1) > 1 && (
        <span
          style={{
            position: 'absolute',
            right: 3,
            bottom: 1,
            font: `700 11px ${theme.readFont}`,
            textShadow: '0 0 2px #000, 0 0 2px #000',
          }}
        >
          {formatNumber(props.quantity!)}
        </span>
      )}
    </span>
  );
}

/** The player's own character wearing a look on top (try-on); the art is the packs'. */
export function TryOn(props: { look: Look; size?: number; id?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const key = JSON.stringify(props.look);
  useEffect(() => {
    let tries = 0;
    setReady(false);
    const id = setInterval(() => {
      const c = canvas.current;
      // Painted again for a moment after the first time: a part's sheet may arrive a frame later.
      if (c && paintTryOn(c, props.look)) {
        setReady(true);
        if (++tries > 15) clearInterval(id);
      } else if (++tries > 60) clearInterval(id);
    }, 100);
    return () => clearInterval(id);
    // The look's contents, not its identity, decide a repaint.
  }, [key]);
  const size = props.size ?? 112;
  return (
    <canvas
      id={props.id}
      ref={canvas}
      data-ready={ready ? 'yes' : 'no'}
      style={{
        width: size,
        height: size,
        imageRendering: 'pixelated',
        background: mix(theme.panel, 80),
        border: `1px solid ${theme.edge}`,
        borderRadius: 6,
      }}
    />
  );
}

/** "2,100 Lumens (about $2.10)". */
function Price(props: { price: number; was?: number }) {
  const s = useCash((c) => c.state);
  const dollars = (props.price / s.perDollar).toFixed(2);
  return (
    <span style={{ display: 'grid' }}>
      <span style={{ color: theme.accent, fontWeight: 700 }}>
        {formatNumber(props.price)} {s.currency}
        {props.was ? (
          <s style={{ color: theme.muted, fontWeight: 400, marginLeft: 6 }}>
            {formatNumber(props.was)}
          </s>
        ) : null}
      </span>
      <span style={muted}>{t('cash-shop.ui.real', { dollars })}</span>
    </span>
  );
}

/**
 * The cash shop (B7.11; cash-shop design v4 and the owner's changes of 18 November): a window
 * over the game opened with its key or the menu. Tabs of things to buy as tiles, a search, the
 * wish list, the cash locker and the history; a picked entry shows its card, a try-on on the
 * player's own character, every chance of a random colour or a box, a styler's looks, its limit
 * and end date, and Buy or Gift after a confirmation. The balance and real money are always shown.
 */
export function CashShopWindow() {
  const { client, open } = useCash(useShallow((s) => ({ client: s.client, open: s.open })));
  useStrings();
  useKeys();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'cashshop') useCash.getState().toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      {client && open && <Window />}
      {client && <Won />}
      <UsePrompt />
      {client && <DyeWindow />}
      <MegaphoneBanner />
    </div>
  );
}

function Window() {
  const client = useCash((s) => s.client)!;
  const state = useCash((s) => s.state);
  const [tab, setTab] = useState<Tab>('event');
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<number | null>(null);
  // A shop item double-clicked in the bag goes back into the locker while the shop is open.
  useEffect(() => {
    // The bag opens beside it on a computer when both fit side by side.
    const scale = useUi.getState().uiSize / 100;
    if (!touchLayout() && innerWidth / scale >= 780 + 440 + 36) {
      useInventory.getState().toggle('bag', true);
    }
    setBagPut((bagTab, slot) => client.put(bagTab, slot), 'cash-shop.ui.tab.locker');
    return () => setBagPut(null);
  }, [client]);
  const search = text.trim().toLowerCase();
  const nameOf = (e: EntryView) =>
    t(e.items.length ? e.name : (state.defs.get(e.item)?.name ?? '')).toLowerCase();
  const shown = state.entries.filter((e) =>
    search
      ? nameOf(e).includes(search)
      : tab === 'wish'
        ? e.wished
        : tab === 'event'
          ? e.badges.length > 0 || e.best
          : e.tab === tab,
  );
  const entry = state.entries.find((e) => e.id === chosen);
  const tabs: Tab[] = [...SHOP_TABS, 'wish', 'locker', 'history'];
  return (
    <GameWindow
      id="cash-shop"
      name="cash-shop"
      title={`${t('cash-shop.ui.title')} (${keyLabel(keyBindings.keys('cashshop')[0])})`}
      width={780}
      home={{ left: 12, top: 90 }}
      onClose={() => useCash.getState().toggle(false)}
    >
      <div style={{ display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <b id="cash-balance" data-paid={state.wallet.paid} data-bonus={state.wallet.bonus}>
            {t('cash-shop.ui.balance', {
              paid: formatNumber(state.wallet.paid),
              bonus: formatNumber(state.wallet.bonus),
              currency: state.currency,
            })}
          </b>
          <span style={muted}>{t('cash-shop.ui.no_payments', { currency: state.currency })}</span>
          <input
            id="cash-search"
            type="search"
            maxLength={40}
            placeholder={t('cash-shop.ui.search')}
            aria-label={t('cash-shop.ui.search')}
            style={{ ...field, marginLeft: 'auto', flex: '0 1 200px' }}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div role="tablist" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {tabs.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              id={`cash-tab-${k}`}
              aria-selected={tab === k && !search}
              style={tab === k && !search ? primary : small}
              onClick={() => {
                setTab(k);
                setText('');
                setChosen(null);
                if (k === 'history') client.history();
              }}
            >
              {t(`cash-shop.ui.tab.${k}`)}
            </button>
          ))}
        </div>
        {state.won && (
          <div
            id="cash-won"
            style={{ padding: 8, border: `1px solid ${theme.accent}`, borderRadius: 6 }}
          >
            <b>{t('cash-shop.ui.won')}</b>
            <WonBody />
          </div>
        )}
        {tab === 'locker' && !search ? (
          <Locker />
        ) : tab === 'history' && !search ? (
          <History />
        ) : entry ? (
          <Detail entry={entry} onBack={() => setChosen(null)} />
        ) : (
          <div
            id="cash-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(auto-fill, minmax(${BIG + 70}px, 1fr))`,
              gap: 6,
              maxHeight: 360,
              overflowY: 'auto',
              alignContent: 'start',
            }}
          >
            {shown.length === 0 && <p style={muted}>{t('cash-shop.ui.nothing')}</p>}
            {shown.map((e) => (
              <Tile key={e.id} entry={e} onPick={() => setChosen(e.id)} />
            ))}
          </div>
        )}
      </div>
    </GameWindow>
  );
}

function Badges({ entry }: { entry: EntryView }) {
  return (
    <span style={{ display: 'flex', gap: 3, flexWrap: 'wrap', justifyContent: 'center' }}>
      {entry.best && <Badge text={t('cash-shop.ui.best')} />}
      {entry.badges.map((b) => (
        <Badge key={b} text={t(`cash-shop.ui.badge.${b}`)} />
      ))}
    </span>
  );
}

function Badge({ text }: { text: string }) {
  return (
    <span
      style={{
        padding: '0 5px',
        font: `700 10px ${theme.readFont}`,
        color: theme.onAccent,
        background: theme.accent,
        borderRadius: 3,
      }}
    >
      {text}
    </span>
  );
}

function entryName(e: EntryView, defs: Map<number, CashItemView>): string {
  return t(e.items.length ? e.name : (defs.get(e.item)?.name ?? ''));
}

function Tile({ entry, onPick }: { entry: EntryView; onPick(): void }) {
  const defs = useCash((s) => s.state.defs);
  const def = defs.get(entry.item || entry.items[0]?.item || 0);
  return (
    <button
      type="button"
      data-cash-entry={entry.id}
      aria-label={entryName(entry, defs)}
      style={{
        display: 'grid',
        justifyItems: 'center',
        gap: 4,
        padding: 6,
        minWidth: 0,
        font: `12px ${theme.readFont}`,
        color: theme.text,
        background: mix(theme.panel, 90),
        border: `1px solid ${entry.wished ? theme.accent : theme.edge}`,
        borderRadius: 6,
        cursor: 'pointer',
      }}
      onClick={onPick}
    >
      <ItemIcon def={def} size={BIG} quantity={entry.quantity} />
      <b
        style={{
          width: '100%',
          textAlign: 'center',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {entryName(entry, defs)}
      </b>
      <Price price={entry.price} was={entry.was} />
      <Badges entry={entry} />
    </button>
  );
}

function Detail({ entry, onBack }: { entry: EntryView; onBack(): void }) {
  const client = useCash((s) => s.client)!;
  const state = useCash((s) => s.state);
  const [look, setLook] = useState<Look>(entry.look);
  const [asking, setAsking] = useState<'buy' | 'gift' | null>(null);
  const [notice, setNotice] = useState(false);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const def = state.defs.get(entry.item || entry.items[0]?.item || 0);
  const name = entryName(entry, state.defs);
  const wearable =
    entry.look.some((l) => l.part) || entry.odds.length > 0 || entry.styler.looks.length > 0;
  const go = (gift: boolean) => {
    if (!state.wallet.noticed) {
      setNotice(true);
      return;
    }
    setAsking(gift ? 'gift' : 'buy');
  };
  return (
    <div id="cash-detail" data-entry={entry.id} style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'grid', gap: 6, justifyItems: 'center', alignContent: 'start' }}>
          <ItemIcon def={def} size={BIG + 16} quantity={entry.quantity} />
          {wearable && (
            <>
              <TryOn id="cash-try-on" look={look} />
              <button id="cash-try-default" type="button" style={small} onClick={() => setLook([])}>
                {t('cash-shop.ui.default')}
              </button>
            </>
          )}
        </div>
        <div
          style={{ flex: '1 1 260px', minWidth: 0, display: 'grid', gap: 6, alignContent: 'start' }}
        >
          <b id="cash-detail-name" style={{ fontSize: 15 }}>
            {name}
          </b>
          {def?.description && <p style={muted}>{t(def.description)}</p>}
          {entry.items.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12 }}>
              {entry.items.map((i) => (
                <li key={i.item}>
                  {t(state.defs.get(i.item)?.name ?? '')} ×{i.quantity}
                </li>
              ))}
            </ul>
          )}
          <Price price={entry.price} was={entry.was} />
          <Badges entry={entry} />
          {entry.ends > 0 && (
            <span style={muted}>
              {t('cash-shop.ui.ends', { date: new Date(entry.ends).toLocaleDateString() })}
            </span>
          )}
          {entry.left !== 0xffff && (
            <span id="cash-left" style={muted}>
              {entry.left > 0
                ? t('cash-shop.ui.left', { left: entry.left })
                : t('cash-shop.ui.sold_out')}
            </span>
          )}
          {entry.odds.length > 0 && (
            <Odds
              title={t(entry.rollOnBuy ? 'cash-shop.ui.random_colour' : 'cash-shop.ui.box_odds')}
              rows={entry.odds.map((o) => ({
                key: String(o.item),
                label: t(state.defs.get(o.item)?.name ?? '') || o.colour,
                def: state.defs.get(o.item),
                rare: o.rare,
                chance: o.chance,
                look: o.look,
              }))}
              onTry={setLook}
            />
          )}
          {entry.styler.looks.length > 0 && (
            <Odds
              title={t(
                entry.styler.kind === 'royal' ? 'cash-shop.ui.royal' : 'cash-shop.ui.styler_odds',
              )}
              rows={entry.styler.looks.map((l) => ({
                key: l.key,
                label: l.key,
                rare: l.rare,
                chance: entry.styler.kind === 'royal' ? -1 : l.chance,
                look: l.look,
              }))}
              onTry={setLook}
            />
          )}
        </div>
      </div>
      {notice && (
        <div
          id="cash-notice"
          role="alertdialog"
          style={{
            display: 'grid',
            gap: 6,
            padding: 8,
            border: `1px solid ${theme.accent}`,
            borderRadius: 6,
          }}
        >
          <span>{state.notice}</span>
          <button
            id="cash-notice-ok"
            type="button"
            style={{ ...primary, justifySelf: 'start' }}
            onClick={() => {
              client.agreed();
              setNotice(false);
            }}
          >
            {t('cash-shop.ui.notice_ok')}
          </button>
        </div>
      )}
      {asking === 'buy' && (
        <Confirm
          text={t('cash-shop.ui.buy_ask', {
            item: name,
            price: formatNumber(entry.price),
            currency: state.currency,
          })}
          onYes={() => {
            client.buy(entry.id);
            setAsking(null);
          }}
          onNo={() => setAsking(null)}
        />
      )}
      {asking === 'gift' && (
        <div id="cash-gift" style={{ display: 'grid', gap: 6 }}>
          <input
            id="cash-gift-to"
            style={field}
            maxLength={12}
            placeholder={t('cash-shop.ui.gift_to')}
            aria-label={t('cash-shop.ui.gift_to')}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <input
            id="cash-gift-note"
            style={field}
            maxLength={70}
            placeholder={t('cash-shop.ui.gift_note')}
            aria-label={t('cash-shop.ui.gift_note')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              id="cash-gift-send"
              type="button"
              style={primary}
              disabled={!to.trim()}
              onClick={() => {
                client.buy(entry.id, { to: to.trim(), note });
                setAsking(null);
              }}
            >
              {t('cash-shop.ui.send_gift')}
            </button>
            <button type="button" style={small} onClick={() => setAsking(null)}>
              {t('cash-shop.ui.cancel')}
            </button>
          </div>
        </div>
      )}
      {!state.buying && (
        <div id="cash-buying-off" role="status" style={{ fontSize: 12, opacity: 0.85 }}>
          {t('cash-shop.ui.buying_off')}
        </div>
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button
          id="cash-buy"
          type="button"
          style={primary}
          disabled={!state.buying || entry.left === 0 || state.wallet.locked}
          onClick={() => go(false)}
        >
          {t('cash-shop.ui.buy')}
        </button>
        {entry.giftable && (
          <button
            id="cash-gift-open"
            type="button"
            style={small}
            disabled={!state.buying || entry.left === 0 || state.wallet.locked}
            onClick={() => go(true)}
          >
            {t('cash-shop.ui.gift')}
          </button>
        )}
        <button
          id="cash-wish"
          type="button"
          style={small}
          onClick={() => client.wish(entry.id, !entry.wished)}
        >
          {t(entry.wished ? 'cash-shop.ui.unwish' : 'cash-shop.ui.wish')}
        </button>
        <button
          id="cash-back"
          type="button"
          style={{ ...small, marginLeft: 'auto' }}
          onClick={onBack}
        >
          {t('cash-shop.ui.no')}
        </button>
      </div>
    </div>
  );
}

/** Every chance, before buying (cash-shop design, 4): an icon, the name, rare, % and 1 in N. */
function Odds(props: {
  title: string;
  rows: {
    key: string;
    label: string;
    def?: CashItemView;
    rare: boolean;
    /** -1: chosen, not rolled. */
    chance: number;
    look: Look;
  }[];
  onTry(look: Look): void;
}) {
  return (
    <div id="cash-odds" style={{ display: 'grid', gap: 3 }}>
      <span style={muted}>{props.title}</span>
      <div style={{ display: 'grid', gap: 2, maxHeight: 170, overflowY: 'auto' }}>
        {props.rows.map((r) => (
          <button
            key={r.key}
            type="button"
            data-cash-odd={r.key}
            style={{
              display: 'flex',
              gap: 6,
              alignItems: 'center',
              padding: 2,
              font: `12px ${theme.readFont}`,
              color: theme.text,
              background: 'none',
              border: `1px solid ${theme.edge}`,
              borderRadius: 4,
              cursor: 'pointer',
              textAlign: 'left',
            }}
            onClick={() => props.onTry(r.look)}
          >
            {r.def && <ItemIcon def={r.def} size={28} />}
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{r.label}</span>
            {r.rare && <Badge text={t('cash-shop.ui.rare')} />}
            {r.chance >= 0 && (
              <span data-chance={r.chance} style={{ whiteSpace: 'nowrap' }}>
                {t('cash-shop.ui.chance', { percent: percent(r.chance), n: oneIn(r.chance) })}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

function Confirm(props: { text: string; onYes(): void; onNo(): void }) {
  return (
    <div
      id="cash-confirm"
      role="alertdialog"
      style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}
    >
      <span>{props.text}</span>
      <button id="cash-yes" type="button" style={primary} onClick={props.onYes}>
        {t('cash-shop.ui.yes')}
      </button>
      <button id="cash-no" type="button" style={small} onClick={props.onNo}>
        {t('cash-shop.ui.no')}
      </button>
    </div>
  );
}

function Locker() {
  const client = useCash((s) => s.client)!;
  const state = useCash((s) => s.state);
  const [code, setCode] = useState('');
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <p style={muted}>
        {t('cash-shop.ui.locker_note')} {t('cash-shop.ui.put_hint')} ({state.locker.rows.length}/
        {state.locker.size})
      </p>
      <div
        id="cash-locker"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
          gap: 4,
          maxHeight: 300,
          overflowY: 'auto',
        }}
      >
        {state.locker.rows.length === 0 && <p style={muted}>{t('cash-shop.ui.nothing')}</p>}
        {state.locker.rows.map((r) => (
          <div
            key={r.id}
            data-cash-locker={r.id}
            style={{
              display: 'flex',
              gap: 6,
              alignItems: 'center',
              padding: 4,
              border: `1px solid ${theme.edge}`,
              borderRadius: 6,
            }}
          >
            <ItemIcon def={state.defs.get(r.item)} quantity={r.quantity} />
            <span style={{ flex: 1, minWidth: 0, display: 'grid', fontSize: 12 }}>
              <b style={{ overflowWrap: 'anywhere' }}>{t(state.defs.get(r.item)?.name ?? '')}</b>
              {r.giftFrom && (
                <span style={muted}>{t('cash-shop.ui.from', { name: r.giftFrom })}</span>
              )}
              {r.note && <span style={muted}>{r.note}</span>}
            </span>
            <button
              type="button"
              data-cash-take={r.id}
              style={small}
              onClick={() => client.take(r.id)}
            >
              {t('cash-shop.ui.take')}
            </button>
          </div>
        ))}
      </div>
      <form
        style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) client.redeem(code.trim());
          setCode('');
        }}
      >
        <span style={muted}>{t('cash-shop.ui.redeem')}</span>
        <input
          id="cash-code"
          style={{ ...field, flex: '0 1 220px' }}
          maxLength={40}
          placeholder={t('cash-shop.ui.code')}
          aria-label={t('cash-shop.ui.code')}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <button id="cash-redeem" type="submit" style={small}>
          {t('cash-shop.ui.redeem')}
        </button>
      </form>
    </div>
  );
}

function History() {
  const client = useCash((s) => s.client)!;
  const state = useCash((s) => s.state);
  const [limit, setLimit] = useState(state.wallet.limit || 0);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <span>{t('cash-shop.ui.limit')}</span>
        <input
          id="cash-limit"
          type="number"
          min={0}
          inputMode="numeric"
          style={{ ...field, width: 110 }}
          placeholder={t('cash-shop.ui.limit_none')}
          value={limit || ''}
          onChange={(e) => setLimit(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
        />
        <button id="cash-limit-set" type="button" style={small} onClick={() => client.limit(limit)}>
          {t('cash-shop.ui.limit_set')}
        </button>
        <span style={muted}>
          {t('cash-shop.ui.spent', { spent: formatNumber(state.wallet.spentMonth) })}
        </span>
      </div>
      <div id="cash-history" style={{ display: 'grid', gap: 2, maxHeight: 300, overflowY: 'auto' }}>
        {state.history.length === 0 && <p style={muted}>{t('cash-shop.ui.nothing')}</p>}
        {state.history.map((h, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, fontSize: 12 }}>
            <span style={{ ...muted, width: 90 }}>{new Date(h.at).toLocaleDateString()}</span>
            <span style={{ flex: 1 }}>{t(`cash-shop.history.${h.kind}`)}</span>
            <span>{formatNumber(h.paid + h.bonus)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A small window for a prize, a prompt or the dyer: placed like every window, never over one. */
function Card(props: { id: string; title: string; onClose(): void; children: ReactNode }) {
  return (
    <GameWindow
      id={props.id}
      name={props.id}
      title={props.title}
      width={360}
      home={{ left: 'calc(50% - 180px)', top: 120 }}
      onClose={props.onClose}
    >
      <div style={{ display: 'grid', gap: 8 }}>{props.children}</div>
    </GameWindow>
  );
}

/** What a random colour or a box gave: the prize on the player's character. */
function WonBody() {
  const client = useCash((s) => s.client)!;
  const won = useCash((s) => s.state.won);
  const def = useCash((s) => (won ? s.state.defs.get(won.item) : undefined));
  if (!won) return null;
  return (
    <div id="cash-won-body" style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <ItemIcon def={def} size={BIG} />
        {won.look.some((l) => l.part) && <TryOn look={won.look} size={96} />}
        <span style={{ display: 'grid', gap: 4 }}>
          <b id="cash-won-name">{t(def?.name ?? '')}</b>
          {won.rare && <Badge text={t('cash-shop.ui.rare')} />}
        </span>
      </div>
      <button
        id="cash-won-ok"
        type="button"
        style={{ ...primary, justifySelf: 'start' }}
        onClick={() => client.clearWon()}
      >
        {t('cash-shop.ui.ok')}
      </button>
    </div>
  );
}

/** The prize in a window of its own when the shop is closed (a box opened from the bag). */
function Won() {
  const client = useCash((s) => s.client)!;
  const won = useCash((s) => s.state.won);
  const shopOpen = useCash((s) => s.open);
  if (!won || shopOpen) return null;
  return (
    <Card id="cash-won" title={t('cash-shop.ui.won')} onClose={() => client.clearWon()}>
      <WonBody />
    </Card>
  );
}

/** An item that asks first (B7.11a): a new name, a megaphone's line, a chosen look. */
function UsePrompt() {
  const asking = useCash((s) => s.asking);
  const choices = useCash((s) => s.state.choices);
  const inv = useInventory((s) => s.client);
  const [value, setValue] = useState('');
  const [look, setLook] = useState<Look>([]);
  useEffect(() => {
    setValue('');
    setLook([]);
  }, [asking?.item, asking?.tab, asking?.slot]);
  if (!asking || !inv) return null;
  const done = () => useCash.setState({ asking: undefined });
  const send = (input: Record<string, string>) => {
    inv.use(asking.tab, asking.slot, input);
    done();
  };
  if (asking.prompt === 'dye') {
    return (
      <Card id="use-prompt" title={t('cash-shop.ui.dye_title')} onClose={done}>
        <span>{t('cash-shop.error.closed')}</span>
        <button
          id="use-prompt-cancel"
          type="button"
          style={{ ...small, justifySelf: 'start' }}
          onClick={done}
        >
          {t('cash-shop.ui.ok')}
        </button>
      </Card>
    );
  }
  if (asking.prompt === 'choice') {
    const options = choices?.item === asking.item ? choices.options : [];
    return (
      <Card id="use-prompt" title={t('cash-shop.ui.choose')} onClose={done}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <TryOn look={look} size={96} />
          <div style={{ display: 'grid', gap: 3, flex: 1, maxHeight: 220, overflowY: 'auto' }}>
            {options.map((o) => (
              <button
                key={o.key}
                type="button"
                data-choice={o.key}
                aria-pressed={value === o.key}
                style={value === o.key ? primary : small}
                onClick={() => {
                  setValue(o.key);
                  setLook(o.look);
                }}
              >
                {o.name}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            id="use-prompt-ok"
            type="button"
            style={primary}
            disabled={!value}
            onClick={() => {
              send({ choice: value });
              useCash.getState().client?.clearChoices();
            }}
          >
            {t('cash-shop.ui.use_now')}
          </button>
          <button id="use-prompt-cancel" type="button" style={small} onClick={done}>
            {t('cash-shop.ui.cancel')}
          </button>
        </div>
      </Card>
    );
  }
  const key = asking.prompt === 'name' ? 'name' : 'text';
  return (
    <Card
      id="use-prompt"
      title={t(key === 'name' ? 'cash-shop.ui.new_name' : 'cash-shop.ui.megaphone')}
      onClose={done}
    >
      <form
        style={{ display: 'grid', gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) send({ [key]: value.trim() });
        }}
      >
        <b>{t(key === 'name' ? 'cash-shop.ui.new_name' : 'cash-shop.ui.megaphone')}</b>
        <input
          id="use-prompt-input"
          autoFocus
          style={field}
          maxLength={key === 'name' ? 12 : 120}
          aria-label={t(key === 'name' ? 'cash-shop.ui.new_name' : 'cash-shop.ui.megaphone')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <div style={{ display: 'flex', gap: 6 }}>
          <button id="use-prompt-ok" type="submit" style={primary} disabled={!value.trim()}>
            {t(key === 'name' ? 'cash-shop.ui.use_now' : 'cash-shop.ui.send')}
          </button>
          <button id="use-prompt-cancel" type="button" style={small} onClick={done}>
            {t('cash-shop.ui.cancel')}
          </button>
        </div>
      </form>
    </Card>
  );
}

/**
 * The dyer's window (owner, 18 November): choose the costume and a dye ticket from the bag,
 * confirm, and the costume becomes a random other colour, or the ticket's colour.
 */
function DyeWindow() {
  const client = useCash((s) => s.client)!;
  const open = useCash((s) => s.state.dyeOpen);
  const bag = useInventory((s) => s.state);
  const [costume, setCostume] = useState<string>('');
  const [ticket, setTicket] = useState<string>('');
  const [asking, setAsking] = useState(false);
  if (!open) return null;
  const items = (bag?.items ?? []).filter((i) => i.place === 'bag' && i.quantity > 0);
  const tickets = items.filter((i) => bag?.defs.get(i.item)?.prompt === 'dye');
  const costumes = items.filter((i) => {
    const d = bag?.defs.get(i.item);
    return d && d.prompt !== 'dye' && (d.kind === 'costume' || d.part);
  });
  const place = (key: string) => {
    const [tab, slot] = key.split('/');
    return { tab: tab!, slot: Number(slot) };
  };
  const picker = (id: string, list: typeof items, value: string, set: (v: string) => void) => (
    <div
      id={id}
      style={{
        display: 'flex',
        gap: 4,
        flexWrap: 'wrap',
        maxHeight: SLOT * 2 + 8,
        overflowY: 'auto',
      }}
    >
      {list.map((i) => {
        const k = `${i.tab}/${i.slot}`;
        const d = bag?.defs.get(i.item);
        return (
          <button
            key={k}
            type="button"
            data-dye-item={i.item}
            aria-pressed={value === k}
            title={t(d?.name ?? '')}
            aria-label={t(d?.name ?? '')}
            style={{
              padding: 0,
              background: 'none',
              border: `2px solid ${value === k ? theme.accent : 'transparent'}`,
              borderRadius: 8,
              cursor: 'pointer',
            }}
            onClick={() => {
              set(k);
              setAsking(false);
            }}
          >
            <ItemIcon def={d} quantity={i.quantity} />
          </button>
        );
      })}
    </div>
  );
  return (
    <Card id="dye-window" title={t('cash-shop.ui.dye_title')} onClose={() => client.closeDye()}>
      {costumes.length === 0 || tickets.length === 0 ? (
        <p style={muted}>{t('cash-shop.ui.dye_none')}</p>
      ) : (
        <>
          <span style={muted}>{t('cash-shop.ui.dye_costume')}</span>
          {picker('dye-costumes', costumes, costume, setCostume)}
          <span style={muted}>{t('cash-shop.ui.dye_ticket')}</span>
          {picker('dye-tickets', tickets, ticket, setTicket)}
        </>
      )}
      {asking ? (
        <Confirm
          text={t('cash-shop.ui.dye_ask', {
            item: t(
              bag?.defs.get(items.find((i) => `${i.tab}/${i.slot}` === costume)?.item ?? 0)?.name ??
                '',
            ),
            ticket: t(
              bag?.defs.get(items.find((i) => `${i.tab}/${i.slot}` === ticket)?.item ?? 0)?.name ??
                '',
            ),
          })}
          onYes={() => {
            client.dye(place(costume), place(ticket));
            setAsking(false);
            setCostume('');
          }}
          onNo={() => setAsking(false)}
        />
      ) : (
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            id="dye-do"
            type="button"
            style={primary}
            disabled={!costume || !ticket}
            onClick={() => setAsking(true)}
          >
            {t('cash-shop.ui.dye_do')}
          </button>
          <button id="dye-close" type="button" style={small} onClick={() => client.closeDye()}>
            {t('cash-shop.ui.cancel')}
          </button>
        </div>
      )}
    </Card>
  );
}

/** A world megaphone's line, as a banner across the top for 10 seconds (B7.11j). */
function MegaphoneBanner() {
  const line = useChat((s) => {
    for (let i = s.lines.length - 1; i >= 0; i--) {
      const l = s.lines[i]!;
      if (l.channel === 'megaphone') return l;
    }
    return undefined;
  });
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    if (!line || Date.now() - line.at > 10_000) return;
    setShown(line.key);
    const id = setTimeout(() => setShown(null), 10_000);
    return () => clearTimeout(id);
  }, [line?.key]);
  if (!line || shown !== line.key) return null;
  return (
    <div
      id="megaphone-banner"
      role="status"
      style={{
        position: 'absolute',
        left: '50%',
        top: `calc(${safe.top} + 46px)`,
        transform: 'translateX(-50%)',
        maxWidth: `calc(100% - ${safe.left} - ${safe.right} - 32px)`,
        padding: '6px 14px',
        font: `700 14px ${theme.readFont}`,
        color: theme.onAccent,
        background: mix(theme.accent, 92),
        border: `1px solid ${theme.accentEdge}`,
        borderRadius: 20,
        boxShadow: `0 0 12px ${mix(theme.accent, 60)}`,
        overflowWrap: 'anywhere',
        zIndex: 6,
      }}
    >
      {line.name}: {line.text}
    </div>
  );
}

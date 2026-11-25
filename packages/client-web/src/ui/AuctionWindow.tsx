import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { feeFor, taxFor, type ListingView, type SearchQuery } from '@mmorpg/module-auction/client';
import type { HeldItem, InventoryState } from '@mmorpg/module-inventory/client';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useAuction } from '../game/auction.js';
import { useInventory } from '../game/inventory.js';
import { ensureStatNames, statName } from '../game/player-windows.js';
import { paintTryOn } from '../game/self-portrait.js';
import { touchLayout, useTouchLayout } from './touch-layout.js';
import { mix, theme } from './theme.js';
import { useUi } from '../store.js';
import { GameWindow } from './GameWindow.js';
import { Icon, setBagPut, SLOT } from './InventoryWindows.js';
import { showItemCard, tipOf, useItemTip } from './ItemInfo.js';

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
const label: CSSProperties = { display: 'grid', gap: 2, fontSize: 11, color: theme.muted };

const SORT_LABELS: [string, string][] = [
  ['price', 'auction.ui.sort_price'],
  ['unit', 'auction.ui.sort_unit'],
  ['ending', 'auction.ui.sort_ending'],
  ['newest', 'auction.ui.sort_newest'],
];

/** A big tile's icon: the bag's slot size, half again. */
const BIG = Math.round(SLOT * 1.5);

const EMPTY_QUERY: SearchQuery = {
  text: '',
  category: '',
  sub: '',
  minLevel: 0,
  maxLevel: 0,
  usable: false,
  job: 0,
  grades: [],
  minUpgrades: 0,
  minSlots: 0,
  stats: [],
  minPrice: 0,
  maxPrice: 0,
  each: false,
  seller: '',
  sort: 'price',
  page: 1,
};

type Tab = 'browse' | 'sell' | 'mine';

/** Time left, in hours past one, else minutes. */
function left(seconds: number): string {
  return seconds >= 3600
    ? t('auction.ui.hours', { hours: Math.floor(seconds / 3600) })
    : t('auction.ui.minutes', { minutes: Math.max(1, Math.ceil(seconds / 60)) });
}

/** A listing as the bag's item card reads an item: its own roll and its definition. */
function asHeld(r: ListingView): HeldItem {
  return {
    id: -r.id,
    item: r.itemId,
    quantity: r.quantity,
    place: 'bag',
    tab: '',
    slot: 0,
    grade: r.grade,
    bound: false,
    boundAccount: false,
    expiresAt: r.expiresAt,
    stats: r.stats,
    upgradeSlots: r.upgradeSlots,
    upgrades: r.upgrades,
  };
}

/** The inventory's state with the listings' definitions in, for the item card. */
function cardState(): InventoryState | undefined {
  const bag = useInventory.getState().state;
  if (!bag) return undefined;
  const defs = new Map(bag.defs);
  for (const [id, d] of useAuction.getState().state.defs) if (!defs.has(id)) defs.set(id, d);
  return { ...bag, defs };
}

function gradeColor(grade: string): string {
  return useInventory.getState().state?.grades.get(grade)?.color || theme.edge;
}

function Count({ n }: { n: number }) {
  if (n <= 1) return null;
  return (
    <span
      style={{
        position: 'absolute',
        right: 3,
        bottom: 1,
        font: `700 12px ${theme.readFont}`,
        textShadow: '0 0 2px #000, 0 0 2px #000',
      }}
    >
      {formatNumber(n)}
    </span>
  );
}

/** An item's icon, scaled up in a frame of its grade's colour. */
function BigIcon(props: {
  def: { icon: string; part: string; name: string };
  grade: string;
  quantity: number;
  size?: number;
}) {
  const size = props.size ?? BIG;
  const color = gradeColor(props.grade);
  return (
    <span
      style={{
        position: 'relative',
        width: size,
        height: size,
        flex: `0 0 ${size}px`,
        display: 'grid',
        placeItems: 'center',
        boxSizing: 'border-box',
        border: `2px solid ${color}`,
        borderRadius: 6,
        background: mix(theme.panel, 75),
        overflow: 'hidden',
      }}
    >
      <span
        style={{
          transform: `scale(${(size - 8) / SLOT})`,
          display: 'grid',
          placeItems: 'center',
          width: SLOT,
          height: SLOT,
        }}
      >
        <Icon def={props.def} />
      </span>
      <Count n={props.quantity} />
    </span>
  );
}

/**
 * The auction house (B7.10; owner, 18 November): opened at an auctioneer, and visual. Browse
 * has a category sidebar with an item's icon each, a search with every filter (level, job and
 * "usable by me", grade, scroll upgrades and slots left, stat minimums, price range total or
 * each, seller), the results as big tiles framed in their grade's colour, and the picked
 * listing's card, a preview on the player's own character and its price chart before Buy. Sell
 * picks an item from the bag (or a double click in the bag) and shows the fee, the tax and the
 * price history; My listings shows the places and takes listings down. Mail does the rest.
 */
export function AuctionWindow() {
  const { client, open } = useAuction(
    useShallow((s) => ({ client: s.client, open: s.state.open })),
  );
  useStrings();
  if (!client || !open) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      <Window />
    </div>
  );
}

function Window() {
  const client = useAuction((s) => s.client)!;
  const mine = useAuction((s) => s.state.mine);
  const [tab, setTab] = useState<Tab>('browse');
  const [picked, setPicked] = useState<{ tab: string; slot: number } | null>(null);
  useEffect(() => {
    void ensureStatNames();
    // On a computer the bag opens beside it; a double click there picks the item to sell.
    if (!touchLayout()) useInventory.getState().toggle('bag', true);
    client.search(EMPTY_QUERY);
  }, [client]);
  useEffect(() => {
    setBagPut((bagTab, slot) => {
      setPicked({ tab: bagTab, slot });
      setTab('sell');
    }, 'auction.ui.sell');
    return () => setBagPut(null);
  }, []);
  const tabs: [Tab, string][] = [
    ['browse', 'auction.ui.browse'],
    ['sell', 'auction.ui.sell'],
    ['mine', 'auction.ui.mine'],
  ];
  return (
    <GameWindow
      id="auction-window"
      name="auction-window"
      title={t('auction.ui.title')}
      width={760}
      home={{ left: 12, top: 100 }}
      onClose={() => client.close()}
    >
      <div style={{ display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
          <div role="tablist" style={{ display: 'flex', gap: 4 }}>
            {tabs.map(([key, text]) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`auction-tab-${key}`}
                aria-selected={tab === key}
                style={tab === key ? primary : small}
                onClick={() => {
                  setTab(key);
                  if (key === 'mine') client.mine();
                }}
              >
                {t(text)}
              </button>
            ))}
          </div>
          <span id="auction-slots" style={{ ...muted, marginLeft: 'auto' }}>
            {t('auction.ui.slots', { used: mine.used, slots: mine.slots })}
          </span>
        </div>
        {tab === 'browse' && <Browse />}
        {tab === 'sell' && <Sell picked={picked} onPick={setPicked} />}
        {tab === 'mine' && <Mine />}
      </div>
    </GameWindow>
  );
}

// ---------------------------------------------------------------- browse

function Browse() {
  const client = useAuction((s) => s.client)!;
  const results = useAuction((s) => s.state.results);
  const categories = useAuction((s) => s.state.categories);
  // Narrow (a phone, or a big Interface size): the categories go across the top.
  const uiSize = useUi((u) => u.uiSize);
  const [width, setWidth] = useState(() => innerWidth);
  useEffect(() => {
    const on = () => setWidth(innerWidth);
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  const [height, setHeight] = useState(() => innerHeight);
  useEffect(() => {
    const on = () => setHeight(innerHeight);
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  const phone = useTouchLayout() || width / (uiSize / 100) < 700 || height / (uiSize / 100) < 560;
  const [q, setQ] = useState<SearchQuery>(EMPTY_QUERY);
  const [filters, setFilters] = useState(false);
  const [chosen, setChosen] = useState<ListingView | null>(null);
  const go = (next: Partial<SearchQuery>) => {
    const query = { ...q, page: 1, ...next };
    setQ(query);
    setChosen(null);
    client.search(query);
  };
  // A listing bought or gone leaves the picked view.
  useEffect(() => {
    if (chosen && !results.rows.some((r) => r.id === chosen.id)) setChosen(null);
  }, [results, chosen]);
  const subs = categories.find((c) => c.key === q.category)?.subs ?? [];
  return (
    <div style={{ display: 'flex', flexDirection: phone ? 'column' : 'row', gap: 8 }}>
      <nav
        id="auction-categories"
        aria-label={t('auction.ui.categories')}
        style={{
          display: 'flex',
          flexDirection: phone ? 'row' : 'column',
          gap: 3,
          overflow: 'auto',
          maxHeight: phone ? undefined : 430,
          flex: phone ? undefined : '0 0 170px',
        }}
      >
        <Category
          id=""
          text={t('auction.ui.all_kinds')}
          on={q.category === ''}
          onClick={() => go({ category: '', sub: '' })}
        />
        {categories.map((c) => (
          <div key={c.key} style={{ display: 'grid', gap: 2 }}>
            <Category
              id={c.key}
              text={c.label}
              icon={c}
              on={q.category === c.key && !q.sub}
              onClick={() => go({ category: c.key, sub: '' })}
            />
            {!phone &&
              q.category === c.key &&
              c.subs.map((sub) => (
                <button
                  key={sub.key}
                  type="button"
                  data-auction-sub={sub.key}
                  style={{
                    ...(q.sub === sub.key ? primary : small),
                    marginLeft: 16,
                    textAlign: 'left',
                  }}
                  onClick={() => go({ sub: sub.key })}
                >
                  {sub.label}
                </button>
              ))}
          </div>
        ))}
      </nav>
      <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 6, alignContent: 'start' }}>
        {phone && subs.length > 0 && (
          <select
            id="auction-sub"
            aria-label={t('auction.ui.categories')}
            style={field}
            value={q.sub}
            onChange={(e) => go({ sub: e.target.value })}
          >
            <option value="">{t('auction.ui.all_kinds')}</option>
            {subs.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        )}
        <form
          style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}
          onSubmit={(e) => {
            e.preventDefault();
            go({});
          }}
        >
          <input
            id="auction-text"
            type="search"
            maxLength={60}
            placeholder={t('auction.ui.search_hint')}
            aria-label={t('auction.ui.search_hint')}
            style={{ ...field, flex: '1 1 140px' }}
            value={q.text}
            onChange={(e) => setQ({ ...q, text: e.target.value })}
          />
          <select
            id="auction-sort"
            aria-label={t('auction.ui.sort')}
            style={field}
            value={q.sort}
            onChange={(e) => go({ sort: e.target.value })}
          >
            {SORT_LABELS.map(([k, text]) => (
              <option key={k} value={k}>
                {t(text)}
              </option>
            ))}
          </select>
          <button
            id="auction-filters-toggle"
            type="button"
            aria-expanded={filters}
            style={filters ? primary : small}
            onClick={() => setFilters(!filters)}
          >
            {t('auction.ui.filters')}
          </button>
          <button id="auction-search" type="submit" style={primary}>
            {t('auction.ui.search')}
          </button>
        </form>
        {filters && <Filters q={q} onChange={setQ} onApply={(next) => go(next)} />}
        {chosen ? (
          <Chosen
            row={chosen}
            onBack={() => setChosen(null)}
            onBought={() => go({ page: q.page })}
          />
        ) : (
          <>
            <div
              id="auction-results"
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(auto-fill, minmax(${BIG + 56}px, 1fr))`,
                gap: 6,
                maxHeight: phone ? 130 : 330,
                overflowY: 'auto',
                alignContent: 'start',
              }}
            >
              {results.rows.length === 0 && <p style={muted}>{t('auction.ui.nothing')}</p>}
              {results.rows.map((r) => (
                <Tile key={r.id} row={r} onPick={() => setChosen(r)} />
              ))}
            </div>
            <div
              style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'center' }}
            >
              <button
                id="auction-prev"
                type="button"
                style={small}
                disabled={results.page <= 1}
                onClick={() => go({ page: results.page - 1 })}
              >
                {t('auction.ui.prev')}
              </button>
              <span id="auction-page" style={{ fontSize: 12 }}>
                {t('auction.ui.page', { page: results.page, pages: results.pages })} ·{' '}
                {t('auction.ui.found', { total: formatNumber(results.total) })}
              </span>
              <button
                id="auction-next"
                type="button"
                style={small}
                disabled={results.page >= results.pages}
                onClick={() => go({ page: results.page + 1 })}
              >
                {t('auction.ui.next')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Category(props: {
  id: string;
  text: string;
  icon?: { icon: string; part: string };
  on: boolean;
  onClick(): void;
}) {
  const art = props.icon && (props.icon.icon || props.icon.part) ? props.icon : undefined;
  return (
    <button
      type="button"
      data-auction-category={props.id}
      aria-pressed={props.on}
      style={{
        ...(props.on ? primary : small),
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        textAlign: 'left',
        whiteSpace: 'nowrap',
        minHeight: SLOT,
      }}
      onClick={props.onClick}
    >
      {art && (
        <span
          style={{
            width: SLOT - 6,
            height: SLOT - 6,
            display: 'grid',
            placeItems: 'center',
            overflow: 'hidden',
          }}
        >
          <Icon def={{ icon: art.icon, part: art.part, name: props.text }} />
        </span>
      )}
      <span>{props.text}</span>
    </button>
  );
}

/** Every filter (owner, 18 November: "very expansive search options"). */
function Filters(props: {
  q: SearchQuery;
  onChange(q: SearchQuery): void;
  onApply(q: Partial<SearchQuery>): void;
}) {
  const { q } = props;
  const jobs = useAuction((s) => s.state.jobs);
  const statKeys = useAuction((s) => s.state.stats);
  const gradeMap = useInventory((s) => s.state?.grades);
  const grades = [...(gradeMap ?? new Map<string, { name: string; color: string }>()).entries()];
  const set = (part: Partial<SearchQuery>) => props.onChange({ ...q, ...part });
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const range = (
    name: string,
    lo: number,
    hi: number,
    onLo: (v: number) => void,
    onHi: (v: number) => void,
  ) => (
    <span style={{ display: 'flex', gap: 4 }}>
      <input
        id={`auction-min-${name}`}
        type="number"
        min={0}
        inputMode="numeric"
        placeholder={t('auction.ui.min')}
        aria-label={t('auction.ui.min')}
        style={{ ...field, width: '50%' }}
        value={lo || ''}
        onChange={(e) => onLo(num(e.target.value))}
      />
      <input
        id={`auction-max-${name}`}
        type="number"
        min={0}
        inputMode="numeric"
        placeholder={t('auction.ui.max')}
        aria-label={t('auction.ui.max')}
        style={{ ...field, width: '50%' }}
        value={hi || ''}
        onChange={(e) => onHi(num(e.target.value))}
      />
    </span>
  );
  return (
    <div
      id="auction-filters"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
        gap: 8,
        padding: 8,
        border: `1px solid ${theme.edge}`,
        borderRadius: 6,
        background: mix(theme.panel, 92),
      }}
    >
      <div style={label}>
        {t('auction.ui.level')}
        {range(
          'level',
          q.minLevel,
          q.maxLevel,
          (v) => set({ minLevel: v }),
          (v) => set({ maxLevel: v }),
        )}
      </div>
      <label style={label}>
        {t('auction.ui.job')}
        <select
          id="auction-job"
          style={field}
          value={q.job}
          onChange={(e) => set({ job: num(e.target.value) })}
        >
          <option value={0}>{t('auction.ui.any_job')}</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name}
            </option>
          ))}
        </select>
      </label>
      <label style={{ ...label, display: 'flex', alignItems: 'center', gap: 6, color: theme.text }}>
        <input
          id="auction-usable"
          type="checkbox"
          checked={q.usable}
          onChange={(e) => set({ usable: e.target.checked })}
        />
        {t('auction.ui.usable')}
      </label>
      <div style={{ ...label, gridColumn: '1 / -1' }}>
        {t('auction.ui.grade')}
        <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {grades.map(([key, g]) => {
            const on = q.grades.includes(key);
            return (
              <button
                key={key}
                type="button"
                data-auction-grade={key}
                aria-pressed={on}
                style={{
                  ...small,
                  color: on ? theme.onAccent : g.color || theme.text,
                  background: on ? g.color || theme.accent : theme.button,
                  borderColor: g.color || theme.buttonEdge,
                }}
                onClick={() =>
                  set({ grades: on ? q.grades.filter((x) => x !== key) : [...q.grades, key] })
                }
              >
                {t(g.name) || key}
              </button>
            );
          })}
        </span>
      </div>
      <label style={label}>
        {t('auction.ui.min_upgrades')}
        <input
          id="auction-min-upgrades"
          type="number"
          min={0}
          inputMode="numeric"
          style={field}
          value={q.minUpgrades || ''}
          onChange={(e) => set({ minUpgrades: num(e.target.value) })}
        />
      </label>
      <label style={label}>
        {t('auction.ui.min_slots')}
        <input
          id="auction-min-slots"
          type="number"
          min={0}
          inputMode="numeric"
          style={field}
          value={q.minSlots || ''}
          onChange={(e) => set({ minSlots: num(e.target.value) })}
        />
      </label>
      <div style={{ ...label, gridColumn: '1 / -1' }}>
        {t('auction.ui.stats')}
        {q.stats.map((st, i) => (
          <span key={i} style={{ display: 'flex', gap: 4 }}>
            <select
              data-auction-stat={i}
              aria-label={t('auction.ui.stats')}
              style={{ ...field, flex: 1 }}
              value={st.stat}
              onChange={(e) =>
                set({
                  stats: q.stats.map((x, n) => (n === i ? { ...x, stat: e.target.value } : x)),
                })
              }
            >
              {statKeys.map((k) => (
                <option key={k} value={k}>
                  {statName(k)}
                </option>
              ))}
            </select>
            <input
              data-auction-stat-min={i}
              type="number"
              min={0}
              inputMode="numeric"
              aria-label={t('auction.ui.min')}
              placeholder={t('auction.ui.min')}
              style={{ ...field, width: 70 }}
              value={st.min || ''}
              onChange={(e) =>
                set({
                  stats: q.stats.map((x, n) => (n === i ? { ...x, min: num(e.target.value) } : x)),
                })
              }
            />
            <button
              type="button"
              style={small}
              aria-label={t('auction.ui.remove')}
              onClick={() => set({ stats: q.stats.filter((_, n) => n !== i) })}
            >
              ×
            </button>
          </span>
        ))}
        {q.stats.length < 4 && statKeys.length > 0 && (
          <button
            id="auction-add-stat"
            type="button"
            style={{ ...small, justifySelf: 'start' }}
            onClick={() => set({ stats: [...q.stats, { stat: statKeys[0]!, min: 1 }] })}
          >
            {t('auction.ui.add_stat')}
          </button>
        )}
      </div>
      <div style={label}>
        {t('auction.ui.price')}
        {range(
          'price',
          q.minPrice,
          q.maxPrice,
          (v) => set({ minPrice: v }),
          (v) => set({ maxPrice: v }),
        )}
      </div>
      <label style={{ ...label, display: 'flex', alignItems: 'center', gap: 6, color: theme.text }}>
        <input
          id="auction-each"
          type="checkbox"
          checked={q.each}
          onChange={(e) => set({ each: e.target.checked })}
        />
        {t('auction.ui.price_each')}
      </label>
      <label style={label}>
        {t('auction.ui.seller')}
        <input
          id="auction-seller"
          type="text"
          maxLength={30}
          style={field}
          value={q.seller}
          onChange={(e) => set({ seller: e.target.value })}
        />
      </label>
      <div style={{ display: 'flex', gap: 6, gridColumn: '1 / -1' }}>
        <button id="auction-apply" type="button" style={primary} onClick={() => props.onApply(q)}>
          {t('auction.ui.apply')}
        </button>
        <button
          id="auction-reset"
          type="button"
          style={small}
          onClick={() =>
            props.onApply({ ...EMPTY_QUERY, text: q.text, category: q.category, sub: q.sub })
          }
        >
          {t('auction.ui.reset')}
        </button>
      </div>
    </div>
  );
}

/** One listing as a tile: the big icon in its grade's frame, the name, the price, time left. */
function Tile(props: { row: ListingView; onPick(): void }) {
  const r = props.row;
  const color = gradeColor(r.grade);
  return (
    <button
      type="button"
      data-auction-row={r.id}
      data-auction-item={r.itemId}
      aria-label={t(r.name)}
      style={{
        display: 'grid',
        justifyItems: 'center',
        gap: 3,
        padding: 6,
        minWidth: 0,
        font: `12px ${theme.readFont}`,
        color: theme.text,
        background: mix(theme.panel, 90),
        border: `1px solid ${theme.edge}`,
        borderRadius: 6,
        cursor: 'pointer',
      }}
      onPointerEnter={(e) => {
        const state = cardState();
        if (!state || e.pointerType !== 'mouse') return;
        const rect = e.currentTarget.getBoundingClientRect();
        useItemTip.setState({
          tip: { lines: tipOf(asHeld(r), state).lines, x: rect.left, y: rect.bottom + 4 },
        });
      }}
      onPointerLeave={() => useItemTip.setState({ tip: null })}
      onClick={() => {
        useItemTip.setState({ tip: null });
        props.onPick();
      }}
    >
      <BigIcon def={r} grade={r.grade} quantity={r.quantity} />
      <b
        style={{
          width: '100%',
          textAlign: 'center',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          color: color === theme.edge ? theme.text : color,
        }}
      >
        {t(r.name)}
      </b>
      <span data-auction-price={r.price} style={{ color: theme.accent, fontWeight: 700 }}>
        {formatNumber(r.price)}
      </span>
      {r.quantity > 1 && (
        <span style={muted}>
          {t('auction.ui.each', { price: formatNumber(Math.round(r.price / r.quantity)) })}
        </span>
      )}
      <span style={muted}>{left(r.left)}</span>
    </button>
  );
}

/** The picked listing: its card, the try-on, the price chart, and Buy with a confirmation. */
function Chosen(props: { row: ListingView; onBack(): void; onBought(): void }) {
  const client = useAuction((s) => s.client)!;
  const history = useAuction((s) => s.state.history);
  const r = props.row;
  const [asking, setAsking] = useState(false);
  useEffect(() => client.history(r.itemId), [client, r.itemId]);
  const state = cardState();
  const lines = state ? tipOf(asHeld(r), state).lines : [];
  const wearable = r.look.some((l) => l.part);
  const color = gradeColor(r.grade);
  return (
    <div id="auction-chosen" style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'grid', gap: 6, justifyItems: 'center', alignContent: 'start' }}>
          <BigIcon def={r} grade={r.grade} quantity={r.quantity} size={BIG + 16} />
          {wearable && <TryOn look={r.look} />}
        </div>
        <div
          id="auction-card"
          style={{ flex: '1 1 200px', minWidth: 0, display: 'grid', gap: 2, fontSize: 12 }}
        >
          {lines.map((l, i) => (
            <span
              key={i}
              style={{
                color: i === 0 && color !== theme.edge ? color : undefined,
                fontWeight: i === 0 ? 700 : undefined,
                fontSize: i === 0 ? 14 : undefined,
              }}
            >
              {l.text}
            </span>
          ))}
          <span style={muted}>
            {r.seller ? `${t('auction.ui.seller')}: ${r.seller} · ` : ''}
            {left(r.left)}
          </span>
        </div>
        <div style={{ flex: '1 1 220px', minWidth: 0, display: 'grid', gap: 4 }}>
          {history?.itemId === r.itemId && <PriceChart />}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 16, fontWeight: 700, color: theme.accent }}>
          {formatNumber(r.price)}
        </span>
        {r.quantity > 1 && (
          <span style={muted}>
            {t('auction.ui.each', { price: formatNumber(Math.round(r.price / r.quantity)) })}
          </span>
        )}
        {!asking ? (
          <button
            type="button"
            data-auction-buy={r.id}
            style={primary}
            disabled={!r.seller}
            onClick={() => setAsking(true)}
          >
            {t('auction.ui.buy')}
          </button>
        ) : (
          <span
            id="auction-buy-ask"
            role="alertdialog"
            style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}
          >
            <span>
              {t('auction.ui.buy_ask', {
                item: t(r.name),
                quantity: r.quantity,
                price: formatNumber(r.price),
              })}
            </span>
            <button
              id="auction-buy-yes"
              type="button"
              style={primary}
              onClick={() => {
                client.buy(r.id);
                setAsking(false);
                setTimeout(props.onBought, 300);
              }}
            >
              {t('auction.ui.yes')}
            </button>
            <button
              id="auction-buy-no"
              type="button"
              style={small}
              onClick={() => setAsking(false)}
            >
              {t('auction.ui.no')}
            </button>
          </span>
        )}
        <button
          id="auction-back"
          type="button"
          style={{ ...small, marginLeft: 'auto' }}
          onClick={props.onBack}
        >
          {t('auction.ui.back_results')}
        </button>
      </div>
    </div>
  );
}

/** The player's own character wearing the listing's look (the art is the packs'). */
function TryOn(props: { look: ListingView['look'] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let tries = 0;
    const id = setInterval(() => {
      const c = canvas.current;
      if (c && paintTryOn(c, props.look)) {
        setReady(true);
        clearInterval(id);
      } else if (++tries > 40) clearInterval(id);
    }, 100);
    return () => clearInterval(id);
  }, [props.look]);
  return (
    <figure style={{ margin: 0, display: 'grid', justifyItems: 'center', gap: 2 }}>
      <canvas
        id="auction-try-on"
        ref={canvas}
        data-ready={ready ? 'yes' : 'no'}
        style={{
          width: 96,
          height: 96,
          imageRendering: 'pixelated',
          background: mix(theme.panel, 80),
          border: `1px solid ${theme.edge}`,
          borderRadius: 6,
        }}
      />
      <figcaption style={muted}>{t('auction.ui.try_on')}</figcaption>
    </figure>
  );
}

/** The latest sales as a line, a unit's price each, with lowest, average and last. */
function PriceChart() {
  const h = useAuction((s) => s.state.history);
  if (!h) return null;
  if (h.sales === 0) {
    return (
      <p id="auction-history" style={muted}>
        {t('auction.ui.no_history')}
      </p>
    );
  }
  const W = 220;
  const H = 70;
  const prices = h.points.map((p) => p.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const span = Math.max(1, hi - lo);
  const x = (i: number) => (prices.length === 1 ? W / 2 : (i / (prices.length - 1)) * (W - 8) + 4);
  const y = (v: number) => H - 6 - ((v - lo) / span) * (H - 12);
  const line = prices.map((p, i) => `${x(i)},${y(p)}`).join(' ');
  return (
    <div id="auction-history" style={{ display: 'grid', gap: 2 }}>
      <svg
        id="auction-chart"
        role="img"
        aria-label={t('auction.ui.chart')}
        viewBox={`0 0 ${W} ${H}`}
        style={{
          width: '100%',
          maxWidth: W,
          height: H,
          background: mix(theme.panel, 85),
          borderRadius: 4,
        }}
      >
        <line
          x1={0}
          x2={W}
          y1={y(h.average)}
          y2={y(h.average)}
          stroke={theme.muted}
          strokeDasharray="3 3"
        />
        <polyline points={line} fill="none" stroke={theme.accent} strokeWidth={2} />
        {prices.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p)} r={2.5} fill={theme.accent} />
        ))}
      </svg>
      <span style={muted}>
        {t('auction.ui.history', {
          last: formatNumber(h.last),
          low: formatNumber(h.low),
          average: formatNumber(h.average),
          sales: h.sales,
        })}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- sell

function Sell(props: {
  picked: { tab: string; slot: number } | null;
  onPick(p: { tab: string; slot: number }): void;
}) {
  const client = useAuction((s) => s.client)!;
  const rules = useAuction((s) => s.state.rules);
  const history = useAuction((s) => s.state.history);
  const bag = useInventory((s) => s.state);
  const [quantity, setQuantity] = useState(1);
  const [price, setPrice] = useState(0);
  const items = (bag?.items ?? []).filter((i) => i.place === 'bag' && i.quantity > 0);
  const held = props.picked
    ? items.find((i) => i.tab === props.picked!.tab && i.slot === props.picked!.slot)
    : undefined;
  const def = held ? bag?.defs.get(held.item) : undefined;
  const heldId = held?.id;
  const heldItem = held?.item;
  const heldQuantity = held?.quantity;
  useEffect(() => {
    if (heldId === undefined || heldItem === undefined) return;
    setQuantity(heldQuantity ?? 1);
    client.history(heldItem);
    // A new pick only: the quantity follows the pick, not every bag change.
  }, [heldId]);
  const fee = price > 0 ? feeFor(price, rules) : 0;
  const tax = taxFor(price, rules.taxRate);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <p style={muted}>{t('auction.ui.pick')}</p>
      <div
        id="auction-bag"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 4,
          maxHeight: SLOT * 3 + 12,
          overflowY: 'auto',
          padding: 4,
          border: `1px solid ${theme.edge}`,
          borderRadius: 6,
        }}
      >
        {items.map((i) => {
          const d = bag?.defs.get(i.item);
          const on = held?.id === i.id;
          return (
            <button
              key={i.id}
              type="button"
              data-auction-bag={i.item}
              aria-pressed={on}
              title={d ? t(d.name) : ''}
              aria-label={d ? t(d.name) : ''}
              style={{
                position: 'relative',
                width: SLOT,
                height: SLOT,
                padding: 0,
                display: 'grid',
                placeItems: 'center',
                background: mix(theme.panel, 80),
                border: `2px solid ${on ? theme.accent : gradeColor(i.grade)}`,
                borderRadius: 4,
                cursor: 'pointer',
              }}
              onClick={() => props.onPick({ tab: i.tab, slot: i.slot })}
            >
              {d && <Icon def={d} />}
              <Count n={i.quantity} />
            </button>
          );
        })}
      </div>
      {held && def && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <BigIcon def={def} grade={held.grade} quantity={held.quantity} />
          <div style={{ flex: '1 1 220px', display: 'grid', gap: 6 }}>
            <b id="auction-sell-name">{t(def.name)}</b>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {held.quantity > 1 && (
                <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <span>{t('auction.ui.quantity')}</span>
                  <input
                    id="auction-quantity"
                    type="number"
                    min={1}
                    max={held.quantity}
                    inputMode="numeric"
                    style={{ ...field, width: 70 }}
                    value={quantity}
                    onChange={(e) =>
                      setQuantity(
                        Math.min(
                          held.quantity,
                          Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        ),
                      )
                    }
                  />
                </label>
              )}
              <label style={{ display: 'flex', gap: 4, alignItems: 'center', flex: 1 }}>
                <span>{t('auction.ui.price')}</span>
                <input
                  id="auction-price"
                  type="number"
                  min={1}
                  inputMode="numeric"
                  style={{ ...field, flex: 1, minWidth: 80 }}
                  value={price || ''}
                  onChange={(e) => setPrice(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                />
              </label>
            </div>
            <p id="auction-fee" style={muted}>
              {t('auction.ui.fee', { fee: formatNumber(fee), hours: rules.hours })}
            </p>
            {rules.taxRate > 0 && price > 0 && (
              <p id="auction-tax" style={muted}>
                {t('auction.ui.tax', {
                  rate: (rules.taxRate / 100).toFixed(2),
                  get: formatNumber(price - tax),
                })}
              </p>
            )}
            <button
              id="auction-list"
              type="button"
              style={{ ...primary, justifySelf: 'start' }}
              disabled={price < 1}
              onClick={() => {
                client.list(held.tab, held.slot, quantity, price);
                setPrice(0);
              }}
            >
              {t('auction.ui.list')}
            </button>
          </div>
          <div style={{ flex: '1 1 220px' }}>{history?.itemId === held.item && <PriceChart />}</div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- mine

function Mine() {
  const client = useAuction((s) => s.client)!;
  const mine = useAuction((s) => s.state.mine);
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'grid', gap: 4, maxHeight: 380, overflowY: 'auto' }}>
        {mine.rows.length === 0 && <p style={muted}>{t('auction.ui.nothing')}</p>}
        {mine.rows.map((r) => (
          <MineRow
            key={r.id}
            row={r}
            action={
              r.status === 'active' ? (
                <button
                  type="button"
                  data-auction-cancel={r.id}
                  style={small}
                  onClick={() => client.cancel(r.id)}
                >
                  {t('auction.ui.cancel')}
                </button>
              ) : undefined
            }
          />
        ))}
      </div>
      <p style={muted}>{t('auction.ui.mine_note')}</p>
    </div>
  );
}

function MineRow(props: { row: ListingView; action?: ReactNode }) {
  const r = props.row;
  return (
    <div
      data-auction-mine={r.id}
      style={{
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        padding: 4,
        border: `1px solid ${theme.edge}`,
        borderRadius: 6,
        background: mix(theme.panel, 92),
      }}
    >
      <button
        type="button"
        aria-label={t(r.name)}
        style={{ padding: 0, background: 'none', border: 0, cursor: 'pointer' }}
        onClick={() => {
          const state = cardState();
          if (state) showItemCard(asHeld(r), state, []);
        }}
      >
        <BigIcon def={r} grade={r.grade} quantity={r.quantity} size={SLOT + 8} />
      </button>
      <div style={{ flex: 1, minWidth: 0, display: 'grid', fontSize: 12 }}>
        <b style={{ overflowWrap: 'anywhere' }}>{t(r.name)}</b>
        <span style={{ color: theme.accent }}>{formatNumber(r.price)}</span>
        <span style={muted}>
          {r.status === 'active' ? left(r.left) : t(`auction.ui.status_${r.status}`)}
        </span>
      </div>
      {props.action}
    </div>
  );
}

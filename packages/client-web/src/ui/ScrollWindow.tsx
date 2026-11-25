import { useEffect, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Asked, EnhancementState, Role } from '@mmorpg/module-enhancement/client';
import type { HeldItem, InventoryState } from '@mmorpg/module-inventory/client';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useInventory } from '../game/inventory.js';
import { isTyping } from '../controls.js';
import { statName } from '../game/player-windows.js';
import { useScrolls } from '../game/scrolls.js';
import { keyBindings } from '../store.js';
import { GameWindow } from './GameWindow.js';
import { keyLabel, useKeys } from './keys.js';
import { draggedItem, Icon, on, SLOT, small, TOP } from './InventoryWindows.js';
import { safe, theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

/** A finger needs more room than a pointer (B5.9c): buttons grow on a phone. */
const TAP: CSSProperties = { minHeight: 36, padding: '6px 12px' };

const section: CSSProperties = { display: 'grid', gap: 4 };
const heading: CSSProperties = { color: theme.muted, fontSize: 12 };

/** Where an item is, as a request names it: a bag slot, or the equipment slot it is worn in. */
const spotOf = (i: HeldItem) =>
  i.place === 'worn' ? { where: 1, tab: i.tab, slot: 0 } : { where: 0, tab: i.tab, slot: i.slot };

const nameOf = (id: number, inv: InventoryState): string => {
  const key = inv.defs.get(id)?.name ?? '';
  return (key && t(key)) || `#${id}`;
};

/** The item (bag or worn) a drag started from. */
function heldFrom(inv: InventoryState): HeldItem | undefined {
  const from = draggedItem();
  if (!from) return undefined;
  return inv.items.find((i) =>
    from.from === 'bag'
      ? i.place === 'bag' && i.tab === from.tab && i.slot === from.slot
      : from.from === 'worn' && i.place === 'worn' && i.tab === from.slot,
  );
}

/** What the latest answer says, as a line of text. */
function noticeOf(state: EnhancementState, inv: InventoryState) {
  if (state.refused && (!state.result || state.refused.at >= state.result.at)) {
    return { text: t(state.refused.messageKey, state.refused.params), tone: 'refused' };
  }
  const r = state.result;
  if (!r) return null;
  const gear = nameOf(r.item, inv);
  const kind = r.kind === 'fail' && r.slotsAfter < r.slotsBefore ? 'fail_slot' : r.kind;
  return {
    text: t(`enhancement.result.${kind}`, {
      gear,
      gain: formatNumber(r.gain),
      stat: statName(r.stat),
    }),
    tone: r.kind === 'success' || r.kind === 'restored' || r.kind === 'reset' ? 'good' : 'bad',
  };
}

/** The numbers the server previewed for the pick, in plain words. */
function Odds({ state }: { state: EnhancementState }) {
  const o = state.odds;
  if (!o) return <span style={{ color: theme.muted }}>{t('enhancement.ui.hint')}</span>;
  if (!o.ok) {
    return (
      <span style={{ color: theme.notice }}>
        {t(o.messageKey, Object.fromEntries(o.params.map((p) => [p.key, p.value])))}
      </span>
    );
  }
  const num = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
  if (o.kind === 2) {
    return <span>{t('enhancement.ui.reset_odds', { original: o.original })}</span>;
  }
  if (o.kind === 1) {
    return (
      <div style={{ display: 'grid', gap: 2 }}>
        <span>
          {t('enhancement.ui.restore_odds', { percent: num(o.success), original: o.original })}
        </span>
        <span>{t('enhancement.ui.slots', { slots: o.slots })}</span>
      </div>
    );
  }
  const cost =
    o.fail === 0
      ? t('enhancement.ui.cost_never')
      : o.destroy > 0
        ? t(o.usesSlot ? 'enhancement.ui.cost_destroy_slot' : 'enhancement.ui.cost_destroy', {
            percent: num(o.destroy),
            lose: num(o.lose),
          })
        : t(o.usesSlot ? 'enhancement.ui.cost_slot' : 'enhancement.ui.cost_none');
  return (
    <div style={{ display: 'grid', gap: 2 }}>
      <span data-line="success">{t('enhancement.ui.success', { percent: num(o.success) })}</span>
      <span data-line="fail">{t('enhancement.ui.fail', { percent: num(o.fail) })}</span>
      <span data-line="gain">
        {t('enhancement.ui.gain', { gain: num(o.gain), stat: statName(o.stat) })}
      </span>
      <span data-line="level">
        {t('enhancement.ui.level', { level: o.level })} ·{' '}
        {t('enhancement.ui.slots', { slots: o.slots })}
      </span>
      <span
        data-line="cost"
        style={{
          color: o.destroy > 0 ? theme.notice : theme.text,
          fontWeight: o.destroy > 0 ? 700 : 400,
        }}
      >
        {cost}
      </span>
      <span style={{ color: theme.muted }}>{t('enhancement.ui.spent')}</span>
    </div>
  );
}

/** A row of the items a list offers: click one to pick it. */
function Choices(props: {
  items: HeldItem[];
  inv: InventoryState;
  picked: (id: number) => boolean;
  onPick(id: number): void;
  what: string;
}) {
  const tap = useTouchLayout();
  if (props.items.length === 0) {
    return <span style={{ color: theme.muted }}>{t('enhancement.ui.none')}</span>;
  }
  return (
    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      {props.items.map((i) => {
        const def = props.inv.defs.get(i.item);
        const picked = props.picked(i.id);
        return (
          <button
            key={i.id}
            type="button"
            data-scroll-pick={props.what}
            data-instance={i.id}
            data-item={i.item}
            data-picked={picked ? '1' : '0'}
            data-worn={i.place === 'worn' ? '1' : '0'}
            title={nameOf(i.item, props.inv)}
            style={{
              ...small,
              width: SLOT + 6,
              height: SLOT + 6,
              minWidth: tap ? 44 : undefined,
              minHeight: tap ? 44 : undefined,
              padding: 0,
              position: 'relative',
              display: 'grid',
              placeItems: 'center',
              borderColor: picked ? theme.accent : theme.edge,
            }}
            onClick={() => props.onPick(i.id)}
          >
            {def && <Icon def={def} />}
            {i.quantity > 1 && (
              <span style={{ position: 'absolute', right: 2, bottom: 0, fontSize: 10 }}>
                {i.quantity}
              </span>
            )}
            {i.place === 'worn' && (
              <span
                style={{ position: 'absolute', left: 2, top: 0, fontSize: 9, color: theme.muted }}
              >
                E
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The scroll window (B6.5), opened by a scroll smith: pick a scroll (or drag it in from the bag), a piece of gear and
 * helpers, read the odds and what failing costs (the server's numbers for this one pick), and
 * use it. The result is told in plain words under the buttons. The server decides every
 * number and refusal.
 */
export function ScrollWindow() {
  const { client, state, open, scroll, gear, helpers } = useScrolls(
    useShallow((s) => ({
      client: s.client,
      state: s.state,
      open: s.open,
      scroll: s.scroll,
      gear: s.gear,
      helpers: s.helpers,
    })),
  );
  const inv = useInventory((s) => s.state);
  const phone = useTouchLayout();
  useStrings();
  useKeys();
  // The menu button's key (only when the `menuButton` setting is on).
  const menuButton = state?.menuButton === true;
  useEffect(() => {
    if (!client || !menuButton) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'scrolls') useScrolls.getState().toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client, menuButton]);
  const items = inv?.items.filter((i) => i.quantity > 0) ?? [];
  const find = (id: number | null) => (id === null ? undefined : items.find((i) => i.id === id));
  const role = (i: HeldItem): Role | undefined => state?.roles.get(i.item);
  const scrollItem = find(scroll);
  const gearItem = find(gear);
  const helperItems = helpers.map(find).filter((i): i is HeldItem => i !== undefined);
  const ask: Asked | null =
    scrollItem && gearItem
      ? {
          main: spotOf(scrollItem),
          target: spotOf(gearItem),
          supports: helperItems.map(spotOf),
        }
      : null;
  const askKey = ask ? JSON.stringify(ask) : '';

  // Whatever was picked and is gone now (used up, destroyed, moved off) is let go.
  const gone = (id: number | null) => id !== null && !items.some((i) => i.id === id);
  useEffect(() => {
    if (!open || !inv) return;
    const ui = useScrolls.getState();
    if (gone(ui.scroll)) ui.pickScroll(null);
    if (gone(ui.gear)) ui.pickGear(null);
    for (const h of ui.helpers) if (gone(h)) ui.toggleHelper(h);
  }, [open, inv]);

  // Every pick is previewed: the server answers with the numbers for it.
  useEffect(() => {
    if (!open || !client) return;
    if (ask) client.preview(ask);
    else client.clear();
    // After every answer too: the level, the slots and so the odds may have changed.
  }, [open, client, askKey, state?.result?.at, state?.refused?.at]);

  if (!client || !state || !inv || !open) return null;
  const ui = useScrolls.getState();
  const notice = noticeOf(state, inv);
  const scrolls = items.filter(
    (i) => i.place === 'bag' && ['scroll', 'restore', 'reset'].includes(role(i) ?? ''),
  );
  const helpersAvailable = items.filter((i) => i.place === 'bag' && role(i) === 'helper');
  const gearAvailable = items.filter(
    (i) => (i.place === 'bag' || i.place === 'worn') && inv.defs.get(i.item)?.kind === 'equipment',
  );
  const odds = state.odds;
  const use = odds?.ok
    ? odds.kind === 1
      ? 'enhancement.ui.use_restore'
      : odds.kind === 2
        ? 'enhancement.ui.use_reset'
        : 'enhancement.ui.use'
    : 'enhancement.ui.use';
  const tap = phone ? TAP : {};
  const drop = (e: React.DragEvent) => {
    e.preventDefault();
    const dragged = heldFrom(inv);
    if (!dragged) return;
    const r = role(dragged);
    if (r === 'helper') {
      if (!helpers.includes(dragged.id)) ui.toggleHelper(dragged.id);
    } else if (r) ui.pickScroll(dragged.id);
    else if (inv.defs.get(dragged.item)?.kind === 'equipment') ui.pickGear(dragged.id);
  };
  return (
    <GameWindow
      id="scrolls"
      name="scrolls"
      title={
        menuButton
          ? `${t('enhancement.ui.title')} (${keyLabel(keyBindings.keys('scrolls')[0])})`
          : t('enhancement.ui.title')
      }
      titleId="scrolls-title"
      closeId="scrolls-close"
      closeLabel={t('enhancement.ui.close')}
      width={420}
      home={{ top: TOP, left: `calc(${safe.left} + 200px)` }}
      attrs={{ busy: state.busy ? '1' : '0' }}
      onClose={() => ui.toggle(false)}
    >
      <div
        id="scrolls-body"
        style={{ display: 'grid', gap: 10 }}
        onDragOver={(e) => draggedItem() && e.preventDefault()}
        onDrop={drop}
      >
        <div style={section}>
          <span style={heading}>{t('enhancement.ui.scroll')}</span>
          <Choices
            what="scroll"
            items={scrolls}
            inv={inv}
            picked={(id) => id === scroll}
            onPick={(id) => ui.pickScroll(id === scroll ? null : id)}
          />
        </div>
        <div style={section}>
          <span style={heading}>{t('enhancement.ui.gear')}</span>
          <Choices
            what="gear"
            items={gearAvailable}
            inv={inv}
            picked={(id) => id === gear}
            onPick={(id) => ui.pickGear(id === gear ? null : id)}
          />
        </div>
        {helpersAvailable.length > 0 && (
          <div style={section}>
            <span style={heading}>{t('enhancement.ui.helpers')}</span>
            <Choices
              what="helper"
              items={helpersAvailable}
              inv={inv}
              picked={(id) => helpers.includes(id)}
              onPick={(id) => ui.toggleHelper(id)}
            />
          </div>
        )}
        <div
          id="scroll-odds"
          data-ok={odds?.ok ? '1' : '0'}
          data-success={odds?.ok ? odds.success : ''}
          data-destroy={odds?.ok ? odds.destroy : ''}
          style={{ minHeight: 60, padding: 6, border: `1px solid ${theme.line}`, borderRadius: 4 }}
        >
          <Odds state={state} />
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            id="scroll-use"
            style={{ ...on, ...tap }}
            disabled={!ask || !odds?.ok || state.busy}
            onClick={() => ask && client.apply(ask)}
          >
            {t(use)}
          </button>
          <button
            type="button"
            id="scroll-clear"
            style={{ ...small, ...tap }}
            onClick={() => ui.clearPicks()}
          >
            {t('enhancement.ui.clear')}
          </button>
        </div>
        <div
          id="scroll-status"
          role="status"
          data-tone={notice?.tone ?? ''}
          data-outcome={state.result?.kind ?? ''}
          style={{
            minHeight: 18,
            fontWeight: 700,
            color: notice?.tone === 'good' ? '#7ddc8b' : notice ? theme.notice : theme.text,
          }}
        >
          {notice?.text ?? ''}
        </div>
      </div>
    </GameWindow>
  );
}

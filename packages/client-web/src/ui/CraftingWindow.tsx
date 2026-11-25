import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { CraftRecipe, CraftState } from '@mmorpg/module-crafting/client';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useCrafting, type CraftTab } from '../game/crafting.js';
import { useInventory } from '../game/inventory.js';
import { Icon, on, SLOT, small, TOP } from './InventoryWindows.js';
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

/** An item's name: from the window's own list, else the bag's. */
function nameOf(item: number, state: CraftState): string {
  const inBag = useInventory.getState().state?.defs.get(item);
  const key = state.defs.get(item)?.name ?? inBag?.name ?? '';
  return (key && t(key)) || `#${item}`;
}

function iconOf(item: number, state: CraftState) {
  return state.defs.get(item) ?? useInventory.getState().state?.defs.get(item);
}

/** What a recipe is called: its own name, else its product's. */
function recipeName(r: CraftRecipe, state: CraftState): string {
  return (r.name && t(r.name)) || nameOf(r.product, state);
}

function professionName(id: number, state: CraftState): string {
  const p = state.professions.find((q) => q.id === id) ?? state.levels.find((q) => q.id === id);
  return (p?.name && t(p.name)) || `#${id}`;
}

/** What the latest answer says, as a line of text. */
export function noticeOf(state: CraftState): { text: string; refused: boolean; at: number } | null {
  if (state.refused && (!state.done || state.refused.at >= state.done.at)) {
    return {
      text: t(state.refused.messageKey, state.refused.params),
      refused: true,
      at: state.refused.at,
    };
  }
  const d = state.done;
  if (!d || d.kind === 'repeated') return null;
  const first = d.results[0];
  let text: string;
  if (d.kind === 'crafted') {
    text = t('crafting.done.crafted', {
      quantity: formatNumber(first?.quantity ?? 0),
      item: first ? nameOf(first.item, state) : '',
    });
  } else if (d.kind === 'failed') {
    text = t('crafting.done.failed');
  } else if (d.kind === 'gathered') {
    text = t('crafting.done.gathered', {
      quantity: formatNumber(first?.quantity ?? 0),
      item: first ? nameOf(first.item, state) : '',
    });
  } else {
    text =
      d.results.length > 0
        ? t('crafting.done.disassembled', {
            items: d.results.map((r) => `${r.quantity} x ${nameOf(r.item, state)}`).join(', '),
          })
        : t('crafting.done.disassembled_nothing');
  }
  if (d.levelUp > 0) {
    text += ` ${t('crafting.done.level_up', { profession: professionName(d.profession, state), level: d.levelUp })}`;
  }
  return { text, refused: false, at: d.at };
}

/** The bar for a craft or a gather that takes time. */
function WorkBar({ state }: { state: CraftState }) {
  const work = state.work;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!work) return;
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [work]);
  if (!work) return null;
  const share = work.durationMs > 0 ? Math.min(1, (now - work.startedAt) / work.durationMs) : 1;
  return (
    <div
      id="crafting-bar"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      data-kind={work.kind}
      style={{
        marginTop: 8,
        height: 10,
        background: theme.field,
        border: `1px solid ${theme.line}`,
      }}
    >
      <div style={{ width: `${share * 100}%`, height: '100%', background: theme.accent }} />
    </div>
  );
}

function RecipesTab({ state }: { state: CraftState }) {
  const client = useCrafting((s) => s.client)!;
  const selected = useCrafting((s) => s.recipe);
  const tap = useTouchLayout() ? TAP : {};
  const [only, setOnly] = useState(0);
  const shown = state.recipes.filter((r) => only === 0 || r.profession === only);
  const crafting = state.professions.filter((p) => p.kind === 'crafting');
  const recipe = state.recipes.find((r) => r.id === selected);
  const blocked = recipe?.block !== 'none';
  return (
    <>
      {crafting.length > 1 && (
        <div style={{ display: 'flex', gap: 4, marginBottom: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-profession-filter="0"
            style={{ ...(only === 0 ? on : small), ...tap }}
            onClick={() => setOnly(0)}
          >
            {t('crafting.ui.all')}
          </button>
          {crafting.map((p) => (
            <button
              key={p.id}
              type="button"
              data-profession-filter={p.id}
              style={{ ...(only === p.id ? on : small), ...tap }}
              onClick={() => setOnly(p.id)}
            >
              {professionName(p.id, state)}
            </button>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {shown.map((r) => {
          const d = iconOf(r.product, state);
          return (
            <button
              key={r.id}
              type="button"
              data-recipe={r.id}
              data-product={r.product}
              data-block={r.block}
              data-affordable={r.affordable ? '1' : '0'}
              data-selected={r.id === selected ? '1' : '0'}
              style={{
                ...row,
                ...tap,
                opacity: r.block === 'none' && r.affordable ? 1 : 0.55,
                borderColor: r.id === selected ? theme.accent : theme.line,
              }}
              onClick={() => client && useCrafting.getState().pick(r.id)}
            >
              <span style={{ display: 'grid', placeItems: 'center' }}>{d && <Icon def={d} />}</span>
              <span>
                <strong>{recipeName(r, state)}</strong>
                {r.quantity > 1 && <span style={{ color: theme.muted }}> x{r.quantity}</span>}
                <br />
                <span style={{ color: theme.muted }}>
                  {professionName(r.profession, state)} ·{' '}
                  {t('crafting.ui.level', { level: r.level })}
                </span>
              </span>
            </button>
          );
        })}
        {shown.length === 0 && (
          <span style={{ color: theme.muted }}>{t('crafting.ui.no_recipes')}</span>
        )}
      </div>
      <div id="crafting-details" style={{ marginTop: 8, minHeight: 60 }}>
        {!recipe && <span style={{ color: theme.muted }}>{t('crafting.ui.pick_recipe')}</span>}
        {recipe && (
          <>
            <div>
              <strong>{t('crafting.ui.needs')}</strong>
              {recipe.ingredients.map((i) => {
                const short = i.have < i.need;
                return (
                  <div
                    key={i.item}
                    data-ingredient={i.item}
                    data-short={short ? '1' : '0'}
                    style={{ color: short ? theme.notice : theme.text }}
                  >
                    {nameOf(i.item, state)}: {t('crafting.ui.have', { have: i.have, need: i.need })}
                    {short && ` · ${t('crafting.ui.missing')}`}
                  </div>
                );
              })}
              {recipe.gold > 0 && (
                <div
                  data-gold-short={state.gold < recipe.gold ? '1' : '0'}
                  style={{ color: state.gold < recipe.gold ? theme.notice : theme.text }}
                >
                  {t('crafting.ui.cost', { gold: formatNumber(recipe.gold) })}
                </div>
              )}
            </div>
            <div style={{ color: theme.muted, marginTop: 4 }}>
              {[
                recipe.craftMs > 0
                  ? t('crafting.ui.time', { seconds: (recipe.craftMs / 1000).toFixed(1) })
                  : '',
                recipe.success < 100 ? t('crafting.ui.chance', { percent: recipe.success }) : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
            {recipe.block === 'level' && (
              <div data-locked-text style={{ color: theme.notice }}>
                {t('crafting.ui.requires', {
                  profession: professionName(recipe.profession, state),
                  level: recipe.level,
                })}
              </div>
            )}
            {recipe.block === 'locked' && (
              <div data-locked-text style={{ color: theme.notice }}>
                {(recipe.lockedText && t(recipe.lockedText)) || t('crafting.error.locked')}
              </div>
            )}
          </>
        )}
      </div>
      <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
        <button
          id="crafting-craft"
          type="button"
          style={{ ...on, ...tap }}
          disabled={!recipe || blocked || !recipe.affordable || state.work !== null || state.busy}
          onClick={() => recipe && client.craft(recipe.id)}
        >
          {t('crafting.ui.craft')}
        </button>
        {state.work && (
          <button
            id="crafting-cancel"
            type="button"
            style={{ ...small, ...tap }}
            onClick={() => client.cancel()}
          >
            {t('crafting.ui.cancel')}
          </button>
        )}
      </div>
    </>
  );
}

function TakeApartTab({ state }: { state: CraftState }) {
  const client = useCrafting((s) => s.client)!;
  const tap = useTouchLayout() ? TAP : {};
  const inv = useInventory((s) => s.state);
  const [selected, setSelected] = useState<string | null>(null);
  // Gear that asks twice: the first tap arms the button, the second takes it apart.
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  const gear = state.gear;
  const held = gear.find((i) => `${i.tab}/${i.slot}` === selected);
  const key = held ? `${held.tab}/${held.slot}` : null;
  const confirming = held?.risky === true && armed === key;
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {gear.map((i) => {
          const d = inv?.defs.get(i.item) ?? state.defs.get(i.item);
          const k = `${i.tab}/${i.slot}`;
          return (
            <button
              key={k}
              type="button"
              data-slot={i.slot}
              data-tab={i.tab}
              data-item={i.item}
              data-table={i.hasTable ? '1' : '0'}
              data-selected={k === selected ? '1' : '0'}
              style={{
                ...row,
                ...tap,
                opacity: i.hasTable ? 1 : 0.55,
                borderColor: k === selected ? theme.accent : theme.line,
              }}
              onClick={() => {
                setSelected(k);
                setArmed(null);
              }}
            >
              <span style={{ display: 'grid', placeItems: 'center' }}>{d && <Icon def={d} />}</span>
              <span>
                <strong>{nameOf(i.item, state)}</strong>
                {i.upgrades > 0 && <span style={{ color: theme.muted }}> +{i.upgrades}</span>}
                {!i.hasTable && (
                  <>
                    <br />
                    <span style={{ color: theme.muted }}>{t('crafting.ui.no_table')}</span>
                  </>
                )}
              </span>
            </button>
          );
        })}
        {gear.length === 0 && (
          <span style={{ color: theme.muted }}>{t('crafting.ui.nothing_gear')}</span>
        )}
      </div>
      <div id="crafting-preview" style={{ marginTop: 8, minHeight: 40 }}>
        {held && held.hasTable && (
          <>
            <div
              data-fee={held.gold}
              style={{ color: state.gold < held.gold ? theme.notice : theme.text }}
            >
              {t('crafting.ui.fee', { gold: formatNumber(held.gold) })}
            </div>
            <strong>{t('crafting.ui.gives')}</strong>
            {held.results.map((r) => (
              <div key={r.item} data-result={r.item} data-chance={r.chance}>
                {r.min === r.max ? r.min : `${r.min}-${r.max}`} x {nameOf(r.item, state)}
                {r.chance < 100 && ` · ${t('crafting.ui.chance', { percent: r.chance })}`}
              </div>
            ))}
            {held.results.length === 0 && (
              <div style={{ color: theme.muted }}>{t('crafting.ui.gives_nothing')}</div>
            )}
          </>
        )}
        {held && !held.hasTable && (
          <span style={{ color: theme.muted }}>{t('crafting.ui.no_table')}</span>
        )}
      </div>
      <div style={{ marginTop: 8, display: 'flex', gap: 6, alignItems: 'center' }}>
        <button
          id="crafting-take-apart"
          type="button"
          data-confirm={confirming ? '1' : '0'}
          style={{ ...on, ...tap }}
          disabled={!held || !held.hasTable || state.busy || state.gold < (held?.gold ?? 0)}
          onClick={() => {
            if (!held) return;
            if (held.risky && !confirming) {
              setArmed(key);
              return;
            }
            setArmed(null);
            client.disassemble(held.tab, held.slot);
          }}
        >
          {confirming ? t('crafting.ui.confirm_take_apart') : t('crafting.ui.take_apart')}
        </button>
        {!held && <span style={{ color: theme.muted }}>{t('crafting.ui.pick_gear')}</span>}
      </div>
    </>
  );
}

const TABS: CraftTab[] = ['recipes', 'take-apart'];
const TAB_TEXT: Record<CraftTab, string> = {
  recipes: 'crafting.ui.tab_recipes',
  'take-apart': 'crafting.ui.tab_take_apart',
};

/** The crafting window (B6.10): recipes by profession, what is missing, the craft button and its timer. */
export function CraftingWindow() {
  const { client, state, tab } = useCrafting(
    useShallow((s) => ({ client: s.client, state: s.state, tab: s.tab })),
  );
  const phone = useTouchLayout();
  useStrings();
  // The counts and gold follow the bag: ask again when it changes, and now and then for gold.
  const items = useInventory((s) => s.state?.items);
  const open = state?.open === true;
  useEffect(() => {
    if (open) client?.refresh();
  }, [open, client, items]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => client?.refresh(), 3000);
    return () => clearInterval(timer);
  }, [open, client]);
  if (!client || !state || !state.open) return null;
  const notice = noticeOf(state);
  const tabs = TABS.filter((k) => k === 'recipes' || state.disassemble);
  return (
    <GameWindow
      id="crafting"
      name="crafting"
      title={t('crafting.ui.title')}
      titleId="crafting-title"
      closeId="crafting-close"
      closeLabel={t('crafting.ui.close')}
      width={400}
      home={{ top: TOP, left: safe.left }}
      attrs={{ tab, busy: state.busy ? '1' : '0', working: state.work ? '1' : '0' }}
      onClose={() => client.close()}
    >
      <div>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginBottom: 8 }}>
          {tabs.map((k) => (
            <button
              key={k}
              type="button"
              data-tab-button={k}
              style={{ ...(k === tab ? on : small), ...(phone ? TAP : {}) }}
              onClick={() => useCrafting.getState().setTab(k)}
            >
              {t(TAB_TEXT[k])}
            </button>
          ))}
          <span id="crafting-gold" data-gold={state.gold} style={{ marginLeft: 'auto' }}>
            {t('crafting.ui.gold', { gold: formatNumber(state.gold) })}
          </span>
        </div>
        <div id="crafting-professions" style={{ marginBottom: 6, color: theme.muted }}>
          {state.professions.map((p) => (
            <div key={p.id} data-profession={p.id} data-level={p.level}>
              {(p.name && t(p.name)) || `#${p.id}`}:{' '}
              {p.next > 0
                ? t('crafting.ui.level_xp', { level: p.level, xp: p.xp, next: p.next })
                : t('crafting.ui.level_max', { level: p.level })}
            </div>
          ))}
        </div>
        <div
          style={{
            maxHeight: phone ? undefined : 320,
            overflowY: phone ? undefined : 'auto',
            touchAction: 'pan-y',
          }}
        >
          {tab === 'recipes' && <RecipesTab state={state} />}
          {tab === 'take-apart' && <TakeApartTab state={state} />}
        </div>
        <WorkBar state={state} />
        <div
          id="crafting-notice"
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

import { useEffect, useState, type CSSProperties } from 'react';
import { SeasonPassButton } from './SeasonPassWindow.js';
import { X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  KIND_NAMES,
  stateOf,
  type ObjectiveView,
  type QuestLog,
  type QuestOffer,
  type QuestView,
} from '@mmorpg/module-quests/client';
import { isTyping } from '../controls.js';
import { formatNumber, t, useStrings } from '../game/api.js';
import { npcsNearby } from '../game/npcs.js';
import { useQuests } from '../game/quests.js';
import { keyBindings, useUi } from '../store.js';
import { on, small, TOP } from './InventoryWindows.js';
import { GameWindow } from './GameWindow.js';
import { keyLabel, useKeys } from './keys.js';
import { mix, safe, theme } from './theme.js';
import { useSlotProps } from './layout.js';
import { useTouchLayout } from './touch-layout.js';

// The key that opens the quest log (owner, pc-layout-and-keys: any key can hold anything);
// defined here so the settings window lists it, rebindable like every other.
if (!keyBindings.has('quests')) {
  keyBindings.define({
    id: 'quests',
    label: 'quests.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyL'],
  });
}

/** A finger needs more room than a pointer (B5.9c): buttons grow on a phone. */
const TAP: CSSProperties = { minHeight: 36, padding: '6px 12px' };

const row: CSSProperties = {
  display: 'grid',
  gap: 2,
  width: '100%',
  boxSizing: 'border-box',
  padding: 6,
  font: `13px ${theme.readFont}`,
  textAlign: 'left',
  color: theme.text,
  background: theme.field,
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const STATE_TEXT: Record<string, string> = {
  available: 'quests.ui.available',
  active: 'quests.ui.active',
  ready: 'quests.ui.ready',
  complete: 'quests.ui.done',
  failed: 'quests.ui.failed',
};

type Names = Pick<QuestLog, 'npcNames' | 'mobNames' | 'itemNames'>;

/** A name the server sent as a string key, or `#id` when there is none. */
function nameFrom(list: { id: number; name: string }[], id: number): string {
  const key = list.find((n) => n.id === id)?.name ?? '';
  return (key && t(key)) || `#${id}`;
}

/** The line for an objective: the quest's own words, else one made from its kind. */
export function objectiveText(o: ObjectiveView, names: Names): string {
  // The server's own list of kinds, and the target it sends for each: an NPC for a talk or an
  // escort, a monster for a kill, an item otherwise.
  const kind = KIND_NAMES[o.kind] ?? 'event';
  const list =
    kind === 'talk' || kind === 'escort'
      ? names.npcNames
      : kind === 'kill'
        ? names.mobNames
        : names.itemNames;
  // A buy or sell objective with no item counts anything bought or sold.
  const any = (kind === 'buy' || kind === 'sell') && !o.target;
  const base = o.text
    ? t(o.text)
    : any
      ? t(`quests.objective.${kind}.any`)
      : t(`quests.objective.${kind}`, { target: o.target ? nameFrom(list, o.target) : '' });
  return o.count > 1 ? `${base} (${o.current}/${o.count})` : base;
}

/** What handing in gives, as one line of text. */
function rewardText(q: QuestView, names: Names): string {
  const parts: string[] = [];
  if (q.rewards.exp > 0) parts.push(t('quests.ui.exp', { exp: formatNumber(q.rewards.exp) }));
  if (q.rewards.gold > 0) parts.push(t('quests.ui.gold', { gold: formatNumber(q.rewards.gold) }));
  for (const i of q.rewards.items) {
    parts.push(`${nameFrom(names.itemNames, i.item)}${i.quantity > 1 ? ` x${i.quantity}` : ''}`);
  }
  return parts.join(', ');
}

function Steps({ q, names }: { q: QuestView; names: Names }) {
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      {q.steps.map((s, i) => (
        <div key={i} data-step={i + 1} data-done={s.done ? '1' : '0'}>
          {s.text && <div style={{ color: theme.muted }}>{t(s.text)}</div>}
          {s.objectives.map((o, j) => (
            <div
              key={j}
              data-objective={j + 1}
              data-complete={o.current >= o.count ? '1' : '0'}
              style={{
                paddingLeft: 10,
                textDecoration: o.current >= o.count ? 'line-through' : 'none',
                color: o.current >= o.count ? theme.muted : theme.text,
              }}
            >
              {objectiveText(o, names)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Rewards({
  q,
  names,
  pick,
}: {
  q: QuestView;
  names: Names;
  /** The offer window lets the player choose; the log only lists. */
  pick?: boolean;
}) {
  const choice = useQuests((s) => s.choice[q.id] ?? 0);
  const text = rewardText(q, names);
  if (!text && q.rewards.choices.length === 0) return null;
  return (
    <div data-rewards={q.id} style={{ marginTop: 4 }}>
      <span style={{ color: theme.muted }}>{t('quests.ui.rewards')}: </span>
      {text}
      {q.rewards.choices.length > 0 && (
        <div style={{ display: 'grid', gap: 2, marginTop: 2 }}>
          <span style={{ color: theme.muted }}>{t('quests.ui.choose')}</span>
          {q.rewards.choices.map((c, i) => (
            <label key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {pick && (
                <input
                  type="radio"
                  name={`choice-${q.id}`}
                  data-choice={i + 1}
                  checked={choice === i + 1}
                  onChange={() => useQuests.getState().pick(q.id, i + 1)}
                />
              )}
              {nameFrom(names.itemNames, c.item)}
              {c.quantity > 1 ? ` x${c.quantity}` : ''}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

type LogTab = 'active' | 'nearby' | 'done';
const LOG_TABS: LogTab[] = ['active', 'nearby', 'done'];

/** The quest log window's body: three tabs, the list and the quest read. */
function LogBody() {
  const { client, log } = useQuests(useShallow((s) => ({ client: s.client!, log: s.state!.log })));
  const selected = useQuests((s) => s.selected);
  const phone = useTouchLayout();
  const tap = phone ? TAP : {};
  const showTracker = useUi((s) => s.showTracker);
  const [tab, setTab] = useState<LogTab>('active');
  // The NPCs around the player change as they walk: read again while the tab shows.
  const [near, setNear] = useState(npcsNearby);
  useEffect(() => {
    if (tab !== 'nearby') return;
    setNear(npcsNearby());
    const id = setInterval(() => setNear(npcsNearby()), 1000);
    return () => clearInterval(id);
  }, [tab]);
  const list = (
    tab === 'active'
      ? log.quests.filter((q) => ['active', 'ready', 'failed'].includes(stateOf(q)))
      : tab === 'done'
        ? log.quests.filter((q) => stateOf(q) === 'complete')
        : log.available.filter((q) => near.has(q.giverNpc))
  ).sort((a, b) => Number(stateOf(b) === 'ready') - Number(stateOf(a) === 'ready'));
  const picked = list.find((q) => q.id === selected) ?? list[0];
  const names = (id: number) => (id ? nameFrom(log.npcNames, id) : '');
  const count = (x: LogTab) =>
    x === 'active'
      ? log.quests.filter((q) => ['active', 'ready', 'failed'].includes(stateOf(q))).length
      : x === 'done'
        ? log.quests.filter((q) => stateOf(q) === 'complete').length
        : log.available.filter((q) => near.has(q.giverNpc)).length;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {/* The tracker's switch, at the top of the window (B2.19c). */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: phone ? 44 : 28 }}>
        <input
          id="quest-show-tracker"
          type="checkbox"
          checked={showTracker}
          onChange={(e) => useUi.getState().setSetting('showTracker', e.target.checked)}
        />
        {t('quests.ui.show_tracker')}
      </label>
      <div role="tablist" style={{ display: 'flex', gap: 4 }}>
        {LOG_TABS.map((x) => (
          <button
            key={x}
            type="button"
            role="tab"
            data-tab={x}
            aria-selected={tab === x}
            style={{ ...(tab === x ? on : small), ...tap }}
            onClick={() => setTab(x)}
          >
            {t(`quests.ui.tab_${x}`)}
            {x === 'nearby' && tab !== 'nearby' ? '' : ` (${count(x)})`}
          </button>
        ))}
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: phone ? '1fr' : '200px 1fr',
          gap: 8,
          maxHeight: phone ? undefined : 380,
        }}
      >
        <div
          id="quest-list"
          style={{ overflowY: 'auto', display: 'grid', gap: 4, alignContent: 'start' }}
        >
          {log.quests.length === 0 && tab === 'active' && (
            <span id="quest-empty">{t('quests.ui.empty')}</span>
          )}
          {list.length === 0 && (log.quests.length > 0 || tab !== 'active') && (
            <span id="quest-none" style={{ color: theme.muted }}>
              {t(tab === 'nearby' ? 'quests.ui.none_nearby' : 'quests.ui.none_here')}
            </span>
          )}
          {list.map((q) => (
            <button
              key={q.id}
              type="button"
              data-quest={q.id}
              data-state={stateOf(q)}
              data-selected={picked?.id === q.id ? '1' : '0'}
              style={{
                ...row,
                ...tap,
                borderColor: picked?.id === q.id ? theme.accent : theme.line,
              }}
              onClick={() => useQuests.getState().select(q.id)}
            >
              <span>
                {q.name ? t(q.name) : `#${q.id}`}
                {q.tracked ? ' *' : ''}
              </span>
              <span style={{ fontSize: 11, color: theme.muted }}>
                {stateOf(q) === 'ready'
                  ? t('quests.ui.ready')
                  : q.level > 0
                    ? t('quests.ui.level', { level: q.level })
                    : ''}
              </span>
            </button>
          ))}
        </div>
        {picked && (
          <div
            id="quest-detail"
            data-quest={picked.id}
            style={{ overflowY: 'auto', display: 'grid', gap: 6, alignContent: 'start' }}
          >
            <strong style={{ font: `600 14px ${theme.titleFont}` }}>
              {picked.name ? t(picked.name) : `#${picked.id}`}
            </strong>
            <span style={{ color: theme.muted }}>
              {t(STATE_TEXT[stateOf(picked)]!)}
              {picked.level > 0 ? ` - ${t('quests.ui.level', { level: picked.level })}` : ''}
              {picked.repeats ? ` - ${t('quests.ui.repeats')}` : ''}
            </span>
            {picked.summary && <div style={{ whiteSpace: 'pre-wrap' }}>{t(picked.summary)}</div>}
            <Steps q={picked} names={log} />
            <Rewards q={picked} names={log} />
            {stateOf(picked) === 'available' && picked.giverNpc > 0 && (
              <div id="quest-giver">{t('quests.ui.given_by', { npc: names(picked.giverNpc) })}</div>
            )}
            {stateOf(picked) !== 'available' &&
              stateOf(picked) !== 'complete' &&
              picked.turnInNpc > 0 && (
                <div id="quest-turn-in">
                  {t('quests.ui.hand_in_to', { npc: names(picked.turnInNpc) })}
                </div>
              )}
            {stateOf(picked) === 'active' || stateOf(picked) === 'ready' ? (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  id="quest-track"
                  style={{ ...small, ...tap }}
                  onClick={() => {
                    client.track(picked.id, !picked.tracked);
                    // Pinning a quest brings the tracker back.
                    if (!picked.tracked) useUi.getState().setSetting('showTracker', true);
                  }}
                >
                  {t(picked.tracked ? 'quests.ui.untrack' : 'quests.ui.track')}
                </button>
                {picked.abandonable && (
                  <button
                    type="button"
                    id="quest-abandon"
                    style={{ ...small, ...tap }}
                    onClick={() => client.abandon(picked.id)}
                  >
                    {t('quests.ui.abandon')}
                  </button>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

/** A line under a window: the latest refusal. */
function Refusal() {
  const refused = useQuests((s) => s.state?.refused);
  useStrings();
  const fresh = refused && Date.now() - refused.at < 6000;
  return (
    <div
      id="quest-status"
      role="status"
      style={{ marginTop: 6, minHeight: 16, color: theme.notice }}
    >
      {fresh ? t(refused.messageKey, refused.params) : ''}
    </div>
  );
}

/**
 * The quest log window (B7.1) and the window of an NPC's quests: the Quests key (L) opens
 * the log with the quests going, done and failed, their steps and rewards, Track and Give
 * up; an NPC's Quests button opens its offer with Accept and Hand in (and the choice of a
 * reward). The server decides every rule; a refusal reads under the window. On a phone they
 * open at the top right like the other windows.
 */
export function QuestWindow() {
  const { client, ready, open, offer } = useQuests(
    useShallow((s) => ({
      client: s.client,
      ready: !!s.state,
      open: s.open,
      offer: s.state?.offer ?? null,
    })),
  );
  const phone = useTouchLayout();
  useStrings();
  useKeys();
  useEffect(() => {
    if (!client) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'quests') {
        useQuests.getState().setOpen(!useQuests.getState().open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client]);
  if (!client || !ready) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      {open && (
        <GameWindow
          id="quest-log"
          name="quest-log"
          title={`${t('quests.ui.title')} (${keyLabel(keyBindings.keys('quests')[0])})`}
          closeId="quest-log-close"
          closeLabel={t('quests.ui.close')}
          width={560}
          home={{ top: TOP, left: `calc(${safe.left} + 8px)` }}
          onClose={() => useQuests.getState().setOpen(false)}
        >
          <SeasonPassButton />
          <LogBody />
          <Refusal />
        </GameWindow>
      )}
      {offer && <Offer offer={offer} phone={phone} />}
    </div>
  );
}

/** An NPC's quests: accept the new, hand in the ready, read the rest. */
function Offer({ offer, phone }: { offer: QuestOffer; phone: boolean }) {
  const client = useQuests((s) => s.client)!;
  const choice = useQuests((s) => s.choice);
  const tap = phone ? TAP : {};
  const names = offer;
  return (
    <GameWindow
      id="quest-offer"
      name="quest-offer"
      title={t('quests.ui.offer_title', { npc: offer.npcName ? t(offer.npcName) : '' })}
      closeId="quest-offer-close"
      closeLabel={t('quests.ui.close')}
      width={460}
      home={{ top: TOP, left: '50%', transform: 'translateX(-50%)' }}
      attrs={{ npc: offer.npc, count: offer.quests.length }}
      onClose={() => client.closeOffer()}
    >
      <div
        style={{
          display: 'grid',
          gap: 8,
          maxHeight: phone ? undefined : 420,
          overflowY: 'auto',
          boxSizing: 'border-box',
        }}
      >
        {offer.quests.length === 0 && (
          <span id="quest-offer-empty">{t('quests.ui.offer_empty')}</span>
        )}
        {offer.quests.map((q) => {
          const state = stateOf(q);
          const needsChoice = q.rewards.choices.length > 0;
          return (
            <div
              key={q.id}
              data-quest={q.id}
              data-state={state}
              style={{
                display: 'grid',
                gap: 4,
                padding: 6,
                border: `1px solid ${theme.line}`,
                borderRadius: 4,
              }}
            >
              <strong>{q.name ? t(q.name) : `#${q.id}`}</strong>
              <span style={{ color: theme.muted }}>
                {t(STATE_TEXT[state]!)}
                {q.level > 0 ? ` - ${t('quests.ui.level', { level: q.level })}` : ''}
              </span>
              {q.summary && <div style={{ whiteSpace: 'pre-wrap' }}>{t(q.summary)}</div>}
              <Steps q={q} names={names} />
              <Rewards q={q} names={names} pick={state === 'ready'} />
              {state === 'available' && (
                <button
                  type="button"
                  data-accept={q.id}
                  style={{ ...on, ...tap, justifySelf: 'start' }}
                  onClick={() => client.accept(q.id)}
                >
                  {t('quests.ui.accept')}
                </button>
              )}
              {state === 'ready' && (
                <button
                  type="button"
                  data-turn-in={q.id}
                  disabled={needsChoice && !choice[q.id]}
                  style={{ ...on, ...tap, justifySelf: 'start' }}
                  onClick={() => client.turnIn(q.id, choice[q.id] ?? 0)}
                >
                  {t('quests.ui.turn_in')}
                </button>
              )}
            </div>
          );
        })}
        <Refusal />
      </div>
    </GameWindow>
  );
}

/**
 * The on-screen tracker (B7.1): the quests the player pinned, each with its current
 * objectives, at the left under the bars on a phone (small) and at the right on a PC. Its
 * title opens the log (a phone has no key for it). A quest ready to hand in says so.
 */
export function QuestTracker() {
  const { client, log, pointer } = useQuests(
    useShallow((s) => ({
      client: s.client,
      log: s.state?.log,
      pointer: s.state?.pointer ?? null,
    })),
  );
  const phone = useTouchLayout();
  useStrings();
  useKeys();
  const slot = useSlotProps('quest-tracker');
  const shown = useUi((s) => s.showTracker);
  if (!client || !log || !slot || !shown) return null;
  const tracked = log.tracked
    .map((id) => log.quests.find((q) => q.id === id))
    .filter((q): q is QuestView => !!q);
  if (tracked.length === 0 && !pointer) return null;
  return (
    <div
      id="quest-tracker"
      data-count={tracked.length}
      {...slot}
      style={{
        ...slot.style,
        // The place is the layout's; a computer's tracker has a width and no height of its own.
        width: slot.style.width ?? 230,
        height: undefined,
        maxHeight: slot.style.height,
        overflow: slot.style.height ? 'hidden' : undefined,
        boxSizing: 'border-box',
        padding: 6,
        display: 'grid',
        gap: 4,
        background: mix(theme.panel, 60),
        border: `1px solid ${theme.line}`,
        borderRadius: 4,
        color: theme.text,
        font: `${phone ? 11 : 12}px ${theme.readFont}`,
        pointerEvents: 'auto',
      }}
    >
      <div style={{ paddingRight: phone ? 36 : 26, minHeight: phone ? 20 : undefined }}>
        <button
          type="button"
          id="quest-tracker-open"
          style={{ ...small, padding: '2px 6px', justifySelf: 'start', whiteSpace: 'nowrap' }}
          onClick={() => useQuests.getState().setOpen(!useQuests.getState().open)}
        >
          {t('quests.ui.tracker')}
          {phone ? '' : ` (${keyLabel(keyBindings.keys('quests')[0])})`}
        </button>
        <button
          type="button"
          id="quest-tracker-close"
          aria-label={t('quests.ui.close_tracker')}
          title={t('quests.ui.close_tracker')}
          // In the corner, over the box and not in its flow, so it adds no height. Finger-sized
          // on a phone, small beside the title on a computer.
          style={{
            ...small,
            position: 'absolute',
            top: 2,
            right: 2,
            display: 'grid',
            placeItems: 'center',
            padding: 0,
            width: phone ? 34 : 22,
            height: phone ? 34 : 22,
          }}
          onClick={() => useUi.getState().setSetting('showTracker', false)}
        >
          <X size={phone ? 20 : 14} aria-hidden="true" />
        </button>
      </div>
      {tracked.map((q) => (
        <div key={q.id} data-tracked={q.id} data-state={stateOf(q)}>
          <div style={{ color: theme.accent, fontWeight: 600 }}>
            {q.name ? t(q.name) : `#${q.id}`}
            {stateOf(q) === 'ready' ? ` - ${t('quests.ui.ready')}` : ''}
          </div>
          {stateOf(q) !== 'ready' &&
            q.steps
              .filter((s) => !s.done)
              .flatMap((s) => s.objectives)
              .map((o, j) => (
                <div
                  key={j}
                  style={{ color: o.current >= o.count ? theme.muted : theme.text, paddingLeft: 6 }}
                >
                  {objectiveText(o, log)}
                </div>
              ))}
        </div>
      ))}
      {pointer && tracked.length === 0 && (
        <div id="quest-pointer-label" style={{ paddingLeft: 6 }}>
          {t('quests.ui.pointer', { label: pointer.label ? t(pointer.label) : '' })}
        </div>
      )}
    </div>
  );
}

const TOAST_MS = 4500;

/** Whether the quest toast is up now (drawn again when its time is over). */
export function useToastUp(): boolean {
  const notice = useQuests((s) => s.state?.notice);
  const [, again] = useState(0);
  useEffect(() => {
    if (!notice) return;
    const left = notice.at + TOAST_MS - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => again((n) => n + 1), left + 20);
    return () => clearTimeout(timer);
  }, [notice]);
  return !!notice && Date.now() - notice.at <= TOAST_MS;
}

/** The toast for what just happened to a quest, for a few seconds. */
export function QuestToast() {
  const notice = useQuests((s) => s.state?.notice);
  const up = useToastUp();
  useStrings();
  const slot = useSlotProps('toast');
  if (!notice || !up || !slot) return null;
  return (
    <div
      id="quest-toast"
      data-kind={notice.kind}
      data-quest={notice.quest}
      key={notice.at}
      {...slot}
      style={{
        ...slot.style,
        boxSizing: 'border-box',
        display: 'grid',
        alignContent: 'center',
        justifyItems: 'center',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
        padding: '0 10px',
        background: mix(theme.panel, 88),
        border: `1px solid ${theme.accentEdge}`,
        borderRadius: 4,
        color: theme.text,
        font: `600 12px ${theme.readFont}`,
        pointerEvents: 'none',
      }}
    >
      {t(`quests.notice.${notice.kind}`, { name: notice.name ? t(notice.name) : '' })}
    </div>
  );
}

import { useEffect, useState, type CSSProperties } from 'react';
import { useRankings } from './RankingsWindow.js';
import { useTitles } from '../game/titles.js';
import { usePets } from '../game/pets.js';
import { useShallow } from 'zustand/react/shallow';
import type { StatLine } from '@mmorpg/module-characters/client';
import { isTyping } from '../controls.js';
import { formatNumber, named, t, useStrings } from '../game/api.js';
import {
  allocateStat,
  refreshStats,
  resetStats,
  toggleStats,
  usePlayerWindows,
} from '../game/player-windows.js';
import { useCrafting } from '../game/crafting.js';
import { useHud } from '../game/hud.js';
import { usePvp } from '../game/pvp.js';
import { useGame } from '../game/state.js';
import { keyBindings } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import { PlayerWindow, primaryButton, smallButton } from './PlayerWindow.js';
import { theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

// The key that opens the window (owner, pc-layout-and-keys: any key can hold anything);
// defined here so the settings window lists it, rebindable like every other.
if (!keyBindings.has('stats')) {
  keyBindings.define({
    id: 'stats',
    label: 'characters.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyC'],
  });
}

/** A number as the window writes it: whole when whole, else two places. */
const num = (n: number) => formatNumber(Math.round(n * 100) / 100);

/** The group's name: its string, else the group key with a capital. */
function groupName(group: string): string {
  const key = `characters.ui.group.${group}`;
  const text = t(key);
  return text === key ? group.charAt(0).toUpperCase() + group.slice(1) : text;
}

/** A stat's tooltip: its base and each modifier that changes it. */
function breakdown(line: StatLine): string {
  const rows = [t('characters.ui.base', { value: num(line.base) })];
  for (const m of line.modifiers) {
    rows.push(
      t('characters.ui.breakdown', {
        // A source is a string key or an internal id: the player sees a name, never the id.
        source: named(m.source, t('characters.ui.source_other')),
        value: `${m.value > 0 ? '+' : ''}${num(m.value)}`,
      }),
    );
  }
  return rows.join('\n');
}

/** "A", "A and B", "A, B and C". */
function list(names: string[]): string {
  if (names.length < 2) return names.join('');
  return t('characters.ui.and', { list: names.slice(0, -1).join(', '), last: names.at(-1) });
}

/** Which short group a derived value is listed in. */
function section(line: StatLine): 'offense' | 'defense' | 'other' {
  const key = `${line.key} ${line.group}`.toLowerCase();
  if (/defen|armor|resist|evad|dodge|avoid|block|guard|shield/.test(key)) return 'defense';
  if (/attack|damage|crit|accura|hit|penetr|power|offen|combat/.test(key)) return 'offense';
  return 'other';
}

const SECTIONS = ['offense', 'defense', 'other'] as const;

/** A row: the label left, the value right-aligned, then the buttons if any. */
const row: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto auto auto',
  alignItems: 'center',
  columnGap: 6,
  minHeight: 26,
};

/**
 * The character window (B6.12): the header (name, level and job, EXP, gold), the five main
 * stats with the AP to spend and a button for each, then the derived values in short groups,
 * and a reset where the game sets a price for it. A computer opens it with C, a phone with
 * the Character button. The server decides every spend; the window shows what it answers.
 */
export function StatsWindow() {
  const open = usePlayerWindows((s) => s.stats.open);
  const ready = useGame((s) => !!s.world);
  useStrings();
  useKeys();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'stats') toggleStats();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // The numbers move with a level, a buff or gear: read again while the window is open.
  const level = useHud((s) => s.level);
  useEffect(() => {
    if (open) void refreshStats();
  }, [open, level]);
  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => void refreshStats(), 3000);
    return () => clearInterval(id);
  }, [open]);
  if (!ready || !open) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      <Body />
    </div>
  );
}

function Body() {
  const { data, needs, job, busy, note } = usePlayerWindows(
    useShallow((s) => ({
      data: s.stats.data,
      needs: s.stats.needs,
      busy: s.stats.busy,
      note: s.stats.note,
      job: s.stats.job,
    })),
  );
  const name = useGame((g) => g.world?.name ?? '');
  const phone = useTouchLayout();
  const [confirm, setConfirm] = useState(false);
  // The professions with levels (B6.10): known with no crafter's window open.
  const professions = useCrafting((s) => s.state?.levels ?? []);
  useEffect(() => {
    if (!confirm) return;
    const id = setTimeout(() => setConfirm(false), 4000);
    return () => clearTimeout(id);
  }, [confirm]);
  const main: StatLine[] = [];
  const derived = new Map<string, StatLine[]>(SECTIONS.map((x) => [x, []]));
  for (const line of data?.stats ?? []) {
    if (line.label === '' && line.abbreviation === '') continue;
    if (line.group === 'main' || (line.kind === 'base' && line.apCost > 0)) main.push(line);
    else {
      // Nothing worn: a gear-only value of 0 has nothing to show.
      if (line.value === 0 && line.modifiers.length === 0 && line.group === 'gear') continue;
      derived.get(section(line))!.push(line);
    }
  }
  const ap = data?.ap ?? 0;
  const jobName = named(job);
  return (
    <PlayerWindow
      id="stats-window"
      title={`${t('characters.ui.title')} (${keyLabel(keyBindings.keys('stats')[0])})`}
      width={400}
      phoneWidth={phone ? 560 : undefined}
      home={{ left: 12, top: 120 }}
      onClose={() => toggleStats(false)}
    >
      {!data ? (
        <div style={{ color: theme.muted }}>…</div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'grid', gap: 4 }}>
            <div id="stats-name" style={{ font: `600 16px ${theme.titleFont}` }}>
              {name}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <b id="stats-level" data-level={data.level}>
                {t('characters.ui.level', { level: data.level })}
                {jobName ? ` - ${jobName}` : ''}
              </b>
              <span id="stats-gold" style={{ color: theme.muted }}>
                {t('characters.ui.gold', { gold: formatNumber(data.gold) })}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="EXP"
              aria-valuemin={0}
              aria-valuemax={data.expToNext || data.exp}
              aria-valuenow={data.exp}
              style={{ height: 8, background: theme.field, border: `1px solid ${theme.line}` }}
            >
              <div
                id="stats-exp-bar"
                style={{
                  height: '100%',
                  width: `${data.expToNext > 0 ? Math.min(100, (data.exp / data.expToNext) * 100) : 100}%`,
                  background: theme.accent,
                }}
              />
            </div>
            <div id="stats-exp" style={{ color: theme.muted }}>
              {data.expToNext > 0
                ? t('characters.ui.exp', {
                    exp: formatNumber(data.exp),
                    next: formatNumber(data.expToNext),
                  })
                : t('characters.ui.exp_max', { exp: formatNumber(data.exp) })}
            </div>
            <Honor />
            <TitlePicker />
          </div>
          <div style={{ display: 'grid', gap: 2 }}>
            <div
              id="stats-ap"
              data-ap={ap}
              style={{
                font: `600 14px ${theme.titleFont}`,
                color: ap > 0 ? theme.notice : theme.text,
              }}
            >
              {t('characters.ui.ap', { ap })}
            </div>
            {main.map((line) => (
              <StatRow
                key={line.key}
                line={line}
                ap={ap}
                busy={busy}
                need={needs[line.key]}
                job={jobName}
              />
            ))}
          </div>
          {professions.length > 0 && (
            <div id="stats-professions" style={{ display: 'grid' }}>
              <div style={{ color: theme.muted, font: `600 11px ${theme.titleFont}` }}>
                {t('crafting.ui.professions_title')}
              </div>
              {professions.map((p) => (
                <div
                  key={p.id}
                  data-profession={p.id}
                  data-level={p.level}
                  style={{ display: 'flex', justifyContent: 'space-between' }}
                >
                  <span>{(p.name && t(p.name)) || `#${p.id}`}</span>
                  <span style={{ color: theme.muted }}>
                    {p.next > 0
                      ? t('crafting.ui.level_xp', { level: p.level, xp: p.xp, next: p.next })
                      : t('crafting.ui.level_max', { level: p.level })}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div
            style={{
              display: 'grid',
              gap: 8,
              gridTemplateColumns: phone ? 'repeat(auto-fit, minmax(150px, 1fr))' : '1fr',
            }}
          >
            {SECTIONS.map((group) => {
              const lines = derived.get(group)!;
              if (lines.length === 0) return null;
              return (
                <div
                  key={group}
                  className="stats-group"
                  data-group={group}
                  style={{ display: 'grid' }}
                >
                  <div style={{ color: theme.muted, font: `600 11px ${theme.titleFont}` }}>
                    {groupName(group)}
                  </div>
                  {lines.map((line) => (
                    <StatRow
                      key={line.key}
                      line={line}
                      ap={ap}
                      busy={busy}
                      need={undefined}
                      job={jobName}
                    />
                  ))}
                </div>
              );
            })}
          </div>
          {data.resetGold !== null && (
            <button
              id="stats-reset"
              type="button"
              style={confirm ? primaryButton : smallButton}
              disabled={busy}
              onClick={() => {
                if (!confirm) setConfirm(true);
                else {
                  setConfirm(false);
                  void resetStats();
                }
              }}
            >
              {confirm
                ? t('characters.ui.reset_confirm')
                : data.resetGold > 0
                  ? t('characters.ui.reset', { gold: formatNumber(data.resetGold) })
                  : t('characters.ui.reset_free')}
            </button>
          )}
          {note && (
            <div id="stats-note" role="status" style={{ color: theme.notice }}>
              {note}
            </div>
          )}
        </div>
      )}
    </PlayerWindow>
  );
}

function StatRow(props: {
  line: StatLine;
  ap: number;
  busy: boolean;
  need: { min: number; jobs: string[] } | undefined;
  /** The player's own job (its name), or ''. */
  job: string;
}) {
  const { line, ap, busy, need } = props;
  const spendable = line.kind === 'base' && line.apCost > 0;
  const name = named(line.label, line.key);
  const gain =
    line.apGain.min === line.apGain.max
      ? num(line.apGain.min)
      : `${num(line.apGain.min)}-${num(line.apGain.max)}`;
  const jobs = need ? need.jobs.map((j) => named(j, '')).filter((j) => j !== '') : [];
  const tip = need
    ? t(jobs.length > 1 ? 'characters.ui.needs_many' : 'characters.ui.needs_one', {
        jobs: list(jobs),
        min: need.min,
        stat: name,
      })
    : '';
  // Red only where the player's own job asks for it and the stat is below it (the job's
  // minimum counts the stat's base, as the server's check does).
  const short =
    need !== undefined && props.job !== '' && jobs.includes(props.job) && line.base < need.min;
  const dim = !spendable && line.value === 0;
  const breakdownTip = breakdown(line);
  return (
    <div
      className="stat-row"
      data-stat={line.key}
      data-value={line.value}
      data-base={line.base}
      style={{ ...row, opacity: dim ? 0.55 : 1 }}
    >
      <span
        data-tip={breakdownTip}
        title={breakdownTip}
        style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      >
        {name}
        {need && jobs.length > 0 && (
          <span
            className="stat-needs"
            data-min={need.min}
            data-short={short}
            data-tip={tip}
            title={tip}
            role="img"
            aria-label={`${t('characters.ui.needs_label')}: ${tip}`}
            style={{
              display: 'inline-block',
              marginLeft: 6,
              width: 14,
              height: 14,
              lineHeight: '13px',
              textAlign: 'center',
              fontSize: 10,
              fontWeight: 700,
              borderRadius: '50%',
              border: `1px solid ${short ? theme.danger : theme.edge}`,
              color: short ? theme.danger : theme.text,
              cursor: 'help',
            }}
          >
            i
          </span>
        )}
      </span>
      <b
        className="stat-value"
        data-tip={breakdownTip}
        title={breakdownTip}
        style={{ minWidth: 48, textAlign: 'right' }}
      >
        {num(line.value)}
      </b>
      {spendable ? (
        <>
          {[1, 5].map((points) => (
            <button
              key={points}
              className={points === 1 ? 'stat-add' : 'stat-add-many'}
              data-stat={line.key}
              data-points={points}
              type="button"
              style={{ ...primaryButton, marginLeft: points === 1 ? 4 : 0 }}
              disabled={busy || ap < line.apCost * points}
              aria-label={t('characters.ui.add_tip', { cost: line.apCost * points, stat: name })}
              title={`${t('characters.ui.cost', { cost: line.apCost * points })}, ${t('characters.ui.gain', { gain })}`}
              onClick={() => void allocateStat(line.key, points)}
            >
              {points === 1 ? t('characters.ui.add') : t('characters.ui.add_many', { points })}
            </button>
          ))}
        </>
      ) : null}
    </div>
  );
}

/**
 * The Stats button in the equipment window (the phone's way in; the world bar has no room
 * for more buttons): `before` closes the window it sits in, as a phone shows one at a time.
 */
export function StatsButton({ style, before }: { style: CSSProperties; before?: () => void }) {
  const open = usePlayerWindows((s) => s.stats.open);
  useStrings();
  return (
    <button
      id="equipment-stats"
      type="button"
      aria-pressed={open}
      style={{ ...style, background: open ? theme.field : style.background }}
      onClick={() => {
        if (!open) before?.();
        toggleStats();
      }}
    >
      {t('characters.ui.button')}
    </button>
  );
}

/** Honor and its rank (B8.1b), when the game runs pvp. */
function Honor() {
  const on = usePvp((s) => !!s.client);
  const honor = usePvp((s) => s.state.honor);
  const rank = usePvp((s) => s.state.rank);
  if (!on) return null;
  return (
    <div
      id="stats-honor"
      style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: theme.muted }}
    >
      <span>
        {t('pvp.ui.honor')} {formatNumber(honor)}
      </span>
      <span id="stats-rank">
        {t('pvp.ui.rank')}: {rank || t('pvp.ui.no_rank')}
      </span>
    </div>
  );
}

/**
 * The title shown under the name (C5, owner, 18 November): any earned title, or none. Hidden
 * when the game has no titles.
 */
function TitlePicker() {
  const view = useTitles((s) => s.view);
  const client = useTitles((s) => s.client);
  const pets = usePets((s) => s.client);
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      {client && <TitleSelect view={view} client={client} />}
      <button
        type="button"
        id="stats-rankings"
        style={{ justifySelf: 'start', padding: '3px 8px', cursor: 'pointer' }}
        onClick={() => useRankings.getState().toggle()}
      >
        {t('titles.rankings.open')}
      </button>
      {pets && (
        <button
          type="button"
          id="stats-pets"
          style={{ justifySelf: 'start', padding: '3px 8px', cursor: 'pointer' }}
          onClick={() => pets.open()}
        >
          {t('pets.ui.title')}
        </button>
      )}
    </div>
  );
}

function TitleSelect({
  view,
  client,
}: {
  view: ReturnType<typeof useTitles.getState>['view'];
  client: NonNullable<ReturnType<typeof useTitles.getState>['client']>;
}) {
  return (
    <label
      id="stats-title"
      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
    >
      <span style={{ color: theme.muted }}>{t('titles.ui.title')}</span>
      {view.titles.length === 0 ? (
        <span id="stats-title-empty" style={{ color: theme.muted, fontSize: 12 }}>
          {t('titles.ui.empty')}
        </span>
      ) : (
        <select
          id="stats-title-select"
          aria-label={t('titles.ui.show')}
          value={view.shown}
          onChange={(e) => client.show(Number(e.target.value))}
          style={{ minWidth: 0, maxWidth: '60%' }}
        >
          <option value={0}>{t('titles.ui.none')}</option>
          {view.titles.map((title) => (
            <option key={title.id} value={title.id}>
              {title.name} · {t(`titles.rule.${title.rule}`)}
            </option>
          ))}
        </select>
      )}
    </label>
  );
}

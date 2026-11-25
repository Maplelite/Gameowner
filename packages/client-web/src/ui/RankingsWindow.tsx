import { useEffect, useState, type CSSProperties } from 'react';
import { create } from 'zustand';
import { formatNumber, t } from '../game/api.js';
import { useGame } from '../game/state.js';
import { mix, theme } from './theme.js';
import { GameWindow } from './GameWindow.js';

/** Whether the Rankings window is open (it opens from the Character window). */
export const useRankings = create<{ open: boolean; toggle(open?: boolean): void }>((set) => ({
  open: false,
  toggle: (open) => set((s) => ({ open: open ?? !s.open })),
}));

/** The boards, as the website's Rankings page has them. */
const BOARDS = [
  'level',
  'class',
  'fame',
  'honor',
  'pk',
  'quests',
  'professions',
  'guilds',
] as const;
type Board = (typeof BOARDS)[number];

interface Row {
  place: number;
  name: string;
  level?: number;
  job?: string;
  guild?: string | null;
  value: number;
  members?: number;
}
interface Page {
  label: string;
  total: number;
  rows: Row[];
  jobs: { id: number; name: string }[];
}

const PAGE = 10;

const small: CSSProperties = {
  padding: '3px 8px',
  font: `600 12px ${theme.readFont}`,
  color: theme.buttonText,
  background: theme.button,
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

/**
 * Rankings in the game (C5, owner, 18 November: "A Rankings window"): the website's boards (the
 * same numbers, from the same server), ten to a page, with the player's own place on each.
 */
export function RankingsWindow() {
  const open = useRankings((s) => s.open);
  const me = useGame((g) => g.world?.name ?? '');
  const [board, setBoard] = useState<Board>('level');
  const [job, setJob] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [mine, setMine] = useState<Row | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let gone = false;
    const query = (extra: Record<string, string>) => {
      const q = new URLSearchParams({ board: board === 'class' ? 'level' : board, ...extra });
      if (board === 'class' && job !== null) q.set('job', String(job));
      return fetch(`/api/site/rankings?${q}`).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<Page>;
      });
    };
    setFailed(false);
    Promise.all([query({ page: String(page) }), me ? query({ q: me }) : Promise.resolve(null)])
      .then(([p, own]) => {
        if (gone) return;
        setData(p);
        setMine(own?.rows.find((r) => r.name === me) ?? null);
        if (board === 'class' && job === null && p.jobs[0]) setJob(p.jobs[0].id);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
    };
  }, [open, board, job, page, me]);

  if (!open) return null;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));
  const row = (r: Row, own = false) => (
    <div
      key={`${own ? 'me' : 'row'}-${r.place}-${r.name}`}
      data-rank-row={r.place}
      data-mine={own || r.name === me ? '' : undefined}
      style={{
        display: 'grid',
        gridTemplateColumns: '36px minmax(0, 1fr) auto',
        gap: 6,
        padding: '3px 6px',
        borderRadius: 4,
        background: own || r.name === me ? mix(theme.accent, 25) : 'transparent',
      }}
    >
      <b>#{r.place}</b>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {r.name}
        <span style={{ color: theme.muted }}>
          {board === 'guilds'
            ? ` · ${t('titles.rankings.members', { n: r.members ?? 0 })}`
            : ` · ${t('characters.ui.level', { level: r.level ?? 0 })}${r.job ? ` ${r.job}` : ''}`}
        </span>
      </span>
      <span>{formatNumber(r.value)}</span>
    </div>
  );
  return (
    <GameWindow
      id="rankings-window"
      name="rankings"
      title={t('titles.rankings.title')}
      width={420}
      home={{ left: 430, top: 120 }}
      onClose={() => useRankings.getState().toggle(false)}
    >
      <div style={{ display: 'grid', gap: 8 }}>
        <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {BOARDS.map((b) => (
            <button
              key={b}
              type="button"
              role="tab"
              data-board={b}
              aria-selected={board === b}
              style={{ ...small, ...(board === b ? { borderColor: theme.accent } : {}) }}
              onClick={() => {
                setBoard(b);
                setPage(1);
              }}
            >
              {t(`titles.rankings.board.${b}`)}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <button
            type="button"
            id="rankings-prev"
            style={small}
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            {t('titles.rankings.prev')}
          </button>
          <span id="rankings-page" style={{ color: theme.muted }}>
            {t('titles.rankings.page', { page, pages })}
          </span>
          <button
            type="button"
            id="rankings-next"
            style={small}
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            {t('titles.rankings.next')}
          </button>
        </div>
        {board === 'class' && data && data.jobs.length > 0 && (
          <select
            id="rankings-job"
            aria-label={t('titles.rankings.job')}
            value={job ?? ''}
            onChange={(e) => {
              setJob(Number(e.target.value));
              setPage(1);
            }}
          >
            {data.jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.name}
              </option>
            ))}
          </select>
        )}
        {failed && (
          <div role="status" style={{ color: theme.notice }}>
            {t('titles.rankings.failed')}
          </div>
        )}
        <div id="rankings-list" style={{ display: 'grid', gap: 2, alignContent: 'start' }}>
          {data && data.rows.length === 0 && (
            <div style={{ color: theme.muted }}>{t('titles.rankings.empty')}</div>
          )}
          {data?.rows.map((r) => row(r))}
        </div>
        {board !== 'guilds' && (
          <div id="rankings-mine" style={{ display: 'grid', gap: 2 }}>
            <div style={{ color: theme.muted, font: `600 11px ${theme.titleFont}` }}>
              {t('titles.rankings.yours')}
            </div>
            {mine ? (
              row(mine, true)
            ) : (
              <div style={{ color: theme.muted }}>{t('titles.rankings.unranked')}</div>
            )}
          </div>
        )}
      </div>
    </GameWindow>
  );
}

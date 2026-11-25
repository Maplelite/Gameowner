import { useState, type CSSProperties } from 'react';
import { formatNumber, t, useStrings } from '../game/api.js';
import { useWanted } from '../game/wanted.js';
import { mix, theme } from './theme.js';
import { GameWindow } from './GameWindow.js';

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

/**
 * The wanted board (B8.2c; owner, 18 November), at a board NPC: who is wanted and for how much,
 * and a bounty to post on someone who defeated this player in the last day, after a confirmation.
 */
export function WantedWindow() {
  const client = useWanted((s) => s.client);
  const board = useWanted((s) => s.board);
  const [target, setTarget] = useState('');
  const [gold, setGold] = useState(0);
  const [asking, setAsking] = useState(false);
  useStrings();
  if (!client || !board.open) return null;
  const pick = target || board.killers[0] || '';
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      <GameWindow
        id="wanted-window"
        name="wanted-window"
        title={t('wanted.ui.title')}
        width={380}
        home={{ left: 12, top: 140 }}
        onClose={() => client.close()}
      >
        <div style={{ display: 'grid', gap: 8 }}>
          <div
            id="wanted-rows"
            style={{ display: 'grid', gap: 3, maxHeight: 220, overflowY: 'auto' }}
          >
            {board.rows.length === 0 && <p style={muted}>{t('wanted.ui.nobody')}</p>}
            {board.rows.map((r) => (
              <div
                key={r.name}
                data-wanted={r.name}
                style={{
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  padding: 4,
                  border: `1px solid ${theme.edge}`,
                  borderRadius: 4,
                  fontSize: 12,
                }}
              >
                <b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{r.name}</b>
                <span style={{ color: theme.accent, fontWeight: 700 }}>
                  {t('wanted.ui.total', { gold: formatNumber(r.total) })}
                </span>
                <span style={muted}>{t('wanted.ui.count', { n: r.bounties })}</span>
                {r.mine > 0 && (
                  <span style={muted}>{t('wanted.ui.mine', { gold: formatNumber(r.mine) })}</span>
                )}
                <span style={muted}>
                  {t('wanted.ui.hours_left', { hours: Math.ceil(r.left / 3600) })}
                </span>
              </div>
            ))}
          </div>
          <b>{t('wanted.ui.post')}</b>
          {board.killers.length === 0 ? (
            <p style={muted}>{t('wanted.ui.no_killers')}</p>
          ) : (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                id="wanted-target"
                aria-label={t('wanted.ui.on')}
                style={field}
                value={pick}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setAsking(false);
                }}
              >
                {board.killers.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <input
                id="wanted-gold"
                type="number"
                min={board.minGold}
                inputMode="numeric"
                aria-label={t('wanted.ui.gold')}
                placeholder={formatNumber(board.minGold)}
                style={{ ...field, width: 120 }}
                value={gold || ''}
                onChange={(e) => {
                  setGold(Math.max(0, Math.floor(Number(e.target.value) || 0)));
                  setAsking(false);
                }}
              />
              {!asking && (
                <button
                  id="wanted-post"
                  type="button"
                  style={primary}
                  disabled={gold < board.minGold}
                  onClick={() => setAsking(true)}
                >
                  {t('wanted.ui.post_do')}
                </button>
              )}
            </div>
          )}
          {asking && (
            <div
              id="wanted-ask"
              role="alertdialog"
              style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}
            >
              <span>{t('wanted.ui.post_ask', { gold: formatNumber(gold), name: pick })}</span>
              <button
                id="wanted-yes"
                type="button"
                style={primary}
                onClick={() => {
                  client.post(pick, gold);
                  setAsking(false);
                  setGold(0);
                }}
              >
                {t('wanted.ui.yes')}
              </button>
              <button type="button" style={small} onClick={() => setAsking(false)}>
                {t('wanted.ui.no')}
              </button>
            </div>
          )}
          <p style={muted}>
            {t('wanted.ui.rules', {
              rate: (board.taxRate / 100).toFixed(2),
              hours: board.hours,
            })}
          </p>
        </div>
      </GameWindow>
    </div>
  );
}

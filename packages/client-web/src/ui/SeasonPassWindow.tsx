import type { CSSProperties } from 'react';
import { formatNumber, t } from '../game/api.js';
import { useSeasonPass } from '../game/season-pass.js';
import { mix, theme } from './theme.js';
import { GameWindow } from './GameWindow.js';
import { Icon } from './InventoryWindows.js';

const small: CSSProperties = {
  padding: '3px 10px',
  font: `600 12px ${theme.readFont}`,
  color: theme.buttonText,
  background: theme.button,
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

/** The Quests window's button that opens the pass (only when the game has one). */
export function SeasonPassButton() {
  const client = useSeasonPass((s) => s.client);
  if (!client) return null;
  return (
    <button
      type="button"
      id="season-pass-open"
      style={{ ...small, justifySelf: 'start', marginBottom: 6 }}
      onClick={() => client.setOpen(true)}
    >
      {t('season-pass.ui.open')}
    </button>
  );
}

/**
 * The seasonal pass (owner, 18 November): the season's name and end, the pass level and EXP to
 * the next, the points to spend, the reward list (each with its price and how many are taken),
 * and the quests that give pass EXP.
 */
export function SeasonPassWindow() {
  const view = useSeasonPass((s) => s.view);
  const client = useSeasonPass((s) => s.client);
  if (!client || !view.open) return null;
  const s = view.season;
  const max = view.level >= s.levels;
  const into = view.exp - view.level * s.levelExp;
  return (
    <GameWindow
      id="season-pass-window"
      name="season-pass"
      title={s.id ? `${t('season-pass.ui.title')}: ${s.name}` : t('season-pass.ui.title')}
      width={440}
      home={{ left: 300, top: 110 }}
      onClose={() => client.setOpen(false)}
    >
      {!s.id ? (
        <div id="season-pass-none" style={{ color: theme.muted }}>
          {t('season-pass.ui.none')}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'grid', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <b id="season-pass-level">
                {t('season-pass.ui.level', { level: view.level, levels: s.levels })}
              </b>
              <span style={{ color: theme.muted }}>
                {t('season-pass.ui.ends', { date: new Date(s.endsAt).toLocaleDateString() })}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={s.levelExp}
              aria-valuenow={max ? s.levelExp : into}
              style={{ height: 8, background: mix(theme.edge, 60), borderRadius: 4 }}
            >
              <div
                style={{
                  width: `${max ? 100 : Math.min(100, (into / s.levelExp) * 100)}%`,
                  height: '100%',
                  background: theme.accent,
                  borderRadius: 4,
                }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
              <span id="season-pass-exp" style={{ color: theme.muted }}>
                {max
                  ? t('season-pass.ui.max')
                  : t('season-pass.ui.exp', {
                      exp: formatNumber(into),
                      next: formatNumber(s.levelExp),
                    })}
              </span>
              <b id="season-pass-points">
                {view.points === 1
                  ? t('season-pass.ui.points_one')
                  : t('season-pass.ui.points', { points: view.points })}
              </b>
            </div>
            <div style={{ fontSize: 12, color: theme.muted }}>
              {t('season-pass.ui.play', { n: view.playToday, cap: view.playCap })}
            </div>
          </div>
          {view.error && (
            <div role="alert" id="season-pass-error" style={{ color: theme.notice }}>
              {t(view.error)}
            </div>
          )}
          <section aria-label={t('season-pass.ui.rewards')} style={{ display: 'grid', gap: 4 }}>
            <b>{t('season-pass.ui.rewards')}</b>
            <div
              id="season-pass-rewards"
              style={{ display: 'grid', gap: 4, maxHeight: 220, overflowY: 'auto' }}
            >
              {view.rewards.map((r) => {
                const out = r.times > 0 && r.taken >= r.times;
                return (
                  <div
                    key={r.id}
                    data-reward={r.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '32px minmax(0, 1fr) auto',
                      alignItems: 'center',
                      gap: 8,
                      padding: 4,
                      borderRadius: 4,
                      background: mix(theme.edge, 25),
                    }}
                  >
                    <Icon def={{ icon: r.icon, part: '', name: r.name }} />
                    <span style={{ minWidth: 0 }}>
                      <span
                        style={{
                          display: 'block',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {t(r.name)}
                        {r.quantity > 1 ? ` ×${r.quantity}` : ''}
                      </span>
                      <span style={{ fontSize: 11, color: theme.muted }}>
                        {r.cost === 1
                          ? t('season-pass.ui.cost_one')
                          : t('season-pass.ui.cost', { cost: r.cost })}
                        {r.times > 0
                          ? ` · ${t('season-pass.ui.taken', { taken: r.taken, times: r.times })}`
                          : ''}
                      </span>
                    </span>
                    <button
                      type="button"
                      data-buy={r.id}
                      style={small}
                      disabled={out || view.points < r.cost}
                      onClick={() => client.buy(r.id)}
                    >
                      {t('season-pass.ui.buy')}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
          {view.quests.length > 0 && (
            <section aria-label={t('season-pass.ui.quests')} style={{ display: 'grid', gap: 2 }}>
              <b>{t('season-pass.ui.quests')}</b>
              {view.quests.map((q) => (
                <div
                  key={q.quest}
                  data-pass-quest={q.quest}
                  style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}
                >
                  <span
                    style={{
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t(q.name)}{' '}
                    <span style={{ color: theme.muted }}>
                      ({t(`season-pass.ui.repeat.${q.repeat}`)})
                    </span>
                  </span>
                  <span>+{formatNumber(q.exp)}</span>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </GameWindow>
  );
}

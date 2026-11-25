import { useEffect, useState } from 'react';
import { t } from '../game/api.js';
import { useBoss, type BossBarState } from '../game/boss.js';
import { useSlotProps } from './layout.js';

const box: React.CSSProperties = {
  width: 'min(520px, 80vw)',
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  pointerEvents: 'none',
  font: '600 13px system-ui, sans-serif',
  color: '#fff',
  textShadow: '0 1px 2px #000',
};

/** Whole seconds as m:ss. */
function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function Bar({ bar }: { bar: BossBarState }) {
  // The enrage clock counts down between the server's updates.
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (bar.enrageMs < 0) return;
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, [bar.enrageMs]);
  const percent = bar.maxHp > 0 ? Math.max(0, Math.min(100, (bar.hp * 100) / bar.maxHp)) : 0;
  const left = bar.enrageMs < 0 ? -1 : Math.max(0, bar.enrageMs - (now - bar.at));
  return (
    <div className="boss-bar" data-entity={bar.entity} data-phase={bar.phase}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>{t(bar.name)}</span>
        <span>
          {bar.phases > 1 ? t('mobs.boss.phase', { phase: bar.phase, phases: bar.phases }) : ''}
          {bar.enraged
            ? ` ${t('mobs.boss.enraged')}`
            : left >= 0
              ? ` ${t('mobs.boss.enrage', { time: clock(left) })}`
              : ''}
        </span>
      </div>
      <div
        style={{
          height: 14,
          background: '#2a1010',
          border: '1px solid #000',
          borderRadius: 3,
          overflow: 'hidden',
        }}
      >
        <div
          className="boss-bar-fill"
          style={{
            width: `${percent}%`,
            height: '100%',
            background: bar.enraged ? '#d63a1e' : '#b8232f',
          }}
        />
      </div>
    </div>
  );
}

/** Boss HP bars and the shouts (B8.4), at the top of the screen. */
export function BossBar() {
  const bars = useBoss((s) => s.bars);
  const lines = useBoss((s) => s.lines);
  useEffect(() => {
    // A line stays a few seconds.
    const timers = lines.map((l) => setTimeout(() => useBoss.getState().expire(l.id), 6000));
    return () => timers.forEach(clearTimeout);
  }, [lines]);
  const slot = useSlotProps('boss');
  if ((bars.length === 0 && lines.length === 0) || !slot) return null;
  return (
    <div
      id="boss-hud"
      {...slot}
      style={{ ...box, ...slot.style, width: slot.style.width ?? box.width }}
    >
      {bars.map((b) => (
        <Bar key={b.entity} bar={b} />
      ))}
      {lines.map((l) => (
        <div key={l.id} className="boss-line" style={{ textAlign: 'center', fontStyle: 'italic' }}>
          {t(l.text, { boss: l.name ? t(l.name) : '', map: l.map ? t(l.map) : '' })}
        </div>
      ))}
    </div>
  );
}

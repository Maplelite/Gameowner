import { useEffect, useState } from 'react';
import { t } from '../game/api.js';
import { useDungeon } from '../game/dungeon.js';
import { useSlotProps } from './layout.js';

const box: React.CSSProperties = {
  padding: '6px 10px',
  font: '600 13px system-ui, sans-serif',
  color: '#fff',
  background: 'rgba(0, 0, 0, 0.55)',
  borderRadius: 4,
  pointerEvents: 'none',
};

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The dungeon's name, its clock and, after a clear, the chest (B7.2). */
export function DungeonHud() {
  const status = useDungeon((s) => s.status);
  const chest = useDungeon((s) => s.chest);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!status || status.remainingMs < 0) return;
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, [status]);
  const slot = useSlotProps('dungeon');
  if (!status || !slot) return null;
  const left = status.remainingMs < 0 ? -1 : Math.max(0, status.remainingMs - (now - status.at));
  return (
    <div
      style={{ ...box, ...slot.style }}
      data-slot={slot['data-slot']}
      id="dungeon-hud"
      data-state={status.state}
    >
      <div>{t(status.name)}</div>
      <div>{t(`dungeons.state.${status.state}`)}</div>
      {left >= 0 && (
        <div className="dungeon-clock">
          {t(status.state === 'cleared' ? 'dungeons.hud.leaving' : 'dungeons.hud.time', {
            time: clock(left),
          })}
        </div>
      )}
      {chest && (
        <div className="dungeon-chest">
          <div>{t('dungeons.chest.title')}</div>
          {chest.gold > 0 && <div>{t('dungeons.chest.gold', { gold: chest.gold })}</div>}
          {chest.exp > 0 && <div>{t('dungeons.chest.exp', { exp: chest.exp })}</div>}
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { BOOSTS } from '@mmorpg/module-hot-time/client';
import { t } from '../game/api.js';
import { useHotTime } from '../game/hot-time.js';
import { mix, theme } from './theme.js';

/** "1h 5m", "42m", "under a minute": a time left, short. */
function left(ms: number): string {
  const m = Math.ceil(ms / 60_000);
  if (m <= 1) return '1m';
  const h = Math.floor(m / 60);
  if (h === 0) return `${m}m`;
  return m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`;
}

/** "+50% EXP, +20% gold": the boosts on now, added up. */
export function boostsOn(active: readonly Record<string, number>[]): string {
  const out: string[] = [];
  for (const b of BOOSTS) {
    const n = active.reduce((sum, a) => sum + (a[b] ?? 0), 0);
    if (n > 0) out.push(t(`hot-time.boost.${b}`, { n }));
  }
  return out.join(', ');
}

/** Whether the pill shows: a hot time is on, or its start or end banner is still up. */
export function useHotTimeShown(): boolean {
  const on = useHotTime((s) => s.view.active.length > 0);
  const until = useHotTime((s) => s.bannerUntil);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (until <= now) return;
    const id = setTimeout(() => setNow(Date.now()), until - now + 10);
    return () => clearTimeout(id);
  }, [until, now]);
  return on || until > now;
}

/**
 * Hot time on the HUD (owner, 18 November): while one is on, a pill with its boosts and the time
 * left; when one starts or ends, the pill says so for a while (the banner), as chat does.
 */
export function HotTimePill() {
  const view = useHotTime((s) => s.view);
  const offset = useHotTime((s) => s.offset);
  const banner = useHotTime((s) => s.banner);
  const until = useHotTime((s) => s.bannerUntil);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(id);
  }, []);
  const now = Date.now();
  const showBanner = banner !== '' && until > now;
  if (!showBanner && view.active.length === 0) return null;
  const boosts = boostsOn(view.active);
  const ends = Math.max(...view.active.map((a) => a.endsAt), 0) - (now + offset);
  // Short, to fit its place beside the Settings button (the chat line has the boosts in full).
  const text = showBanner
    ? t(banner === 'start' ? 'hot-time.ui.started' : 'hot-time.ui.ended')
    : `${t('hot-time.ui.title')} · ${left(ends)}`;
  return (
    <span
      id="hot-time"
      role="status"
      data-banner={showBanner ? banner : ''}
      title={boosts}
      aria-label={`${text}: ${boosts}`}
      style={{
        maxWidth: '100%',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        padding: '2px 10px',
        fontWeight: 700,
        color: theme.onAccent,
        background: mix(theme.accent, showBanner ? 96 : 88),
        border: `1px solid ${theme.accentEdge}`,
        borderRadius: 999,
        boxShadow: showBanner ? `0 0 12px ${mix(theme.accent, 60)}` : undefined,
        overflowWrap: 'anywhere',
      }}
    >
      {text}
    </span>
  );
}

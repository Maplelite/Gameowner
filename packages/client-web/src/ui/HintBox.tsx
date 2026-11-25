import { useEffect } from 'react';
import { t } from '../game/api.js';
import { useHints } from '../game/hints.js';
import { useSlotProps } from './layout.js';
import { mix, theme } from './theme.js';

/** How long a hint stays before the next one, unless the player dismisses it first. */
const SHOW_MS = 14_000;

/** The hint's look; its place is the layout's (under the target panel on a computer). */
const box: React.CSSProperties = {
  maxWidth: 'min(520px, calc(100% - 24px))',
  display: 'flex',
  gap: 12,
  alignItems: 'center',
  padding: '8px 12px',
  font: '14px system-ui, sans-serif',
  color: theme.text,
  background: mix(theme.panel, 90),
  border: `1px solid ${theme.accentEdge}`,
  borderRadius: 4,
  pointerEvents: 'auto',
};

const button: React.CSSProperties = {
  padding: '4px 10px',
  font: '600 13px system-ui, sans-serif',
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

/** The first-time hint at the top of the screen (B9.0): one at a time, dismissed or timed. */
export function HintBox() {
  const hint = useHints((s) => s.queue[0]);
  const slot = useSlotProps('hint');
  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => {
      if (useHints.getState().queue[0]?.id === hint.id) useHints.getState().next();
    }, SHOW_MS);
    return () => clearTimeout(timer);
  }, [hint]);
  if (!hint || !slot) return null;
  return (
    <div
      id="hint"
      role="note"
      aria-live="polite"
      data-hint={hint.id}
      {...slot}
      style={{ ...box, ...slot.style }}
    >
      <span>
        <b style={{ color: theme.accent }}>{t('hints.ui.title')}</b> {t(hint.text)}
      </span>
      <button style={button} type="button" onClick={() => useHints.getState().next()}>
        {t('hints.ui.ok')}
      </button>
    </div>
  );
}

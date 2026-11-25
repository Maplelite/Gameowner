import { useEffect } from 'react';
import { t, useStrings } from '../game/api.js';
import { usePad } from '../game/pad.js';
import { useUi } from '../store.js';
import { useEntries } from './MenuBar.js';
import { theme } from './theme.js';

/**
 * The menu a controller opens with Start (B5.9g): the same windows as the menu bar, as big
 * buttons in a grid, then Settings. The pad's focus moves between them (ui/focus.ts); A
 * opens the choice, B or Start closes the menu. It shows only while the controller is the
 * thing the player last used and has opened it.
 */
export function PadMenu() {
  const open = usePad((s) => s.menuOpen);
  const entries = useEntries();
  useStrings();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') usePad.getState().set({ menuOpen: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  const close = () => usePad.getState().set({ menuOpen: false });
  const button: React.CSSProperties = {
    minHeight: 52,
    padding: '8px 10px',
    font: `600 14px ${theme.readFont}`,
    color: theme.text,
    background: theme.field,
    border: `1px solid ${theme.edge}`,
    borderRadius: 6,
    cursor: 'pointer',
  };
  return (
    <div
      id="pad-menu"
      role="dialog"
      aria-label={t('core.pad.menu')}
      style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
        zIndex: 40,
        display: 'grid',
        gap: 10,
        padding: 14,
        width: 'min(460px, calc(100% - 24px))',
        boxSizing: 'border-box',
        color: theme.text,
        background: theme.panel,
        border: `2px solid ${theme.edge}`,
        borderRadius: 8,
        boxShadow: '0 6px 18px rgba(0, 0, 0, 0.55)',
      }}
    >
      <strong style={{ font: `600 16px ${theme.titleFont}`, color: theme.accent }}>
        {t('core.pad.menu')}
      </strong>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        {entries.map((e) => (
          <button
            key={e.id}
            id={`pad-menu-${e.id}`}
            type="button"
            aria-pressed={e.open}
            style={{ ...button, background: e.open ? theme.line : theme.field }}
            onClick={() => {
              close();
              e.toggle();
            }}
          >
            {e.label}
          </button>
        ))}
        <button
          id="pad-menu-settings"
          type="button"
          style={button}
          onClick={() => {
            close();
            useUi.getState().setSettingsOpen(true);
          }}
        >
          {t('core.pad.menu_settings')}
        </button>
      </div>
      <button id="pad-menu-close" type="button" style={button} onClick={close}>
        {t('core.pad.menu_close')}
      </button>
    </div>
  );
}

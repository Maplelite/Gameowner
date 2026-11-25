import { useEffect, type CSSProperties } from 'react';
import type { KillView } from '@mmorpg/module-pvp/client';
import { isTyping } from '../controls.js';
import { t, useStrings } from '../game/api.js';
import { usePvp } from '../game/pvp.js';
import { keyBindings } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import { theme } from './theme.js';
import { GameWindow } from './GameWindow.js';

// The key that opens the window, rebindable like every other.
if (!keyBindings.has('pvp')) {
  keyBindings.define({
    id: 'pvp',
    label: 'pvp.ui.title',
    group: 'core.settings.group.game',
    keys: ['KeyH'],
  });
}

const heading: CSSProperties = {
  margin: '6px 0 2px',
  font: `600 12px ${theme.readFont}`,
  color: theme.muted,
  textTransform: 'uppercase',
  letterSpacing: 0.5,
};

/**
 * The PvP window (B8.2, B8.1b): the player's honor and rank, and the last fights, who defeated
 * whom, where and the honor each moved. The server sends it; nothing is decided here.
 */
export function PvpWindow() {
  const client = usePvp((s) => s.client);
  const open = usePvp((s) => s.open);
  useStrings();
  useKeys();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e.target)) return;
      if (keyBindings.action(e.code) === 'pvp') usePvp.getState().toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!client || !open) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      <Window />
    </div>
  );
}

function Window() {
  const state = usePvp((s) => s.state);
  return (
    <GameWindow
      id="pvp-window"
      name="pvp-window"
      title={`${t('pvp.ui.title')} (${keyLabel(keyBindings.keys('pvp')[0])})`}
      width={280}
      home={{ left: 12, top: 120 }}
      onClose={() => usePvp.getState().toggle(false)}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '2px 10px' }}>
        <span style={{ color: theme.muted }}>{t('pvp.ui.honor')}</span>
        <span id="pvp-honor">{state.honor}</span>
        <span style={{ color: theme.muted }}>{t('pvp.ui.rank')}</span>
        <span id="pvp-rank">{state.rank || t('pvp.ui.no_rank')}</span>
      </div>
      <h4 style={heading}>{t('pvp.ui.kills')}</h4>
      {state.kills.length === 0 ? (
        <div id="pvp-none" style={{ color: theme.muted }}>
          {t('pvp.ui.none')}
        </div>
      ) : (
        <div id="pvp-kills" style={{ display: 'grid', gap: 4, maxHeight: 220, overflowY: 'auto' }}>
          {state.kills.map((k, i) => (
            <Kill key={i} k={k} />
          ))}
        </div>
      )}
    </GameWindow>
  );
}

function Kill({ k }: { k: KillView }) {
  const when = new Date(k.at).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <div className="pvp-kill" data-mine={k.mine ? 1 : 0} style={{ lineHeight: 1.3 }}>
      <div style={{ color: k.mine ? theme.text : theme.danger }}>
        {k.mine
          ? t('pvp.ui.you_defeated', { name: k.victim })
          : t('pvp.ui.defeated_you', { name: k.killer })}
        {k.honor > 0 && (
          <span style={{ color: theme.muted }}>
            {' · '}
            {t(k.mine ? 'pvp.ui.honor_up' : 'pvp.ui.honor_down', { honor: k.honor })}
          </span>
        )}
      </div>
      <div style={{ color: theme.muted, fontSize: 11 }}>
        {k.mapName ? `${t(k.mapName)} · ` : ''}
        {when}
      </div>
    </div>
  );
}

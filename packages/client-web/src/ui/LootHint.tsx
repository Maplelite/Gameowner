import { t } from '../game/api.js';
import { useLoot } from '../game/loot.js';
import { keyBindings } from '../store.js';
import { actionKey, useKeys } from './keys.js';
import { useTouchLayout } from './touch-layout.js';
import { theme } from './theme.js';

// The pick-up key (owner, loot-ownership-pickup: a pick-up button; MapleStory's Z), defined
// here so the settings window lists it, rebindable like every other.
if (!keyBindings.has('pickup')) {
  keyBindings.define({
    id: 'pickup',
    label: 'loot.ui.pickup_key',
    group: 'core.settings.group.game',
    keys: ['KeyZ'],
  });
}

const button: React.CSSProperties = {
  padding: '4px 10px',
  font: '600 13px system-ui, sans-serif',
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

/**
 * The context hint for the pick-up key (B5.7): the nearest item the player may take. On a touch
 * screen (phone or tablet) the round Pick up button above Action does this, so there is no
 * text button with a key name (B5.9h; owner, 8 November, on an iPad: "still shows that E
 * button").
 */
export function LootHint() {
  const near = useLoot((s) => s.near);
  const touch = useTouchLayout();
  // The hint names the player's own key.
  useKeys();
  if (!near || touch) return null;
  return (
    <button
      id="loot-pickup"
      style={button}
      type="button"
      aria-label="Pick up"
      onClick={() => useLoot.getState().pick()}
    >
      {t('loot.ui.pickup', { name: near.text })} ({actionKey('pickup')})
    </button>
  );
}

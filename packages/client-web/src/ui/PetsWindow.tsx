import { useState, type CSSProperties } from 'react';
import { t } from '../game/api.js';
import { usePets } from '../game/pets.js';
import { GameWindow } from './GameWindow.js';
import { theme } from './theme.js';

const small: CSSProperties = {
  padding: '3px 8px',
  font: `600 12px ${theme.readFont}`,
  color: theme.buttonText,
  background: theme.button,
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const RARITY_COLOR: Record<string, string> = {
  common: theme.text,
  rare: '#5aa9ff',
  legendary: '#ffb02e',
};

/**
 * The pet window (B7.9): each pet with its rarity, skills, the stats it gives and its upgrade
 * slots; summon or dismiss, upgrade (+1, +2, +3 for their item costs) and turn in.
 */
export function PetsWindow() {
  const view = usePets((s) => s.view);
  const client = usePets((s) => s.client);
  const [naming, setNaming] = useState<{ pet: number; name: string } | null>(null);
  if (!client || !view.open) return null;
  return (
    <GameWindow
      id="pets-window"
      name="pets"
      title={t('pets.ui.title')}
      width={400}
      home={{ left: 320, top: 120 }}
      onClose={() => client.close()}
    >
      <div style={{ display: 'grid', gap: 8 }}>
        {view.notice && (
          <div
            id="pets-notice"
            role={view.notice.refused ? 'alert' : 'status'}
            style={{ color: view.notice.refused ? theme.notice : theme.text }}
          >
            {t(view.notice.key, view.notice.params)}
          </div>
        )}
        {view.pets.length === 0 && (
          <div id="pets-empty" style={{ color: theme.muted }}>
            {t('pets.ui.empty')}
          </div>
        )}
        {view.pets.map((p) => (
          <section
            key={p.id}
            data-pet={p.id}
            style={{
              display: 'grid',
              gap: 4,
              padding: 6,
              border: `1px solid ${theme.edge}`,
              borderRadius: 4,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
              <b>{p.name}</b>
              <span style={{ color: RARITY_COLOR[p.rarity] ?? theme.text }}>
                {t(`pets.rarity.${p.rarity}`)}
              </span>
            </div>
            <span style={{ fontSize: 12, color: theme.muted }}>
              {[...p.stats.map((s) => `+${s.value} ${s.stat}`), ...p.skills].join(' · ')}
            </span>
            <span style={{ fontSize: 12 }}>
              {t('pets.ui.slots', { used: p.slotsUsed, slots: p.slots })}
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              <button
                type="button"
                style={small}
                onClick={() => (p.out ? client.dismiss() : client.summon(p.id))}
              >
                {t(p.out ? 'pets.ui.dismiss' : 'pets.ui.summon')}
              </button>
              {p.slotsUsed < p.slots &&
                [1, 2, 3].map((size) => (
                  <button
                    key={size}
                    type="button"
                    style={small}
                    title={String(view.upgradeCost[size - 1] ?? '')}
                    onClick={() => client.upgrade(p.id, size)}
                  >
                    {t('pets.ui.upgrade', { size })}
                  </button>
                ))}
              <button
                type="button"
                style={small}
                onClick={() => setNaming({ pet: p.id, name: p.name })}
              >
                {t('pets.ui.rename')}
              </button>
              <button type="button" style={small} onClick={() => client.turnIn(p.id)}>
                {t('pets.ui.turn_in')}
              </button>
            </div>
            {naming?.pet === p.id && (
              <form
                style={{ display: 'flex', gap: 4 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  client.rename(p.id, naming.name);
                  setNaming(null);
                }}
              >
                <input
                  aria-label={t('pets.ui.rename')}
                  maxLength={16}
                  value={naming.name}
                  onChange={(e) => setNaming({ pet: p.id, name: e.target.value })}
                  style={{ flex: 1, minWidth: 0, font: `13px ${theme.readFont}` }}
                />
                <button type="submit" style={small}>
                  {t('pets.ui.rename')}
                </button>
              </form>
            )}
          </section>
        ))}
      </div>
    </GameWindow>
  );
}

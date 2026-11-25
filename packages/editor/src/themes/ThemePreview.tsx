import type { CSSProperties } from 'react';
import { themeVars, type ColourMode, type ThemeView } from '@mmorpg/module-themes/client';

/**
 * The game's main windows drawn with a theme's variables, as the game draws them (B4.10):
 * the menu bar, the HUD bars and skill bar, the bag, the character and skills windows and a
 * dialogue. A sketch with the same pieces and tokens, so a colour or font change shows here
 * the way it will in the game.
 */
const CSS = `
.theme-preview { position: relative; display: grid; gap: 14px; padding: 16px; box-sizing: border-box; background: var(--ui-line); font: 13px var(--ui-font-read); color: var(--ui-text); border-radius: 8px; user-select: none; }
.theme-preview * { box-sizing: border-box; }
.tp-menu { display: flex; gap: 6px; flex-wrap: wrap; }
.tp-menu button { padding: 6px 10px; font: 600 11px var(--ui-font-read); color: var(--ui-menu-text); background: color-mix(in srgb, var(--ui-menu) 80%, transparent); border: 1px solid var(--ui-edge); border-radius: 4px; }
.tp-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; align-items: start; }
.tp-win { color: var(--ui-text); background: var(--ui-panel); border: 2px solid var(--ui-edge); border-radius: 8px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35); font: 13px var(--ui-font-read); }
.tp-title { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px 6px 12px; background: var(--ui-field); border-bottom: 2px solid var(--ui-edge); border-radius: 6px 6px 0 0; }
.tp-title b { font: 600 15px var(--ui-font-title); color: var(--ui-accent); }
.tp-close { padding: 2px 8px; font: 700 14px var(--ui-font-read); color: var(--ui-button-text); background: var(--ui-button); border: 1px solid var(--ui-button-edge); border-radius: 4px; }
.tp-body { display: grid; gap: 8px; padding: 10px; }
.tp-slots { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.tp-slot { aspect-ratio: 1; background: var(--ui-field); border: 1px solid var(--ui-line); border-radius: 3px; display: grid; place-items: center; font: 700 10px var(--ui-font-title); color: var(--ui-muted); }
.tp-slot.on { outline: 2px solid var(--ui-highlight); color: var(--ui-text); }
.tp-muted { color: var(--ui-muted); }
.tp-stat { display: flex; justify-content: space-between; border-bottom: 1px solid var(--ui-line); padding: 2px 0; }
.tp-good { color: var(--ui-good); }
.tp-danger { color: var(--ui-danger); }
.tp-btn { padding: 5px 10px; font: 600 12px var(--ui-font-read); color: var(--ui-button-text); background: var(--ui-button); border: 1px solid var(--ui-button-edge); border-radius: 4px; text-align: left; }
.tp-pick { color: var(--ui-on-accent); background: var(--ui-accent); border: 1px solid var(--ui-accent-edge); }
.tp-notice { color: var(--ui-notice); font-size: 12px; }
.tp-hud { padding: 6px 10px 0; display: grid; grid-template-rows: auto 12px; gap: 4px; background: var(--ui-panel); border-top: 1px solid var(--ui-edge); border-radius: 6px 6px 0 0; }
.tp-hud-top { display: flex; align-items: center; gap: 10px; padding-bottom: 6px; }
.tp-level { font: 700 15px var(--ui-font-title); color: var(--ui-accent); }
.tp-bar { position: relative; flex: 1 1 0; height: 18px; background: var(--ui-field); border: 1px solid var(--ui-edge); border-radius: 3px; overflow: hidden; }
.tp-bar i { position: absolute; inset: 0 auto 0 0; }
.tp-bar span { position: absolute; inset: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 6px; font: 700 11px var(--ui-font-title); color: var(--ui-text); text-shadow: 0 0 2px #000, 0 0 2px #000; }
.tp-hud-slot { width: 30px; height: 30px; background: var(--ui-field); border: 1px solid var(--ui-line); border-radius: 3px; font: 700 10px var(--ui-font-title); color: var(--ui-muted); display: grid; place-items: center; }
.tp-exp { position: relative; height: 12px; background: var(--ui-field); border-top: 1px solid var(--ui-edge); overflow: hidden; }
.tp-exp i { position: absolute; inset: 0 auto 0 0; width: 41%; background: var(--ui-bar-exp); }
.tp-exp span { position: absolute; inset: 0; text-align: center; font: 700 10px var(--ui-font-title); line-height: 12px; color: var(--ui-text); text-shadow: 0 0 2px #000, 0 0 2px #000; }
`;

export function ThemePreview({ theme, mode }: { theme: ThemeView; mode: ColourMode }) {
  const slots = ['', 'Sw', 'Po', '', 'Hm', '', '', 'Ri'];
  return (
    <div
      className="theme-preview"
      aria-label={`Preview in ${mode}`}
      role="img"
      data-mode={mode}
      data-theme={theme.id}
      style={themeVars(theme, mode) as CSSProperties}
    >
      <style>{CSS}</style>
      <div className="tp-menu">
        {['Bag (I)', 'Character (C)', 'Skills (K)', 'Quests (Q)', 'Settings'].map((b) => (
          <button key={b} type="button" tabIndex={-1}>
            {b}
          </button>
        ))}
      </div>
      <div className="tp-row">
        <div className="tp-win" data-window="bag">
          <div className="tp-title">
            <b>Bag</b>
            <span className="tp-close">×</span>
          </div>
          <div className="tp-body">
            <div className="tp-slots">
              {slots.map((s, i) => (
                <span key={i} className={`tp-slot${i === 1 ? ' on' : ''}`}>
                  {s}
                </span>
              ))}
            </div>
            <span className="tp-muted">Short Sword · Level 3</span>
            <button type="button" className="tp-btn" tabIndex={-1}>
              Equip
            </button>
          </div>
        </div>
        <div className="tp-win" data-window="character">
          <div className="tp-title">
            <b>Character</b>
            <span className="tp-close">×</span>
          </div>
          <div className="tp-body">
            <div className="tp-stat">
              <span>Attack</span>
              <b className="tp-good">+12</b>
            </div>
            <div className="tp-stat">
              <span>Defense</span>
              <b className="tp-danger">-3</b>
            </div>
            <div className="tp-stat">
              <span className="tp-muted">Speed</span>
              <span>10</span>
            </div>
            <span className="tp-notice">2 points to spend</span>
          </div>
        </div>
        <div className="tp-win" data-window="skills">
          <div className="tp-title">
            <b>Skills</b>
            <span className="tp-close">×</span>
          </div>
          <div className="tp-body">
            <span className="tp-btn tp-pick">Slash · Lv 2</span>
            <span className="tp-btn">Guard · Lv 1</span>
            <span className="tp-muted">Needs 12 MP</span>
          </div>
        </div>
      </div>
      <div className="tp-win" data-window="dialogue">
        <div className="tp-title">
          <b>Maren</b>
        </div>
        <div className="tp-body">
          <span>The tide is out. Will you carry this letter to the lighthouse?</span>
          <button type="button" className="tp-btn tp-pick" tabIndex={-1}>
            Yes, I will
          </button>
          <button type="button" className="tp-btn" tabIndex={-1}>
            Not now
          </button>
        </div>
      </div>
      <div className="tp-hud" data-window="hud">
        <div className="tp-hud-top">
          <span className="tp-level">Lv 7</span>
          <div className="tp-bar" data-bar="hp">
            <i style={{ width: '72%', background: 'var(--ui-bar-hp)' }} />
            <span>
              <span>HP</span>
              <span>72 / 100</span>
            </span>
          </div>
          <div className="tp-bar" data-bar="mp">
            <i style={{ width: '45%', background: 'var(--ui-bar-mp)' }} />
            <span>
              <span>MP</span>
              <span>27 / 60</span>
            </span>
          </div>
          {['1', '2', '3', '4'].map((k) => (
            <span key={k} className="tp-hud-slot">
              {k}
            </span>
          ))}
        </div>
        <div className="tp-exp" data-bar="exp">
          <i />
          <span>EXP 410 / 1000 (41%)</span>
        </div>
      </div>
    </div>
  );
}

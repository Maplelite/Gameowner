import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { decodeLook } from '@mmorpg/module-paperdoll/client';
import type { ProfileView } from '@mmorpg/module-players/client';
import { t, useStrings } from '../game/api.js';
import { playerActions, usePlayerUi } from '../game/player-menu.js';
import { paintLook } from '../game/self-portrait.js';
import { useUi } from '../store.js';
import { GameWindow } from './GameWindow.js';
import { Icon } from './InventoryWindows.js';
import { safe, theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';

const box: CSSProperties = {
  position: 'absolute',
  boxSizing: 'border-box',
  font: `13px ${theme.readFont}`,
  color: theme.text,
  background: theme.panel,
  border: `2px solid ${theme.edge}`,
  borderRadius: 8,
  boxShadow: '0 6px 18px rgba(0, 0, 0, 0.55)',
  userSelect: 'none',
  pointerEvents: 'auto',
  zIndex: 6,
};

/**
 * The player menu (B7.6b): a click on another player opens a small menu next to where it
 * was clicked; a tap on a phone opens a sheet near the bottom with finger-sized buttons. It
 * lists the player's name and level and only the actions that apply right now, which the
 * modules registered (`playerActions`); it names no module. Escape, a click outside or
 * walking away closes it. The profile window opens from its first entry.
 */
/** How long after opening a press on an entry is the opening tap's own click, not a choice. */
const GHOST_MS = 350;

export function PlayerMenu() {
  const ready = usePlayerUi((s) => s.ready);
  useStrings();
  if (!ready) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
      <Menu />
      <Profile />
    </div>
  );
}

function Menu() {
  const menu = usePlayerUi((s) => s.menu);
  usePlayerUi((s) => s.version);
  const phone = useTouchLayout();
  const ref = useRef<HTMLDivElement>(null);
  // When it opened: the click a browser sends after the tap that opened it must not press an
  // entry that has just appeared under the finger (a phone's sheet can reach up to the body).
  const openedAt = useRef(0);
  useEffect(() => {
    if (menu) openedAt.current = performance.now();
  }, [menu]);
  // What applies changes as parties and friends do: look again while the menu is open.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!menu) return;
    const id = setInterval(() => tick((n) => n + 1), 300);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        usePlayerUi.getState().closeMenu();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) usePlayerUi.getState().closeMenu();
    };
    window.addEventListener('keydown', onKey, true);
    // A press elsewhere closes it; one on another player opens that one's menu afterwards.
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      clearInterval(id);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [menu]);
  // Keep a computer's menu on the screen.
  useEffect(() => {
    const el = ref.current;
    if (!el || !menu || phone) return;
    el.style.translate = '0 0';
    const rect = el.getBoundingClientRect();
    const scale = useUi.getState().uiSize / 100;
    const dx = rect.right > innerWidth - 8 ? innerWidth - 8 - rect.right : 0;
    const dy = rect.bottom > innerHeight - 8 ? innerHeight - 8 - rect.bottom : 0;
    el.style.translate = `${dx / scale}px ${dy / scale}px`;
  });
  if (!menu) return null;
  const player = usePlayerUi.getState().lookup(menu.character);
  if (!player) return null;
  const actions = playerActions.for(player);
  const scale = useUi.getState().uiSize / 100;
  const place: CSSProperties = phone
    ? {
        left: '50%',
        bottom: safe.bottom,
        transform: 'translateX(-50%)',
        width: 'min(320px, calc(100% - 24px))',
      }
    : { left: menu.x / scale + 8, top: menu.y / scale - 8, minWidth: 150 };
  const button: CSSProperties = {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    padding: phone ? '12px 14px' : '5px 10px',
    minHeight: phone ? 44 : undefined,
    font: `600 ${phone ? 15 : 13}px ${theme.readFont}`,
    color: theme.text,
    background: 'transparent',
    border: 'none',
    borderTop: `1px solid ${theme.line}`,
    cursor: 'pointer',
  };
  return (
    <div
      ref={ref}
      id="player-menu"
      role="menu"
      data-character={player.character}
      style={{ ...box, ...place, overflow: 'hidden' }}
    >
      <div
        id="player-menu-title"
        style={{
          padding: phone ? '10px 14px' : '5px 10px',
          font: `600 14px ${theme.titleFont}`,
          color: theme.accent,
        }}
      >
        {player.name} {t('players.menu.level', { level: player.level })}
      </div>
      {actions.map((a) => (
        <button
          key={a.id}
          id={`player-menu-${a.id.replace(/[^a-z0-9]+/gi, '-')}`}
          data-action={a.id}
          role="menuitem"
          type="button"
          style={button}
          onClick={(e) => {
            // Only a finger's tap brings a ghost click; a mouse may choose at once.
            const touch = (e.nativeEvent as PointerEvent).pointerType === 'touch';
            if (touch && performance.now() - openedAt.current < GHOST_MS) return;
            usePlayerUi.getState().closeMenu();
            a.run(player);
          }}
        >
          {t(a.label)}
        </button>
      ))}
    </div>
  );
}

/** The profile window: name, level, job, guild, look and worn gear when shared. */
function Profile() {
  const profile = usePlayerUi((s) => s.profile);
  if (!profile) return null;
  const view = profile.view;
  return (
    <GameWindow
      id="profile-window"
      closeId="profile-close"
      name="profile-window"
      title={t('players.profile.title')}
      width={260}
      phoneWidth={300}
      home={{ left: 200, top: 120 }}
      onClose={() => usePlayerUi.getState().closeProfile()}
    >
      {!view ? (
        <div id="profile-loading" style={{ color: theme.muted }}>
          {t('players.profile.loading')}
        </div>
      ) : !view.ok ? (
        <div id="profile-refused" style={{ color: theme.notice }}>
          {t(view.messageKey)}
        </div>
      ) : (
        <ProfileBody view={view} />
      )}
    </GameWindow>
  );
}

function ProfileBody({ view }: { view: ProfileView }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const el = canvas.current;
    setDrawn(el ? paintLook(el, decodeLook(view.look)) : false);
  }, [view.look]);
  const guild = view.facts.find((f) => f.key === 'guild')?.value;
  const line: CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: 8 };
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <canvas
          ref={canvas}
          id="profile-look"
          data-drawn={drawn ? 'yes' : 'no'}
          style={{ width: 64, height: 64, imageRendering: 'pixelated', objectFit: 'contain' }}
        />
        <div>
          <div id="profile-name" style={{ font: `700 16px ${theme.titleFont}` }}>
            {view.name}
          </div>
          <div id="profile-level">{t('players.profile.level', { level: view.level })}</div>
        </div>
      </div>
      {view.job && (
        <div style={line}>
          <span>{t('players.profile.job')}</span>
          <span id="profile-job">{t(view.job)}</span>
        </div>
      )}
      {guild && (
        <div style={line}>
          <span>{t('players.profile.guild')}</span>
          <span id="profile-guild">{guild}</span>
        </div>
      )}
      <div style={{ font: `600 13px ${theme.titleFont}`, color: theme.accent }}>
        {t('players.profile.gear')}
      </div>
      {!view.gearShared ? (
        <div id="profile-gear-hidden" style={{ color: theme.muted }}>
          {t('players.profile.gear_hidden')}
        </div>
      ) : view.gear.length === 0 ? (
        <div id="profile-no-gear" style={{ color: theme.muted }}>
          {t('players.profile.no_gear')}
        </div>
      ) : (
        <div id="profile-gear" style={{ display: 'grid', gap: 4 }}>
          {view.gear.map((g) => (
            <div
              key={g.slot}
              data-slot={g.slot}
              style={{ display: 'flex', gap: 8, alignItems: 'center' }}
            >
              <Icon def={{ icon: g.icon, part: g.part, name: g.name }} />
              <span>
                {t(g.name)}
                {g.upgrades > 0 ? ` +${g.upgrades}` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

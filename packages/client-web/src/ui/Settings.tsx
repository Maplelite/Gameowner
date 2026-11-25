import { InstallOffer } from './InstallOffer.js';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { KEY_SLOTS, type KeyAction } from '@mmorpg/client-core';
import { RING_STYLES } from '@mmorpg/render-core';
import { refusal } from '../controls.js';
import {
  askSetSecondPassword,
  leave,
  linkProvider,
  loadTrustedDevices,
  logout,
  passwordByMail,
  removeAllTrustedDevices,
  removeTrustedDevice,
  resendConfirmation,
  unlinkProvider,
} from '../game/actions.js';
import {
  currentLocale,
  formatDate,
  formatNumber,
  gameLocales,
  t,
  useStrings,
} from '../game/api.js';
import { useGame, type AccountView } from '../game/state.js';
import { themesOnOffer, useTheme } from '../game/theme.js';
import { onPhone } from '../platform/browser.js';
import { FRAME_RATES } from '../render/pacing.js';
import { COLOR_MODES, CONTROLS_SIZES, UI_SIZES, VOLUME_SLIDERS } from '../settings.js';
import { keyBindings, nameShown, useUi, type SettingsTab } from '../store.js';
import { keyLabel, useKeys } from './keys.js';
import { mix, safe, theme } from './theme.js';
import { useTouchLayout } from './touch-layout.js';
import { useScreen } from './layout.js';
import { dragByTitle, spotTop } from './window-drag.js';
import { opened } from './window-arrange.js';
import { closers, useWindows } from './windows.js';
import { MenuBar } from './MenuBar.js';
import { CONTROLLER_WIDTH, KeysPages } from './ControllerTab.js';

/** Whether this account may open the editor: asked once, from what the editor itself says. */
let editorAccess: Promise<boolean> | undefined;
function mayOpenEditor(): Promise<boolean> {
  // The demos have no server to ask.
  if (new URLSearchParams(location.search).has('demo')) return Promise.resolve(false);
  editorAccess ??= fetch('/api/editor/access')
    .then(async (res) => {
      if (!res.ok) return false;
      const a = (await res.json()) as Record<string, unknown>;
      return a.view === true || a.edit === true || a.publish === true || a.settings === true;
    })
    .catch(() => false);
  return editorAccess;
}

/**
 * Open the editor (B9.3b): for staff only. An installed phone app has no address bar, and
 * the editor's address is inside the game's scope, so one tap loads it in the same window.
 */
function EditorLink() {
  const [may, setMay] = useState(false);
  useEffect(() => {
    let live = true;
    // Asked again each time the window opens: a player who becomes staff sees it.
    editorAccess = undefined;
    void mayOpenEditor().then((ok) => live && setMay(ok));
    return () => {
      live = false;
    };
  }, []);
  if (!may) return null;
  return (
    <div style={{ margin: '0 10px 8px' }}>
      <button
        id="open-editor"
        type="button"
        style={small}
        onClick={() => window.location.assign('/editor/')}
      >
        {t('core.editor.open')}
      </button>
    </div>
  );
}

/** The top right: the Settings button, and the touch layout's menu buttons left of it. */
const menuRow: React.CSSProperties = {
  position: 'absolute',
  top: safe.top,
  right: safe.right,
  display: 'flex',
  gap: 6,
};

const button: React.CSSProperties = {
  padding: '7px 12px',
  font: `600 13px ${theme.readFont}`,
  color: theme.menuText,
  background: mix(theme.menu, 80),
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

/** Below the Settings button, at the top right; the body scrolls on a short screen. */
const TOP = `calc(${safe.top} + 40px)`;

const windowBox: React.CSSProperties = {
  position: 'absolute',
  width: 'min(400px, calc(100% - 24px))',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  font: `14px ${theme.readFont}`,
  color: theme.text,
  background: theme.panel,
  border: `1px solid ${theme.line}`,
  borderRadius: 8,
};

const header: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '8px 10px 6px 16px',
  borderBottom: `1px solid ${theme.line}`,
  userSelect: 'none',
};

const heading: React.CSSProperties = { margin: 0, font: `600 18px ${theme.titleFont}` };

/**
 * Under this much room below its top (interface pixels), the window is short (B2.19d): the
 * title bar sits beside the tab strip, not above it, so the settings get the height it took.
 * Every supported phone at Interface 100 and above; no supported computer.
 */
const SHORT_ROOM = 400;

/** The short window's title bar: a narrow column at the right of the tabs, Close under the title. */
const headerShort: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  justifyContent: 'space-between',
  gap: 4,
  flex: 'none',
  padding: '8px 10px 0 4px',
  userSelect: 'none',
  cursor: 'move',
  touchAction: 'none',
};

const headingShort: React.CSSProperties = { margin: 0, font: `600 13px ${theme.titleFont}` };

const tabs: React.CSSProperties = {
  // Every tab in sight at once (B2.19c review): three to a row, each a third of the window,
  // so none is cut off at any screen or Interface size; a long name wraps inside its tab.
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  flex: 'none',
  gap: 4,
  padding: '8px 12px 0',
};

const tabButton: React.CSSProperties = {
  minWidth: 0,
  minHeight: 32,
  padding: '4px 6px',
  overflowWrap: 'anywhere',
  font: `600 13px ${theme.readFont}`,
  color: theme.muted,
  background: 'transparent',
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const tabOn: React.CSSProperties = {
  ...tabButton,
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
};

const body: React.CSSProperties = {
  flex: '1 1 auto',
  minHeight: 0,
  overflowY: 'auto',
  padding: 16,
  display: 'grid',
  gap: 12,
  alignContent: 'start',
};

const group: React.CSSProperties = {
  margin: 0,
  padding: 0,
  border: 'none',
  display: 'grid',
  gap: 6,
};

const legend: React.CSSProperties = { padding: 0, font: `600 13px ${theme.readFont}` };
const hint: React.CSSProperties = {
  margin: 0,
  font: `12px ${theme.readFont}`,
  color: theme.muted,
};
const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 };
const rates: React.CSSProperties = { display: 'flex', gap: 16 };
const number: React.CSSProperties = {
  minWidth: 44,
  textAlign: 'right',
  font: `14px ${theme.titleFont}`,
};
const slider: React.CSSProperties = { flex: '1 1 auto', minWidth: 0, minHeight: 32 };
const sliderName: React.CSSProperties = { flex: '0 0 96px' };
const sliderLabel: React.CSSProperties = { font: `600 13px ${theme.readFont}` };

const small: React.CSSProperties = {
  minHeight: 32,
  padding: '4px 10px',
  font: `600 13px ${theme.readFont}`,
  color: theme.buttonText,
  background: theme.button,
  border: `1px solid ${theme.buttonEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

const stepButton: React.CSSProperties = { ...small, minWidth: 32, padding: '4px 0' };

const keyButton: React.CSSProperties = {
  ...small,
  flex: '0 0 96px',
  minWidth: 0,
  padding: '4px 6px',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  font: `600 13px ${theme.readFont}`,
};

const keyWaiting: React.CSSProperties = {
  ...keyButton,
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
};

const TABS: readonly SettingsTab[] = [
  'graphics',
  'sound',
  'controls',
  'interface',
  'gameplay',
  'account',
];

/**
 * The settings window (B2.19b, growing B2.19's menu; sorted into tabs in B2.19c), in the
 * demos and the game alike: graphics, sound, controls, interface, gameplay and account.
 * Each setting is in one tab only. Every change applies at once
 * and is remembered on this device. Effects are never a setting: every one draws on every
 * device (owner, 30 October); comfort switches only. Its text is the server's string table,
 * so a language change redraws it in the new language.
 */
export const Settings = memo(function Settings() {
  // Closed, the button reads only whether the window is open (and the strings).
  const settingsOpen = useUi((s) => s.settingsOpen);
  const phone = useTouchLayout();
  const inWorld = useGame((s) => !!s.world);
  useStrings();
  const ui = useUi.getState();
  return (
    <>
      <MenuBar where="pc" />
      {/* On a phone the Menu button is round at the top left and Settings is in its grid. */}
      <MenuBar where="phone" />
      {(!phone || !inWorld) && (
        <div id="top-menu" style={menuRow}>
          <button
            id="settings-button"
            type="button"
            style={button}
            aria-expanded={settingsOpen}
            aria-controls="settings"
            onClick={() => ui.setSettingsOpen(!settingsOpen)}
          >
            {t('core.settings.button')}
          </button>
        </div>
      )}
      {settingsOpen && <SettingsWindow />}
    </>
  );
});

/** A key being pressed for an action's slot, in the Keys tab. */
interface Capture {
  action: string;
  slot: number;
}

/**
 * The open window. It does not take the keyboard: the game's keys work while it is open
 * (PC: windows stay open beside play, owner pc-layout-and-keys), except while a key is
 * being picked. With a mouse it moves by its title bar; on a phone it stays put.
 */
function SettingsWindow() {
  const phone = useTouchLayout();
  const picked = useUi((s) => s.settingsTab);
  // The Account tab only while signed in (the login screen and the demos have no account).
  const signedIn = useGame((s) => s.email !== null);
  const shown = signedIn ? TABS : TABS.filter((id) => id !== 'account');
  const tab = shown.includes(picked) ? picked : 'graphics';
  // The Controller page is wide: it holds the picture of the controller (B5.9g).
  const wide = useUi((s) => tab === 'controls' && s.keysPage === 'controller');
  const box = useRef<HTMLDivElement>(null);
  const spot = useWindows((s) => s.spots['settings']);
  // Where the arranger put it, so it overlaps no other window and, where it can, no HUD.
  const arranged = useWindows((s) => s.arranged['settings']);
  const at = arranged ?? spot;
  // Escape closes the window (while a key is picked, it cancels that instead).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useUi.getState().setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // One of the windows (B2.19c review): it opens in a free place, before the first paint.
  useLayoutEffect(() => {
    useWindows.getState().open('settings');
    closers.set('settings', () => useUi.getState().setSettingsOpen(false));
    const stop = opened('settings', box.current!);
    return () => {
      stop();
      closers.delete('settings');
      useWindows.getState().close('settings');
    };
  }, []);
  const drag = dragByTitle('settings', () => box.current);
  // Short or tall from the room the window has, never from its own height, which changes
  // with every tab (B2.19d): where the arranger put it, else the screen below its top.
  const screenH = useScreen((s) => s.h);
  const safeTop = useScreen((s) => s.safe.top);
  const safeBottom = useScreen((s) => s.safe.bottom);
  const room = arranged
    ? arranged.h
    : screenH -
      (at ? Math.max(safeTop + 40, Math.min(at.y, screenH - 120)) : safeTop + 40) -
      safeBottom;
  const short = room < SHORT_ROOM;
  // Where the player put it (kept per device and orientation, B5.9e), else where it opens. It
  // is never taller than the screen below its top: the inside scrolls.
  const width = wide ? `min(${CONTROLLER_WIDTH + 64}px, 100% - 24px)` : 'min(400px, 100% - 24px)';
  const place: React.CSSProperties = arranged
    ? phone
      ? { top: `${arranged.y}px`, right: safe.right, maxHeight: `${arranged.h}px` }
      : {
          left: `max(0px, min(${arranged.x}px, calc(100% - ${width})))`,
          top: `${arranged.y}px`,
          maxHeight: `${arranged.h}px`,
        }
    : at
      ? {
          left: `max(0px, min(${at.x}px, calc(100% - ${width})))`,
          top: spotTop(at.y),
          maxHeight: `calc(100% - ${spotTop(at.y)} - ${safe.bottom})`,
        }
      : { top: TOP, right: safe.right, maxHeight: `calc(100% - ${TOP} - ${safe.bottom})` };
  const titleBar = (
    <div
      id="settings-title"
      style={short ? headerShort : { ...header, cursor: 'move', touchAction: 'none', flex: 'none' }}
      onPointerDown={drag}
    >
      <h2 style={short ? headingShort : heading}>{t('core.settings.title')}</h2>
      <button type="button" style={small} onClick={() => useUi.getState().setSettingsOpen(false)}>
        {t('core.settings.close')}
      </button>
    </div>
  );
  const strip = (
    <div
      id="settings-tabs"
      role="tablist"
      style={short ? { ...tabs, flex: '1 1 auto', minWidth: 0, paddingRight: 0 } : tabs}
    >
      {shown.map((id) => (
        <button
          key={id}
          id={`settings-tab-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls="settings-panel"
          style={tab === id ? tabOn : tabButton}
          onClick={() => useUi.getState().setSettingsTab(id)}
        >
          {t(`core.settings.tab.${id}`)}
        </button>
      ))}
    </div>
  );
  return (
    <div
      id="settings"
      ref={box}
      data-layout={short ? 'short' : 'tall'}
      role="dialog"
      aria-label={t('core.settings.title')}
      style={{
        ...windowBox,
        ...place,
        ...(wide ? { width: `min(${CONTROLLER_WIDTH + 64}px, calc(100% - 24px))` } : {}),
      }}
    >
      {short ? (
        <div style={{ display: 'flex', alignItems: 'stretch', flex: 'none' }}>
          {strip}
          {titleBar}
        </div>
      ) : (
        <>
          {titleBar}
          {strip}
        </>
      )}
      <div
        id="settings-panel"
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
        data-tab={tab}
        style={body}
      >
        {tab === 'graphics' && <Graphics />}
        {tab === 'sound' && <Sound />}
        {tab === 'controls' && <Controls />}
        {tab === 'interface' && <Interface />}
        {tab === 'gameplay' && <Gameplay />}
        {tab === 'account' && <Account />}
      </div>
    </div>
  );
}

/**
 * Full screen (owner, 7 November): the page fills the screen, without the browser's bars.
 * The box follows the browser, so leaving another way (Escape, the back gesture) unticks
 * it. A phone stays sideways while it fills the screen, where the browser allows that. A
 * browser that cannot (an iPhone's) shows nothing.
 */
function FullScreen() {
  const [on, setOn] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const change = () => setOn(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  if (!document.fullscreenEnabled) return null;
  const turn = (fill: boolean) => {
    // Ticked at once; the browser's answer (or its refusal) sets it right.
    setOn(fill);
    const settle = () => setOn(document.fullscreenElement !== null);
    if (!fill) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(settle);
      return;
    }
    void document.documentElement
      .requestFullscreen({ navigationUI: 'hide' })
      .then(() => {
        if (!onPhone()) return;
        const orientation = screen.orientation as ScreenOrientation & {
          lock?: (to: string) => Promise<void>;
        };
        void orientation.lock?.('landscape').catch(() => {});
      })
      .catch(settle);
  };
  return (
    <label style={row}>
      <input
        id="settings-full-screen"
        type="checkbox"
        checked={on}
        onChange={(e) => turn(e.target.checked)}
      />
      {t('core.settings.full_screen')}
    </label>
  );
}

/**
 * Graphics (B2.19, B2.19c): full screen, the frame rate, the resolution, the frame-rate
 * overlay, the comfort switches (depth blur, less shake, no flashes, B5.9b) and the low-memory
 * mode. It reads from the store only what it shows (the settings, and the rates and pixel
 * ratio this screen offers), not the overlay's numbers.
 */
function Graphics() {
  const { frameRate, resolution, overlay, depthBlur, reduceShake, reduceFlashes, lowMemory } =
    useUi(
      useShallow((s) => ({
        frameRate: s.frameRate,
        resolution: s.resolution,
        overlay: s.overlay,
        depthBlur: s.depthBlur,
        reduceShake: s.reduceShake,
        reduceFlashes: s.reduceFlashes,
        lowMemory: s.lowMemory,
      })),
    );
  const maxRate = useUi((s) => s.frame.maxRate);
  const effectiveRate = useUi((s) => s.frame.effectiveRate);
  const refreshHz = useUi((s) => Math.round(s.frame.refreshHz));
  const devicePixelRatio = useUi((s) => s.frame.devicePixelRatio);
  useKeys();
  const ui = useUi.getState();
  const screen =
    refreshHz > 0
      ? t('core.settings.hz', { hz: formatNumber(refreshHz) })
      : t('core.settings.not_measured');
  return (
    <>
      <FullScreen />
      <fieldset style={group}>
        <legend style={legend}>{t('core.settings.frame_rate')}</legend>
        <div style={rates}>
          {FRAME_RATES.map((rate) => (
            <label key={rate} style={row}>
              <input
                type="radio"
                name="frame-rate"
                value={rate}
                checked={frameRate === rate}
                disabled={rate > maxRate}
                onChange={() => ui.setFrameRate(rate)}
              />
              {t('core.settings.fps', { rate: formatNumber(rate) })}
            </label>
          ))}
        </div>
        <p style={hint}>
          {maxRate < 120
            ? t('core.settings.needs_120', { screen })
            : t('core.settings.this_screen', { screen })}{' '}
          {frameRate > effectiveRate
            ? t('core.settings.drawing_at', { rate: formatNumber(effectiveRate) })
            : t('core.settings.pick_30')}
        </p>
      </fieldset>
      <label style={row}>
        <input
          type="checkbox"
          checked={resolution === 'native'}
          onChange={(e) => ui.setResolution(e.target.checked ? 'native' : 'capped')}
        />
        {t('core.settings.native')}
      </label>
      <p style={hint}>
        {t('core.settings.native_hint', {
          ratio: formatNumber(devicePixelRatio, { maximumFractionDigits: 2 }),
        })}
      </p>
      <label style={row}>
        <input
          type="checkbox"
          checked={overlay}
          onChange={(e) => ui.setOverlay(e.target.checked)}
        />
        {t('core.settings.overlay', { key: keyLabel(keyBindings.keys('overlay')[0]) })}
      </label>
      <fieldset style={group}>
        <legend style={legend}>{t('core.settings.comfort')}</legend>
        <label style={row}>
          <input
            type="checkbox"
            checked={depthBlur}
            onChange={(e) => ui.setSetting('depthBlur', e.target.checked)}
          />
          {t('core.settings.depth_blur')}
        </label>
        <p style={hint}>{t('core.settings.depth_blur_hint')}</p>
        <label style={row}>
          <input
            type="checkbox"
            checked={reduceShake}
            onChange={(e) => ui.setSetting('reduceShake', e.target.checked)}
          />
          {t('core.settings.reduce_shake')}
        </label>
        <p style={hint}>{t('core.settings.reduce_shake_hint')}</p>
        <label style={row}>
          <input
            type="checkbox"
            checked={reduceFlashes}
            onChange={(e) => ui.setSetting('reduceFlashes', e.target.checked)}
          />
          {t('core.settings.reduce_flashes')}
        </label>
        <p style={hint}>{t('core.settings.reduce_flashes_hint')}</p>
      </fieldset>
      <label style={row}>
        <input
          type="checkbox"
          checked={lowMemory ?? onPhone()}
          onChange={(e) => ui.setSetting('lowMemory', e.target.checked)}
        />
        {t('core.settings.low_memory')}
      </label>
      <p style={hint}>{t('core.settings.low_memory_hint')}</p>
    </>
  );
}

/**
 * Gameplay (B7.6b, B5.5, B2.19c): the names and badges over characters, the target rings'
 * style for colour-blind players, whether others may see this player's gear, and, shown off
 * as "coming soon" until they are built, damage numbers, monster HP bars and the blocks.
 */
function Gameplay() {
  const {
    ringStyle,
    showMyName,
    showOtherNames,
    showMonsterNames,
    showBadges,
    shareGear,
    plainRings,
    guildSymbols,
  } = useUi(
    useShallow((s) => ({
      guildSymbols: s.guildSymbols,
      ringStyle: s.ringStyle,
      showMyName: nameShown(s, 'mine'),
      showOtherNames: nameShown(s, 'others'),
      showMonsterNames: nameShown(s, 'monsters'),
      showBadges: nameShown(s, 'badges'),
      shareGear: s.shareGear,
      plainRings: s.plainRings,
    })),
  );
  const ui = useUi.getState();
  return (
    <>
      <fieldset style={group}>
        <legend style={legend}>{t('core.settings.names')}</legend>
        <label style={row}>
          <input
            id="settings-show-my-name"
            type="checkbox"
            checked={showMyName}
            onChange={(e) => ui.setSetting('showMyName', e.target.checked)}
          />
          {t('core.settings.show_my_name')}
        </label>
        <label style={row}>
          <input
            id="settings-show-other-names"
            type="checkbox"
            checked={showOtherNames}
            onChange={(e) => ui.setSetting('showOtherNames', e.target.checked)}
          />
          {t('core.settings.show_other_names')}
        </label>
        <label style={row}>
          <input
            id="settings-show-monster-names"
            type="checkbox"
            checked={showMonsterNames}
            onChange={(e) => ui.setSetting('showMonsterNames', e.target.checked)}
          />
          {t('core.settings.show_monster_names')}
        </label>
        <label style={row}>
          <input
            id="settings-show-badges"
            type="checkbox"
            checked={showBadges}
            onChange={(e) => ui.setSetting('showBadges', e.target.checked)}
          />
          {t('core.settings.show_badges')}
        </label>
        <label style={row}>
          {t('core.settings.guild_symbols')}
          <select
            id="settings-guild-symbols"
            value={guildSymbols}
            onChange={(e) =>
              ui.setSetting('guildSymbols', e.target.value as 'all' | 'mine' | 'none')
            }
          >
            {(['all', 'mine', 'none'] as const).map((v) => (
              <option key={v} value={v}>
                {t(`core.settings.guild_symbols.${v}`)}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      <div role="radiogroup" aria-label={t('core.settings.target_rings')}>
        <span style={row}>{t('core.settings.target_rings')}</span>
        <div style={rates}>
          {RING_STYLES.map((style) => (
            <label key={style} style={row}>
              <input
                type="radio"
                name="target-rings"
                value={style}
                checked={shownRing(ringStyle) === style}
                onChange={() => ui.setSetting('ringStyle', style)}
              />
              {t(`core.settings.ring.${style}`)}
            </label>
          ))}
        </div>
        <p style={hint}>{t('core.settings.target_rings_hint')}</p>
      </div>
      <label style={row}>
        <input
          id="settings-share-gear"
          type="checkbox"
          checked={shareGear}
          onChange={(e) => ui.setSetting('shareGear', e.target.checked)}
        />
        {t('core.settings.share_gear')}
      </label>
      <p style={hint}>{t('core.settings.share_gear_hint')}</p>
      <label style={row}>
        <input
          id="settings-plain-rings"
          type="checkbox"
          checked={plainRings}
          onChange={(e) => ui.setSetting('plainRings', e.target.checked)}
        />
        {t('core.settings.plain_rings')}
      </label>
      <p style={hint}>{t('core.settings.plain_rings_hint')}</p>
      <fieldset style={group} data-soon="true">
        <legend style={legend}>{t('core.settings.soon')}</legend>
        {SOON.map((key) => (
          <label key={key} style={{ ...row, color: theme.muted }}>
            <input type="checkbox" disabled checked={false} readOnly data-soon-setting={key} />
            {t(`core.settings.${key}`)}
          </label>
        ))}
      </fieldset>
    </>
  );
}

/** The settings that are not built yet: shown off, so players see what is coming (B2.19c). */
const SOON = [
  'damage_numbers',
  'monster_hp',
  'block_trades',
  'block_party',
  'block_whispers',
] as const;

/** The ring style drawn: a kept name this build does not know draws the standard ring. */
function shownRing(style: string): string {
  return (RING_STYLES as readonly string[]).includes(style) ? style : 'standard';
}

/**
 * A slider in percent, with its value in the number font. A setting that is not built yet
 * (`soon`) is shown off: the slider is disabled at 0 and says "Coming soon" instead of a value.
 */
function Percent(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  soon?: string;
  onChange(value: number): void;
}) {
  const soon = props.soon !== undefined;
  return (
    <label style={soon ? { ...row, color: theme.muted } : row}>
      <span style={sliderName}>{props.label}</span>
      <input
        type="range"
        aria-label={props.label}
        min={props.min}
        max={props.max}
        step={props.step}
        value={soon ? props.min : props.value}
        disabled={soon}
        data-soon-setting={props.soon}
        style={slider}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <output style={soon ? { ...number, font: hint.font } : number}>
        {soon
          ? t('core.settings.soon')
          : t('core.settings.percent', { value: formatNumber(props.value) })}
      </output>
    </label>
  );
}

/**
 * The volumes with nothing to play yet (B2.19c review): no sound plays in the interface
 * category until the game has interface sounds, so its slider is shown as coming soon.
 */
const SOON_VOLUMES: ReadonlySet<string> = new Set(['interface']);

/**
 * A size slider (B2.19c): the Interface and Controls sizes. The window is sized by the
 * interface size, so while the slider is dragged it only moves the number beside it; the
 * size is applied when it is let go, so the window never moves or jumps under the pointer.
 * The arrow keys and the - and + buttons step it by 5 and apply at once. A drag with a
 * mouse or a finger lets go of the focus when it ends, so the arrow keys walk again (they
 * step the slider only when the keyboard put the focus there, with Tab).
 */
function SizeSlider(props: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit(value: number): void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The drag under way: the value it is at (read when it ends, whatever was drawn last).
  const dragging = useRef<{ value: number | null } | null>(null);
  const shown = draft ?? props.value;
  const commit = (value: number) => {
    setDraft(null);
    if (value !== props.value) props.onCommit(value);
  };
  const step = (by: number) => commit(Math.min(props.max, Math.max(props.min, shown + by)));
  const drop = () => {
    const drag = dragging.current;
    if (!drag) return;
    dragging.current = null;
    if (drag.value !== null) commit(drag.value);
    else setDraft(null);
    input.current?.blur();
  };
  const grab = () => {
    dragging.current = { value: null };
    // Let go anywhere: the pointer may leave the slider before it is released.
    const up = () => {
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      drop();
    };
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  };
  return (
    <div id={props.id} role="group" aria-label={props.label} style={{ display: 'grid', gap: 2 }}>
      <span style={sliderLabel}>{props.label}</span>
      <div style={row}>
        <button
          id={`${props.id}-less`}
          type="button"
          style={stepButton}
          aria-label={`${props.label}: ${t('core.settings.size_less')}`}
          disabled={props.disabled || shown <= props.min}
          onClick={() => step(-5)}
        >
          −
        </button>
        <input
          id={`${props.id}-slider`}
          ref={input}
          type="range"
          aria-label={props.label}
          min={props.min}
          max={props.max}
          step={5}
          value={shown}
          disabled={props.disabled}
          style={slider}
          onKeyDown={(e) => {
            // Focused by the keyboard, the arrows step the size by 5 and are the slider's,
            // not the game's (the character does not walk).
            const by = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key];
            if (by === undefined) return;
            e.preventDefault();
            e.stopPropagation();
            step(by);
          }}
          onPointerDown={grab}
          onBlur={drop}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (dragging.current) {
              dragging.current.value = value;
              setDraft(value);
            } else commit(value);
          }}
        />
        <button
          id={`${props.id}-more`}
          type="button"
          style={stepButton}
          aria-label={`${props.label}: ${t('core.settings.size_more')}`}
          disabled={props.disabled || shown >= props.max}
          onClick={() => step(5)}
        >
          +
        </button>
        <output id={`${props.id}-value`} style={number}>
          {t('core.settings.percent', { value: formatNumber(shown) })}
        </output>
      </div>
    </div>
  );
}

/** Sound (design 2.25, player settings, B2.19c): a volume per category, and silent in the background. */
function Sound() {
  const { volumes, muteInBackground } = useUi(
    useShallow((s) => ({
      volumes: s.volumes,
      muteInBackground: s.muteInBackground,
    })),
  );
  const ui = useUi.getState();
  return (
    <>
      <fieldset style={group}>
        <legend style={legend}>{t('core.settings.volume')}</legend>
        {VOLUME_SLIDERS.map((c) => (
          <Percent
            key={c}
            label={t(`core.settings.volume.${c}`)}
            value={Math.round(volumes[c] * 100)}
            min={0}
            max={100}
            step={5}
            soon={SOON_VOLUMES.has(c) ? `volume.${c}` : undefined}
            onChange={(v) => ui.setVolume(c, v / 100)}
          />
        ))}
      </fieldset>
      <label style={row}>
        <input
          type="checkbox"
          checked={muteInBackground}
          onChange={(e) => ui.setSetting('muteInBackground', e.target.checked)}
        />
        {t('core.settings.mute_background')}
      </label>
    </>
  );
}

/** The actions in the order defined, under their headings. */
function grouped(actions: readonly KeyAction[]): [string, KeyAction[]][] {
  const groups = new Map<string, KeyAction[]>();
  for (const a of actions) {
    const g = a.group ?? 'core.settings.group.game';
    groups.set(g, [...(groups.get(g) ?? []), a]);
  }
  return [...groups];
}

/** The key button that has the focus, if any: picking is done, so it lets go of it. */
function releaseKeyButton(): void {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.closest('.key-row')) focused.blur();
}

/**
 * Keys (design 8.1, owner pc-layout-and-keys: any key for any action). Each action has two
 * keys. Picking one waits for the next key pressed (Escape cancels): that key goes to the
 * action and leaves the action that had it, and the window says so. The browser's own keys
 * are refused. While it waits, the key reaches nothing else: no action, no other window.
 * A click anywhere else (the game picture, another control) or leaving the page stops the
 * wait, so a key meant for the game is never bound by mistake; once done, the key button
 * lets go of the focus, so Space or Enter cannot start it again.
 */
function Keys() {
  useKeys();
  const [capture, setCapture] = useState<Capture | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The key just bound: its release must not click the button again (Space, Enter).
  const swallow = useRef(new Set<string>());
  useEffect(() => {
    const onUp = (e: KeyboardEvent) => {
      if (!swallow.current.delete(e.code)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keyup', onUp, true);
    return () => window.removeEventListener('keyup', onUp, true);
  }, []);
  useEffect(() => {
    if (!capture) return;
    // First of all the page's key listeners, and the only one this key reaches.
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') {
        setCapture(null);
        setNotice(null);
        releaseKeyButton();
        return;
      }
      const refused = refusal(e.code);
      if (refused) {
        setNotice(
          refused === 'reserved'
            ? t('core.settings.key_reserved', { key: keyLabel(e.code) })
            : t('core.settings.key_unknown'),
        );
        return;
      }
      const from = keyBindings.bind(capture.action, capture.slot, e.code);
      swallow.current.add(e.code);
      setCapture(null);
      releaseKeyButton();
      const label = keyBindings.actions.find((a) => a.id === from)?.label;
      setNotice(
        label ? t('core.settings.key_moved', { key: keyLabel(e.code), action: t(label) }) : null,
      );
    };
    // Pressed anywhere but a key button or the No key and Cancel buttons: no longer waiting.
    const away = (e: PointerEvent) => {
      const at = e.target instanceof Element ? e.target : null;
      if (!at?.closest('.key-row button, #settings-capture')) setCapture(null);
    };
    const leave = () => setCapture(null);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', leave);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', leave);
    };
  }, [capture]);
  return (
    <>
      <p style={hint}>{t('core.settings.keys_hint')}</p>
      {grouped(keyBindings.actions).map(([heading, actions]) => (
        <fieldset key={heading} style={group}>
          <legend style={legend}>{t(heading)}</legend>
          {actions.map((a) => (
            <div key={a.id} className="key-row" data-action={a.id} style={row}>
              <span style={{ flex: '1 1 0', minWidth: 0 }}>{t(a.label)}</span>
              {Array.from({ length: KEY_SLOTS }, (_, slot) => {
                const waiting = capture?.action === a.id && capture.slot === slot;
                const code = keyBindings.keys(a.id)[slot];
                return (
                  <button
                    key={slot}
                    type="button"
                    data-slot={slot}
                    data-code={code ?? ''}
                    aria-label={`${t(a.label)} ${slot + 1}`}
                    aria-pressed={waiting}
                    style={waiting ? keyWaiting : keyButton}
                    onClick={() => {
                      setNotice(null);
                      setCapture(waiting ? null : { action: a.id, slot });
                    }}
                  >
                    {waiting ? t('core.settings.press_key') : keyLabel(code)}
                  </button>
                );
              })}
            </div>
          ))}
        </fieldset>
      ))}
      {capture && (
        <div id="settings-capture" style={row}>
          <button
            type="button"
            style={small}
            onClick={() => {
              keyBindings.unbind(capture.action, capture.slot);
              setCapture(null);
            }}
          >
            {t('core.settings.clear_key')}
          </button>
          <button type="button" style={small} onClick={() => setCapture(null)}>
            {t('core.settings.cancel')}
          </button>
        </div>
      )}
      {notice && (
        <p id="settings-notice" role="status" style={{ ...hint, color: theme.notice }}>
          {notice}
        </p>
      )}
      <button
        type="button"
        style={{ ...small, justifySelf: 'start' }}
        disabled={keyBindings.isDefault}
        onClick={() => {
          keyBindings.reset();
          setCapture(null);
          setNotice(null);
        }}
      >
        {t('core.settings.reset_keys')}
      </button>
    </>
  );
}

/** A language's name in that language ("English", "Français"), else its code. */
function languageName(locale: string): string {
  try {
    // The server's names are the game's: `en_GB` is read as `en-GB`.
    const tag = Intl.getCanonicalLocales(locale.replace(/_/g, '-'))[0]!;
    const name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag);
    if (name) return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
  } catch {
    // An unusual code: shown as it is.
  }
  return locale;
}

/** The touch controls' choices (B5.9c): the device decides, or always, or never. */
const TOUCH_CHOICES = [
  ['auto', undefined],
  ['on', true],
  ['off', false],
] as const;

/**
 * Controls (B2.19c): the keyboard's keys and the controller's buttons, the touch controls on
 * or off, how a phone walks (the D-pad or the joystick) and the touch controls' size. The
 * last two are used by the touch controls only, so they are off while those are not in use.
 * With the touch controls in use the touch settings come first, above the long key list.
 */
function Controls() {
  const phone = useTouchLayout();
  return phone ? (
    <>
      <TouchSettings />
      <KeysPages keyboard={<Keys />} />
    </>
  ) : (
    <>
      <KeysPages keyboard={<Keys />} />
      <TouchSettings />
    </>
  );
}

/** The touch controls: on or off, the D-pad or the joystick, and their size. */
function TouchSettings() {
  const { touchControls, moveControl, controlsSize } = useUi(
    useShallow((s) => ({
      touchControls: s.touchControls,
      moveControl: s.moveControl,
      controlsSize: s.controlsSize,
    })),
  );
  const phone = useTouchLayout();
  const ui = useUi.getState();
  return (
    <>
      <div id="settings-touch" role="radiogroup" aria-label={t('core.settings.touch')}>
        <span style={row}>{t('core.settings.touch')}</span>
        <div style={rates}>
          {TOUCH_CHOICES.map(([name, value]) => (
            <label key={name} style={row}>
              <input
                type="radio"
                name="touch-controls"
                value={name}
                checked={touchControls === value}
                onChange={() => ui.setSetting('touchControls', value)}
              />
              {t(`core.settings.touch.${name}`)}
            </label>
          ))}
        </div>
        <p style={hint}>{t('core.settings.touch_hint')}</p>
      </div>
      <div role="radiogroup" aria-label={t('core.settings.move_control')}>
        <span style={row}>{t('core.settings.move_control')}</span>
        <div style={rates}>
          {(['dpad', 'stick'] as const).map((name) => (
            <label key={name} style={row}>
              <input
                type="radio"
                name="move-control"
                value={name}
                disabled={!phone}
                checked={moveControl === name}
                onChange={() => ui.setSetting('moveControl', name)}
              />
              {t(`core.settings.move_control.${name}`)}
            </label>
          ))}
        </div>
      </div>
      <SizeSlider
        id="settings-controls-size"
        label={t('core.settings.controls_size')}
        value={controlsSize}
        min={CONTROLS_SIZES[0]!}
        max={CONTROLS_SIZES[CONTROLS_SIZES.length - 1]!}
        disabled={!phone}
        onCommit={(v) => ui.setSetting('controlsSize', v)}
      />
      <p style={hint}>
        {t('core.settings.controls_size_hint')}
        {!phone && ` ${t('core.settings.touch_only')}`}
      </p>
    </>
  );
}

const pick: React.CSSProperties = {
  flex: '1 1 auto',
  minHeight: 32,
  font: `14px ${theme.readFont}`,
  color: theme.text,
  background: theme.field,
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
};

/**
 * The interface (B2.19c): its size (windows and the HUD, not the game picture and not the
 * touch controls), light or dark and the theme, the language (only when the game has two or
 * more that players may pick), the chat lines on a phone, the windows' places, and the
 * app and editor links.
 */
function Interface() {
  const { language, uiSize, colorMode, themeId, chatLines } = useUi(
    useShallow((s) => ({
      language: s.language,
      uiSize: s.uiSize,
      colorMode: s.colorMode,
      themeId: s.themeId,
      chatLines: s.chatLines,
    })),
  );
  const payload = useTheme((s) => s.payload);
  const offer = themesOnOffer(payload);
  const picking = payload?.playersPick === true && offer.length > 1;
  const themeShown = offer.find((o) => o.id === themeId)?.id ?? payload?.chosen ?? '';
  const phone = useTouchLayout();
  const ui = useUi.getState();
  const locales = gameLocales();
  const shown = language && locales.includes(language) ? language : currentLocale();
  return (
    <>
      <SizeSlider
        id="settings-ui-size"
        label={t('core.settings.ui_size')}
        value={uiSize}
        min={UI_SIZES[0]!}
        max={UI_SIZES[UI_SIZES.length - 1]!}
        onCommit={(v) => ui.setSetting('uiSize', v)}
      />
      <p style={hint}>{t('core.settings.ui_size_hint')}</p>
      <div role="radiogroup" aria-label={t('core.settings.colors')}>
        <span style={row}>{t('core.settings.colors')}</span>
        <div style={rates}>
          {COLOR_MODES.map((name) => (
            <label key={name} style={row}>
              <input
                type="radio"
                name="color-mode"
                value={name}
                checked={colorMode === name}
                onChange={() => ui.setSetting('colorMode', name)}
              />
              {t(`core.settings.colors.${name}`)}
            </label>
          ))}
        </div>
      </div>
      {picking && (
        <label style={{ ...row, flexWrap: 'wrap' }}>
          <span style={sliderName}>{t('core.settings.theme')}</span>
          <select
            id="theme-pick"
            value={themeShown}
            style={pick}
            onChange={(e) => ui.setSetting('themeId', e.target.value)}
          >
            {offer.map((o) => (
              <option key={o.id} value={o.id}>
                {t(o.name)}
              </option>
            ))}
          </select>
        </label>
      )}
      {locales.length >= 2 && (
        <label style={{ ...row, flexWrap: 'wrap' }}>
          <span style={sliderName}>{t('core.settings.language')}</span>
          <select
            id="settings-language"
            value={shown}
            style={pick}
            onChange={(e) => ui.setSetting('language', e.target.value)}
          >
            {locales.map((l) => (
              <option key={l} value={l}>
                {languageName(l)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label style={row}>
        <span style={sliderName}>{t('core.settings.chat_lines')}</span>
        <input
          id="setting-chat-lines"
          type="range"
          aria-label={t('core.settings.chat_lines')}
          min={0}
          max={8}
          step={1}
          value={chatLines}
          disabled={!phone}
          style={slider}
          onChange={(e) => ui.setSetting('chatLines', Number(e.target.value))}
        />
        <output style={number}>{chatLines}</output>
      </label>
      <p style={hint}>
        {t('core.settings.chat_lines_hint')}
        {!phone && ` ${t('core.settings.touch_only')}`}
      </p>
      <div style={row}>
        <button
          id="reset-windows"
          type="button"
          style={small}
          onClick={() => useWindows.getState().reset()}
        >
          {t('core.settings.reset_windows')}
        </button>
      </div>
      <InstallOffer always />
      <EditorLink />
    </>
  );
}

/** A line under a heading in the Account tab: a word in the muted colour. */
const quiet: React.CSSProperties = { color: theme.muted };

/** A message from the account's requests (sent, linked, refused), in the tab that asked. */
function AccountMessage() {
  const message = useGame((s) => s.message);
  if (!message) return null;
  return (
    <p
      id="settings-message"
      role={message.kind === 'error' ? 'alert' : 'status'}
      data-kind={message.kind}
      style={{ ...hint, color: message.kind === 'error' ? theme.danger : theme.good }}
    >
      {message.text}
    </p>
  );
}

/**
 * The account (B2.19c; the one place for it, moved from the character list's Account card
 * in the review): back to the character list, signing out, the email and its confirmation,
 * the password, the linked sign-ins (B3.1c), the second password, the authenticator app and
 * the browsers trusted to skip its code (B3.1e). Out of the world (the settings button is on
 * the character list too) there is no character to switch from. Shown only while signed in.
 */
function Account() {
  const inWorld = useGame((s) => s.screen === 'world');
  const secondPassword = useGame((s) => s.secondPassword);
  const account = useGame((s) => s.account);
  const signedIn = useGame((s) => s.email !== null);
  useEffect(() => {
    if (signedIn) void loadTrustedDevices();
  }, [signedIn]);
  const close = () => useUi.getState().setSettingsOpen(false);
  return (
    <>
      <div style={{ ...row, flexWrap: 'wrap' }}>
        {inWorld && (
          <button
            id="settings-switch-character"
            type="button"
            style={small}
            onClick={() => {
              close();
              void leave();
            }}
          >
            {t('core.settings.switch_character')}
          </button>
        )}
        {signedIn && (
          <button
            id="settings-log-out"
            type="button"
            style={small}
            onClick={() => {
              close();
              void logout();
            }}
          >
            {t('core.settings.log_out')}
          </button>
        )}
      </div>
      <AccountMessage />
      {account && <SignIns account={account} inWorld={inWorld} />}
      {secondPassword && secondPassword.mode !== 'off' && (
        <fieldset id="settings-second-password" style={group}>
          <legend style={legend}>{t('core.settings.second_password')}</legend>
          <p style={hint}>
            {secondPassword.set
              ? t('core.settings.second_password_set')
              : t('core.settings.second_password_none')}
          </p>
          {!secondPassword.set && secondPassword.mode === 'optional' && (
            <div style={row}>
              <button
                id="settings-second-password-add"
                type="button"
                style={small}
                onClick={() => {
                  close();
                  // The question is asked on the character list.
                  if (inWorld) void leave().then(askSetSecondPassword);
                  else askSetSecondPassword();
                }}
              >
                {t('core.settings.second_password_add')}
              </button>
            </div>
          )}
        </fieldset>
      )}
      {account && (
        <fieldset id="settings-authenticator" style={group}>
          <legend style={legend}>{t('core.settings.authenticator')}</legend>
          <p style={hint}>
            {account.totp
              ? t('core.settings.authenticator_on')
              : t('core.settings.authenticator_off')}
          </p>
        </fieldset>
      )}
      <TrustedDevices />
    </>
  );
}

/**
 * The email (confirmed or not, with a fresh link), the password (changed or set by email)
 * and the linked sign-ins, each linked or removed here (B3.1c). Linking goes to the
 * provider's page and back, so from the world the character leaves first, as Switch
 * character does.
 */
function SignIns({ account, inWorld }: { account: AccountView; inWorld: boolean }) {
  const busy = useGame((s) => s.busy);
  const providers = useGame((s) => s.providers);
  const linked = new Map(account.identities.map((i) => [i.provider, i]));
  // The providers on offer, then linked ones the game turned off since (they can go).
  const rows = [
    ...providers,
    ...account.identities
      .filter((i) => !providers.some((p) => p.id === i.provider))
      .map((i) => ({ id: i.provider, label: i.label })),
  ];
  // Ways in that work: the password, and sign-ins whose provider is on.
  const ways = account.identities.filter((i) => i.available).length + (account.password ? 1 : 0);
  return (
    <>
      <fieldset id="settings-email" style={group}>
        <legend style={legend}>{t('core.settings.email')}</legend>
        <p style={{ margin: 0 }}>
          {account.email}{' '}
          <span data-verified={account.verified} style={quiet}>
            {!account.verified
              ? t('core.settings.email_unconfirmed')
              : account.confirmed === false
                ? t('core.settings.email_not_needed')
                : t('core.settings.email_confirmed')}
          </span>
        </p>
        {!account.verified && (
          <>
            <p style={hint}>{t('accounts.sign-in.unconfirmed')}</p>
            <div style={row}>
              <button
                id="settings-email-resend"
                type="button"
                style={small}
                disabled={busy}
                onClick={() => void resendConfirmation()}
              >
                {t('core.settings.email_resend')}
              </button>
            </div>
          </>
        )}
      </fieldset>
      <fieldset id="settings-password" style={group}>
        <legend style={legend}>{t('core.settings.password')}</legend>
        <p style={hint}>
          {account.password ? t('core.settings.password_set') : t('core.settings.password_none')}
        </p>
        <div style={row}>
          <button
            type="button"
            style={small}
            disabled={busy || !account.verified}
            onClick={() => void passwordByMail()}
          >
            {account.password
              ? t('core.settings.password_change')
              : t('core.settings.password_add')}
          </button>
        </div>
      </fieldset>
      {rows.length > 0 && (
        <fieldset style={group}>
          <legend style={legend}>{t('core.settings.sign_ins')}</legend>
          <ul id="sign-ins" style={list}>
            {rows.map((p) => {
              const identity = linked.get(p.id);
              const off = identity !== undefined && !identity.available;
              return (
                <li
                  key={p.id}
                  data-provider={p.id}
                  data-linked={identity !== undefined}
                  style={row}
                >
                  <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>
                    {p.label}
                    {identity && (
                      <span style={quiet}>
                        {' · '}
                        {identity.email ?? t('core.settings.sign_in_linked')}
                      </span>
                    )}
                    {off && <span style={quiet}> · {t('core.settings.sign_in_off')}</span>}
                  </span>
                  {identity ? (
                    <button
                      type="button"
                      style={small}
                      aria-label={t('core.settings.remove_named', { name: p.label })}
                      // Something that works must stay: the password or another sign-in.
                      disabled={busy || ways - (off ? 0 : 1) < 1}
                      onClick={() => void unlinkProvider(p.id)}
                    >
                      {t('core.settings.remove')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      style={small}
                      aria-label={t('core.settings.link_named', { name: p.label })}
                      disabled={busy}
                      onClick={() => {
                        if (inWorld) void leave().then(() => linkProvider(p.id));
                        else void linkProvider(p.id);
                      }}
                    >
                      {t('core.settings.link')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
    </>
  );
}

const list: React.CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gap: 6,
};

/** Browsers that need no authenticator code, with Remove and Remove all (B3.1e). */
function TrustedDevices() {
  const devices = useGame((s) => s.trustedDevices);
  const busy = useGame((s) => s.busy);
  if (!devices || devices.length === 0) return null;
  return (
    <fieldset id="trusted-devices" style={group}>
      <legend style={legend}>{t('core.settings.trusted_devices')}</legend>
      <p style={hint}>{t('core.settings.trusted_devices_hint')}</p>
      <ul style={list}>
        {devices.map((d) => (
          <li key={d.id} data-device={d.id} style={row}>
            <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>
              {d.browser}
              {d.current && <span style={quiet}> {t('core.settings.this_browser')}</span>}
              <span style={quiet}>
                {' · '}
                {d.place ? `${d.place} · ` : ''}
                {t('core.settings.device_used', {
                  first: formatDate(d.firstUsed),
                  last: formatDate(d.lastUsed),
                })}
              </span>
            </span>
            <button
              type="button"
              style={small}
              aria-label={t('core.settings.remove_named', { name: d.browser })}
              disabled={busy}
              onClick={() => void removeTrustedDevice(d.id)}
            >
              {t('core.settings.remove')}
            </button>
          </li>
        ))}
      </ul>
      <div style={row}>
        <button
          type="button"
          style={small}
          disabled={busy}
          onClick={() => void removeAllTrustedDevices()}
        >
          {t('core.settings.remove_all')}
        </button>
      </div>
    </fieldset>
  );
}

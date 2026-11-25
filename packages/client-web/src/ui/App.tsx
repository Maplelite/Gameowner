import { useEffect, useLayoutEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { t, useStrings } from '../game/api.js';
import { isTouchDevice, onPhone } from '../platform/browser.js';
import { onFrameNumbers, useUi, type UiState } from '../store.js';
import { FrameOverlay } from './FrameOverlay.js';
import { GameScreens } from './GameScreens.js';
import { HoldTips } from './HoldTips.js';
import { InventoryWindows } from './InventoryWindows.js';
import { MailNotice, MailWindow } from './MailWindow.js';
import { ScrollWindow } from './ScrollWindow.js';
import { FriendsWindow } from './FriendsWindow.js';
import { PvpWindow } from './PvpWindow.js';
import { PartyWindow } from './PartyWindow.js';
import { GuildWindow } from './GuildWindow.js';
import { TradeWindow } from './TradeWindow.js';
import { AuctionWindow } from './AuctionWindow.js';
import { CashShopWindow } from './CashShopWindow.js';
import { WantedWindow } from './WantedWindow.js';
import { RankingsWindow } from './RankingsWindow.js';
import { SeasonPassWindow } from './SeasonPassWindow.js';
import { PetsWindow } from './PetsWindow.js';
import { GuildCenterWindow } from './GuildWindow.js';
import { PlayerMenu } from './PlayerMenu.js';
import { SkillsWindow } from './SkillsWindow.js';
import { BarMenu } from './BarMenu.js';
import { StatsWindow } from './StatsWindow.js';
import { QuestToast, QuestTracker, QuestWindow } from './QuestWindow.js';
import { CraftingWindow } from './CraftingWindow.js';
import { ShopWindow } from './ShopWindow.js';
import { Settings } from './Settings.js';
import { mix, theme } from './theme.js';
import { PadMenu } from './PadMenu.js';

const panel: React.CSSProperties = {
  position: 'absolute',
  top: 'max(12px, var(--safe-top))',
  left: 'max(12px, var(--safe-left))',
  padding: '6px 10px',
  font: '12px ui-monospace, Menlo, monospace',
  color: theme.text,
  background: mix(theme.panel, 72),
  border: `1px solid ${theme.line}`,
  borderRadius: 4,
};

/**
 * Phones play sideways only (owner, 15 November: "just show game in landscape always"): no
 * message asks to turn the phone. The first touch fills the screen and locks it sideways, which
 * Android's browser does even with the phone's auto-rotate off; the Android app locks sideways
 * itself (B11.1). A browser that cannot lock (an iPhone's) shows the game as it is held.
 */
/** A phone: a touch screen whose short side is a phone's, or a phone browser by its name. */
function aPhone(): boolean {
  try {
    return (
      onPhone() || (isTouchDevice() && Math.min(window.screen.width, window.screen.height) < 600)
    );
  } catch {
    return false;
  }
}

function PhoneLandscape() {
  useEffect(() => {
    // A test browser (navigator.webdriver) keeps its window: full screen would stop it resizing.
    if (!aPhone() || !document.fullscreenEnabled || navigator.webdriver) return;
    const lock = () => {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (to: string) => Promise<void>;
      };
      void orientation.lock?.('landscape').catch(() => {});
    };
    const go = () => {
      if (document.fullscreenElement) {
        lock();
        return;
      }
      void document.documentElement
        .requestFullscreen({ navigationUI: 'hide' })
        .then(lock)
        .catch(() => {});
    };
    // Every touch tries again: leaving full screen (the back gesture) turns it upright, and the
    // next touch puts it back.
    window.addEventListener('pointerdown', go, { capture: true });
    return () => window.removeEventListener('pointerdown', go, { capture: true });
  }, []);
  return null;
}

/** Sets `#hud`'s attributes for tests from the store, each only when its text changes. */
function hudNumbers(hud: HTMLElement): (state: UiState) => void {
  const written = new Map<string, string>();
  const set = (name: string, value: string) => {
    if (written.get(name) === value) return;
    written.set(name, value);
    hud.setAttribute(name, value);
  };
  return ({ frame: f, characters, bakes }) => {
    set('data-fps', String(f.fps));
    set('data-low', f.low.toFixed(1));
    set('data-worst', f.worstMs.toFixed(1));
    set('data-draws', String(f.drawCalls));
    set('data-cpu', f.cpuMs.toFixed(2));
    set('data-rate', String(f.effectiveRate));
    set('data-refresh', String(Math.round(f.refreshHz)));
    set('data-pixel-ratio', String(f.pixelRatio));
    set('data-characters', String(characters));
    set('data-bakes', String(bakes));
  };
}

/**
 * CSS overlay on top of the canvas (design 2.4). Each part reads from the store only what
 * it shows. The frame numbers (twice a second), the characters and the bakes redraw
 * nothing: the frame-rate overlay sets them on its lines while it shows, and `#hud` carries
 * them as attributes whether or not it shows (tests read them).
 */
export function App() {
  const { mode, status, gl, problem, progress, actions, overlay } = useUi(
    useShallow((s) => ({
      mode: s.mode,
      status: s.status,
      gl: s.gl,
      problem: s.problem,
      progress: s.progress,
      actions: s.actions,
      overlay: s.overlay,
    })),
  );
  // The loading line is the server's text: a new table (another language) draws it again.
  useStrings();
  const hud = useRef<HTMLDivElement>(null);
  // Before the first paint, so the attributes are there as soon as `#hud` is.
  useLayoutEffect(() => onFrameNumbers(hudNumbers(hud.current!)), []);
  return (
    <>
      <div id="hud" ref={hud} data-mode={mode} data-status={status} data-gl={gl ?? ''}>
        {status === 'ready' ? (
          overlay && <FrameOverlay />
        ) : (
          <div style={panel}>
            {status === 'no-webgl' ? (
              <span>This browser cannot run WebGL2, which the game needs.</span>
            ) : status === 'no-art' ? (
              <span role="alert">{problem}</span>
            ) : (
              <span id="starting" data-progress={Math.round(progress * 100)}>
                {t('core-world.loading')} {Math.round(progress * 100)}%
              </span>
            )}
          </div>
        )}
        {mode === 'game' && status === 'ready' && <GameScreens />}
        {actions.swapEquipment && (
          <button id="swap" type="button" style={button} onClick={actions.swapEquipment}>
            Swap equipment
          </button>
        )}
      </div>
      {status === 'ready' && mode === 'game' && <QuestTracker />}
      {/* Every in-game window draws into this layer, in the order they were clicked. */}
      <div
        id="windows"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          isolation: 'isolate',
          zIndex: 5,
        }}
      />
      {status === 'ready' && mode === 'game' && <InventoryWindows />}
      {status === 'ready' && mode === 'game' && <PartyWindow />}
      {status === 'ready' && mode === 'game' && <GuildWindow />}
      {status === 'ready' && mode === 'game' && <TradeWindow />}
      {status === 'ready' && mode === 'game' && <AuctionWindow />}
      {status === 'ready' && mode === 'game' && <CashShopWindow />}
      {status === 'ready' && mode === 'game' && <WantedWindow />}
      {status === 'ready' && mode === 'game' && <GuildCenterWindow />}
      {status === 'ready' && mode === 'game' && <PlayerMenu />}
      {status === 'ready' && mode === 'game' && <FriendsWindow />}
      {status === 'ready' && mode === 'game' && <PvpWindow />}
      {status === 'ready' && mode === 'game' && <StatsWindow />}
      {status === 'ready' && mode === 'game' && <RankingsWindow />}
      {status === 'ready' && mode === 'game' && <SeasonPassWindow />}
      {status === 'ready' && mode === 'game' && <PetsWindow />}
      {status === 'ready' && mode === 'game' && <SkillsWindow />}
      {status === 'ready' && mode === 'game' && <BarMenu />}
      {status === 'ready' && mode === 'game' && <ShopWindow />}
      {status === 'ready' && mode === 'game' && <CraftingWindow />}
      {status === 'ready' && mode === 'game' && <MailWindow />}
      {status === 'ready' && mode === 'game' && <ScrollWindow />}
      {status === 'ready' && mode === 'game' && <MailNotice />}
      {status === 'ready' && mode === 'game' && <QuestWindow />}
      {status === 'ready' && mode === 'game' && <QuestToast />}
      {status === 'ready' && <Settings />}
      {status === 'ready' && <PadMenu />}
      {status === 'ready' && <HoldTips />}
      {mode === 'game' && <PhoneLandscape />}
    </>
  );
}

const button: React.CSSProperties = {
  position: 'absolute',
  right: 'max(12px, var(--safe-right))',
  bottom: 'max(12px, var(--safe-bottom))',
  padding: '8px 14px',
  font: '600 13px system-ui, sans-serif',
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

import { create } from 'zustand';
import { GamepadInput, KeyBindings, PadBindings, type AudioCategory } from '@mmorpg/client-core';
import { CLIENT_ACTIONS } from './controls.js';
import { HUD_ACTIONS } from './game/hud.js';
import { PAD_MENU_ACTIONS } from './game/pad-actions.js';
import { TARGET_ACTIONS } from './game/targeting.js';
import { BrowserStorage } from './platform/browser.js';
import type { Overrides } from '@mmorpg/shared';
import type { FrameRate } from './render/pacing.js';
import type { FrameStats } from './render/stage.js';
import { loadSettings, saveSetting, type Resolution, type Settings } from './settings.js';

export type StageStatus = 'starting' | 'ready' | 'no-webgl' | 'no-art';

/** The settings window's tabs. */
export type SettingsTab = 'graphics' | 'sound' | 'controls' | 'interface' | 'gameplay' | 'account';

/** The key bindings page's two tabs (B5.9g). */
export type KeysPage = 'keyboard' | 'controller';

/** The player's settings are kept on this device (localStorage, when the browser allows it). */
const storage = new BrowserStorage();
const params = new URLSearchParams(location.search);
// `?play` is the server-free playground: it shows the game's own view, with no login.
const mode = params.has('demo') || params.has('play') ? 'demo' : 'game';
const saved = loadSettings(storage);

/**
 * Which key does which action (B2.19b), kept on this device: the page's one keyboard reads
 * it, the settings window changes it, and later blocks define their actions on it with
 * `keyBindings.define` (the target keys, B5.5; the attack and skill bar keys, B5.9).
 */
export const keyBindings = new KeyBindings(CLIENT_ACTIONS, storage);
/**
 * The controller's layout (B5.9g), kept on this device apart from the keys: every button
 * holds one action; the Controller tab of the key bindings window changes it, and the game's
 * own default layout (the editor's Controls settings) is set on it as the player enters.
 */
export const padBindings = new PadBindings(storage);
/** The page's one controller input: the game reads it with the keys and the touch screen. */
export const padInput = new GamepadInput(() => padBindings.layout);
// The menu and the settings window, for the controller's buttons (B5.9g).
for (const action of PAD_MENU_ACTIONS) keyBindings.define(action);
// The target keys (B5.5).
for (const action of TARGET_ACTIONS) keyBindings.define(action);
// The attack and skill bar keys (B5.9), in the game only: the demos have no skill bar.
if (mode === 'game') for (const action of HUD_ACTIONS) keyBindings.define(action);

/**
 * UI view state. Game state lives in client-core; the overlay only reads summaries. The
 * player's settings (`Settings`) are fields too: a setter keeps the choice on the device,
 * and main.tsx applies each change to the game at once (the stage, the sound, the size).
 */
export interface UiState extends Omit<Settings, 'overlay'> {
  /** `game` logs in and plays on a server; `demo` (`?demo`) shows the M2 crowd offline. */
  mode: 'game' | 'demo';
  status: StageStatus;
  /** WebGL implementation name, for the debug readout. */
  gl: string | null;
  /** The frame-rate overlay's numbers (B2.19), twice a second. */
  frame: Readonly<FrameStats>;
  characters: number;
  bakes: number;
  /** Why the game cannot start, such as LPC art that was never imported. */
  problem: string | null;
  /** How far the art has loaded while starting, 0 to 1 (B3.10b). */
  progress: number;
  /** Actions the scene offers the overlay. */
  actions: { swapEquipment?: () => void };
  /** The frame-rate overlay shows; the demos show it until the player chooses. */
  overlay: boolean;
  /** What the game shows of names and badges until the player chooses (the editor, B7.6b). */
  nameDefaults: { mine: boolean; others: boolean; monsters: boolean; badges: boolean };
  /** The settings window is open, and the tab it shows. */
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  setNameDefaults(defaults: UiState['nameDefaults']): void;
  /** A player's own changes to the HUD layout (B4.11 fills it; empty until then). */
  layoutOverrides: Overrides;
  /** The key bindings page shown under the Controls tab. */
  keysPage: KeysPage;
  setStatus(status: StageStatus, gl?: string | null): void;
  setProgress(progress: number): void;
  setScene(characters: number, bakes: number): void;
  setActions(actions: UiState['actions']): void;
  /** The game cannot start: the art is missing. */
  noArt(problem: string): void;
  setFrameStats(stats: Readonly<FrameStats>): void;
  setFrameRate(rate: FrameRate): void;
  setResolution(resolution: Resolution): void;
  setOverlay(on: boolean): void;
  /** Changes one setting and keeps it on this device. */
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
  setVolume(category: AudioCategory, volume: number): void;
  setSettingsOpen(open: boolean): void;
  setSettingsTab(tab: SettingsTab): void;
  setKeysPage(page: KeysPage): void;
}

export const useUi = create<UiState>((set, get) => ({
  mode,
  status: 'starting',
  gl: null,
  frame: {
    fps: 0,
    low: 0,
    worstMs: 0,
    cpuMs: 0,
    cpuP95Ms: 0,
    frames: 0,
    drawCalls: 0,
    rate: saved.frameRate,
    effectiveRate: saved.frameRate,
    maxRate: 60,
    refreshHz: 0,
    pixelRatio: 1,
    devicePixelRatio: 1,
  },
  characters: 0,
  bakes: 0,
  problem: null,
  progress: 0,
  actions: {},
  ...saved,
  overlay: saved.overlay ?? mode === 'demo',
  settingsOpen: false,
  settingsTab: 'graphics',
  nameDefaults: { mine: true, others: true, monsters: true, badges: true },
  setNameDefaults: (nameDefaults) => set({ nameDefaults }),
  layoutOverrides: {},
  keysPage: 'keyboard',
  setStatus: (status, gl = null) => set({ status, gl }),
  setProgress: (progress) => set({ progress }),
  // Called every frame: it changes the store (and draws the overlay again) only on a change.
  setScene: (characters, bakes) => {
    const s = get();
    if (s.characters !== characters || s.bakes !== bakes) set({ characters, bakes });
  },
  setActions: (actions) => set({ actions }),
  noArt: (problem) => set({ status: 'no-art', problem }),
  // A copy: the stage reuses its object.
  setFrameStats: (stats) => set({ frame: { ...stats } }),
  setFrameRate: (frameRate) => get().setSetting('frameRate', frameRate),
  setResolution: (resolution) => get().setSetting('resolution', resolution),
  setOverlay: (overlay) => get().setSetting('overlay', overlay),
  setSetting: (key, value) => {
    saveSetting(storage, key, value);
    // The overlay is chosen now, so it is a plain switch from here on.
    set({ [key]: key === 'overlay' ? Boolean(value) : value } as Partial<UiState>);
  },
  setVolume: (category, volume) => {
    const v = Math.min(1, Math.max(0, volume));
    if (get().volumes[category] === v) return;
    get().setSetting('volumes', { ...get().volumes, [category]: v });
  },
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  setKeysPage: (keysPage) => set({ keysPage }),
}));

/**
 * Calls `write` now and on every change of the frame numbers (twice a second), the
 * characters or the bakes, outside React: what shows them sets them straight on the page,
 * so nothing redraws for them (the overlay, and `#hud`'s attributes for tests). Gives the
 * function that stops it.
 */
export function onFrameNumbers(write: (state: UiState) => void): () => void {
  write(useUi.getState());
  return useUi.subscribe((s, was) => {
    if (s.frame !== was.frame || s.characters !== was.characters || s.bakes !== was.bakes) write(s);
  });
}

/** Whether a kind of name or badge shows now: the player's choice, else the game's default. */
export function nameShown(
  ui: Pick<
    UiState,
    'showMyName' | 'showOtherNames' | 'showMonsterNames' | 'showBadges' | 'nameDefaults'
  >,
  kind: 'mine' | 'others' | 'monsters' | 'badges',
): boolean {
  const chosen = {
    mine: ui.showMyName,
    others: ui.showOtherNames,
    monsters: ui.showMonsterNames,
    badges: ui.showBadges,
  }[kind];
  return chosen ?? ui.nameDefaults[kind];
}

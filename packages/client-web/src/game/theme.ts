import { create } from 'zustand';
import type { GameClient } from '@mmorpg/client-core';
import {
  fontFaceCss,
  PREMADE,
  themeChoose,
  themeChosen,
  themeVars,
  type ColourMode,
  type ThemePayload,
  type ThemeView,
} from '@mmorpg/module-themes/client';
import { COLOR_MODES, type ColorMode } from '../settings.js';
import { useUi } from '../store.js';
import { api } from './api.js';

/**
 * The game's look (B4.10): the theme the published game uses, from the server, in the
 * player's light or dark. Until the server answers (and in the demos, which have none) the
 * look is Classic, the colours index.html sets.
 */
export const useTheme = create<{ payload: ThemePayload | null }>(() => ({ payload: null }));

/** Classic, the look the page starts with, as a theme. */
const CLASSIC: ThemeView = {
  ...PREMADE[0]!,
  name: `themes.premade.${PREMADE[0]!.id}`,
  premade: true,
  title_font: 'pixelify-sans',
  read_font: 'system',
};

/** The themes a player may pick from: the game's alone unless the game lets them choose. */
export function themesOnOffer(payload: ThemePayload | null): ThemeView[] {
  return payload ? payload.themes : [CLASSIC];
}

const dark = matchMedia('(prefers-color-scheme: dark)');

/** The mode in use: the player's choice, or the device's own. */
export function colourModeNow(choice: 'light' | 'dark' | 'device'): ColourMode {
  return choice === 'device' ? (dark.matches ? 'dark' : 'light') : choice;
}

/** The theme in use: the player's pick if the game allows picks and it exists, else the game's. */
export function themeNow(): ThemeView {
  const { payload } = useTheme.getState();
  if (!payload) return CLASSIC;
  const picked = payload.playersPick ? useUi.getState().themeId : undefined;
  return (
    payload.themes.find((t) => t.id === picked) ??
    payload.themes.find((t) => t.id === payload.chosen) ??
    CLASSIC
  );
}

/** Puts the theme on the page: its variables on `#ui`, and its name and mode as attributes. */
export function applyTheme(): void {
  const root = document.getElementById('ui');
  if (!root) return;
  const theme = themeNow();
  const mode = colourModeNow(useUi.getState().colorMode);
  for (const [name, value] of Object.entries(themeVars(theme, mode))) {
    root.style.setProperty(name, value);
  }
  root.dataset.theme = theme.id;
  root.dataset.mode = mode;
  root.style.colorScheme = mode;
}

/** Downloads the game's themes; a server without the module leaves Classic. */
export async function loadTheme(): Promise<void> {
  try {
    useTheme.setState({ payload: await api<ThemePayload>('/themes/theme') });
  } catch {
    // Classic stays.
  }
}

/** Sends the player's pick to the server, while a character is in the world. */
let sendPick: ((pick: { theme: string; mode: string }) => void) | null = null;
/** The server's pick is being applied: it is not the player's change, so it goes nowhere. */
let applying = false;

/**
 * Keeps the character's pick on the server (B4.10), so it follows the character to any
 * device: the server sends it as the character enters and whenever another device changes
 * it, and a change made here goes to the server. A character with nothing kept keeps this
 * device's choice until the player changes it. Gives the function that stops it.
 */
export function attachThemes(client: GameClient): () => void {
  const stop = client.on(themeChosen, (m) => {
    if (m.mode === '') return;
    applying = true;
    try {
      const ui = useUi.getState();
      const mode = COLOR_MODES.find((c) => c === m.mode) as ColorMode | undefined;
      if (mode) ui.setSetting('colorMode', mode);
      ui.setSetting('themeId', m.theme === '' ? undefined : m.theme);
    } finally {
      applying = false;
    }
  });
  sendPick = (pick) => client.send(themeChoose, pick);
  return () => {
    sendPick = null;
    stop();
  };
}

let started = false;

/** Declares the fonts and keeps the page in step with the settings, the device and the game. */
export function startThemes(): void {
  if (started) return;
  started = true;
  const style = document.createElement('style');
  style.textContent = fontFaceCss(
    (f, file) => `${import.meta.env.BASE_URL}fonts/${f.folder}/${file.file}`,
  );
  document.head.append(style);
  applyTheme();
  useUi.subscribe((s, was) => {
    if (s.colorMode === was.colorMode && s.themeId === was.themeId) return;
    applyTheme();
    if (!applying) sendPick?.({ theme: s.themeId ?? '', mode: s.colorMode });
  });
  useTheme.subscribe(applyTheme);
  dark.addEventListener('change', applyTheme);
}

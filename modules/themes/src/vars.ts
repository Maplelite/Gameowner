import type { Colours } from './colours.js';
import { DEFAULT_READ_FONT, DEFAULT_TITLE_FONT, familyOf, fontOf } from './fonts.js';

/** One theme as the game and the editor's preview use it. */
export interface ThemeView {
  id: string;
  /** String key of its name. */
  name: string;
  premade: boolean;
  title_font: string;
  read_font: string;
  light: Colours;
  dark: Colours;
}

export type ColourMode = 'light' | 'dark';

/**
 * The CSS custom properties of a theme in one mode (the names the windows read through
 * `theme` in client-web: `--ui-text`, `--ui-panel` and so on).
 */
export function themeVars(theme: ThemeView, mode: ColourMode): Record<string, string> {
  const c = theme[mode];
  return {
    '--ui-text': c.text,
    '--ui-muted': c.muted,
    '--ui-panel': c.panel,
    '--ui-field': c.field,
    '--ui-line': c.line,
    '--ui-edge': c.edge,
    '--ui-accent': c.accent,
    '--ui-accent-edge': c.accent_edge,
    '--ui-on-accent': c.on_accent,
    '--ui-notice': c.notice,
    '--ui-highlight': c.highlight,
    '--ui-danger': c.danger,
    '--ui-good': c.good,
    '--ui-button': c.button,
    '--ui-button-text': c.button_text,
    '--ui-button-edge': c.button_edge,
    '--ui-menu': c.menu,
    '--ui-menu-text': c.menu_text,
    '--ui-bar-hp': c.bar_hp,
    '--ui-bar-mp': c.bar_mp,
    '--ui-bar-exp': c.bar_exp,
    '--ui-font-title': familyOf(fontOf(theme.title_font, DEFAULT_TITLE_FONT)),
    '--ui-font-read': familyOf(fontOf(theme.read_font, DEFAULT_READ_FONT)),
  };
}

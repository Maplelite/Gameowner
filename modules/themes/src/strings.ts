import { PREMADE } from './premade.js';

/** The English of the premade themes' names, registered by the server so a game can translate. */
export const THEME_STRINGS: Record<string, string> = Object.fromEntries(
  PREMADE.map((p) => [`themes.premade.${p.id}`, p.name]),
);

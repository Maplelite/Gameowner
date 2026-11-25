import type { ModuleContext } from '@mmorpg/sdk';
import { CHOICE_KEY, themeChoice, themeDefs } from './content.js';
import { COLOUR_CHOICES, themeChosen } from './messages.js';
import { DEFAULT_THEME, PREMADE } from './premade.js';
import type { ThemeView } from './vars.js';

/** What the game downloads (`/themes/theme`). */
export interface ThemePayload {
  version: number;
  /** The game's theme, an id in `themes`. */
  chosen: string;
  /** Players may pick from `themes`: there is more than the game's own on offer. */
  playersPick: boolean;
  /** The game's theme and every theme marked available to players. */
  themes: ThemeView[];
}

/** A character's pick: a theme id (empty: the game's own) and light, dark or device. */
export interface PlayerChoice {
  theme: string;
  mode: string;
}

/**
 * The published themes, which the game uses and which players may pick, and each
 * character's own pick (B4.10), kept in `themes_player` so it follows the character to any
 * device.
 */
export class ThemeService {
  constructor(private readonly ctx: ModuleContext) {}

  /** Every theme of the published game, premade first. */
  all(): ThemeView[] {
    const snapshot = this.ctx.content.snapshot();
    const own = [...snapshot.all(themeDefs).values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((d): ThemeView => ({
        id: d.id,
        name: d.name,
        premade: false,
        title_font: d.title_font,
        read_font: d.read_font,
        light: d.light,
        dark: d.dark,
      }));
    const premade = PREMADE.map((p): ThemeView => ({
      id: p.id,
      name: `themes.premade.${p.id}`,
      premade: true,
      title_font: 'pixelify-sans',
      read_font: 'system',
      light: p.light,
      dark: p.dark,
    }));
    return [...premade, ...own];
  }

  /** The id of the theme the game uses; one that is gone falls back to Classic. */
  chosen(): string {
    const row = this.ctx.content.snapshot().get(themeChoice, CHOICE_KEY);
    const id = row?.theme ?? DEFAULT_THEME;
    return this.all().some((t) => t.id === id) ? id : DEFAULT_THEME;
  }

  /** The themes players may pick: the game's own, and each one marked available. */
  offered(): ThemeView[] {
    const chosen = this.chosen();
    const row = this.ctx.content.snapshot().get(themeChoice, CHOICE_KEY);
    const marked = new Set(row?.available ?? []);
    return this.all().filter((t) => t.id === chosen || marked.has(t.id));
  }

  payload(): ThemePayload {
    const themes = this.offered();
    return {
      version: this.ctx.content.activeVersion,
      chosen: this.chosen(),
      playersPick: themes.length > 1,
      themes,
    };
  }

  /** A character's pick; a theme that is no longer on offer reads as the game's own. */
  async choiceOf(characterId: number): Promise<PlayerChoice> {
    const [row] = await this.ctx.db.query<{ theme: string; color_mode: string }>(
      'SELECT theme, color_mode FROM themes_player WHERE character_id = $1',
      [characterId],
    );
    if (!row) return { theme: '', mode: '' };
    const on = this.offered().some((t) => t.id === row.theme);
    return { theme: on ? row.theme : '', mode: row.color_mode };
  }

  /**
   * Keeps a character's pick if it is one the game allows (a theme on offer or empty, and
   * light, dark or device), and tells every device the character is on. Answers whether it
   * was kept; a refused pick tells the device what stands instead.
   */
  async choose(characterId: number, pick: PlayerChoice): Promise<boolean> {
    const allowed =
      (pick.theme === '' || this.offered().some((t) => t.id === pick.theme)) &&
      (COLOUR_CHOICES as readonly string[]).includes(pick.mode);
    if (allowed) {
      await this.ctx.db.query(
        `INSERT INTO themes_player (character_id, theme, color_mode) VALUES ($1, $2, $3)
         ON CONFLICT (character_id) DO UPDATE
         SET theme = $2, color_mode = $3, updated_at = now()`,
        [characterId, pick.theme, pick.mode],
      );
    }
    await this.send(characterId);
    return allowed;
  }

  /** Sends a character's pick to each device it is signed in on. */
  async send(characterId: number): Promise<void> {
    const choice = await this.choiceOf(characterId);
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(themeChosen, choice);
    }
  }

  /** Forgets a purged character's pick. */
  async forget(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM themes_player WHERE character_id = $1', [characterId]);
  }
}

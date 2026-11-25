import { defineContentType, textKey, z } from '@mmorpg/sdk';
import { COLOUR_KEYS, HEX, type ColourKey } from './colours.js';
import { DEFAULT_READ_FONT, DEFAULT_TITLE_FONT, FONT_IDS } from './fonts.js';
import { DEFAULT_THEME, PREMADE } from './premade.js';

const colour = z.string().regex(HEX, 'a colour is #rrggbb');

const classic = PREMADE.find((p) => p.id === DEFAULT_THEME)!;
const coloursOf = (mode: 'light' | 'dark') =>
  z
    .object(
      Object.fromEntries(COLOUR_KEYS.map((k) => [k, colour])) as Record<ColourKey, typeof colour>,
    )
    .default(classic[mode]);

/**
 * A theme of the game's own (B4.10): fonts and the colours of the windows, menus, buttons and
 * bars, one set for light and one for dark. Usually made by copying a premade theme in the
 * editor's UI theme panel and changing what you like; `based_on` is the one it was copied
 * from. Its `id` may not be a premade theme's.
 */
export const themeDefs = defineContentType({
  id: 'themes.theme',
  table: 'themes_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/, 'lowercase letters, digits and hyphens'),
    /** String key of the theme's name. */
    name: textKey(),
    based_on: z.string().default(DEFAULT_THEME),
    /** A font id from `FONTS`. */
    title_font: z.string().default(DEFAULT_TITLE_FONT),
    read_font: z.string().default(DEFAULT_READ_FONT),
    light: coloursOf('light'),
    dark: coloursOf('dark'),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (PREMADE.some((p) => p.id === r.id)) {
        ctx.error(`${r.id} is the name of a premade theme`, r.id);
      }
      for (const f of [r.title_font, r.read_font]) {
        if (!FONT_IDS.includes(f)) ctx.error(`${f} is not one of the game's fonts`, r.id);
      }
    }
  },
});

/** The key of the one row that says which theme the game uses. */
export const CHOICE_KEY = 'game';

/**
 * Which theme the game uses (B4.10), a premade theme's id or one of the game's own, and which
 * themes players may pick (`available`, ids of premade or own themes; the game's theme is
 * always on offer). Players never make themes of their own.
 */
export const themeChoice = defineContentType({
  id: 'themes.choice',
  table: 'themes_choice',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.literal(CHOICE_KEY).default(CHOICE_KEY),
    theme: z.string().min(1).default(DEFAULT_THEME),
    available: z.array(z.string()).default([]),
  }),
});

export type ThemeDef = z.output<typeof themeDefs.schema>;
export type ThemeChoice = z.output<typeof themeChoice.schema>;

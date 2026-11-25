# themes

The look of the game's windows (B4.10, the UI theme editor): fonts, and colours for windows,
menus, buttons and bars, in a light and a dark version. Foundation layer; requires nothing
(Review D73): it reads no other module's tables and hears no events.

## What a theme sets

- **Fonts:** a title font and a reading font, from `FONTS` (`src/fonts.ts`): the system's own
  and the open-licence fonts the game ships (Pixelify Sans, Press Start 2P, Silkscreen,
  Atkinson Hyperlegible, Lora), each credited in
  `packages/client-web/public/fonts/<font>/CREDITS.md`.
- **Colours,** 21 of them, each `#rrggbb`, once for light and once for dark (`COLOUR_KEYS`):
  windows (panel, field, line, edge, text, muted), highlights (accent, accent edge, text on
  accent, notice, highlight, danger, good), buttons (button, text, border), menus (menu,
  text) and bars (HP, MP, EXP).

`themeVars(theme, mode)` turns a theme into the CSS variables the game's windows read
(`--ui-panel`, `--ui-bar-hp`, `--ui-font-title` and so on; `packages/client-web/src/ui/theme.ts`
names them).

## Premade themes

Ten, each in light and dark, with plain names (`PREMADE`, `src/premade.ts`): Classic, Ocean,
Forest, Ember, Amethyst, Rose, Slate, Desert, Mint and Copper. Classic's dark is the look the
game had before themes. They are code, not content, so they are the same in every game; the
test checks that every pair of text and background keeps its contrast. Their names are
registered as the strings `themes.premade.<id>`.

## Content

| Type            | Table           | Rows                                                                                       |
| --------------- | --------------- | ------------------------------------------------------------------------------------------ |
| `themes.theme`  | `themes_defs`   | The game's own themes: id, name (a string key), fonts, colours                             |
| `themes.choice` | `themes_choice` | One row, key `game`: the theme the game uses, and `available`, the themes players may pick |

A game's own theme is made by copying a premade one in the editor's **UI theme** tab; its
`based_on` says which. Each theme, premade or the game's own, is marked **Available to
players** or not (the `available` list; migration `0002`). The game's own theme is always on
offer. Players only pick from those; they never make a theme. Publish refuses a theme whose
id is a premade theme's, one with an unknown font or a bad colour, and a choice or an
available list that names no theme. A choice that names a theme that is gone falls back to
Classic.

## A character's pick

Each character's pick (a theme id, or empty for the game's own, and `light`, `dark` or
`device`) is kept on the server in `themes_player`, so it follows the character to any
device the character signs in with (Windows, web, Android). The client sends `themes.choose`
from the settings window; the server keeps it only if the theme is on offer (or empty) and
the mode is one of the three, and answers `themes.chosen` to every device of the character.
`themes.chosen` also comes as the character enters the world. A theme that stops being
available reads as the game's own, in the character's mode. A purged character's pick is
deleted. A character with nothing kept keeps what the device had until the player changes it.

## Route

`GET /api/themes/theme` (no sign-in) gives `{ version, chosen, playersPick, themes }`:
`themes` is the game's theme and every theme marked available, and `playersPick` says there
is more than one. The game asks at start and again when new content is published.

## In the game and the editor

The game (`packages/client-web/src/game/theme.ts`) puts the theme's variables on `#ui` and
sets `data-theme` and `data-mode` there. The player's choice of **Light**, **Dark** or
**Follow my device** (and the theme, from those marked available) is kept on this device
(`ui.color_mode`, `ui.theme`, which is all a player has before signing in) and, in the world,
on the server per character. Dark is the default, so a game without a choice looks as it
did before. The editor's UI theme tab (`packages/editor/src/themes`) is a Database tab: the
themes listed, a copy edited with colour pickers, fonts and a live preview of the menu bar, bag,
character, skills, a dialogue and the HUD bars, in light and dark.

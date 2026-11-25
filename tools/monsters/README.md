# Monster sheets

`pnpm monsters:build` cuts every monster sheet of the game from the credited art packs and
writes them into `packages/client-web/public/assets/lpc-monsters/` with `monsters.json` and
`CREDITS.md`. A monster or an NPC uses one as the look `sheet:<name>`.

The sheets come from two places:

- `specs.ts`: the engine's own list (the sheets of the opening).
- `game/monsters/*.json`: recipes written as data, one file for each sheet. This is how the
  content creator brings a sheet in without code. A rebuild keeps them: every run builds
  both lists, so a sheet is never dropped.

Only `slime`, `bat` and `eyeball` are copied whole from the LPC monsters pack and are not
built. The name of a recipe's sheet (and of each of its variants) must not be one that
`specs.ts` or another recipe already has; the build stops with the name if it is.

## A recipe

A recipe describes a grid of equal cells in one image under `assets/`: which row faces which
way, and which columns are the frames of each animation. Columns count from 0, rows too.

```json
{
  "key": "goat-kid",
  "file": "monster-packs/some-goat-pack/goat.png",
  "pack": "monster-packs/some-goat-pack",
  "frame": [64, 64],
  "rows": { "up": 0, "left": 1, "down": 2, "right": 3 },
  "walk": { "from": 0, "count": 4 },
  "attack": { "columns": [4, 5, 6] },
  "hurt": { "columns": [7] },
  "death": {
    "file": "monster-packs/some-goat-pack/goat-die.png",
    "frame": [64, 64],
    "row": 0,
    "columns": { "from": 0, "count": 5 }
  },
  "variants": [{ "key": "goat-kid-red", "recolour": { "hue": 20 } }]
}
```

| Field              | Meaning                                                                                                                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`              | The name in `sheet:<name>`: letters, numbers and dashes.                                                                                                                                                         |
| `file`             | The source image, relative to `assets/`.                                                                                                                                                                         |
| `pack`             | The folder under `assets/` whose `pack.json` is the credit (`monster-packs/<slug>` or `lpc-packs/<slug>`). `CREDITS.md` quotes it.                                                                               |
| `note`             | Optional. Used as the credit line if the pack's `pack.json` has no title.                                                                                                                                        |
| `frame`            | `[width, height]` of one cell.                                                                                                                                                                                   |
| `origin`           | Optional `[x, y]` where the grid starts in the image (default `[0, 0]`).                                                                                                                                         |
| `rows`             | The row of each facing: `up`, `left`, `down`, `right`.                                                                                                                                                           |
| `mirror`           | Optional: the side that has the art. `"right"`: the right row is drawn, and left is the right row flipped (leave left's row out); `"left"` the other way round. `game/monsters/mouse-white.json` uses `"right"`. |
| `walk`             | The walk columns: a list `[0, 1, 2, 1]` or `{ "from": 0, "count": 3 }`. Required.                                                                                                                                |
| `idle`             | Optional columns (default: the first walk column).                                                                                                                                                               |
| `attack`, `hurt`   | Optional `{ "columns": …, "rows": { "down": 5 } }`. `rows` defaults to the facing rows. No attack frames: the walk plays quickly.                                                                                |
| `attackFile`       | Optional second image the attack columns are cut from.                                                                                                                                                           |
| `death`            | Optional `{ file, frame, origin?, row, columns, frameMs? }`: the fall, in order. No death frames: it fades and sinks.                                                                                            |
| `keyOut`           | Optional `[r, g, b]`: a plain background of this colour becomes see-through.                                                                                                                                     |
| `scale`            | Optional: drawn size as a multiple of the frame (art that is small in its pack).                                                                                                                                 |
| `walkMs`, `idleMs` | Optional milliseconds per frame.                                                                                                                                                                                 |
| `variants`         | Optional recoloured or bigger copies: `{ key, recolour?: { hue, sat, val, tint, amount }, scale?, pack? }`.                                                                                                      |

Instead of the grid, a pack whose facings are laid out unevenly (a wolf: front and back frames
narrow, side frames wide, on different rows) can give `dirs`: for each facing `up`, `left`,
`down`, `right`, either `{ "idle": [[x, y, w, h], …], "walk": […], "attack"?: […], "hurt"?: […] }`
or `{ "from": "left", "flip": true }` (the mirror of another facing), and the death frames as
`"death": { "file": …, "frames": [[x, y, w, h], …] }`. `dirs` replaces `frame`, `rows` and `walk`.

The build refuses a recipe whose pack folder has no `pack.json`, whose image lies outside the
pack folder, whose numbers are not whole pixels, whose frame lies outside its image, or whose
name (or `<name>.png`, `<name>-death.png`) a shipped sheet already uses, such as `slime`.

Every frame is padded to a square with its feet on the bottom edge, so cells of any size work.
The art keeps its licence: the build copies the pack's credit into `CREDITS.md`. Never draw art
in code; every pixel comes from a credited pack. Test a new recipe with `pnpm monsters:build`
and `pnpm vitest run tools/monsters packages/client-web/test/fight-art.test.ts`.

## What a built sheet must be

Each row faces its own way (up, left, down, right), one whole creature per frame: no strip of
the next cell, no portrait, no attack pose in the walk, and none of the packs' magenta filler
(255, 0, 220). Packs lay out their rows in different orders (back first, front first, right
before left), so read each source sheet before choosing `rows`. `specs.test.ts` names each
sheet's facings by the source cells they must come from, checks every built idle and walk frame
against them pixel for pixel, and fails on any filler pixel in any built sheet.

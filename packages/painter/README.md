# KichiCreator Painter (KCP)

Our own code. It began as the root app of Maplelite/pixeleditor at commit 79dfdf4; since W0k
this repository is the only source (pixeleditor is finished and is not synced from again). It
has no demo mode and no fake data. It stays outside eslint, prettier and typecheck for now (see
`eslint.config.js`, `.prettierignore`). Tests: `pnpm --filter @mmorpg/painter test`
(`node --test`). The browser runner `test/browser/run.js` is copied as it was and is not run in
this block (it needs Playwright's browser against `tools/serve.js`; W0x serves Painter at
`/painter/` and runs it).

A pixel-art and animation editor that runs in the browser. It is plain JavaScript with no
build step and no dependencies, so it runs from any static host, GitHub Pages included.

- **Drawing tools:** pencil, eraser, spray, paint bucket (contiguous or all matching pixels,
  with a tolerance), line, rectangle and ellipse (outlined or filled), contour fill, dithered
  gradient, text, eyedropper, move, hand and zoom.
- **Brushes and inks:** square or round brushes of any size, custom brushes made from a
  selection (Ctrl+B), pixel-perfect strokes, horizontal and vertical mirror symmetry, and
  simple, alpha-compositing, lock-alpha and shading inks.
- **Selections:** rectangle, ellipse, lasso and magic wand; Shift adds, Alt subtracts,
  Shift+Alt intersects. Cut, copy, copy merged and paste; pasted or moved pixels float until
  you press Enter, and Esc cancels.
- **Layers:** visibility, lock, opacity and Aseprite's 19 blend modes, merge down, flatten,
  duplicate and reorder; groups that fold, with their own opacity and blend mode (drag a layer
  onto a group to put it inside); reference layers from a picture, shown while you draw but
  left out of exports.
- **Tilemap layers:** layers drawn from a tileset, as in Aseprite 1.3. The Tile Brush places
  the tile picked in the Tileset panel; drawing on the layer with any tool makes tiles and
  changes them, either everywhere the tile is used or as a new tile in that place. Image layers
  convert to tilemaps (equal tiles kept once) and back; the Move tool moves a tilemap by whole
  tiles; unused tiles can be removed, and the tiles copied out to a new sprite.
- **Animation:** frames with their own durations, a timeline, tags with forward, reverse and
  ping-pong directions and repeat counts, onion skin, playback and a preview panel; linked
  cels (Shift+click a run of cels, then Link Cels), where one picture is shared by several
  frames.
- **Slices:** the Slice tool (Shift+C) draws named rectangles; each can have a 9-slice centre
  and a pivot. They are kept in `.aseprite` files and in the sprite sheet JSON, can be exported
  as one PNG each, and can become one KichiCreator object each, standing on its pivot.
- **Indexed colour (Sprite › Color Mode):** every pixel is one of the palette's colours, so
  editing a palette colour changes every pixel that uses it; saved as 8-bit `.aseprite`.
- **Colour:** foreground and background colours, an HSV picker with alpha, palette presets
  (DB16, DB32, PICO-8, Endesga 32, Sweetie 16, Game Boy, greyscale), and palette import and
  export as `.gpl` and `.hex`.
- **Sprite and image edits:** canvas size, sprite size, rotate, flip, crop, trim, outline,
  replace colour, hue/saturation, brightness/contrast and invert. Edits apply to the
  selection when there is one.
- **Windows you arrange:** every panel (Tools, Colour, Palette, Preview, Timeline, Tile Forge)
  can be dragged to the left, right or bottom dock, onto another panel to share it as a tab, or
  out into a floating window that you move and resize. Panels collapse, close and come back
  from the Window menu; docks resize with their splitters. The layout is remembered, and
  Window › Reset Layout puts it back. Tools with variants share a button (right-click or hold
  it for the others), as in Aseprite.
- **Tile painting:** the Tileset panel takes any open sprite as a tileset; the Tile Brush (K)
  stamps the picked tile or block of tiles on the grid, and right-click erases. In Terrain
  mode it paints an LPC-layout terrain sheet (3 × 6 tiles, such as the LPC base terrains or a
  Tile Forge sheet) by area and picks the edge, corner and inner-corner tiles itself, mixing
  in the fill variants.
- **Everything a map needs from art:** the Tile Properties panel sets what each tile does on a
  KichiCreator map (solid, height, ramps, wall faces, the tile above for doors and windows,
  glow, autotile edges), with an overlay on the canvas; tilesets export animated from the
  sprite's frames; objects get their foot, kind, solid, flat, glow and light in a review step.
- **Tile tools (Tiles menu):** the Tile Forge panel (seamless LPC-style ground tiles, variants,
  detail tiles and terrain sheets, from a seed), wrap drawing for seamless tiles, Offset by Half
  (Shift+F) to bring the seams to the middle, a 3×3 tiled preview, Import Sprite Sheet (Ctrl+I)
  to cut a tileset into frames, Snap to Palette (with ordered dithering), and hue-shifted colour
  ramps.
- **Views and documents:** grid, pixel grid, tiled mode (X, Y or both), several open sprites
  in tabs, undo and redo, Aseprite's keyboard shortcuts (Edit › Keyboard Shortcuts), and
  autosave in the browser.
- **Files:** opens and saves `.aseprite` and `.ase` files; opens PNG, GIF, JPEG and WebP
  images; exports PNG (one frame or all frames, scaled), sprite sheets with Aseprite-style
  JSON (hash or array), and animated GIFs.
- **GitHub:** sign in with a personal access token, save to a repository, branch and path
  with a commit message, browse a repository and open files from it, and re-save with Ctrl+S.
- **A game server:** when the site hosting KichiCreator Painter provides it, open from and save to the
  game's own art folder through a three-request HTTP interface.
- **KichiCreator:** with a KichiCreator server set up, a KichiCreator menu exports art as
  tilesets (with Terrain-brush terrains for LPC blocks), objects, item icons and character
  parts that the KichiCreator editor lists at once, and opens the game's tilesets, object sets
  and pictures to edit and save back. See `docs/kichicreator-integration.md`.
- **On other websites:** copy the folder into any site, or show it in a frame; the host page
  can send files in and gets them back when the user saves.

## The website

The KichiCreator website (hub pages) is `packages/website` in this repository: see its README.
Its pixel font is the same file as `assets/app/font`. One account works across every app
(`docs/accounts.md`); the front page is the Kichi Game Hub (players), the console the Kichi
Creator Hub (makers, by team role): `docs/hubs.md`.

## Running it

Open `index.html` through any static web server (ES modules do not load from `file://`):

```sh
npm start            # serves the folder on http://localhost:8080
```

On GitHub Pages, publish the repository root; there is nothing to build.

## On a phone

On a small touch screen the docks give way to a full-screen canvas: a top bar (menu,
the open sprite, undo, redo, play), a scrolling tool strip, and buttons that slide the
panels up as sheets (tool options, colour, palette, layers and frames, tileset, Tile Forge,
preview). One finger draws; two fingers pinch to zoom and drag to pan. Hold a tool button
for its other tools. Turn the phone or enlarge the window and the docks come back as you
left them.

## Simple mode

View › Simple Mode (☰ › View on a phone) turns KichiCreator Painter into a very plain
drawing app: a full-screen canvas, seven big labelled tools (Draw, Erase, Fill, Pick, Line,
Box, Mirror), a brush-size slider, big colour swatches, and a short menu with new pictures
in four sizes, open, save, save as a PNG picture (enlarged to about 1024 px so it stays
sharp), share, clear and fit. "Full editor" switches back. The choice is remembered.

## Updates

When opened, Painter checks `version.json`. If a new version is published, the loading screen
(the KCP logo and a walking slime) says "Updating to …", the old offline files are dropped
and the page reloads once with the new ones. Before publishing a change, give it a new
version: `node tools/bump-version.mjs`.

## Installing it as an app

On a site served over HTTPS (GitHub Pages is), Chrome and Edge offer to install Pixel
Studio: on a phone, ⋮ › **Install app** (or Add to Home screen); on a computer, the install
button at the right of the address bar. It then has its own icon and window, opens offline,
and on a computer can open `.aseprite` files from the file manager. It still updates itself
when a new version is published. (`manifest.webmanifest`, `sw.js`.)

## Putting it on a website

Copy the folder into the site (any sub-folder works) and link to it, or show it in an
`<iframe>`. An optional `pixel-studio.config.json` beside `index.html` names a game server to
open and save from, and the sites allowed to frame it. `docs/embedding.md` describes the
settings, the server interface and the frame messages; `examples/embed.html` is a working
host page.

## Saving to GitHub

Choose **File › Sign in to GitHub** and paste a personal access token:

- a **fine-grained token** with **Contents: Read and write** on the repositories you save to, or
- a **classic token** with the `repo` scope (`public_repo` for public repositories only).

The token is sent only to `api.github.com`. It is kept for the browser tab, or in this
browser's local storage if you tick **Remember on this computer**. Sign out from the File menu
or the button at the top right.

**File › Save to GitHub…** (Ctrl+Alt+S) asks for the repository, branch, path and commit
message. After that, **Save** (Ctrl+S) commits to the same file again. If someone else changed
the file on GitHub in the meantime, the save stops and says so instead of overwriting their
change. **File › Open from GitHub…** (Ctrl+Alt+O) browses a repository's folders.

## Autosave

Every open sprite is saved in the browser (IndexedDB) a moment after each change and when the
page closes, and comes back the next time you open KichiCreator Painter. Autosave is not a backup:
save to a file or to GitHub to keep your work anywhere else. Closing a tab removes its
autosave.

## Tests

```sh
npm test               # unit tests (Node 20+): drawing, blend modes, file formats, GitHub and server saving
npm run test:browser   # drives the app in Chromium through Playwright
```

The unit tests need nothing installed. The browser test needs Playwright with Chromium.

## Code layout

- `src/core/` — the model and the pixel work, independent of the page: colours, images,
  blend modes, drawing and fills, selections, transforms, the sprite (layers, frames, cels,
  tags) and undo history.
- `src/io/` — file formats: `.aseprite`, PNG, GIF, palettes and sprite sheets.
- `src/github/` — the GitHub contents API client.
- `src/server/` — the client for a game server's art folder (`docs/embedding.md`).
- `src/kichi/` — the KichiCreator client and the rows Painter builds for it.
- `src/tiles/` — the Tile Forge generator, terrain auto-tiling, and the tile and palette tools.
- `src/app/` — the editor's interface.
- `test/` — unit tests, the browser test and fixtures.

## Licence

MIT. See `LICENSE`. The test fixture `test/fixtures/indexed.aseprite` is from the MIT-licensed
ase-parser package; see `test/fixtures/CREDITS.md`. The icons are Tabler Icons (MIT); see
`assets/icons/CREDITS.md`.

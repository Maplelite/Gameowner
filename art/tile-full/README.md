# Full tile art from v83

`art/tile-full/` holds every tile picture of the global MapleStory **v83**
client at its full size, with no crop. A slope keeps the dirt under its ramp,
so a reader can draw the ramp exactly where v83 draws it.

The site art in `art/tile/` is cut to its tile cell before it shrinks. A slope
canvas is taller than one cell (90x94 is usual), and the cut takes the bottom
of the ramp away. This folder keeps all of it.

## Layout

```
art/tile-full/raw/<set>/<piece>.<n>.png    the v83 canvas, original size
art/tile-full/16/<set>/<piece>.<n>.png     the same canvas on the 16 px cell, no crop
art/tile-full/16p/<set>/<piece>.<n>.png    the 16 file after the palette step
art/tile-full/tiles.json                   every canvas: size, origin, z, foothold, slope
art/tile-full/missing.json                 every canvas that is missing or empty
art/tile-full/size-mismatch.json           every 16p file whose size differs from its 16 file
```

`<set>` is the tile set, for example `grassySoil.img`. `<piece>` is the piece,
for example `slLU`, and `<n>` is the variant number the game keeps, `0` up to
`8`. So `art/tile-full/16p/grassySoil.img/slLU.0.png` is variant 0 of the
`slLU` piece of the `grassySoil` set, in the colours of the site.

`16/` and `16p/` hold the same file names and the same canvas sizes. `16p/` is
the set the game uses.

## How it was made

The source is `Map.wz` of the GMS v83 client, the same archive as
`art/maps/v83-raw`. `Map.wz` holds the `Tile` tree, so no other file is needed.
The archive is converted to `.nx` with `NoLifeWzToNx`, then read by
`scripts/nxread.py`.

```bash
cd /tmp/v83 && NoLifeWzToNx Map.wz -c        # writes Map.nx
/tmp/venv/bin/python scripts/export_tile_full.py \
    --map-nx /tmp/v83/Map.nx --palette art/palette.txt
```

`scripts/export_tile_full.py` reads `Tile/<set>.img/<piece>/<n>` from `Map.nx`
and does three things:

1. writes the canvas as a PNG at its own size, unaltered: `raw/`;
2. shrinks it to the 16 px cell with nearest neighbour, no crop: `16/`;
3. runs `scripts/palette_art.py` on every `16/` file and writes the result to
   `16p/`.

The canvas bytes in `Map.nx` are BGRA, and `nxread.py` swaps the red and blue
bytes so the PNG has the colours the game shows. That is the same reader the
site art uses.

## The scale

A v83 tile cell is 90x60 game pixels. The site cell is 16x16, so each canvas
takes two factors:

| axis | factor | 90 px becomes | 94 px becomes |
| --- | --- | --- | --- |
| width | 16/90 = 17.7778% | 16 | 16 |
| height | 16/60 = 26.6667% | 16 | 25 |

`width16 = max(1, round(width * 16/90))` and
`height16 = max(1, round(height * 16/60))`. Resampling is nearest neighbour, so
a pixel stays a hard square and no colour is mixed.

There is **no 32 px copy**: the 16 px cell is the size of the site art. 2x on a
90x60 canvas is 180x120, which is a different grid and does not line up with
`art/tile`.

Because nothing is cropped, a slope keeps its extra rows. The sizes differ from
set to set, and `tiles.json` gives the exact size of every file. Most pieces:

| piece | size on the 16 px cell |
| --- | --- |
| `bsc` | 16x16 |
| `enH0`, `enH1` | 16 or 32 wide, 3 to 23 tall |
| `enV0`, `enV1` | 2 to 15 wide, 16 or 32 tall |
| `edU`, `edD` | 4 to 24 wide, 3 to 17 tall |
| `slLU`, `slRU`, `slLD`, `slRD` | 16 wide, 16 to 36 tall; 4 of them 32 wide and up to 49 tall |

The `origin` of a canvas takes the same two factors, so the point the game
places the tile by sits on the 16 px grid:
`originX16 = round(originX * 16/90)` and `originY16 = round(originY * 16/60)`.

## The palette step

`16p/` is the output of `scripts/palette_art.py`, the tool that the site art
uses, with the same settings:

| setting | value | flag |
| --- | --- | --- |
| palette | `art/palette.txt`, 128 colours in 14 ramps | `--palette` |
| colour distance | CIELAB, the difference the eye sees | |
| ramp tolerance | 8 CIELAB units | `--ramp-tolerance` |
| speckle tolerance | 30 CIELAB units | `--speckle-tolerance` |
| lightness tolerance | 20 CIELAB units | `--lightness-tolerance` |
| area radius | 3 pixels, so a 7x7 square | `--area-radius` |
| passes | 3 | `--passes` |
| dithering | none | |

The step changes colours only. It keeps every pixel where it is and keeps its
alpha, so a `16p` file must have the exact size of its `16` file. The script
checks all 2,161 pairs and writes any that differ to `size-mismatch.json`. The
list is empty: 0 mismatches.

The run wrote 2,161 files with 0 failures. Every pixel of every `16p` file is
one of the 128 palette colours.

## `tiles.json`

```json
{"source":"Map.nx v83 (Map.wz/Tile)","unit":"game pixels","grid":16,
 "scale":{"x":0.177778,"y":0.266667,"cell":[90,60]},
 "palette":{...},"counts":{...},"tilesets":{...},
 "tiles":[{"tileset":"grassySoil.img","piece":"slLU","variant":0,
   "path":"grassySoil.img/slLU.0.png",
   "raw":{"file":"raw/grassySoil.img/slLU.0.png","width":90,"height":94,
          "originX":90,"originY":94},
   "grid16":{"file":"16/grassySoil.img/slLU.0.png","width":16,"height":25,
             "originX":16,"originY":25},
   "palette":"16p/grassySoil.img/slLU.0.png","z":-3,
   "foothold":{"points":[[0,-85]],"emptyNodes":1,"nodeNames":["1"],"map":[]},
   "slope":{"raw":{"start":[0,61],"end":[89,0],"columns":90,"canvas":[90,94]},
            "grid16":{"start":[0,16],"end":[15,1],"columns":16,"canvas":[16,25]}}}]}
```

| field | what it holds |
| --- | --- |
| `tileset` | the tile set, the name of the `Tile/<set>.img` node |
| `piece` | `bsc`, `enH0`, `enH1`, `enV0`, `enV1`, `edU`, `edD`, `slLU`, `slRU`, `slLD`, `slRD` |
| `variant` | the frame number the game keeps, a number |
| `path` | the file name inside `16/` and `16p/` |
| `raw` | the full size file: `file`, `width`, `height`, `originX`, `originY`, in game pixels |
| `grid16` | the 16 px cell file: the same fields on the site cell |
| `palette` | the file the game uses, after the palette step |
| `z` | the `z` of the canvas; `null` when the canvas has none |
| `foothold` | the foothold properties of the canvas, when it has any |
| `slope` | for a `sl*` piece, the top edge of the picture at both sizes |

`tilesets` repeats this per set: the pieces it holds, how many variants each
has, and any `name` or `mag` field the set keeps (3 sets have a `name`, 2 have
 a `mag`).

### The foothold properties

v83 keeps a foothold on some tile canvases: 1,608 of the 2,161 have one. The
point is in game pixels, measured from the canvas origin, so it moves with the
canvas and it is not scaled here.

```json
"foothold":{"points":[[90,-25]],"emptyNodes":1,"nodeNames":["1"],"map":[]}
```

| field | what it holds |
| --- | --- |
| `points` | every point the canvas keeps, as `[x, y]`, in game pixels |
| `emptyNodes` | how many filler nodes the canvas also holds (they carry no point) |
| `nodeNames` | the names of those filler nodes |
| `map` | the entries of the canvas `map` node, when it has one; the list is empty in v83 |

No v83 tile canvas holds a foothold `map` entry, so slope data lives in the
picture itself, and in the `slope` field below.

## The slope line

A slope picture is the only place the ramp is written down. For a `sl*` piece
the record holds the top edge read from the picture: for each column, the first
pixel that is not transparent. 419 canvases are slopes.

```json
"slope":{"raw":{"start":[0,61],"end":[89,0],"columns":90,"canvas":[90,94]},
         "grid16":{"start":[0,16],"end":[15,1],"columns":16,"canvas":[16,25]}}
```

| field | what it holds |
| --- | --- |
| `start` | `[x, y]` of the first column that has an opaque pixel, and its first opaque row |
| `end` | the same for the last such column |
| `columns` | how many columns have an opaque pixel |
| `canvas` | `[width, height]` of the picture the points belong to |

`start` and `end` are in the pixels of their own picture, measured from its
top-left corner like every other coordinate here, so `raw` points are game
pixels and `grid16` points are 16 px cell pixels. The two sizes are read from
their own PNG, not scaled from each other, so a reader can check either.

The reading follows the picture, so it fits a set whose slope is a grass ramp.
A few sets have a dark face above the ramp that fills the top row of the
canvas, for example `NightMarketTW`. There the first opaque pixel of every
column is on row 0, and `start` and `end` both sit on that row. That is the
top of the picture, not the walking line. If you want the walking line from the
picture alone, read the row where the colour stops being that dark face; the
`foothold` point is the other place the game keeps it.

## Missing and empty

`missing.json` lists every canvas that could not be written, so nothing is
skipped without a word. Both lists are empty:

| list | count | reason |
| --- | --- | --- |
| `missing` | 0 | no canvas, no decode, or a 0 px canvas |
| `empty` | 0 | a canvas whose every pixel is transparent |

Two canvases sit under a node called `info` in `dragonRoad.img` and
`sandySeaFloor.img`. `info` is the set's metadata node, not a tile piece, but
both sets keep a picture there, so both are in this folder under the piece name
`info` and in `tiles.json`. That is why the list has 11 piece names and 2,161
canvases: 2,159 of them are the 11 tile pieces and 2 are these.

## The checks

| check | result |
| --- | --- |
| every canvas written | 2,161 of 2,161 |
| `16` file is the `raw` file at 16/90 and 16/60, nearest neighbour | every case |
| `16` `bsc` variant 0 against `art/tile/<set>/bsc/0.png` | 102 of 102 identical, pixel for pixel |
| every `16p` file has the size of its `16` file | 2,161 of 2,161, 0 mismatches |
| every `16p` pixel is a palette colour | 2,161 of 2,161 |
| every slope has an edge at both sizes | 419 of 419 |

The `bsc` match is the useful one: it shows that this export puts the same
pixels on the same 16 px cell as the site art, so the two line up. The
difference is the crop: `slLU.0` is 16x16 in `art/tile` and 16x25 here.

## Counts

| item | count |
| --- | --- |
| tilesets | 102 |
| pieces | 11 (`bsc`, `edD`, `edU`, `enH0`, `enH1`, `enV0`, `enV1`, `slLD`, `slLU`, `slRD`, `slRU`) |
| canvases | 2,161 |
| canvases of the 11 tile pieces | 2,159 |
| slope canvases | 419 |
| canvases with a foothold | 1,608 |
| canvases with no `z` | 4 (`blueCave2.img` `bsc` 0, 1, 2 and `greenCrystalCave.img` `bsc` 0) |
| sets with no slope piece | 8 (`blankTower`, `grayBrick1`, `grayBrick2`, `grayBrick3`, `omegaSectorHangar`, `orbisTower`, `wetWood`, `woodBridge`) |
| missing | 0 |
| empty | 0 |
| size mismatches | 0 |

Variants per piece:

| piece | canvases | piece | canvases |
| --- | --- | --- | --- |
| `bsc` | 469 | `edD` | 137 |
| `enH0` | 297 | `edU` | 142 |
| `enH1` | 263 | `enV0` | 216 |
| `enV1` | 216 | `slLD` | 107 |
| `slLU` | 100 | `slRD` | 112 |
| `slRU` | 100 | `info` | 2 |

## Size on disk

`raw/` 11 MB, `16/` 8.9 MB, `16p/` 8.9 MB, `tiles.json` 0.9 MB.

## Notes

* Nothing in `art-v83-32`, `art/maps/v83-raw` or `art/maps/v154-raw` changed.
  This folder is new.
* The art comes from v83 only. `art/tile` came from another version, so use
  this folder when you need v83.
* These files come from the game's own assets. Do not use them outside a
  MapleStory fan project.

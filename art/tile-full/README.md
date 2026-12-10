# Full tile art from v154

`art/tile-full/` holds every tile picture of the **v154** `Map.wz` client at its
full size, with no crop. A slope keeps the dirt under its ramp, so a reader can
draw the ramp exactly where the game draws it.

This is the source of the site art in `art/tile/`, so the two line up: every
picture here holds the same tile at the same `<n>`, and its cell is pixel for
pixel the picture in `art/tile`. The site art is cut to the cell before it
shrinks, so a slope loses the part of the canvas below its ramp. This folder
keeps all of it.

## Layout

```
art/tile-full/raw/<set>.img/<piece>.<n>.png    the v154 canvas, original size
art/tile-full/16/<set>.img/<piece>.<n>.png     the same canvas on the 16 px cell, no crop
art/tile-full/16p/<set>.img/<piece>.<n>.png    the 16 file after the palette step
art/tile-full/tiles.json                       every canvas: size, origin, z, foothold, slope
art/tile-full/mismatch.json                    every picture that differs from art/tile
art/tile-full/missing.json                     every canvas that is missing or empty
art/tile-full/size-mismatch.json               every 16p file whose size differs from its 16 file
```

`<set>` is the tile set, for example `grassySoil.img`. `<piece>` is the piece,
for example `slLU`, and `<n>` is the variant number the game keeps, `0` up to
`8`. So `art/tile-full/16p/grassySoil.img/slLU.0.png` is variant 0 of the
`slLU` piece of the `grassySoil` set, in the colours of the site, and it is the
same tile as `art/tile/grassySoil.img/slLU/0.png`.

`16/` and `16p/` hold the same file names and the same canvas sizes. `16p/` is
the set the game uses.

## How it was made

The source is `Map.wz` of the GMS v154 client, the same archive that `art/tile`
was cut from (`web-client/assets/Map.nx`, built by `deploy/import-v154.sh`).
`Map.wz` holds the `Tile` tree, so no other file is needed. The archive is
converted to `.nx` with `NoLifeWzToNx`, then read by `scripts/nxread.py`.

```bash
python3 scripts/wzpick.py get Map.wz /tmp/v154/Map.wz
cd /tmp/v154 && NoLifeWzToNx Map.wz -c          # writes Map.nx
/tmp/venv/bin/python scripts/export_tile_full.py \
    --map-nx /tmp/v154/Map.nx --palette art/palette.txt
```

`scripts/export_tile_full.py` reads `Tile/<set>.img/<piece>/<n>` from `Map.nx`
and does four things:

1. follows a canvas that only holds a `source` link, as `extract_map_art.py`
   does, so 483 linked tiles are not left as empty squares;
2. writes the canvas as a PNG at its own size, unaltered: `raw/`;
3. shrinks it to the 16 px cell with nearest neighbour, no crop: `16/`;
4. runs `scripts/palette_art.py` on every `16/` file and writes the result to
   `16p/`.

The canvas bytes in `Map.nx` are BGRA, and `nxread.py` swaps the red and blue
bytes so the PNG has the colours the game shows.

## The scale

A v154 tile cell is 90x60 game pixels. The site cell is 16x16, so each canvas
takes two factors, the same two `scripts/grid_art.py` uses for `art/tile`:

| axis | factor | 96 px becomes | 182 px becomes |
| --- | --- | --- | --- |
| width | 16/90 = 17.7778% | 17 | 32 |
| height | 16/60 = 26.6667% | 26 | 49 |

`width16 = max(1, round(width * 16/90))` and
`height16 = max(1, round(height * 16/60))`. Resampling is nearest neighbour, so
a pixel stays a hard square and no colour is mixed. There is no 32 px copy: the
16 px cell is the size of the site art.

Because nothing is cropped, a slope keeps its extra rows. `tiles.json` gives
the exact size of every file. Most pieces:

| piece | size on the 16 px cell |
| --- | --- |
| `bsc` | 16x16, or 32x16 on a two cell block |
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
alpha, so a `16p` file has the exact size of its `16` file. The script checks
all 3,948 pairs and writes any that differ to `size-mismatch.json`. The list is
empty: 0 mismatches.

A slope is palettised **twice**. `art/tile` was cut to the cell first and
palettised after, so the palette rules saw no dirt below the ramp. A slope here
takes the colours of its own cell from a second run on the cut cell (723
canvases), and those pixels are put back over the top of the uncropped file.
The cell of a slope therefore holds exactly the pixels of `art/tile`, while the
dirt below the ramp is palettised from the whole canvas.

## `tiles.json`

```json
{"source":"Map.nx v154 (Map.wz/Tile)","unit":"game pixels","grid":16,
 "scale":{"x":0.177778,"y":0.266667,"cell":[90,60]},
 "palette":{...},"counts":{...},"tilesets":{...},
 "tiles":[{"tileset":"grassySoil.img","piece":"slLU","variant":0,
   "path":"grassySoil.img/slLU.0.png",
   "raw":{"file":"raw/grassySoil.img/slLU.0.png","width":90,"height":96,
          "originX":90,"originY":96},
   "grid16":{"file":"16/grassySoil.img/slLU.0.png","width":16,"height":26,
             "originX":16,"originY":26},
   "palette":"16p/grassySoil.img/slLU.0.png","z":-3,
   "foothold":{"points":[[0,-85]],"emptyNodes":1,"nodeNames":["1"],"map":[]},
   "slope":{"raw":{"start":[0,61],"end":[89,2],"columns":90,"canvas":[90,96]},
            "grid16":{"start":[0,16],"end":[15,0],"columns":16,"canvas":[16,26]},
            "cell":{"width":16,"height":16}}}]}
```

| field | what it holds |
| --- | --- |
| `tileset` | the tile set, the name of the `Tile/<set>.img` node |
| `piece` | `bsc`, `enH0`, `enH1`, `enV0`, `enV1`, `edU`, `edD`, `slLU`, `slRU`, `slLD`, `slRD` |
| `variant` | the canvas name in the WZ, a number, so it is the `<n>` of `art/tile` |
| `path` | the file name inside `16/` and `16p/` |
| `raw` | the full size file: `file`, `width`, `height`, `originX`, `originY`, in game pixels |
| `grid16` | the 16 px cell file: the same fields on the site cell |
| `palette` | the file the game uses, after the palette step |
| `z` | the `z` of the canvas; `null` when the canvas has none |
| `foothold` | the foothold properties of the canvas, when it has any |
| `slope` | for a `sl*` piece, the top edge of the picture at both sizes |

`tilesets` repeats this per set: the pieces it holds and how many variants each
has. `counts` holds the totals of the run, including `linkedCanvases`,
`missing`, `mismatch`, `onlyInArt` and `onlyInTileFull`.

### The foothold properties

v154 keeps a foothold on some tile canvases: 2,929 of the 3,948 have one. The
point is in game pixels, measured from the canvas origin, so it moves with the
canvas and it is not scaled here.

```json
"foothold":{"points":[[0,-85]],"emptyNodes":1,"nodeNames":["1"],"map":[]}
```

| field | what it holds |
| --- | --- |
| `points` | every point the canvas keeps, as `[x, y]`, in game pixels |
| `emptyNodes` | how many filler nodes the canvas also holds (they carry no point) |
| `nodeNames` | the names of those filler nodes |
| `map` | the entries of the canvas `map` node; empty on every canvas here |

## The slope line

A slope picture is the only place the ramp is written down. For a `sl*` piece
the record holds the top edge read from the picture: for each column, the first
pixel that is not transparent. 733 canvases are slopes.

```json
"slope":{"raw":{"start":[0,61],"end":[89,2],"columns":90,"canvas":[90,96]},
         "grid16":{"start":[0,16],"end":[15,0],"columns":16,"canvas":[16,26]},
         "cell":{"width":16,"height":16}}
```

| field | what it holds |
| --- | --- |
| `start` | `[x, y]` of the first column that has an opaque pixel, and its first opaque row |
| `end` | the same for the last such column |
| `columns` | how many columns have an opaque pixel |
| `canvas` | `[width, height]` of the picture the points belong to |
| `cell` | the size of the cell `art/tile` keeps, which is the top of the canvas |

`start` and `end` are in the pixels of their own picture, measured from its
top-left corner like every other coordinate here, so `raw` points are game
pixels and `grid16` points are 16 px cell pixels. The two sizes are read from
their own PNG, not scaled from each other, so a reader can check either.

The reading follows the picture, so it fits a set whose slope is a grass ramp.
A few sets have a dark face above the ramp that fills the top row of the
canvas, for example `NightMarketTW`. There the first opaque pixel of every
column is on row 0, and `start` and `end` both sit on that row. That is the top
of the picture, not the walking line. If you want the walking line from the
picture alone, read the row where the colour stops being that dark face; the
`foothold` point is the other place the game keeps it.

## `mismatch.json`

This file is the proof that every picture is the same tile as `art/tile`, with
the same number.

```json
{"source":"Map.nx v154 (Map.wz/Tile)","reference":"art/tile",
 "rule":"the 16p file, cut to the top of the canvas, must equal the art/tile picture",
 "sitePictures":3948,"checked":3948,
 "mismatches":[],"onlyInArt":[],"onlyInTileFull":[],
 "counts":{"sitePictures":3948,"mismatches":0,"onlyInArt":0,"onlyInTileFull":0}}
```

| list | what it holds |
| --- | --- |
| `mismatches` | a picture whose 16p file, cut to the top of the canvas, is not pixel for pixel the picture in `art/tile` |
| `onlyInArt` | a set, piece or variant that `art/tile` holds and this folder does not |
| `onlyInTileFull` | a set, piece or variant that this folder holds and `art/tile` does not |

All three lists are empty. Every one of the 3,948 pictures in `art/tile` has a
16p file with the same set, piece and number, and its cell is pixel for pixel
the same (3,948 of 3,948). The only difference is the extra area below the cell
of a slope, which `art/tile` crops away.

## Missing and empty

`missing.json` lists every canvas that could not be written, so nothing is
skipped without a word. Both lists are empty:

| list | count | reason |
| --- | --- | --- |
| `missing` | 0 | no canvas, no decode, or a 0 px canvas |
| `empty` | 0 | a canvas whose every pixel is transparent |

Three canvases sit under a node called `info` in `dragonRoad.img`,
`partyQuest.img` and `sandySeaFloor.img`. `info` is the set's metadata node,
not a tile piece, but those sets keep a picture there, so all three are in this
folder under the piece name `info` and in `tiles.json`.

## The checks

| check | result |
| --- | --- |
| every canvas written | 3,948 of 3,948 |
| `16` file is the `raw` file at 16/90 and 16/60, nearest neighbour | every case |
| every `16p` file has the size of its `16` file | 3,948 of 3,948, 0 mismatches |
| every `16p` cell against the `art/tile` picture | 3,948 of 3,948 identical, pixel for pixel |
| variants on both sides | 3,948 and 3,948, none missing, none extra |
| linked canvases followed | 483, none left empty |

The third check is the useful one: it shows this folder and `art/tile` hold the
same tiles with the same numbers. The `raw` and `16` sizes are larger only
where a slope keeps the art below its cell, for example `slLU.0` is 16x16 in
`art/tile` and 16x26 here.

## Counts

| item | count |
| --- | --- |
| tilesets | 175 |
| pieces | 11 (`bsc`, `edD`, `edU`, `enH0`, `enH1`, `enV0`, `enV1`, `slLD`, `slLU`, `slRD`, `slRU`) |
| canvases | 3,948 |
| canvases of the 11 tile pieces | 3,945 |
| slope canvases | 733 |
| canvases with a foothold | 2,929 |
| canvases with no `z` | 6 (`blueCave2.img` `bsc` 0, 1, 2; `goldBeach2.img` `edD` 0 and `enH1` 0; `greenCrystalCave.img` `bsc` 0) |
| sets with 11 pieces | 163 |
| sets with no slope piece | 12 (`blankTower`, `grayBrick1`, `grayBrick2`, `grayBrick3`, `omegaSectorHangar`, `orbisTower`, `rootabyssBan`, `rootabyssBanInside`, `rootabyssQueen`, `wetWood`, `woodBridge`, `zero_temple`) |
| linked canvases | 483 |
| missing | 0 |
| empty | 0 |
| size mismatches | 0 |
| pictures that differ from `art/tile` | 0 |

Variants per piece:

| piece | canvases | piece | canvases |
| --- | --- | --- | --- |
| `bsc` | 894 | `edD` | 266 |
| `enH0` | 547 | `edU` | 266 |
| `enH1` | 493 | `enV0` | 373 |
| `enV1` | 373 | `slLD` | 192 |
| `slLU` | 170 | `slRD` | 201 |
| `slRU` | 170 | `info` | 3 |

## Size on disk

`raw/` 20 MB, `16/` 17 MB, `16p/` 17 MB, `tiles.json` 1.7 MB.

## Notes

* Nothing in `art/tile`, `art-v83-32`, `art/maps/v83-raw` or
  `art/maps/v154-raw` changed. This folder is new.
* The art comes from v154 only, the same version as `art/tile`. The v83 art is
  a different picture for 5 sets (`grassySoil`, `darkGrassySoil`, `logMarble`,
  `woodMarble`, `ThemeGL2`) and has 73 sets less, so do not mix the two.
* These files come from the game's own assets. Do not use them outside a
  MapleStory fan project.

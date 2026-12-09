# Map art

Every tile and every map object sprite from `web-client/assets/Map.nx`, saved as
PNG. 3,948 tile images and 49,834 object images, 53,782 files in total.

## Layout

```
art/tile/<set>/<unit>/<frame>.png
art/obj/<set>/<group>/<image>/<frame>.png
```

For example `art/tile/GL_NLCrenew.img/enH0/0.png` is frame 0 of tile `enH0`
in set `GL_NLCrenew`, and `art/obj/darkMage.img/bossRoom/back/0/0.png` is
frame 0 of the `back` object in the `bossRoom` group.

A ground set is cut into 11 pieces: `bsc` (the body), `enH0` (the grass top
band), `enH1` (the top band without grass), `enV0` and `enV1` (the left and
right side), `edU` and `edD` (the corner tufts), and `slLU`, `slRU`, `slLD`,
`slRD` (the four ramps). Each piece is a part of a 90x60 cell, and the game
draws it from the cell corner. `art/` keeps the pieces as they come from the
game.

Frames are the image's own frame names (`0`, `1`, `2`, ... for tiles, `0`,
`E0`, `E1`, ... for objects). The PNG is the canvas at its natural size, with
transparency kept.

`index.json` lists every file:

```json
{"kind":"obj","file":"obj/darkMage.img/bossRoom/back/0/0.png","image":"0",
 "group":"darkMage.img/bossRoom/back","frame":"0","width":1024,"height":768,
 "t":"building","r":[15,42]}
```

`t` is what the image is. `r` lists the regions whose maps place it, as
positions in the `regions` list at the top of the file:

```json
"regions":[{"name":"Lith Harbor","maps":25},{"name":"Henesys","maps":161}],
"types":["bridge","building","effect","fence","flower","ground"]
```

## Regions and types

Two extra lists make the art easy to search:

* **Region** is the town a map belongs to: the map id rounded down to its town
  block, named from `String.nx`. So Amherst, Southperry, Lith Harbor, Henesys
  and 133 other regions each collect their own fields. A sprite is in every
  region whose maps use it.
* **Type** is what the sprite is: `bush`, `tree`, `plant`, `flower`, `fence`,
  `building`, `sign`, `rock`, `water`, `light`, `effect`, `trap`, `npc`,
  `prop`, `bridge`, `ground`, `snow`, `platform`, `tile` or `other`. The script
  reads the set, group and image names; a name like `bush` or `house` decides
  the type. About a fifth of the objects have only numbers for a name and stay
  `other`.

21% of the sprites (11,134) stay `other` and 23% belong to no map, because no
field in `Map.nx` places them.

## Browse it

`browse.html` is a page that reads `index.json` and works like a file
explorer.

* The folder bar shows where you are: `All art / tile / cityMine2.img / bsc`.
  Click a part of it to go back up.
* A folder opens with a click. It shows its subfolders first, then its own
  images. Each folder card says how many images are under it.
* **Download folder (.zip)** saves the open folder and everything under it as
  one zip file, filters ignored. **Download these N (.zip)** appears when a
  search or a filter hides some images, and saves only what you see. The
  browser builds the zip, so there is no server step, and the folder names
  stay inside it. A zip over 3,000 images asks first, because it needs
  memory.
* The search box matches any part of the path, the type and the region names,
  and it looks inside the open folder. Go to `All art` to search everything.
  `bush` finds every object that has `bush` in its name; `lith` finds what
  Lith Harbor fields use.
* Two menus filter by region and by type. Click an image to see it at full
  size, to download it, or to copy its path. The left and right arrow keys
  move through the list.

The page loads `index.json` and the PNGs with `fetch`, so it needs a web server.
From the repository root:

```bash
python3 -m http.server 8010            # then open http://localhost:8010/art/browse.html
```

`art/browse.html` is one file with no build step and no dependencies. A tile or
object over one million pixels is not loaded as a thumbnail, because it would
use too much memory. Click it to load it in the viewer.

### Published page

`.github/workflows/pages.yml` builds the site on every push to `main` and
publishes it at:

```
https://maplelite.github.io/Gameowner/art/browse.html
```

**The published images sit on a 32x32 tile grid.** MapleStory ground tiles are
90x60 pixels, so the build scales width by 32/90 (35.5556%) and height by
32/60 (53.3333%). Objects get the same two factors, so an object stays on the
same spot of ground. Resampling is nearest neighbour, so pixel art keeps hard
edges.

**Every published tile is exactly 32x32 and fills its cell.** `grid_art.py`
puts the pieces of a set on one 90x60 cell first, then shrinks the cell to
32x32, so one tile of the set is one complete cell and a painted map has no
gaps:

```
body    the plain ground            top      ground with grass on the surface
ledge   ground with the dark band   left     ground with its left side
right   ground with its right side  topL     the top with a left side
topR    the top with a right side   ledgeL   the ledge with a left side
ledgeR  the ledge with a right side edgeU    the grass tuft over the ground
edgeD   the stone tuft over the ground
slLU, slRU, slLD, slRD              the four ramps
```

The ramps keep their empty sky above the surface, because the sky belongs
there. Every other tile covers the whole cell. Sets without ramps get the
other tiles only. 170 sets give 12,169 tiles; the other 5 sets are blank in
the game data.

**The published images also use one fixed palette** of 96 colours, listed in
`art/palette.txt`. Every pixel goes to the palette colour nearest to it by
CIEDE2000, the standard perceptual colour difference, so a dark green stays a
dark green. Transparency is kept. NPC sprites are left out of the published
set. The two passes take the site from 926 MB to 311 MB.

```bash
downloads/venv/bin/python scripts/grid_art.py         # art -> art32
downloads/venv/bin/python scripts/palette_art.py --palette art/palette.txt \
    --src art32 --out art32-palette --exclude-type npc
```

Both scripts need Pillow; the palette one also needs numpy. `--tile 16` gives
a 16x16 grid instead. The palette file holds hex codes in any layout, up to
256 of them.

`scripts/half_art.py` still makes a plain 50% copy (`art16/`, 45x30 tiles) if
you want one.

## Paint a map

`paint.html` is a map painter on the same 32 px grid. It works like the
HaCreator editor, cut down to what this art set can do.

* **Tiles** shows one tile set at a time. Pick a tile and click the grid. Drag
to paint a row. Each tile is one 32x32 cell and fills it, so a painted area
has no gaps: `top` for the surface row, `body` under it, `left` and `right`
at the two ends, the ramp tiles where the ground slopes.
* **Objects** lists the object images of a set. Pick one and click to place it.
The object goes on the cell corner, and `Snap` keeps it there while you drag it.
* Tools: Paint `B`, Erase `E`, Select `V` (click an object to move it), Pick `I`
(copy the tile under the cursor), Grid `G`, Undo `Ctrl+Z`, Redo `Ctrl+Y`,
`Delete` removes the selected object. The wheel zooms; right-drag or
space-drag moves the view.
* **Save** writes `map.json` with a `cell` of 32, the tiles with their cell `x`
and `y`, and the objects with their pixel `x` and `y`. **Load** reads that file
back. The page also keeps a draft in the browser, so a reload does not lose the
map.
* **PNG** saves the painted area as one picture.

The page reads `index.json` and the PNGs, so it needs a web server, like
`browse.html`.

## Rebuild

```bash
python3 scripts/extract_map_art.py              # add missing files
python3 scripts/extract_map_art.py --force      # rewrite all files
python3 scripts/extract_map_art.py --only tile  # tiles only
python3 scripts/map_usage.py                    # add regions and types to index.json
downloads/venv/bin/python scripts/grid_art.py   # 32x32 grid copy in art32/
```

Run `map_usage.py` after `extract_map_art.py`: it rewrites `index.json` in
place. `--report` prints the biggest regions.

The script reads the NX file directly. It needs `scripts/nxread.py` and the
LZ4 shared library (`liblz4.so.1`).

## Notes

* Tiles are map floor pieces. Objects are the props a field places: trees,
  houses, signs, and also many large background pieces the map data uses.
* The placement point of each image (`origin`) is not in this asset set, so
  `index.json` gives only the name, size and frame.
* Map backgrounds (`Back/`) are not here: they are 5.6 GB of raw pixels.
* These files come from the game's own assets. Do not use them outside a
  MapleStory fan project.

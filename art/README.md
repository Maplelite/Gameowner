# Map art

Every tile, every map object sprite and every map background from
`web-client/assets/Map.nx`, saved as PNG at the size and in the colours of the
site: tiles on a 16 px grid, objects and backgrounds at 25% of the full art,
128 colours. 3,948 tile images, 49,834 object images and 9,451 background
images, 63,233 files in total.

## Layout

```
art/tile/<set>/<unit>/<frame>.png
art/obj/<set>/<group>/<image>/<frame>.png
art/back/<set>/<variant>/<image>/<frame>.png
```

For example `art/tile/GL_NLCrenew.img/enH0/0.png` is frame 0 of tile `enH0`
in set `GL_NLCrenew`, and `art/obj/darkMage.img/bossRoom/back/0/0.png` is
frame 0 of the `back` object in the `bossRoom` group. In `art/back/` the
variant is `back` for the still image of a background and `ani` for its
animation frames, so `art/back/grassySoil.img/back/0/0.png` is background
image 0 of the grassySoil set.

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
  block, named from `String.nx`. A field with the street "Hidden Street" takes
  the area of its map id instead, so the Free Market, Ariant and the Temple of
  Time hold their own hidden fields. There are 160 regions. A sprite is in
  every region whose maps use it.
* **Type** is what the sprite is: `bush`, `tree`, `plant`, `flower`, `fence`,
  `building`, `sign`, `rock`, `water`, `light`, `effect`, `trap`, `npc`,
  `prop`, `bridge`, `ground`, `snow`, `platform`, `tile`, `background` or
  `other`. Every background is `background`. The script
  reads the set, group and image names; a name like `bush` or `house` decides
  the type. About a fifth of the objects have only numbers for a name and stay
  `other`.

21% of the sprites (11,134) stay `other` and 23% belong to no map, because no
field in `Map.nx` places them.

## Colour

A canvas in `Map.nx` holds its bytes as BGRA, and the client swaps them for
the screen. A PNG holds RGBA, so `nxread.py` swaps the red and blue bytes when
it writes one. An older build did not, and every published image had red and
blue traded: brown dirt came out blue. The files above are built with the fix.

## Tiles

`art/tile/` holds the site tiles: one PNG per piece and frame, on a 16 px cell,
in the colours of `art/palette.txt`. The game cell is 90x60, so tile width is
16/90 and tile height is 16/60 of the full art. A ground set has 11 pieces, and
each piece draws from the corner of its cell:

```
bsc            the ground body, one full cell
enH0           the grass top band      enH1   the top band without grass
enV0           the left side           enV1   the right side
edU            the upper corner tuft   edD    the lower corner tuft
slLU, slRU, slLD, slRD                 the four ramps
```

The full size art is not in the repository. `scripts/extract_map_art.py` writes
it to a work folder from `Map.nx`, and `scripts/grid_art.py`, then
`scripts/palette_art.py`, turn that into the files here.

## Backgrounds

`art/back/` holds the map backgrounds: the sky, the hills, the sea and the
other layers behind the tiles. `Map.nx` has 11,098 background bitmaps and the
set holds 9,451 of them, because `--used` keeps only the images that a map
places and leaves out the ones no field draws. A map names a background by its
set and its image number, so all frames of one image sit together.

A background here is 25% of the full size art, the same size as an object, and
in the colours of `art/palette.txt`. Nothing else differs.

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
* **Maps** switches to the map view: the 5,413 v154 maps, grouped into 410
  regions. Click a region to list its maps, then click a map to see the
  pictures it uses: its tiles, its objects and its backdrops. A search here
  matches a region name, a map name or a map id.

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

**The art in the repository sits on a 16x16 tile grid**, and the build copies
it as it is. MapleStory ground tiles are 90x60 pixels, so the export scales
tile width by 16/90 (17.7778%) and tile height by 16/60 (26.6667%). A `bsc` block becomes 16x16, a 2x2 block 32x32, and
a grass cap 16 wide and about 7 to 11 tall.

Objects take one factor on both axes: 25% of their full size. An object keeps
its own shape that way, instead of being squashed by the two tile factors.
Backgrounds take the same factor, so a 1024x768 sky becomes 256x192.
`--obj-scale` sets that size for objects and backgrounds. Resampling is
nearest neighbour, so pixel art keeps hard edges.

Slope tiles (`slLU`, `slRU`, `slLD`, `slRD`) are cut to the cell before they
shrink. A slope image is taller than 60 pixels because it also holds the dirt
under the ramp, and that part falls in the cell below the ramp. Cut, a ramp is
16x16 and its surface still runs from one cell corner to the other. Use
`--crop none` to keep the extra dirt. The 73 tiles that really do cover more
than one cell stay larger: the two-cell ground blocks are 32x32 and the
vertical edges 32 tall.

**The published images use a palette.** Every PNG on the site holds one of
128 colours from `art/palette.txt`: the Endesga 64 expansion in its 11 groups.
The file is written in ramps. A blank line or a comment line starts a new one,
and the colours of a ramp shade each other, so there are 14 ramps, from the
grey ramp to the sky ramp and the muted earth ramps at the end. The spot accent
sits on its own, outside every ramp.

`palette_art.py` keeps a pixel on the ramp of the pixels around it. First each
pixel takes the nearest palette colour, measured as the plain CIELAB distance,
the difference the eye sees. Then the script finds the ramp of each area: of
the 14 ramps it takes the one whose colours fit the 7x7 square around the pixel
best. The square is wide on purpose, so a ramp that suits a shape carries
across the whole shape and two near ramps do not take turns down it. A pixel
moves to that ramp, in three passes, by these rules:

- **the ramp around it**: the ramp most of the nine pixels beside it use, and
  the move may cost at most 8 CIELAB units more than the pixel's own best
  match. So a ramp spreads from a large area into a small one only where it
  fits as well.
- **a stray pixel**: its ramp is not the ramp of its area. It follows the area
  up to 30 CIELAB units. This is what keeps a green dot off a brown ground, and
  it also catches a speckle two or three pixels wide.
- **a lone pixel**: fewer than three of the nine pixels around it share its
  ramp. It follows its area by the same rule as a stray pixel.

One guard keeps outlines and shadows: a move may not make a pixel's lightness
worse by more than 20 CIELAB units, so a dark line in a light area stays dark.
The spot accent is a ramp of one colour and never loses pixels: it is a choice,
not a speckle.

Measured on the same 2,200 random images, first the plain nearest colour, then
the ramp around the pixel, then all the rules above:

| build | green pixels in brown areas | pixels off the ramp around them | mean colour error |
| --- | --- | --- | --- |
| nearest colour only | 15,700 | 21.9% | 10.12 |
| ramp rule only | 6,327 | 7.4% | 10.70 |
| all rules | 920 | 2.0% | 11.21 |

The colour error is in CIELAB units, where a smaller number means a truer
picture. The area rule costs 1.1 units of colour and removes most of the
specks. `--passes 0` gives the plain nearest-colour build; `--area-radius`,
`--ramp-tolerance`, `--speckle-tolerance` and `--lightness-tolerance` set the
sizes and distances. Alpha is kept per pixel and there is no dithering, so the
art stays flat.

The palette runs in the Pages build, not in the repository: the PNGs in `art/`
stay in the colours of the game, and the build writes the palette copy. To make
the same files yourself:

```bash
downloads/venv/bin/python scripts/grid_art.py --src art --out _build/art
downloads/venv/bin/python scripts/palette_art.py --palette art/palette.txt \
    --src _build/art --out _site/art
```

`grid_art.py` writes a 16 px grid with objects and backgrounds at 25% by
default. `--tile` sets another grid, `--obj-scale` another size for those two
kinds, and `--src-tile 32` reads a source that is already on a 32 px grid. Both
scripts need Pillow; the palette one also needs numpy. A palette file holds hex
codes in any layout, up to 256 of them. `--exclude-type npc` leaves a whole
kind of sprite in game colours.

`scripts/half_art.py` still makes a plain 50% copy (`art16/`, 45x30 tiles) if
you want one.

## Maps

`art/maps/` holds map files on the site scale. Two sets live there:

* `art/maps/*.json` holds the six fields of
  `legacy-game/server/src/maps.ts`: `amherst`, `snailGarden`, `henesys`,
  `ellinia`, `kerning` and `perion`. `scripts/map_files.py` places their tiles
  and objects from the terrain chains.
* `art/maps/v154/` holds every map of the v154 `Map.nx` dump that places
  something: 5,413 files and an `index.json` with the name, street, size and
  spawn of each. `scripts/map_nx_files.py` reads the positions and the object
  origins straight from `Map.nx` and the names from `String.nx`.

A map file looks like this:

```json
{"version":1,"cell":16,
 "map":{"id":"amherst","name":"Amherst","width":22,"height":12,"spawn":{"x":57,"y":160}},
 "tiles":[{"x":0,"y":10,"file":"tile/grassySoil.img/enH0/0.png","set":"grassySoil.img","unit":"enH0"}],
 "objects":[{"file":"obj/houseGS.img/house22/basic/0/0.png","x":34,"y":70,"w":83,"h":90}]}
```

`width` and `height` are in cells, and a cell is 16 px. A tile sits on that
grid. An object keeps its top-left corner in pixels and the size it has on the
site, 25% of the full art, so it shows the same as in the browser. A file can
also hold `backgrounds`, the backdrops of the map at the tile scale. `index.json`
lists every map with its size, spawn point, portals and the counts of its tiles,
objects and backgrounds.

See [map-format.md](map-format.md) for the exact rules: the grid, one tile per
cell, the order of layers and `zM`, map bounds, and object origins.

`scripts/map_files.py` writes the files from the same layouts as `maps.ts`.
The job is a rule, so the maps stay alike:

* A cap (`enH0`) on every cell of a terrain chain. A ground chain fills with
  `bsc` to the bottom of the field. A ledge gets one body row under its cap.
* A ramp (`slLU` or `slRU`) where the surface moves up or down one row inside
  a cell, so a slope still runs corner to corner.
* Signs at the portals, a house where the map lists one, trees and bushes
  along the ground, a fence run, and one prop on the middle of each ledge of
  three cells or more. An object that would touch another is skipped.
* One scale per axis, the site's own: x * 16/90 and y * 16/60. Object images
  keep their 25% size, so the map and its objects match.

```bash
python3 scripts/map_files.py            # write art/maps
python3 scripts/map_files.py --report   # and print what each map holds
```

### All maps from Map.nx

The v154 set comes from the same WZ archive the art does. Get `Map.wz` and
`String.wz` from the split GMS v154 setup, dump them with the converter, then
write the map files:

```bash
python3 scripts/wzpick.py get Map.wz /tmp/v154/Map.wz
python3 scripts/wzpick.py get String.wz /tmp/v154/String.wz
(cd /tmp/v154 && /path/to/.cache/tools/bin/NoLifeWzToNx Map.wz -c)
(cd /tmp/v154 && /path/to/.cache/tools/bin/NoLifeWzToNx String.wz -c)
python3 scripts/map_nx_files.py --map-nx /tmp/v154/Map.nx \
    --string-nx /tmp/v154/String.nx
```

A tile lands on the cell its `x`,`y` names, after the map's own half-cell
offset (45 on x, 30 on y) is removed, so tiles and objects stay in step. An
object's map point is its origin, and the script reads that from the object's
own image in `Map.nx`; the origin shrinks with the 25% art. Map size comes
from the `info` bounds, or from the content when the map has none. The spawn
portal (`pn` `sp`) becomes the spawn point.

8,770 of the 14,183 images place nothing, because they are event or dummy
maps, so they get no file. About 2,000 placements name a frame the art set
does not hold yet; the script skips them and prints the list at the end.

The Pages build copies `art/maps` as it is, because the files hold paths and
sizes, not pixels.

## Regions

`art/maps/regions.json` groups the v154 map files by region:

```json
{"source":"Map.nx v154","regions":[{"name":"Henesys","maps":["100000000","100000001"]}]}
```

A region is the street of the map, from `String.nx`, so the sites group the
way the game does.

1,036 maps have the street "Hidden Street", which names no place: the game
uses it for fields that hang off a town, a dungeon or an event. The script
gives each of those maps the area of its map id. A map id starts with a three
digit block, and a block belongs to one area: `101000000` is Ellinia, so the
hidden fields of block 101 are Ellinia. A block whose first map is itself
hidden takes a name from `BLOCK_NAMES` in the script: 910 is the Free Market,
926 is Ariant, 927 is the Temple of Time.

```bash
python3 scripts/map_regions.py            # write art/maps/regions.json
python3 scripts/map_regions.py --report   # also print every region
```

The result is 410 regions over 5,413 maps. The **Maps** view of `browse.html`
reads this file and the map index, so it needs a web server too.

The sprite tags take the same areas. `scripts/sprite_regions.py` reads the v154
map files, finds the hidden maps that place a sprite, and gives that sprite the
area of those maps. A sprite that only maps of another version place keeps no
region: that is 1,792 of the 63,233 sprites.

```bash
python3 scripts/sprite_regions.py             # rewrite the regions of index.json
python3 scripts/sprite_regions.py --dry-run   # only print the counts
```

## Rebuild

The tile and object PNGs come from `web-client/assets/Map.nx`, which
`deploy/import-v154.sh` builds (`downloads/`) or `deploy/nx.sh` writes from your
own game files.

```bash
python3 scripts/extract_map_art.py              # add missing files
python3 scripts/extract_map_art.py --force      # rewrite all files
python3 scripts/extract_map_art.py --only tile  # tiles only
python3 scripts/extract_map_art.py --only back --used  # backgrounds a map uses
python3 scripts/map_usage.py                    # add regions and types to index.json
python3 scripts/map_usage.py --only back        # only the backgrounds
python3 scripts/map_files.py                    # write art/maps on the site scale
python3 scripts/map_nx_files.py                 # write art/maps/v154 from Map.nx
python3 scripts/map_regions.py                  # group the maps into regions
python3 scripts/sprite_regions.py               # give hidden fields their area
python3 scripts/export_raw_maps.py --maps 000000000-002100000 --tiles --objs
                                                # raw Map.nx data in maps/v154-raw/
downloads/venv/bin/python scripts/grid_art.py --src art-full --out art \
  --tile 16 --obj-scale 0.25                    # 16 px tiles, 25% objects
downloads/venv/bin/python scripts/palette_art.py --palette art/palette.txt \
  --src art --out art                           # 128 colours
```

Run `map_usage.py` after `extract_map_art.py`: it rewrites `index.json` in
place. `--report` prints the biggest regions.

The script reads the NX file directly. It needs `scripts/nxread.py` and the
LZ4 shared library (`liblz4.so.1`).

## Notes

* A WZ canvas can be a link: it holds an empty picture of the right size and a
  `source` path to the canvas that has the pixels. `extract_map_art.py` follows
  that path when the two sizes match. Without this step 11,404 linked tiles,
  objects and backgrounds were written as transparent squares, and every map
  that used them had holes.

* Tiles are map floor pieces. Objects are the props a field places: trees,
  houses, signs, and also many large background pieces the map data uses.
* The placement point of each image (`origin`) is not in this asset set, so
  `index.json` gives only the name, size and frame.
* A background is one layer of a field, and many fields stack three or four of
  them. The pages and `index.json` treat it as one image like
  any other.
* These files come from the game's own assets. Do not use them outside a
  MapleStory fan project.

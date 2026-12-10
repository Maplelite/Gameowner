# How map files place and layer tiles

This page gives the exact rules that `scripts/map_nx_files.py` uses to write the
5,413 map files in `art/maps/v154/` from `Map.nx`, and how `art/paint.html`
draws them. The six hand maps in `art/maps/` follow a different generator,
`scripts/map_files.py`; their rules come at the end.

## 1. The grid

| Game | Site | Factor |
| --- | --- | --- |
| tile cell 90 x 60 px | one cell, 16 x 16 px | x 16/90, y 16/60 |
| object full size | 25% of full size | 0.25 |

A tile is a 90 x 60 picture in the game. The site draws it as 16 x 16, so the
vertical scale (0.267) is 1.5 times the horizontal scale (0.178). A site map is
therefore 1.5 times as tall as the game map at the same width.

Every map file starts with this:

```json
{"version":1,"cell":16,"map":{...,"scale":{"tile":16,"object":0.25},"width":66,"height":23}}
```

`width` and `height` are in cells, not pixels. Henesys is 66 x 23 cells, so
1056 x 368 px.

## 2. From a game point to a cell

A tile record in `Map.nx` gives `x`, `y` (the game pixel of the tile's top-left
corner), `u` (the unit, for example `bsc`) and `zM`. The map gives two offsets:

* **Half-cell offset removal.** `dx` is the most common `x % 90` of the map's
  tiles and `dy` the most common `y % 60`. Many maps put every tile half a cell
  off (45, 30). Removing the common offset first keeps tiles and objects in step
  after the grid moves. Usually `dx = dy = 0`.
* **Origin.** `x0`, `y0` are the map's `VRLeft` and `VRTop` from `info`.

The cell is then

```
cell = round((x - dx - x0) / 90)
row  = round((y - dy - y0) / 60)
```

`round()` is Python's, so an exact .5 goes to the even number. Values can be
negative here; step 5 moves them.

If a map has no `info` bounds, the area is taken from the content instead:
`x0 = min(x) - 90`, `y0 = min(y) - 120`, and the width and height are the
content span plus 270 x 240 game pixels.

## 3. One tile per cell

The painter stores tiles in a `Map` keyed `"x,y"`, so a map file holds **one
tile per cell**. All 5,413 files obey this: 0 cells have a second tile.

A cell can receive more than one tile from `Map.nx`, because maps stack tiles
(for example a grass cap in layer 3 over a dirt body in layer 0). The tile that
draws **last** is kept, using this order:

1. **Layer number first:** layers are read 0 to 7, and a later layer draws over
   an earlier one. A tile in layer 3 wins over a tile in layer 0, whatever its
   `zM`.
2. **Then `zM`:** inside one layer, a higher `zM` draws later and wins.

A tile with `zM` missing counts as 0. When two tiles have the same layer and the
same `zM`, the first one read is kept.

### A cap needs a body

A cap (`enH0`, `enH1`) is shorter than a cell: `enH0` is 90 x 39 in the game,
so 16 x 10 on the site, in a cell that is 16 tall. In the game the same cell
also holds a `bsc` body block under the cap, and that is why the map stacks two
tiles in one cell.

A map file has room for one tile per cell, so the painter puts the body of the
set under a cap when it draws the map: it reads `tile/<set>/bsc/0.png` and draws
it in the same cell first. It does this while drawing. It does not change any
image or any map file, and the PNG export does the same. A cap cell is then
full, from its top edge to the cell below.

## 4. Order of the `tiles` array

The array is sorted by the same key, `(layer, zM)`, lowest first. It is not
sorted by x or y.

The painter builds its `Map` from the array in order and draws in that order, so
**array order is drawing order**: the first record is drawn first and can be
covered by a later record near it. Neighbouring 16 px tiles overlap only where
the game art overlaps.

A tile record looks like this:

```json
{"x":43,"y":16,"file":"tile/woodMarble.img/bsc/0.png","set":"woodMarble.img","unit":"bsc"}
```

`file` is always `tile/<set>/<unit>/0.png`: the site uses frame 0 of each unit.
`set` and `unit` repeat parts of `file` so the painter can show the right
palette entry.

The units in use, most common first, over 1,200 maps:

| Unit | Role |
| --- | --- |
| `bsc` | body of the ground, drawn under the surface |
| `enH0`, `enH1` | flat surface cap |
| `edU`, `edD` | top and bottom edge of a wall |
| `enV0`, `enV1` | left and right edge of a wall |
| `slLU`, `slRU` | ramp up to the left, ramp up to the right |
| `slLD`, `slRD` | ramp down to the left, ramp down to the right |

Tile `x` is 0 to `width - 1` and `y` is 0 to `height - 1` in every file. No tile
sits outside the map.

## 5. Map size

The cells come from `info`: `width = round((VRRight - VRLeft) / 90)`,
`height = round((VRBottom - VRTop) / 60)`.

The `info` box can be smaller than what the map draws, and a map can place a
tile or object at a negative cell. When that happens the map grows and every
point moves, so nothing sits at a negative cell:

* `left`, `top`, `right`, `bottom` cover every tile, the cell where every object
  starts, and the `info` box.
* Every tile loses `left` from `x` and `top` from `y`.
* Every object, portal and the spawn loses `left * 16` from `x` and
  `top * 16` from `y`.

The result: tile cells are always inside the map, and object `x` and `y` are 0
or more.

## 6. Objects

An object record holds `file`, `x`, `y`, `w`, `h`. `x` and `y` are the top-left
corner in site pixels, not a cell.

The map point of an object is its **origin**, not its top-left corner. The
origin comes from the object's own node in `Map.nx`
(`Obj/<set>/<l0>/<l1>/<l2>/<f>/origin`), scaled by 0.25:

```
x = round((x - dx - x0) * 16/90) - round(ox * 0.25)
y = round((y - dy - y0) * 16/60) - round(oy * 0.25)
w = max(1, round(full_width  * 0.25))
h = max(1, round(full_height * 0.25))
```

* The size is exactly 25% of the full picture, with a minimum of 1 px on each
  axis. All 245,438 objects obey this.
* An object whose picture is not in `art/` is left out (1,958 placements in
  this dump).
* The `objects` array is sorted by `(layer, z)`, lowest first, and the painter
  draws it **after** all tiles. So an object always covers the tiles under it,
  and a later object covers an earlier one.
* The map grows to hold the cell where an object starts, but not its full
  width. An object can therefore hang past the right or bottom edge by up to
  its own size (worst case 328 px in this dump) and is clipped there.

## 7. Backgrounds

A map can place backdrops behind, and sometimes in front of, everything else.
They are listed in `backgrounds`, in drawing order:

```json
{"file":"back/grassySoil_new.img/back/0/0.png","x":-58,"y":122,"w":4,"h":197,
 "front":0,"type":1,"rx":0,"ry":0,"cx":0,"cy":0}
```

| Field | Meaning |
| --- | --- |
| `file` | `back/<set>.img/back/<image>/<frame>.png`, the picture in `art/` |
| `x`, `y` | top-left corner in site pixels |
| `w`, `h` | size on the site |
| `front` | 0 draws behind the tiles; 1 draws in front of the objects |
| `type` | the WZ repeat mode: 0, 1, 3 and 4 in this dump |
| `rx`, `ry` | scroll rate against the camera, in percent |
| `cx`, `cy` | extra offset for the scroll |

How the values come from `Map.nx`: the entry gives `bS` (set), `no` (image
number), `f` (frame), `x`, `y`, `front`, `type`, `rx`, `ry`, `cx` and `cy`. The
picture is a full size backdrop, so it takes the tile factors on both axes:

```
x = round((x - VRLeft) * 16/90)          w = max(1, round(full_width  * 16/90))
y = round((y - VRTop)  * 16/60)          h = max(1, round(full_height * 16/60))
```

So a background sits at the same size per game pixel as the ground, and it lines
up with the tiles. `x` and `y` can be negative: scenery may start outside the
map edge.

The list is sorted by `front`, then by the order of the WZ entries, so the
first record is drawn first. This dump holds 81,589 backgrounds over the 5,413
maps, and every picture is in `art/`.

`art/paint.html` does not draw backgrounds yet. It keeps the list when it loads
a file and writes it back on **Save**.

## 8. Spawn and portals

* The portal named `sp` becomes `map.spawn`, in site pixels.
* Every other named portal goes in `map.portals` with `name`, `to`, `x`, `y`.
  A map can have many, and a name can repeat (for example `tp`).
* If a map has no `sp` portal, the spawn is `{x: 0, y: -y0 * 16/60}`.

## 9. What the painter does with this

`art/paint.html` loads the file and keeps one tile per cell, keyed `"x,y"`.
It draws tiles in array order, then objects in array order, and it uses `w` and
`h` from the file. Painting over a cell **replaces** the tile there; there is no
stack of two tiles in one cell, and no layer control.

It also keeps `map.width` and `map.height`. It draws a line at the map edge and
cuts off anything that goes past it, as the site does. Painting a tile or
placing an object outside the map does nothing. An object with no `w` or `h`
gets 25% of the full art, with at least 1 px. **Save** writes the whole file
back: the `map` block with its size, spawn and portals, the tiles and the
objects, in the same shape as the files in `art/maps/v154/`.

The edge of a map shows in the status bar as `width x height cells`, and the
PNG export uses the map area when the file gives one.

A drag paints, or erases, every cell on the line between two pointer moves. A
fast stroke therefore leaves no empty cells between the ones under the cursor.

## 10. The six hand maps

`scripts/map_files.py` writes `amherst`, `snailGarden`, `henesys`, `ellinia`,
`kerning` and `perion` from polylines in game pixels. Their rules differ from
the dump:

* A ground chain is a flat cap (`enH0`) with `bsc` body tiles filled to the
  bottom row of the map.
* A ledge is a cap with **one** body row under it, and only where the ground
  does not already fill that row.
* A cell where the surface changes row gets a ramp: `slLU` when the surface
  rises to the right, `slRU` when it falls to the right.
* Ground chains are laid first, then ledges, so a ledge never paints over a
  ground cell.
* Their `tiles` array is sorted by `(y, x)` (top to bottom, left to right), not
  by layer. They have one layer only.
* Objects stand on the cap's top edge: the base sits on the surface and the
  centre sits on the map's x point. No two objects may come within 2 px, so an
  object that would touch another is skipped.

## 11. Checks

Every file in `art/maps/v154/` passes these:

* the JSON parses;
* every `tile` and `object` file exists in `art/index.json`;
* every object `w` and `h` is 25% of the full size (minimum 1);
* every tile cell is inside the map;
* 0 cells hold two tiles, and 0 objects have a negative `x` or `y`;
* every background `file` exists, and its `w` and `h` are the tile scale of the
  full art.

Regenerate the files with:

```
python3 scripts/map_nx_files.py --map-nx /tmp/v154/Map.nx --string-nx /tmp/v154/String.nx
```

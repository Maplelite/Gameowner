# v83 map objects

`art/obj-v83/` holds every v83 map object that a v83 field places, at the site
size and in the site colours, so a v83 map can be drawn with its own v83
objects while the tiles stay v154 (`art/tile/`).

The list of pictures comes from the map data, not from the whole `Obj` tree:
`art/maps/v83-raw/obj-info.json` names every frame of every object the 2,995
v83 maps place. This folder holds exactly those frames.

## Layout

```
art/obj-v83/<oS>.img/<l0>/<l1>/<l2>/<frame>.png   one picture per v83 frame
art/obj-v83/obj-info.json      every picture: path, size, origin, z, foothold
art/obj-v83/missing.json       every picture that the maps place and this folder lacks
art/obj-v83/size-mismatch.json every picture whose size or origin is not the obj-info one
```

The path is the one a map record builds: `oS`, `l0`, `l1`, `l2`, then the frame.
A record with `oS` `acc1`, `l0` `grassySoil`, `l1` `artificiality`, `l2` `18`
draws `art/obj-v83/acc1.img/grassySoil/artificiality/18/0.png`. Names and
numbers are v83's own; nothing is renumbered.

## How it was made

The source is the `Obj` tree of the v83 `Map.wz`, read through `Map.nx` with
`scripts/nxread.py`.

```bash
(cd /tmp/v83 && NoLifeWzToNx Map.wz -c)
/tmp/venv/bin/python scripts/export_obj_v83.py \
    --map-nx /tmp/v83/Map.nx --palette art/palette.txt
```

For every frame the script:

1. cuts the canvas to 25% of its size with nearest neighbour;
2. runs `scripts/palette_art.py` on all of them, with the settings of `art/obj`;
3. writes `obj-info.json` from the map data, and the two check files.

A canvas that only holds a `source` link is followed, as `extract_map_art.py`
does.

## The scale

An object keeps its own shape, so it takes **one factor on both axes**, 25%,
exactly as `art/obj` was made:

| axis | factor | 213 px becomes | 208 px becomes |
| --- | --- | --- | --- |
| width | 25% | 53 | 52 |
| height | 25% | 52 | 52 |

A tile takes two factors, 16/90 on width and 16/60 on height, because a cell is
90x60 and must become 16x16. An object is not a cell: with the two tile factors
a 213x208 object would come out 38x55 instead of 53x52, squashed, and it would
not match the objects already on the site.

The test: 500 random v83 pictures, scaled to 25% and palettised, against the
same object in `art/obj` (which came from the v154 `Map.wz`), gave **495 pixel
for pixel identical**. The 5 that differ are the three `connect.img` ladder
canvases below and two palette-neighbour cases.

`originX` and `originY` take the same factor:
`originX = round(originX * 0.25)`, `originY = round(originY * 0.25)`.

## The palette

`scripts/palette_art.py` with the settings of `art/obj`:

| setting | value | flag |
| --- | --- | --- |
| palette | `art/palette.txt`, 128 colours in 14 ramps | `--palette` |
| colour distance | CIELAB | |
| ramp tolerance | 8 CIELAB units | `--ramp-tolerance` |
| speckle tolerance | 30 CIELAB units | `--speckle-tolerance` |
| lightness tolerance | 20 CIELAB units | `--lightness-tolerance` |
| area radius | 3 pixels | `--area-radius` |
| passes | 3 | `--passes` |
| dithering | none | |

The run wrote 17,910 files with 0 failures. Every pixel of every file is one of
the 128 palette colours.

## `obj-info.json`

```json
{"source":"Map.wz v83 Obj, the images art/maps/v83-raw places",
 "unit":"site pixels",
 "scale":{"x":0.25,"y":0.25},
 "palette":{...},"counts":{...},"canvasDiffers":[...],
 "images":[{"path":"Christmas.img/xmas_party/inside/0/0.png","width":50,
            "height":150,"originX":25,"originY":75,"z":0,
            "foothold":[[101,147]]}]}
```

| field | what it holds |
| --- | --- |
| `path` | the file name inside `art/obj-v83/` |
| `width`, `height` | the size of the picture, in site pixels |
| `originX`, `originY` | the point the map places the picture by, in site pixels |
| `z` | the `z` of the v83 canvas |
| `foothold` | the foothold points of the canvas, as `[x, y]` pairs; only when it has any |

The size and the origin are the v83 numbers scaled by 0.25, so a reader can
place a picture with `originX`/`originY` and a map record's `x`/`y` (also
scaled by 0.25) lines up.

## Missing, empty, and the three ladders

`missing.json` has two lists:

| list | count | reason |
| --- | --- | --- |
| `missing` | 0 | a frame the maps place with no canvas in `Map.wz` |
| `empty` | 6 | a canvas whose every pixel is transparent |

The 6 empty pictures are 1x1 placeholder canvases in v83 itself
(`connect.img` ladders 6 and 14, ropes 4, 40, 41 and 42). v83 keeps them as a
1x1 picture, so that is what is here; the game draws nothing for them.

`counts.canvasDiffers` and the `canvasDiffers` list name the 3 canvases whose
own size or origin is not the `obj-info` one. All 3 are `connect.img/ladder/0`
(48x22 against 48x23, 53x48 against 54x48, 54x244 against 55x254). The picture
is scaled to the `obj-info` size so the map, which places it by those numbers,
lines up; the map is what is drawn, so the map wins.

## The checks

| check | result |
| --- | --- |
| pictures written | 17,910 of 17,910 |
| every picture the v83 maps place exists | 0 missing |
| size of every file against obj-info x 0.25 | 17,910 of 17,910, 0 mismatches |
| origin in `obj-info.json` against obj-info x 0.25 | every picture |
| every pixel is a palette colour | 17,910 of 17,910 |
| sample of 500 against `art/obj` | 495 identical, 5 differ (3 ladders, 2 palette neighbours) |

## Counts

| item | count |
| --- | --- |
| object images (the map data) | 10,818 |
| pictures (every frame) | 17,910 |
| object sets | 98 |
| pictures with a foothold | 1,585 |
| pictures with no canvas difference | 17,907 |
| empty (1x1 placeholders) | 6 |
| missing | 0 |
| size mismatches | 0 |

## Size on disk

`art/obj-v83/` 141 MB, `obj-info.json` 1.8 MB.

## Notes

* Nothing in `art/obj`, `art/tile`, `art/tile-full` or `art/maps` changed.
* The art is v83. 495 of 500 sampled pictures are pixel for pixel the same as
  the v154 object of the same name, because the two versions kept that art.
* These files come from the game's own assets. Do not use them outside a
  MapleStory fan project.

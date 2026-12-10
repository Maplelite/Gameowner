# Raw v154 map data

`art/maps/v154-raw/` holds the maps of `Map.nx` v154 as JSON, as the game
stores them. Nothing is scaled, snapped, merged or dropped. Another tool can
read a file and do the layering itself.

```
art/maps/v154-raw/<mapid>.json   one file per map
art/maps/tile-units.json         every tile unit of every Tile.nx set
art/maps/obj-info.json           every frame of the objects the maps place
```

These files hold no PNG. A record names its picture, and the picture sits in
`art/tile/`, `art/obj/` or `art/back/` at the site scale.

The first run wrote `000000000` to `002100000`, which is Maple Island: 41 maps.

```
000000000  000010000  000020000  000030000  000030001  000040000  000050000
000110000  000120000  000140000  000150000
001000000  001000001  001000002  001000003
001010000  001010100  001010200  001010300  001010400
001020000  001020100  001020200  001020300  001020400  001020500
001100000  001110000  001120000  001130000  001130001  001130010  001130011
001130020
002000000  002000001  002000100  002000110  002000111  002010000  002100000
```

## Coordinates

Every coordinate is a **game pixel**, unchanged: `x` and `y` are what Map.nx
holds. A tile `x`,`y` is its draw point, not a cell number. There is no 16 px
grid here and no rounding.

## One map file

| field | what it holds |
| --- | --- |
| `id` | the map id, for example `000010000` |
| `name`, `street` | from `String.nx` `Map.img`; the id when String.nx has no entry |
| `source` | `Map.nx v154` |
| `unit` | `game pixels` |
| `info` | every field of `<map>/info`, as-is: `VRLeft`, `VRTop`, `VRRight`, `VRBottom`, `bgm`, `returnMap`, `forcedReturn`, `town`, `swim`, `fly`, `fieldLimit`, `mobRate`, `onUserEnter` and the rest |
| `layers` | 8 entries, layers 0 to 7, in order |
| `footholds` | every foothold of `foothold/<layer>/<group>/<id>` |
| `ladderRope` | every ladder and rope |
| `portals` | every portal |
| `backgrounds` | every `back` entry |
| `life` | every mob and NPC |
| `reactors` | every reactor, when the map has one |
| `seats` | every seat, when the map has one |
| `miniMap` | the minimap fields, when the map has one |
| `counts` | how many records the file holds |

A layer:

| field | what it holds |
| --- | --- |
| `layer` | 0 to 7 |
| `tS` | the tileset of the layer, from `<layer>/info/tS` |
| `tiles` | every tile, in node order |
| `objs` | every object, in node order |

| record | fields, in this order |
| --- | --- |
| tile | `n`, `x`, `y`, `u`, `no`, `zM` |
| object | `n`, `oS`, `l0`, `l1`, `l2`, `x`, `y`, `z`, `zM`, `f`, `r`, `name`, `tags` |
| foothold | `layer`, `group`, `id`, `x1`, `y1`, `x2`, `y2`, `prev`, `next`, `piece`, `cantThrough`, `forbidFallDown`, `force` |
| ladderRope | `n`, `l` (1 ladder, 0 rope), `uf`, `x`, `y1`, `y2`, `page` |
| portal | `n`, `pn`, `pt`, `x`, `y`, `tm`, `tn`, `script`, `hideTooltip`, `onlyOnce`, `delay` |
| back | `n`, `bS`, `no`, `f`, `ani`, `x`, `y`, `rx`, `ry`, `cx`, `cy`, `a`, `type`, `front` |
| life | `n`, `type`, `id`, `x`, `y`, `cy`, `fh`, `rx0`, `rx1`, `mobTime`, `f`, `hide` |

A field that Map.nx holds but this list does not name still goes in, after the
named ones. So an object with `dynamic`, `move` or `piece` keeps them.

`n`, `layer`, `group` and `id` are numbers. A node name that is a number
becomes a number. Every other number field stays a number.

A portal `script` is a string, and so is a life `id`.

## `tile-units.json`

Every set of `Tile.nx`, with each unit and each number in it:

```json
{"sets":[{"set":"omegaSectorHangar","info":{"mag":2},
  "units":[{"u":"bsc","no":0,"z":0,"zM":null,"width":90,"height":60,
            "originX":0,"originY":0,"foothold":[]}]},
 {"set":"DeepgrassySoil","info":{},
  "units":[{"u":"slLU","no":0,"z":-3,"zM":null,"width":90,"height":94,
            "originX":90,"originY":94,"foothold":[[0,-85]]}]}]}
```

* `set` is the name without `.img`, the name a layer `tS` gives.
* `info` is the set's `info` node, with `mag` where the set has one. 8 of the
  175 sets have an `info` node, and `mag` can be a number or a point.
* `z` comes from the unit canvas. `zM` is a map placement field, so it is
  `null` here.
* `foothold` is the foothold vector list stored on the canvas, as `[x, y]`
  pairs. It is empty when the canvas has none.

## `obj-info.json`

Every frame of every object image the exported maps place:

```json
{"objects":{"acc1|darkWood|nature|16":{
  "path":"acc1/darkWood/nature/16","frames":1,"delay":[null],
  "frameList":[{"path":"acc1/darkWood/nature/16/0","width":234,"height":47,
                "originX":117,"originY":23,"z":0,"foothold":null,
                "seat":null,"delay":null}]}}}
```

The key is `oS|l0|l1|l2`. `frames` counts the frames, `delay` gives the delay
of each one, and `frameList` holds a record for each frame: its size, origin,
`z`, and its `foothold` and `seat` when the image has them. `missing` lists a
key that Obj.nx does not hold.

## The check

Each map file must hold the same number of tiles and objects as Map.nx. The
script counts them twice: once from the records it writes, and once from the
NX node headers of the `tile` and `obj` nodes. It prints:

```
check: 41 maps, 0 with a count that differs from Map.nx
```

`counts` in each file gives the numbers per map, so a reader can check any file
without Map.nx.

## Names

v154 `String.nx` has no `Map.img` entry for the Maple Island tutorial maps, so
`name` is the map id and `street` is empty in those files. The game itself does
the same.

## Regenerate

```bash
python3 scripts/export_raw_maps.py --maps 000000000-002100000 --report
python3 scripts/export_raw_maps.py --maps 000000000-002100000 --tiles --objs
```

The script reads `Map.nx` and `String.nx` from `/tmp/v154` by default; `--nx`
and `--string` point it elsewhere.

`--maps all` writes every map of Map.nx, and that is not cheap: Map.nx holds
14,183 maps, about 271 MB of JSON. The 5,413 maps that have a file in
`art/maps/v154/` come to about 103 MB. One map is about 19 kB.

# Raw v83 map data

`art/maps/v83-raw/` holds **every** map of the Global MapleStory **v83** client
(v0.83) that has anything to draw, as the game stores it. Nothing is scaled,
snapped, merged or dropped. Another tool can read a file and do the layering
itself.

The format is the same as `art/maps/v154-raw/`: same fields, same order, same
units. The numbers are v83 numbers.

```
art/maps/v83-raw/<mapid>.json   one file per map, 2995 files
art/maps/v83-raw/tile-units.json   every unit of the 96 tile sets these maps use
art/maps/v83-raw/obj-info.json     every frame of the 10,818 object images they place
art/maps/v83-raw/mobs.json         every monster they spawn, 766 of them
art/maps/v83-raw/missing-art.json  backgrounds they use that art/ has no PNG for
art/maps/v83-raw/sets.json         which map is in which set, and every map id
```

These files hold no PNG. A record names its picture, and the picture sits in
`art/tile/`, `art/obj/` or `art/back/` at the site scale.

`Map.wz` v83 holds 5,261 map images. 2,266 of them hold no tile, object,
foothold, portal, spawn or background at all: they are placeholders that exist
only so a portal or a script has a target. They get no file, so an empty file
is never mistaken for a map. `sets.json` lists every id that was written.

## How it was made

The three archives come from the GMS v83 client. They are converted to `.nx`
with `NoLifeWzToNx` (the converter `deploy/nx.sh` builds), then read by
`scripts/export_raw_maps_v83.py`.

```bash
(cd /tmp/v83 && NoLifeWzToNx String.wz -c && NoLifeWzToNx Mob.wz -c && NoLifeWzToNx Map.wz -c)
python3 scripts/export_raw_maps_v83.py --all --map-nx /tmp/v83/Map.nx \
    --string-nx /tmp/v83/String.nx --mob-nx /tmp/v83/Mob.nx
```

* `Map.wz` holds the maps **and** the `Tile`, `Obj` and `Back` trees, so no
  other archive is needed for the tile and object images.
* `String.wz` gives each map its `streetName` and `mapName`, and each monster
  its name.
* `Mob.wz` gives each monster its `level`, `maxHP` and `elemAttr`.

`--all` writes every map of `Map.wz`. Without it the script writes only the
four sets below, and `--list` prints those sets without writing a file.

## Coordinates

Every coordinate is a **game pixel**, unchanged: `x` and `y` are what `Map.wz`
holds. A tile `x`,`y` is its draw point, not a cell number. There is no 16 px
grid here and no rounding.

## One map file

| field | what it holds |
| --- | --- |
| `id` | the map id, for example `000010000` |
| `name`, `street` | from `String.wz` `Map.img`; the id when it has no entry |
| `source` | `Map.wz v83` |
| `unit` | `game pixels` |
| `info` | every field of `<map>/info`, as-is |
| `layers` | 8 entries, layers 0 to 7, in order |
| `footholds` | every foothold of `foothold/<layer>/<group>/<id>` |
| `ladderRope` | every ladder and rope |
| `portals` | every portal |
| `backgrounds` | every `back` entry |
| `life` | every mob and NPC |
| `reactors`, `seats` | every reactor and seat, when the map has one |
| `miniMap` | the minimap fields, when the map has one |
| `counts` | how many records the file holds |

A layer has `layer`, `tS` (the tile set, from `<layer>/info/tS`), `tiles` and
`objs`.

| record | fields, in this order |
| --- | --- |
| tile | `n`, `x`, `y`, `u`, `no`, `zM` |
| object | `n`, `oS`, `l0`, `l1`, `l2`, `x`, `y`, `z`, `zM`, `f`, `r` |
| foothold | `layer`, `group`, `id`, `x1`, `y1`, `x2`, `y2`, `prev`, `next`, `piece`, `cantThrough`, `forbidFallDown`, `force` |
| ladderRope | `n`, `l` (1 ladder, 0 rope), `uf`, `x`, `y1`, `y2`, `page` |
| portal | `n`, `pn`, `pt`, `x`, `y`, `tm`, `tn`, `script`, `hideTooltip`, `onlyOnce`, `delay` |
| back | `n`, `bS`, `no`, `f`, `ani`, `x`, `y`, `rx`, `ry`, `cx`, `cy`, `a`, `type`, `front` |
| life | `n`, `type`, `id`, `x`, `y`, `cy`, `fh`, `rx0`, `rx1`, `mobTime`, `f`, `hide` |

A field that `Map.wz` holds but this list does not name still goes in, after
the named ones. `n`, `layer`, `group` and `id` are numbers. A portal `script`
and a life `id` are strings.

**v83 detail:** the `f` of an object record is the **flip flag**, not a frame
number. v83 objects have no frame field, so an object draws frame `0`. v154
uses `f` for the frame; the field name is the same because the data is kept
as the game stores it.

## `tile-units.json`

Every unit of every tile set the maps use: 2,063 units in 96 sets.

```json
{"source":"Tile.wz v83","sets":[{"set":"grassySoil","info":{},
  "units":[{"u":"bsc","no":0,"z":0,"zM":null,"width":90,"height":60,
            "originX":0,"originY":0,"foothold":[]}]}]}
```

`foothold` is the foothold vector list stored on the canvas, as `[x, y]`
pairs. `zM` is a map placement field, so it is `null` here.

## `obj-info.json`

Every frame of every object image the maps place: 10,818 images.

```json
{"objects":{"Tdungeon|mushCatle|catleAcc|0":{
  "path":"Tdungeon/mushCatle/catleAcc/0","frames":1,"delay":[null],
  "frameList":[{"path":"Tdungeon/mushCatle/catleAcc/0/0","width":356,
                "height":649,"originX":178,"originY":324,"z":0,
                "foothold":null,"seat":null,"delay":null}]}}}
```

The key is `oS|l0|l1|l2`. `missing` lists a key that `Map.wz` does not hold;
it is empty.

## `mobs.json`

Every monster in a life record of the maps: 766 monsters.

```json
{"source":"Mob.wz v83 and String.wz v83",
 "mobs":[{"id":210100,"name":"Slime","level":6,"maxHP":50,
          "elemAttr":"L3","wz":"0210100"}]}
```

`elemAttr` is the letter `Map.wz` stores, with the strength number the game
writes: `F` fire, `I` ice, `L` lightning, `P` poison, `S` holy, `D` dark. So
`L3` is lightning 3, and `null` means the monster has no element.

## `missing-art.json`

Every background these maps use that has **no** PNG in `art/back`. All tile and
object pictures the maps use do exist in `art/tile` and `art/obj`.

| Kind | Path in art/ | v83 width x height | Site art width x height |
| --- | --- | --- | --- |
| background | `back/WeddingGL.img/back/12` | 446x164 | 112x41 |
| background | `back/WeddingGL.img/back/4` | 190x329 | 48x82 |
| background | `back/WeddingGL.img/back/5` | 348x338 | 87x84 |
| background | `back/WeddingGL.img/back/6` | 311x240 | 78x60 |
| background | `back/aquaCave.img/back/13` | 282x88 | 70x22 |
| background | `back/aquaCave.img/back/14` | 282x101 | 70x25 |
| background | `back/aquaCave.img/back/15` | 282x89 | 70x22 |
| background | `back/aquaCave.img/back/24` | 143x194 | 36x48 |
| background | `back/aquaCave.img/back/25` | 143x194 | 36x48 |
| background | `back/aquaCave.img/back/26` | 143x194 | 36x48 |
| background | `back/aquaCave.img/back/27` | 143x194 | 36x48 |
| background | `back/blueCave.img/back/5` | 800x600 | 200x150 |
| background | `back/event.img/back/1` | 310x608 | 78x152 |
| background | `back/event.img/back/13` | 133x131 | 33x33 |
| background | `back/event.img/back/14` | 70x83 | 18x21 |
| background | `back/event.img/back/15` | 67x101 | 17x25 |
| background | `back/event.img/back/16` | 48x79 | 12x20 |
| background | `back/event.img/back/17` | 52x114 | 13x28 |
| background | `back/event.img/back/18` | 154x241 | 38x60 |
| background | `back/event.img/back/2` | 312x608 | 78x152 |
| background | `back/event.img/back/3` | 144x130 | 36x32 |
| background | `back/event.img/back/4` | 136x130 | 34x32 |
| background | `back/event.img/back/5` | 118x299 | 30x75 |
| background | `back/event.img/back/6` | 128x299 | 32x75 |
| background | `back/folkvillige.img/back/16` | 110x10 | 28x2 |
| background | `back/folkvillige.img/back/17` | 110x500 | 28x125 |
| background | `back/folkvillige.img/back/18` | 110x600 | 28x150 |
| background | `back/folkvillige.img/back/19` | 110x600 | 28x150 |
| background | `back/folkvillige.img/back/20` | 20x592 | 5x148 |
| background | `back/folkvillige.img/back/21` | 1200x678 | 300x170 |
| background | `back/folkvillige.img/back/22` | 1200x584 | 300x146 |
| background | `back/highLand_MY.img/back/16` | 2x354 | 0x88 |
| background | `back/metroCity.img/back/13` | 553x410 | 138x102 |
| background | `back/metroCity.img/back/6` | 900x235 | 225x59 |
| background | `back/metroCity.img/back/9` | 674x543 | 168x136 |
| background | `back/mushCatle.img/back/10` | 480x113 | 120x28 |
| background | `back/mushCatle.img/back/11` | 500x142 | 125x36 |
| background | `back/mushCatle.img/back/9` | 520x113 | 130x28 |
| background | `back/neoCity.img/back/10` | 40x1356 | 10x339 |
| background | `back/neoCity.img/back/11` | 726x358 | 182x90 |
| background | `back/neoCity.img/back/12` | 895x346 | 224x86 |
| background | `back/neoCity.img/back/13` | 784x242 | 196x60 |
| background | `back/neoCity.img/back/14` | 722x303 | 180x76 |
| background | `back/neoCity.img/back/15` | 921x348 | 230x87 |
| background | `back/neoCity.img/back/16` | 1425x474 | 356x118 |
| background | `back/neoCity.img/back/17` | 1151x424 | 288x106 |
| background | `back/neoCity.img/back/18` | 1109x374 | 277x94 |
| background | `back/neoCity.img/back/19` | 825x658 | 206x164 |
| background | `back/neoCity.img/back/20` | 1308x262 | 327x66 |
| background | `back/neoCity.img/back/21` | 641x500 | 160x125 |
| background | `back/neoCity.img/back/22` | 736x479 | 184x120 |
| background | `back/neoCity.img/back/23` | 1004x482 | 251x120 |
| background | `back/neoCity.img/back/24` | 1332x597 | 333x149 |
| background | `back/neoCity.img/back/3` | 298x348 | 74x87 |
| background | `back/neoCity2.img/back/30` | 424x324 | 106x81 |
| background | `back/neoCity2.img/back/31` | 424x324 | 106x81 |
| background | `back/neoCity2.img/back/32` | 424x324 | 106x81 |
| background | `back/neoCity2.img/back/33` | 103x99 | 26x25 |
| background | `back/neoCity2.img/back/34` | 273x160 | 68x40 |
| background | `back/neoCity2.img/back/35` | 260x317 | 65x79 |
| background | `back/neoCity2.img/back/36` | 178x268 | 44x67 |
| background | `back/neoCity2.img/back/37` | 178x268 | 44x67 |
| background | `back/neoCity2.img/back/38` | 180x268 | 45x67 |
| background | `back/neoCity2.img/back/41` | 617x140 | 154x35 |
| background | `back/neoCity2.img/back/42` | 617x173 | 154x43 |
| background | `back/nightDesert.img/back/33` | 320x178 | 80x44 |
| background | `back/nightDesert.img/back/34` | 480x178 | 120x44 |
| background | `back/omegaSector.img/back/23` | 731x327 | 183x82 |
| background | `back/omegaSector.img/back/24` | 489x151 | 122x38 |
| background | `back/omegaSector.img/back/28` | 209x190 | 52x48 |
| background | `back/omegaSectorHangar.img/back/0` | 200x500 | 50x125 |
| background | `back/omegaSectorHangar.img/back/13` | 445x346 | 111x86 |
| background | `back/omegaSectorHangar.img/back/14` | 565x148 | 141x37 |
| background | `back/omegaSectorHangar.img/back/18` | 147x153 | 37x38 |
| background | `back/omegaSectorHangar.img/back/19` | 347x64 | 87x16 |
| background | `back/omegaSectorHangar.img/back/20` | 116x39 | 29x10 |
| background | `back/omegaSectorHangar.img/back/21` | 83x132 | 21x33 |
| background | `back/omegaSectorHangar.img/back/22` | 152x118 | 38x30 |
| background | `back/omegaSectorHangar.img/back/25` | 152x118 | 38x30 |
| background | `back/omegaSectorHangar.img/back/26` | 228x113 | 57x28 |
| background | `back/omegaSectorHangar.img/back/27` | 200x250 | 50x62 |
| background | `back/omegaSectorHangar.img/back/28` | 200x250 | 50x62 |
| background | `back/omegaSectorHangar.img/back/4` | 200x500 | 50x125 |
| background | `back/omegaSectorHangar.img/back/5` | 200x500 | 50x125 |
| background | `back/shineWood.img/back/11` | 280x197 | 70x49 |
| background | `back/shineWood.img/back/3` | 283x914 | 71x228 |
| background | `back/shineWood.img/back/4` | 392x995 | 98x249 |
| background | `back/shineWood.img/back/9` | 283x255 | 71x64 |
| background | `back/shineWood2.img/back/1` | 334x700 | 84x175 |
| background | `back/snowyLightrock2.img/back/38` | 239x190 | 60x48 |
| background | `back/snowyLightrock2.img/back/39` | 239x190 | 60x48 |
| background | `back/snowyLightrock2.img/back/40` | 152x151 | 38x38 |
| background | `back/snowyLightrock2.img/back/41` | 152x137 | 38x34 |
| background | `back/tutorial_jp.img/back/0` | 70x2121 | 18x530 |

`width` and `height` are the v83 canvas size in game pixels. `artWidth` and
`artHeight` are the size the site art needs: a tile is a 16x16 crop of its
canvas, an object and a background are 25%.

## The check

Each map file must hold the same number of tiles and objects as `Map.wz`. The
script counts them twice: once from the records it writes, and once from the NX
node headers of the `tile` and `obj` nodes. It prints:

```
check: 2995 maps, 0 with a count that differs from Map.wz
```

`counts` in each map file gives the numbers, so a reader can check a file
without `Map.wz`. The tile and object counts of every map are also in the set
tables below.

## Regenerate

```bash
python3 scripts/export_raw_maps_v83.py --all      # every map of Map.wz
python3 scripts/export_raw_maps_v83.py --list     # the four sets, no files written
python3 scripts/export_raw_maps_v83.py            # only the four sets
```

The script reads `/tmp/v83` by default; `--map-nx`, `--string-nx` and
`--mob-nx` point it elsewhere, and `--out` and `--art` choose the folders.

## The maps by street

The street of a map is `streetName` from `String.wz`. A map with no entry there
has no street. This is the whole list at region level; every map has its own
file and its own id.

| Street | Maps | Tiles | Objects |
| --- | --- | --- | --- |
| Hidden Street | 1409 | 140968 | 49559 |
| Ludibrium | 138 | 15865 | 10708 |
| Victoria Road | 136 | 33021 | 12199 |
| Orbis | 70 | 10738 | 5416 |
| (no street name in String.wz) | 56 | 9170 | 2395 |
| Empress' Road | 56 | 3170 | 996 |
| Leafre | 54 | 8022 | 4711 |
| Dungeon | 46 | 25181 | 6759 |
| Snow Island | 45 | 3045 | 973 |
| Mu Lung Dojo | 44 | 92 | 2041 |
| Haunted House | 42 | 2965 | 2988 |
| El Nath | 35 | 7373 | 2446 |
| Time Lane | 34 | 0 | 5172 |
| Zipangu | 34 | 7331 | 2248 |
| Adobis's Mission I | 33 | 9808 | 1256 |
| Monster Carnival | 31 | 2759 | 714 |
| Sharenian | 29 | 4808 | 2607 |
| Mushroom Castle | 28 | 4799 | 852 |
| Mini Dungeon | 26 | 3274 | 1057 |
| Aqua Road | 25 | 5389 | 2732 |
| Mu Lung | 25 | 4390 | 1303 |
| Maple Road | 24 | 3236 | 1078 |
| Neo City | 23 | 1130 | 1196 |
| Singapore | 22 | 3253 | 1370 |
| Kerning Square  | 20 | 0 | 3092 |
| Phantom Forest | 20 | 4027 | 641 |
| Omega Sector | 18 | 7183 | 1921 |
| Cave of Life | 16 | 1847 | 404 |
| Premium Road | 16 | 4789 | 1438 |
| Warning Street | 16 | 4870 | 1878 |
| Party Quest | 15 | 10575 | 679 |
| Herb Town | 14 | 9 | 971 |
| Malaysia | 14 | 3309 | 696 |
| Amoria | 13 | 1285 | 867 |
| Crimsonwood Mountain | 13 | 4433 | 518 |
| Korean Folk Town | 12 | 4193 | 1741 |
| Rainbow Street | 12 | 1742 | 603 |
| Unique Road | 12 | 3072 | 657 |
| Ellin Forest | 11 | 1455 | 405 |
| Hidden Street   | 11 | 1478 | 374 |
| The 2nd Monster Carnival | 11 | 6 | 406 |
| The Nautilus | 11 | 0 | 504 |
| Black Road | 10 | 945 | 87 |
| Forest of Poison Haze | 10 | 2186 | 347 |
| Kerning City Subway | 10 | 4755 | 1030 |
| Line 3 Construction Site | 10 | 8386 | 1274 |
| Sheep Ranch   | 10 | 916 | 234 |
| The Burning Sands | 10 | 1381 | 246 |
| Ariant Coliseum | 9 | 828 | 229 |
| Sunset Road | 9 | 2122 | 266 |
| Witch Tower | 9 | 574 | 1338 |
| Alcadno Research Institute | 8 | 0 | 672 |
| Crimsonwood  Keep | 8 | 3079 | 357 |
| During the Ride | 8 | 0 | 86 |
| Empress's Road | 8 | 1232 | 329 |
| Opening | 8 | 240 | 90 |
| Zenumist Research Institute | 8 | 0 | 395 |
| Fairytale Land   | 7 | 743 | 404 |
| Neinheart's Job Introduction   | 7 | 196 | 90 |
| Tera Forest   | 7 | 400 | 226 |
| Town of Ariant | 7 | 0 | 105 |
| Deep Place of Temple | 6 | 0 | 200 |
| Florina Road | 6 | 968 | 1709 |
| Hidden Chamber | 6 | 188 | 150 |
| Magatia | 6 | 104 | 187 |
| Masteria | 6 | 3501 | 438 |
| MesoGears | 6 | 3724 | 1182 |
| Altaire Camp | 4 | 178 | 52 |
| Aquarium | 4 | 228 | 365 |
| Aran's Past | 4 | 493 | 102 |
| Ariant | 4 | 446 | 89 |
| Dungeon   | 4 | 342 | 90 |
| Maple 7th Day Market | 4 | 381 | 183 |
| New Leaf City Town Street | 4 | 516 | 149 |
| Ariant Castle | 3 | 0 | 233 |
| Hidden Street  | 3 | 227 | 106 |
| Orbis Park | 3 | 0 | 33 |
| Space Gaga   | 3 | 216 | 259 |
| Camp Conference Room | 2 | 0 | 26 |
| Cruising | 2 | 0 | 12 |
| Dungeon  | 2 | 281 | 29 |
| In Flight | 2 | 162 | 7 |
| On a Voyage | 2 | 0 | 22 |
| Shadow Zone | 2 | 379 | 121 |
| Space Mine   | 2 | 0 | 51 |
| Victoria Island | 2 | 48 | 8 |
| Witch Tower   | 2 | 18 | 414 |
| 히든스트리트 | 2 | 0 | 20 |
|  Monster Carnival | 1 | 66 | 27 |
| Badlands | 1 | 494 | 36 |
| Bigger Ben | 1 | 994 | 143 |
| Entrance to MV's Lair | 1 | 99 | 27 |
| Fairytale Land | 1 | 158 | 46 |
| Fairytale Land  | 1 | 153 | 32 |
| Happy Village | 1 | 0 | 36 |
| Initiation | 1 | 634 | 57 |
| Kerning City Town Street | 1 | 0 | 20 |
| Last Mission | 1 | 60 | 16 |
| Memory Keeper | 1 | 0 | 47 |
| Penguin Port in Emergency | 1 | 38 | 13 |
| The Burning Road | 1 | 320 | 61 |
| The Lair of MV | 1 | 164 | 0 |
| Treasure Dungeon | 1 | 422 | 237 |
| Witch Tower  | 1 | 45 | 16 |

## The four sets

These four sets were chosen first. A map can be in one set and in the folder at
the same time; the folder holds every map, so `sets.json` is what marks a set.

| Set | What it holds | Maps |
| --- | --- | --- |
| `maple-island` | every map whose id is below 3000000, which is Maple Island in v83 | 42 |
| `mushroom-castle` | every map of the v83 street `Mushroom Castle` (fields, castle, towers, wedding halls, boss maps), plus every map its portals lead to inside 106020000-106029999 | 30 |
| `florina` | every map of the v83 street `Florina Road` (town, fields, the King Clang maps), plus the hidden map its portals lead to inside 110000000-110999999 | 7 |
| `low-fields` | the outdoor field maps of Victoria Island whose monsters are all level 25 or lower | 54 |

v83 has no street called "Mushroom Kingdom": the region of that time is
`Mushroom Castle`, and its ids start with 10602.

`low-fields` keeps a map only when it passes all of these:

* its street is `Victoria Road` or `Hidden Street`, and its id is on Victoria
  Island (100000000-110999999)
* it is not a town (`info/town` is not set)
* its name has no word for an indoor place: store, shop, salon, surgery, hall,
  library, school, market, park, station, subway, train, ticket, dungeon, cave,
  temple, tower, mine, sewer, room, house, hospital, wedding, tent, office,
  interior
* it has a tile set, or its name says it is a field ("forest", "field", "road",
  "mountain", "hill", "beach", "garden", "swamp", "site", "corner", "domain",
  "valley", "sky")
* it spawns at least one monster, and every monster is level 25 or lower

These maps match the rule but are not a field to draw, so they are out of that
set: the `1st Accompaniment` party quest (`103000804`, `103000805`), the Bowman
and Warrior tutorial maps (`108000100`-`108000102`, `108000300`-`108000302`),
the event maps `108010101`, `108010201`, `108010301`, `108010401`,
`109080001`, `109080002`, `109010200`-`109010203`, and `100010100` (Nefarious
Hill). `The Pig Beach` (`104010001`) is out too: it spawns Iron Hook, level 42.

## The set lists


### Maple Island (maple-island), 42 maps

| Map id | Street | Map name | Tiles | Objects | Tile sets | Monsters (id: level) |
| --- | --- | --- | --- | --- | --- | --- |
| `000000000` | Maple Road | Entrance - Mushroom Town Training Camp | 20 | 0 | allblackTile | - |
| `000000001` | Maple Road | Upper level of the Training Camp | 0 | 126 | - | - |
| `000000002` | Maple Road | Lower level of the Training Camp | 12 | 132 | yellowToyCastle | 9409000: 1, 9409001: 1 |
| `000000003` | Maple Road | Entrance - Mushroom Town Training Camp | 36 | 4 | grassySoil | - |
| `000010000` | Maple Road | Mushroom Town | 265 | 27 | grassySoil | - |
| `000020000` | Maple Road | Snail Garden | 84 | 21 | grassySoil | - |
| `000020001` | Maple Road | Mushroom Town Townstreet | 55 | 13 | grassySoil | - |
| `000030000` | Maple Road | Snail Field of Flowers | 117 | 36 | grassySoil | - |
| `000030001` | Maple Road | Mushroom Town Townstreet | 55 | 13 | grassySoil | - |
| `000040000` | Maple Road | In a Small Forest | 92 | 21 | grassySoil | 9300018: 1 |
| `000040001` | Maple Road | Snail Hunting Ground II | 279 | 88 | grassySoil | 100100: 1, 100101: 2 |
| `000040002` | Maple Road | Snail Hunting Ground III | 257 | 99 | grassySoil | 100100: 1, 100101: 2 |
| `000050000` | Maple Road | Dangerous Forest | 166 | 35 | grassySoil | 100100: 1 |
| `000050001` | Maple Road | The Field West of Southperry | 266 | 66 | grassySoil | 130100: 4, 130101: 4, 1210102: 8, 100101: 2 |
| `000060000` | Maple Road | Southperry | 513 | 120 | whiteMarble | - |
| `000060001` | Maple Road | Southperry Armor Store | 0 | 16 | - | - |
| `001000000` | Rainbow Street | Amherst | 263 | 76 | woodMarble | - |
| `001000001` | Rainbow Street | Amherst Weapon Store | 0 | 16 | - | - |
| `001000002` | Rainbow Street | Amherst Townstreet | 50 | 21 | grassySoil | - |
| `001000003` | Rainbow Street | Amherst Department Store | 0 | 20 | - | - |
| `001000004` | Rainbow Street | Snail Garden | 280 | 77 | grassySoil | 100100: 1, 100101: 2, 130101: 4 |
| `001000005` | Rainbow Street | Hunting Ground Middle of the Forest I | 294 | 69 | grassySoil | 100101: 2, 130101: 4, 210100: 6 |
| `001000006` | Rainbow Street | Hunting Ground Middle of the Forest II | 304 | 54 | grassySoil | 100101: 2, 1210100: 7, 130101: 4, 120100: 2 |
| `001010000` | Maple Road | Entrance to Adventurer Training Center | 157 | 33 | grassySoil | 120100: 2, 1210102: 8, 100101: 2 |
| `001010001` | Rainbow Street | Amherst Weapon Store | 0 | 16 | - | - |
| `001010002` | Rainbow Street | Amherst Townstreet | 50 | 22 | grassySoil | - |
| `001010003` | Rainbow Street | Amherst Department Store | 0 | 20 | - | - |
| `001010004` | Rainbow Street | Snail Field of Flowers | 341 | 142 | grassySoil | 100100: 1, 130101: 4, 100101: 2, 130100: 4, 210100: 6 |
| `001010100` | Maple Road | Adventurer Training Center 1 | 119 | 30 | grassySoil | 130100: 4 |
| `001010200` | Maple Road | Adventurer Training Center 2 | 102 | 30 | grassySoil | 130101: 4 |
| `001010300` | Maple Road | Adventurer Training Center 3 | 107 | 29 | grassySoil | 210100: 6 |
| `001010400` | Maple Road | Adventurer Training Center 4 | 107 | 28 | grassySoil | 1210100: 7 |
| `001020000` | Maple Road | Split Road of Destiny | 75 | 15 | grassySoil, whiteMarble | - |
| `001020001` | Rainbow Street | Tomato Field | 160 | 70 | grassySoil | 100100: 1, 130101: 4, 100101: 2 |
| `001020100` | - | 001020100 | 0 | 2 | - | - |
| `001020200` | - | 001020200 | 0 | 2 | - | - |
| `001020300` | - | 001020300 | 0 | 2 | - | - |
| `001020400` | - | 001020400 | 0 | 2 | - | - |
| `001020500` | - | 001020500 | 0 | 2 | - | - |
| `002000000` | Maple Road | Southperry | 352 | 80 | whiteMarble | - |
| `002000001` | Maple Road | Southperry Armor Store | 0 | 16 | - | - |
| `002010000` | - | 002010000 | 20 | 0 | allblackTile | - |


### Mushroom Castle (mushroom-castle), 30 maps

| Map id | Street | Map name | Tiles | Objects | Tile sets | Monsters (id: level) |
| --- | --- | --- | --- | --- | --- | --- |
| `106020000` | Mushroom Castle | Mushroom Forest Field | 157 | 19 | grassySoil | - |
| `106020001` | - | 106020001 | 20 | 0 | allblackTile | - |
| `106020100` | Mushroom Castle | Secluded Mushroom Forest | 173 | 37 | grassySoil | 3300000: 30, 3300001: 30 |
| `106020200` | Mushroom Castle | Isolated Mushroom Forest | 169 | 30 | grassySoil | 3300000: 30, 3300001: 30 |
| `106020300` | Mushroom Castle | Deep Inside Mushroom Forest | 197 | 41 | grassySoil | 3300000: 30, 3300001: 30 |
| `106020400` | Mushroom Castle | Split Road of Destiny | 260 | 35 | grassySoil | 3300001: 30 |
| `106020401` | Mushroom Castle | Steep Downhill 1 | 434 | 19 | grassySoil | 3300001: 30, 3300002: 31 |
| `106020402` | Mushroom Castle | Steep Downhill 2 | 382 | 17 | grassySoil | 3300002: 31 |
| `106020403` | Mushroom Castle | Shadow Cliffs | 124 | 13 | grassySoil | - |
| `106020500` | Mushroom Castle | Castle Wall Edge | 60 | 8 | grassySoil | - |
| `106020501` | Mushroom Castle | Castle Wall Edge | 60 | 11 | grassySoil | - |
| `106020502` | - | 106020502 | 20 | 0 | allblackTile | - |
| `106020600` | Mushroom Castle | Outer Castle Wall | 96 | 21 | blackTile, mushCatle | - |
| `106020601` | Mushroom Castle | On the Watch | 70 | 16 | mushCatle | - |
| `106020700` | Mushroom Castle | Skyscraper 1 | 331 | 57 | mushCatle | 3300003: 32 |
| `106020800` | Mushroom Castle | Skyscraper 2 | 357 | 63 | mushCatle | 3300003: 32 |
| `106020900` | Mushroom Castle | West Castle Tower | 68 | 3 | mushCatle | - |
| `106021000` | Mushroom Castle | Skyscraper 3 | 314 | 57 | mushCatle | 3300003: 32 |
| `106021001` | Mushroom Castle | Security Room | 112 | 51 | mushCatle | 3300003: 32 |
| `106021100` | Mushroom Castle | Skyscraper 4 | 371 | 50 | mushCatle | 3300003: 32, 3300004: 33 |
| `106021200` | Mushroom Castle | Skyscraper 5 | 318 | 53 | mushCatle | 3300004: 33 |
| `106021201` | Mushroom Castle | Central Castle Tower | 68 | 6 | mushCatle | - |
| `106021300` | Mushroom Castle | Skyscraper 6 | 306 | 61 | mushCatle | 3300004: 33 |
| `106021400` | Mushroom Castle | East Castle Tower | 112 | 55 | mushCatle | - |
| `106021401` | Mushroom Castle | Entrance to Wedding Hall | 9 | 28 | mushCatle | - |
| `106021402` | Mushroom Castle | The Last Castle Tower | 68 | 16 | mushCatle | - |
| `106021500` | Mushroom Castle | Entrance to Wedding Hall | 9 | 29 | mushCatle | - |
| `106021600` | Mushroom Castle | Wedding Hall | 48 | 18 | mushCatle | - |
| `106021700` | Mushroom Castle | Wedding Hall | 48 | 17 | mushCatle | - |
| `106021800` | Mushroom Castle | Dead End | 78 | 21 | allblackTile, mushCatle | - |


### Florina Beach (florina), 7 maps

| Map id | Street | Map name | Tiles | Objects | Tile sets | Monsters (id: level) |
| --- | --- | --- | --- | --- | --- | --- |
| `110000000` | Florina Road | Florina Beach | 98 | 209 | woodSand | - |
| `110010000` | Florina Road | A Look-Out Shed Around the Beach | 238 | 420 | woodSand | 3210800: 37, 3230102: 37 |
| `110020000` | Florina Road | Lorang Lorang | 202 | 287 | woodSand | 3230102: 37, 3210800: 37 |
| `110020001` | Hidden Street | Lorang Lorang Lorang | 86 | 132 | woodSand | 3230102: 37 |
| `110030000` | Florina Road | Lorang and Clang | 154 | 316 | woodSand | 3230102: 37, 4230104: 48 |
| `110030001` | Florina Road | Clang and Lorang | 158 | 176 | woodSand | 4230104: 48, 3230102: 37, 4130101: 46 |
| `110040000` | Florina Road | Hot Sand | 118 | 301 | woodSand | 4130101: 46, 4230104: 48 |


### Low-level Victoria Island fields (low-fields), 54 maps

| Map id | Street | Map name | Tiles | Objects | Tile sets | Monsters (id: level) |
| --- | --- | --- | --- | --- | --- | --- |
| `100010000` | Victoria Road | The Hill East of Henesys | 431 | 109 | grassySoil | 100101: 2, 130101: 4, 120100: 2, 1210100: 7, 9300274: 8 |
| `100020000` | Victoria Road | The Rain-Forest East of Henesys | 322 | 51 | grassySoil | 1210100: 7, 1210102: 8 |
| `100030000` | Victoria Road | The Forest East of Henesys | 937 | 321 | grassySoil | 1210102: 8, 1210100: 7, 1210101: 10, 9400617: 7, 9400655: 8, 9400656: 10 |
| `100040000` | Victoria Road | The Forest South of Ellinia | 0 | 254 | - | 210100: 6, 1110101: 10 |
| `100040100` | Victoria Road | The Forest of Wisdom | 260 | 82 | woodBridge | 210100: 6 |
| `100050000` | Victoria Road | The Field South of Ellinia | 0 | 105 | - | 210100: 6, 130100: 4, 1110100: 15 |
| `101010000` | Victoria Road | The Field Up North of Ellinia | 0 | 60 | - | 210100: 6, 130101: 4 |
| `101020000` | Victoria Road | The Forest North of Ellinia | 0 | 361 | - | 210100: 6, 1110101: 10 |
| `101030000` | Victoria Road | East Domain of Perion | 516 | 176 | dryRock | 130100: 4, 1110101: 10 |
| `101030001` | Hidden Street | The Land of Wild Boar II | 191 | 116 | dryRock | 2230102: 25, 2130100: 22 |
| `101030100` | Victoria Road | Rocky Road III | 150 | 70 | dryRock | 1110101: 10 |
| `101030101` | Victoria Road | Excavation Site I | 136 | 172 | dryRock | 1140130: 19, 1140100: 19, 2230110: 23 |
| `101030102` | Victoria Road | Excavation Site II | 165 | 266 | dryRock | 1140100: 19, 2230111: 24, 2230110: 23 |
| `101030103` | Victoria Road | Excavation Site III | 126 | 87 | dryRock | 2230110: 23, 2230111: 24 |
| `101030200` | Victoria Road | Rocky Road II | 150 | 72 | dryRock | 1110101: 10, 130100: 4 |
| `101030300` | Victoria Road | Rocky Road I | 150 | 100 | dryRock | 130100: 4, 1110101: 10 |
| `101030400` | Victoria Road | East Rocky Mountain I | 214 | 72 | dryRock | 130101: 4, 130100: 4 |
| `101030401` | Victoria Road | East Rocky Mountain II | 212 | 79 | dryRock | 130100: 4, 1110101: 10 |
| `101030402` | Victoria Road | East Rocky Mountain III | 214 | 87 | dryRock | 1110101: 10, 1130100: 17 |
| `101030403` | Victoria Road | East Rocky Mountain IV | 220 | 87 | dryRock | 1130100: 17, 2130100: 22 |
| `101030404` | Victoria Road | East Rocky Mountain V | 152 | 50 | dryRock | 1130100: 17, 2130100: 22 |
| `101030405` | Victoria Road | East Rocky Mountain VI | 136 | 51 | dryRock | 2130100: 22, 2230102: 25 |
| `101030406` | Victoria Road | East Rocky Mountain VII | 146 | 113 | dryRock | 2230102: 25 |
| `101040000` | Victoria Road | Perion Street Corner | 463 | 189 | dryRock | 130100: 4, 100101: 2, 130101: 4 |
| `101040002` | Hidden Street | Over the Wall | 210 | 25 | dryRock | 2130100: 22, 1130100: 17, 130100: 4, 1110101: 10 |
| `102010000` | Victoria Road | West Street Corner of Perion | 348 | 114 | dryRock | 130101: 4, 130100: 4, 1110101: 10 |
| `102020000` | Victoria Road | West Rocky Mountain I | 427 | 116 | dryRock | 130100: 4, 1110101: 10 |
| `102020100` | Victoria Road | West Rocky Mountain II | 236 | 73 | dryRock, grassySoil | 1130100: 17, 1110100: 15 |
| `102020200` | Victoria Road | West Rocky Mountain III | 245 | 117 | dryRock | 1130100: 17, 2130100: 22 |
| `102020300` | Victoria Road | West Rocky Mountain IV | 275 | 75 | dryRock | 2130100: 22, 2230101: 24, 9400618: 22, 9400619: 24 |
| `102030000` | Victoria Road | West Domain of Perion | 669 | 204 | dryRock | 1110101: 10 |
| `102040000` | Victoria Road | Construction Site North of Kerning City | 515 | 194 | brownBrick, holeBrick | 1120100: 12, 1210102: 8, 210100: 6 |
| `102040001` | Hidden Street | Northern Top of Construction Site | 83 | 45 | brownBrick, holeBrick | 1120100: 12, 1210103: 15 |
| `102050000` | Victoria Road | Sunset Sky | 398 | 165 | brownBrick, holeBrick | 210100: 6, 130101: 4, 1210102: 8 |
| `103010000` | Victoria Road | Kerning City Construction Site | 1046 | 245 | brownBrick, holeBrick | 1120100: 12, 1210102: 8, 210100: 6, 130101: 4 |
| `103010001` | Hidden Street | Caution Falling Down | 85 | 47 | holeBrick | 1120100: 12, 1210103: 15 |
| `103020000` | Victoria Road | L Forest I | 473 | 138 | grassySoil | 1210102: 8, 210100: 6, 1210100: 7 |
| `103020100` | Victoria Road | L Forest II | 460 | 140 | grassySoil | 1210101: 10, 1210102: 8 |
| `103020200` | Victoria Road | L Forest III | 635 | 196 | grassySoil | 1210102: 8, 1210101: 10 |
| `103030000` | Victoria Road | Kerning City Middle Forest I | 547 | 108 | grassySoil | 1210101: 10, 1120100: 12, 1110100: 15 |
| `103030100` | Victoria Road | Kerning City Middle Forest II | 356 | 90 | grassySoil | 1110100: 15, 1210103: 15 |
| `103030200` | Victoria Road | Kerning City Middle Forest III | 383 | 87 | grassySoil | 2220100: 20, 2110200: 22, 9400621: 22, 9400622: 20 |
| `104000100` | Victoria Road | Right Around Lith Harbor | 541 | 87 | grassySoil, whiteMarble | 100100: 1, 100101: 2 |
| `104000200` | Victoria Road | Thicket Around the Beach I | 472 | 99 | grassySoil | 100100: 1, 100101: 2, 130101: 4 |
| `104000300` | Victoria Road | Thicket Around the Beach II | 461 | 106 | grassySoil | 100101: 2, 130101: 4 |
| `104000400` | Victoria Road | Thicket Around the Beach III | 228 | 54 | grassySoil | 100101: 2, 130101: 4 |
| `104010000` | Victoria Road | 3-Way Road-Split | 1625 | 468 | grassySoil | 130101: 4, 1210100: 7, 1210102: 8 |
| `104010002` | Hidden Street | Beach Hunting Ground | 663 | 117 | grassySoil, woodMarble | 1210101: 10, 1210100: 7 |
| `104020000` | Victoria Road | Forest West of Henesys | 645 | 194 | grassySoil | 210100: 6, 1210100: 7, 1210102: 8 |
| `104030000` | Victoria Road | A Hill West of Henesys  | 753 | 260 | grassySoil | 130101: 4, 210100: 6, 1210100: 7 |
| `104040000` | Victoria Road | Henesys Hunting Ground I | 288 | 135 | grassySoil | 120100: 2, 100101: 2, 130101: 4, 1210100: 7 |
| `104040001` | Victoria Road | Henesys Hunting Ground II | 252 | 111 | grassySoil | 1210100: 7, 1210102: 8, 1210101: 10, 1110100: 15, 9400617: 7, 9400614: 8, 9400615: 10, 9400616: 15 |
| `104040002` | Victoria Road | Henesys Hunting Ground III | 273 | 132 | grassySoil | 1210102: 8, 1210101: 10, 1110100: 15, 9400616: 15, 9400615: 10, 9400614: 8 |
| `107000001` | Hidden Street | Swamp of the Jr.Necki | 216 | 54 | swamp | 2130103: 21, 210100: 6 |

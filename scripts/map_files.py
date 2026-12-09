#!/usr/bin/env python3
"""Write one map file per game map, on the 16 px grid of the site.

The game maps in `legacy-game/server/src/maps.ts` are written in full size
pixels: ground tiles are 90x60 and the field is 720 tall. The site publishes
tiles at 16x16 and objects at 25%, so a map file must place its tiles on the
16 px grid and its objects at their published size.

This script holds the same layouts as `maps.ts` in game pixels, places the
tiles from the terrain chains and puts objects on the surface, then writes:

    art/maps/<id>.json      one map, in the format `art/paint.html` loads
    art/maps/index.json     the list of maps with their size and spawn point

The placement is a rule, not a hand edit, so the maps stay alike:

* Every cell of a terrain chain gets a grass cap and a body. A ground chain
  fills to the bottom of the field; a ledge is a cap and one body row, or a
  bare cap where the ground already fills the cell below.
* A cell where the surface moves up or down a row gets a slope tile, left up
  (`slLU`) or right up (`slRU`), so a ramp still runs from corner to corner.
* An object stands on the surface: its base sits on the cap's top edge (not
  under it) and its centre sits on the point the map gives.
* A sign at every portal, a shop or house where the map lists one, a tree and
  a bush between the trees, a fence run and one prop on each long ledge.
  Nothing overlaps: an object that would touch another is skipped.
* One scale per axis, the site's own: x * 16/90, y * 16/60. Object images keep
  their 25% size, so a map and its objects match.

    python3 scripts/map_files.py
    python3 scripts/map_files.py --report   # print what each map holds
"""

import argparse
import json
import os
import sys
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "art")
OUT = os.path.join(ART, "maps")

CELL = 16                 # the site's cell size in pixels
TILE_W, TILE_H = 90, 60   # a full size ground tile
OBJ_SCALE = 0.25          # the site's object size

# Sprites that stand alone, checked in `art/`:
#   critias tree       a full green tree          JPSengoku tree/1   a full autumn tree
#   honnouji treeDay   a small leafy sapling      JPSengoku tree/0   a small tree
#   houseEL house00    a round bush               heneFarmFD fence/1 a hedge run
#   heneFarmFD fence/2 a white fence              dryRock artif./10  a wooden sign
#   Tdungeon signboard a neon shop sign           guide maple/board  a market stall
#   fairyAcademy hut   a mushroom hut             GiantBoss cliff    a boulder
TREE_GREEN = "obj/critias.img/town_object/tree/1/0.png"
TREE_AUTUMN = "obj/JPSengoku.img/field/tree/1/0.png"
TREE_SMALL = "obj/JPSengoku.img/field/tree/0/0.png"
SAPLING = "obj/JPSengoku.img/honnouji/treeDay/0/0.png"
BUSH = "obj/houseEL.img/house00/tree/1/0.png"
HEDGE = "obj/acc1.img/heneFarmFD/fence/1/0.png"
FENCE = "obj/acc1.img/heneFarmFD/fence/2/0.png"
GATE = "obj/NightMarketTW.img/NightMarketField/SignBoard/1/0.png"  # a small sign, a portal marker
CITY_SIGN = "obj/acc2.img/metroCity/signpost/2/0.png"
STALL = "obj/guide.img/maple/board/0/0.png"
HOUSE = "obj/houseGS.img/house22/basic/0/0.png"     # a mushroom house
HUT = "obj/fairyAcademy.img/school/bigtree/3/0.png"
ROCK = "obj/GiantBoss.img/cliff/rock/8/0.png"
STONE = "obj/JPsengoku2014.img/west_out/rock/1/0.png"

# Terrain chains, portals and NPCs, copied from legacy-game/server/src/maps.ts.
# `points` is a polyline in game pixels; `kind` "ground" fills to the bottom.
MAPS = [
    {
        "id": "amherst", "name": "Amherst", "theme": "town",
        "tiles": "grassySoil.img", "width": 2000, "height": 720, "spawn": [320, 620],
        "chains": [
            {"kind": "ground", "points": [[0, 620], [2000, 620]]},
            {"kind": "ledge", "points": [[250, 520], [440, 520]]},
            {"kind": "ledge", "points": [[520, 430], [670, 430]]},
            {"kind": "ledge", "points": [[820, 520], [900, 506], [1000, 510], [1030, 520]]},
            {"kind": "ledge", "points": [[1100, 430], [1270, 430]]},
            {"kind": "ledge", "points": [[1380, 520], [1580, 520]]},
            {"kind": "ledge", "points": [[1660, 440], [1750, 424], [1830, 440]]},
        ],
        "portals": [{"id": "a1", "x": 1900, "y": 620, "label": "Snail Garden", "to": "snailGarden"}],
        "npcs": [{"id": "sera", "x": 760, "y": 620}],
        "houses": [430, 1230, 1700],
        "fences": [[1280, 1620]],
        "props": {
            "tree": [TREE_GREEN, TREE_AUTUMN],
            "house": [HOUSE, STALL],
            "sign": [GATE],
            "fence": [FENCE],
            "bush": [BUSH],
            "rock": [ROCK],
            "ledge": [HEDGE, BUSH],
        },
    },
    {
        "id": "snailGarden", "name": "Snail Garden", "theme": "meadow",
        "tiles": "grassySoil.img", "width": 2400, "height": 720, "spawn": [160, 620],
        "chains": [
            {"kind": "ground", "points": [[0, 620], [2400, 620]]},
            {"kind": "ledge", "points": [[300, 520], [480, 520], [520, 556], [560, 590], [600, 620]]},
            {"kind": "ledge", "points": [[560, 440], [720, 440]]},
            {"kind": "ledge", "points": [[860, 520], [1060, 520]]},
            {"kind": "ledge", "points": [[1180, 440], [1360, 440]]},
            {"kind": "ledge", "points": [[1460, 520], [1660, 520]]},
            {"kind": "ledge", "points": [[1760, 440], [1950, 440]]},
            {"kind": "ledge", "points": [[2040, 520], [2240, 520]]},
            {"kind": "ledge", "points": [[700, 330], [850, 330]]},
            {"kind": "ledge", "points": [[1620, 330], [1780, 330]]},
        ],
        "portals": [
            {"id": "sg1", "x": 60, "y": 620, "label": "Amherst", "to": "amherst"},
            {"id": "sg2", "x": 2320, "y": 620, "label": "Henesys Hunting Ground I", "to": "henesys"},
        ],
        "npcs": [],
        "houses": [],
        "fences": [],
        "props": {
            "tree": [TREE_AUTUMN, TREE_SMALL],
            "house": [],
            "sign": [GATE],
            "fence": [FENCE],
            "bush": [BUSH, SAPLING],
            "rock": [ROCK],
            "ledge": [HEDGE, BUSH],
        },
    },
    {
        "id": "henesys", "name": "Henesys Hunting Ground I", "theme": "meadow",
        "tiles": "DeepgrassySoil.img", "width": 2800, "height": 720, "spawn": [180, 620],
        "chains": [
            {"kind": "ground", "points": [[0, 620], [2800, 620]]},
            {"kind": "ledge", "points": [[260, 520], [450, 520], [520, 540], [560, 580], [600, 620]]},
            {"kind": "ledge", "points": [[540, 440], [710, 440]]},
            {"kind": "ledge", "points": [[840, 530], [1060, 530]]},
            {"kind": "ledge", "points": [[1180, 450], [1380, 450]]},
            {"kind": "ledge", "points": [[1470, 540], [1670, 540]]},
            {"kind": "ledge", "points": [[1760, 440], [1960, 440]]},
            {"kind": "ledge", "points": [[2060, 520], [2280, 520]]},
            {"kind": "ledge", "points": [[2360, 430], [2560, 430]]},
            {"kind": "ledge", "points": [[640, 330], [780, 330]]},
            {"kind": "ledge", "points": [[1600, 320], [1760, 320]]},
            {"kind": "ledge", "points": [[2260, 330], [2410, 330]]},
        ],
        "portals": [
            {"id": "h1", "x": 60, "y": 620, "label": "Snail Garden", "to": "snailGarden"},
            {"id": "h2", "x": 2720, "y": 620, "label": "Ellinia Forest", "to": "ellinia"},
        ],
        "npcs": [],
        "houses": [420, 1080, 1480, 2380],
        "fences": [[900, 1240], [1980, 2260]],
        "props": {
            "tree": [TREE_GREEN, TREE_SMALL],
            "house": [HOUSE, HUT],
            "sign": [GATE],
            "fence": [FENCE],
            "bush": [BUSH, SAPLING],
            "rock": [ROCK],
            "ledge": [HEDGE, BUSH],
        },
    },
    {
        "id": "ellinia", "name": "Ellinia Forest", "theme": "forest",
        "tiles": "ancientForest.img", "width": 2600, "height": 720, "spawn": [170, 620],
        "chains": [
            {"kind": "ground", "points": [[0, 620], [2600, 620]]},
            {"kind": "ledge", "points": [[240, 530], [420, 530]]},
            {"kind": "ledge", "points": [[520, 450], [690, 450], [740, 490], [800, 515], [860, 520], [1080, 520]]},
            {"kind": "ledge", "points": [[1180, 420], [1380, 420]]},
            {"kind": "ledge", "points": [[1480, 520], [1660, 520]]},
            {"kind": "ledge", "points": [[1780, 430], [2000, 430]]},
            {"kind": "ledge", "points": [[2080, 520], [2280, 520]]},
            {"kind": "ledge", "points": [[2350, 430], [2530, 430]]},
            {"kind": "ledge", "points": [[700, 330], [850, 330]]},
            {"kind": "ledge", "points": [[1400, 300], [1560, 300]]},
            {"kind": "ledge", "points": [[1980, 330], [2130, 330]]},
        ],
        "portals": [
            {"id": "e1", "x": 60, "y": 620, "label": "Henesys Hunting Ground I", "to": "henesys"},
            {"id": "e2", "x": 2520, "y": 620, "label": "Kerning City Construction Site", "to": "kerning"},
        ],
        "npcs": [],
        "houses": [],
        "fences": [],
        "props": {
            "tree": [TREE_GREEN, TREE_AUTUMN],
            "house": [],
            "sign": [GATE],
            "fence": [FENCE],
            "bush": [SAPLING, BUSH],
            "rock": [ROCK, STONE],
            "ledge": [STONE, BUSH],
        },
    },
    {
        "id": "kerning", "name": "Kerning City Construction Site", "theme": "city",
        "tiles": "brownBrick.img", "width": 2600, "height": 720, "spawn": [170, 620],
        "chains": [
            {"kind": "ground", "points": [[0, 620], [2600, 620]]},
            {"kind": "ledge", "points": [[280, 520], [480, 520]]},
            {"kind": "ledge", "points": [[600, 430], [780, 430]]},
            {"kind": "ledge", "points": [[920, 520], [1120, 520]]},
            {"kind": "ledge", "points": [[1240, 420], [1440, 420]]},
            {"kind": "ledge", "points": [[1560, 520], [1760, 520]]},
            {"kind": "ledge", "points": [[1880, 430], [2080, 430]]},
            {"kind": "ledge", "points": [[2180, 520], [2400, 520]]},
            {"kind": "ledge", "points": [[760, 300], [900, 300]]},
            {"kind": "ledge", "points": [[1720, 300], [1870, 300]]},
        ],
        "portals": [
            {"id": "k1", "x": 60, "y": 620, "label": "Ellinia Forest", "to": "ellinia"},
            {"id": "k2", "x": 2520, "y": 620, "label": "The Land of Wild Boar", "to": "perion"},
        ],
        "npcs": [],
        "houses": [760, 1840],
        "fences": [],
        "props": {
            "tree": [],
            "house": [STALL],
            "sign": [CITY_SIGN],
            "fence": [],
            "bush": [STONE],
            "rock": [ROCK],
            "ledge": [ROCK, STONE],
        },
    },
    {
        "id": "perion", "name": "The Land of Wild Boar", "theme": "rocky",
        "tiles": "dayDesert.img", "width": 2800, "height": 720, "spawn": [170, 620],
        "chains": [
            {"kind": "ground", "points": [[0, 620], [2800, 620]]},
            {"kind": "ledge", "points": [[300, 520], [490, 520]]},
            {"kind": "ledge", "points": [[620, 430], [800, 430]]},
            {"kind": "ledge", "points": [[940, 520], [1150, 520]]},
            {"kind": "ledge", "points": [[1280, 430], [1480, 430]]},
            {"kind": "ledge", "points": [[1620, 520], [1820, 520]]},
            {"kind": "ledge", "points": [[1960, 430], [2170, 430]]},
            {"kind": "ledge", "points": [[2300, 520], [2500, 520], [2560, 556], [2620, 590], [2680, 620]]},
            {"kind": "ledge", "points": [[820, 300], [970, 300]]},
            {"kind": "ledge", "points": [[1800, 300], [1960, 300]]},
        ],
        "portals": [
            {"id": "p1", "x": 60, "y": 620, "label": "Kerning City Construction Site", "to": "kerning"},
        ],
        "npcs": [],
        "houses": [],
        "fences": [],
        "props": {
            "tree": [SAPLING],
            "house": [],
            "sign": [GATE],
            "fence": [],
            "bush": [STONE],
            "rock": [ROCK],
            "ledge": [ROCK, STONE],
        },
    },
]


def site_x(x):
    """A game x in site pixels, on the 16 px tile grid."""
    return int(round(x * CELL / float(TILE_W)))


def site_y(y):
    """A game y in site pixels, on the 16 px tile grid."""
    return int(round(y * CELL / float(TILE_H)))


def y_at(points, x):
    """Surface height of a polyline at x, in game pixels."""
    for i in range(len(points) - 1):
        x1, y1 = points[i]
        x2, y2 = points[i + 1]
        if x1 <= x <= x2 or x2 <= x <= x1:
            if x2 == x1:
                return min(y1, y2)
            t = (x - x1) / float(x2 - x1)
            return y1 + (y2 - y1) * t
    return points[-1][1]


def span(points):
    """The first and last x of a chain."""
    return min(p[0] for p in points), max(p[0] for p in points)


def chain_cells(points):
    """(cell, row, ramp or None) for every cell a chain crosses.

    A cell takes a cap when its surface stays in one row, and a ramp when the
    surface enters the next row inside the cell. The ramp is chosen by the way
    the surface runs: up to the right (`slLU`) or down to the right (`slRU`).
    """
    x1, x2 = span(points)
    first = int(round(x1 / float(TILE_W)))
    last = int(round(x2 / float(TILE_W))) - 1
    for cell in range(first, last + 1):
        left = y_at(points, cell * TILE_W)
        right = y_at(points, (cell + 1) * TILE_W)
        row_l = int(round(left / float(TILE_H)))
        row_r = int(round(right / float(TILE_H)))
        if row_l == row_r:
            yield cell, row_l, None
        else:
            yield cell, min(row_l, row_r), "slLU" if row_r < row_l else "slRU"


def read_sizes(index):
    """file -> (width, height) of the full size art."""
    return {e["file"]: (e["width"], e["height"]) for e in index["images"]}


class Builder:
    def __init__(self, spec, sizes):
        self.spec = spec
        self.sizes = sizes
        self.cols = int(round(spec["width"] / float(TILE_W)))
        self.rows = int(round(spec["height"] / float(TILE_H)))
        self.tiles = {}
        self.objects = []
        self.rects = []
        self.used = Counter()

    # ---- tiles ----

    def put(self, cell, row, unit):
        if not (0 <= cell < self.cols and 0 <= row < self.rows):
            return
        self.tiles[(cell, row)] = {
            "x": cell, "y": row,
            "file": "tile/%s/%s/0.png" % (self.spec["tiles"], unit),
            "set": self.spec["tiles"], "unit": unit,
        }

    def fill(self, cell, top, bottom):
        for row in range(top, bottom + 1):
            self.put(cell, row, "bsc")

    def build_tiles(self):
        # Ground first, so a ledge never paints over a ground cell.
        for chain in self.spec["chains"]:
            ground = chain["kind"] == "ground"
            for cell, row, ramp in chain_cells(chain["points"]):
                self.put(cell, row, ramp or "enH0")
                if ground:
                    self.fill(cell, row + 1, self.rows - 1)
                elif (cell, row + 1) not in self.tiles:
                    # A ledge gets one body row under its cap, unless the
                    # ground already fills that cell.
                    self.put(cell, row + 1, "bsc")

    # ---- objects ----

    def in_map(self, x, y, w, h):
        return 0 <= x and 0 <= y and x + w <= self.cols * CELL and y + h <= self.rows * CELL

    def free(self, x, y, w, h, gap=2):
        for x1, y1, x2, y2 in self.rects:
            if x < x2 + gap and x + w + gap > x1 and y < y2 + gap and y + h + gap > y1:
                return False
        return True

    def place(self, file, base_x, base_y, centred=True, gap=2):
        """Put the base of an object on a surface point, in site pixels."""
        if file not in self.sizes:
            raise SystemExit("no such object in index.json: " + file)
        width, height = self.sizes[file]
        w = max(1, int(round(width * OBJ_SCALE)))
        h = max(1, int(round(height * OBJ_SCALE)))
        x = int(round(base_x - w / 2.0)) if centred else int(round(base_x))
        y = int(round(base_y - h))
        # An object at the edge of the map slides in, so a portal at x 1900
        # still gets its sign; only an object wider than the map is dropped.
        x = max(0, min(x, self.cols * CELL - w))
        y = max(0, min(y, self.rows * CELL - h))
        if not self.free(x, y, w, h, gap):
            return False
        self.objects.append({"file": file, "x": x, "y": y, "w": w, "h": h})
        self.rects.append((x, y, x + w, y + h))
        return True

    def surface(self, x, y):
        """The cap top edge under a map point, in site pixels."""
        return site_x(x), int(round(y / float(TILE_H))) * CELL

    def build_objects(self):
        props = self.spec["props"]
        line = [c for c in self.spec["chains"] if c["kind"] == "ground"][0]["points"]
        keep_out = ([p["x"] for p in self.spec["portals"]]
                    + [n["x"] for n in self.spec["npcs"]] + self.spec["houses"])

        def clear(x, near=100):
            # A house needs more room than a portal.
            return all(abs(x - other) > (near if other not in self.spec["houses"] else 170)
                       for other in keep_out)

        # Signs stand at the portals.
        for portal in self.spec["portals"]:
            for file in props["sign"]:
                if self.place(file, *self.surface(portal["x"], portal["y"])):
                    break

        # A shop or a house where the map lists one.
        for i, x in enumerate(self.spec["houses"]):
            if props["house"]:
                self.place(props["house"][i % len(props["house"])],
                           *self.surface(x, y_at(line, x)))

        # Trees and bushes along the ground. The walk steps every 150 game
        # pixels and the overlap check sets the real spacing, so the chain of
        # props follows the ground instead of a fixed grid.
        for start, step, files, near in ((120, 150, props["tree"], 90),
                                        (200, 110, props["bush"], 50)):
            i = 0
            x = start
            while x < self.spec["width"] - 60:
                if files and clear(x, near):
                    file = files[i % len(files)]
                    if self.place(file, *self.surface(x, y_at(line, x))):
                        i += 1
                x += step

        # A fence run, one piece beside the next.
        for x1, x2 in self.spec["fences"]:
            if not props["fence"]:
                break
            file = props["fence"][0]
            w = max(CELL, int(round(self.sizes[file][0] * OBJ_SCALE)))
            x = x1
            while site_x(x) + w <= site_x(x2):
                self.place(file, *self.surface(x, y_at(line, x)), centred=False)
                x += int(round(w * TILE_W / float(CELL)))

        # One prop in the middle of each ledge of three cells or more.
        for chain in self.spec["chains"]:
            if chain["kind"] == "ground" or not props["ledge"]:
                continue
            a, b = span(chain["points"])
            if b - a < 3 * TILE_W:
                continue
            mid = (a + b) // 2
            file = props["ledge"][len(self.objects) % len(props["ledge"])]
            self.place(file, *self.surface(mid, y_at(chain["points"], mid)))

        # A boulder now and then on rocky ground.
        if self.spec["theme"] in ("rocky", "city") and props["rock"]:
            x = 900
            while x < self.spec["width"] - 200:
                self.place(props["rock"][0], *self.surface(x, y_at(line, x)), gap=6)
                x += 760

    # ---- output ----

    def write(self):
        self.build_tiles()
        self.build_objects()
        self.used = Counter(t["unit"] for t in self.tiles.values())
        gx, gy = self.surface(*self.spec["spawn"])
        data = {
            "version": 1,
            "cell": CELL,
            "map": {
                "id": self.spec["id"],
                "name": self.spec["name"],
                "theme": self.spec["theme"],
                "source": "legacy-game/server/src/maps.ts",
                "scale": {"tile": CELL, "object": OBJ_SCALE},
                "width": self.cols,
                "height": self.rows,
                "spawn": {"x": gx, "y": gy},
                "portals": [dict(p) for p in self.spec["portals"]],
                "npcs": [dict(n) for n in self.spec["npcs"]],
            },
            "tiles": sorted(self.tiles.values(), key=lambda t: (t["y"], t["x"])),
            "objects": self.objects,
        }
        path = os.path.join(OUT, self.spec["id"] + ".json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(data, handle, separators=(",", ":"))
            handle.write("\n")
        return {
            "id": self.spec["id"], "name": self.spec["name"], "theme": self.spec["theme"],
            "file": self.spec["id"] + ".json",
            "width": self.cols, "height": self.rows,
            "tiles": len(self.tiles), "objects": len(self.objects),
            "spawn": {"x": gx, "y": gy},
            "portals": [{"label": p["label"], "to": p["to"]} for p in self.spec["portals"]],
            "units": dict(sorted(self.used.items())),
        }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", default=os.path.join(ART, "index.json"))
    parser.add_argument("--out", default=OUT)
    parser.add_argument("--report", action="store_true")
    args = parser.parse_args()

    with open(args.index, encoding="utf-8") as handle:
        sizes = read_sizes(json.load(handle))

    os.makedirs(args.out, exist_ok=True)
    rows = []
    for spec in MAPS:
        rows.append(Builder(spec, sizes).write())

    index = {
        "cell": CELL,
        "obj_scale": OBJ_SCALE,
        "source": "legacy-game/server/src/maps.ts",
        "maps": rows,
    }
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as handle:
        json.dump(index, handle, indent=1)
        handle.write("\n")

    print("%d maps at %d px cells, objects at %g" % (len(rows), CELL, OBJ_SCALE))
    for row in rows:
        print("  %-12s %3dx%-3d cells  %4d tiles  %3d objects  %s"
              % (row["id"], row["width"], row["height"],
                 row["tiles"], row["objects"], ", ".join(row["units"])))
    if args.report:
        for row in rows:
            print("\n%s: %s" % (row["id"], row["name"]))
            print("  %s" % ", ".join("%s %d" % kv for kv in row["units"].items()))
    total = sum(row["tiles"] + row["objects"] for row in rows)
    print("total: %d tiles and objects in %d files" % (total, len(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main())

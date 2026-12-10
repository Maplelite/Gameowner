#!/usr/bin/env python3
"""Write a map file for every map in Map.nx, on the 16 px grid of the site.

`Map.nx` is the WZ map dump. A map image holds its layers; every layer names a
tile set, lists tiles at full size pixels (90x60 cells) and lists objects with
their set, groups, position and z. The site publishes tiles at 16x16 and
objects at 25%, so this script converts every position to the site scale and
writes one file per map:

    art/maps/v154/<id>.json     in the format `art/paint.html` loads
    art/maps/v154/index.json    id, name, street, size and counts

The map point of an object is its origin, not its top-left corner, so the
origin comes from the object's own image in `Map.nx`. A site point uses the
site's grid on both axes:

    tile x,y   ->  x * 16/90,  y * 16/60   (the cell it stands on)
    object x,y ->  x * 16/90,  y * 16/60   (its origin on the map)
    origin ox,oy -> ox * 0.25, oy * 0.25   (the art is 25% of full size)

So an object sits on the cell its origin names, and its own picture keeps the
25% size the site draws. Map area comes from the map's `info` bounds, and the
spawn portal (`pn` "sp") becomes the map's spawn point.

    python3 scripts/map_nx_files.py --map-nx /tmp/v154/Map.nx --string-nx /tmp/v154/String.nx
    python3 scripts/map_nx_files.py ... --limit 20 --report
"""

import argparse
import json
import os
import re
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nxread import Nx  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "art")
OUT = os.path.join(ART, "maps", "v154")

CELL = 16
TILE_W, TILE_H = 90, 60
OBJ_SCALE = 0.25


def site_x(x):
    return int(round(x * CELL / float(TILE_W)))


def site_y(y):
    return int(round(y * CELL / float(TILE_H)))


def read_sizes(path):
    with open(path, encoding="utf-8") as handle:
        index = json.load(handle)
    return {e["file"]: (e["width"], e["height"]) for e in index["images"]}


def read_names(string_nx):
    """id -> (streetName, mapName) from String.nx Map.img."""
    names = {}
    root = string_nx.resolve("Map.img")
    if root is None:
        return names
    for area, _ in string_nx.children(root):
        for entry, map_id in string_nx.children(area):
            if not map_id.isdigit():
                continue
            fields = {}
            for child, child_name in string_nx.children(entry):
                if child_name in ("streetName", "mapName"):
                    fields[child_name] = string_nx.value(child)
            names[map_id] = (fields.get("streetName"), fields.get("mapName"))
    return names


def map_nodes(map_nx):
    """id -> node, for Map/Map0 ... Map/Map9."""
    found = {}
    top = map_nx.resolve("Map")
    if top is None:
        return found
    for folder, folder_name in map_nx.children(top):
        if not re.fullmatch(r"Map\d", folder_name):
            continue
        for node, name in map_nx.children(folder):
            if name.endswith(".img"):
                found[name[:-4]] = node
    return found


def fields(nx, node):
    """name -> child node index, for the fields of one node."""
    return {name: child for child, name in nx.children(node)}


class Objects:
    """Object picture sizes and origins, read once from Map.nx and the art."""

    def __init__(self, map_nx, sizes):
        self.nx = map_nx
        self.sizes = sizes
        self.cache = {}
        self.missing = Counter()

    def add(self, oS, l0, l1, l2, frame):
        key = (oS, l0, l1, l2, frame)
        if key in self.cache:
            return self.cache[key]
        set_name = oS if oS.endswith(".img") else oS + ".img"
        file = "obj/%s/%s/%s/%s/%s.png" % (set_name, l0, l1, l2, frame)
        size = self.sizes.get(file)
        if size is None:
            self.missing[file] += 1
            self.cache[key] = None
            return None
        node = self.nx.resolve("Obj/%s/%s/%s/%s/%s/origin" % (set_name, l0, l1, l2, frame))
        origin = self.nx.value(node) if node is not None else None
        if not isinstance(origin, tuple):
            origin = (0, 0)
        entry = (file, size[0], size[1], origin[0], origin[1])
        self.cache[key] = entry
        return entry


def build_map(map_nx, node, map_id, name, street, sizes, objects):
    top = fields(map_nx, node)
    info = top.get("info")
    x0 = y0 = 0
    width = height = 0
    if info is not None:
        values = {}
        for child, child_name in map_nx.children(info):
            if child_name.lower() in ("vrleft", "vrtop", "vrright", "vrbottom"):
                values[child_name.lower()] = map_nx.value(child)
        if "vrleft" in values and "vrright" in values:
            x0, y0 = values["vrleft"], values["vrtop"]
            width = values["vrright"] - values["vrleft"]
            height = values["vrbottom"] - values["vrtop"]

    tiles = {}
    placements = []
    raw_tiles = []
    raw_objects = []
    raw_backs = []
    missing_backs = 0
    for layer_name in [str(i) for i in range(8)]:
        layer = top.get(layer_name)
        if layer is None:
            continue
        tile_set = None
        tile_list = None
        obj_list = None
        for child, child_name in map_nx.children(layer):
            if child_name == "info":
                tile_set = None
                for f, f_name in map_nx.children(child):
                    if f_name == "tS":
                        tile_set = map_nx.value(f)
            elif child_name == "tile":
                tile_list = child
            elif child_name == "obj":
                obj_list = child

        if tile_list is not None and tile_set:
            if not tile_set.endswith(".img"):
                tile_set += ".img"
            for tile, _ in map_nx.children(tile_list):
                entry = {}
                for child, child_name in map_nx.children(tile):
                    if child_name in ("x", "y", "u", "zM", "z"):
                        entry[child_name] = map_nx.value(child)
                unit = entry.get("u")
                if not unit or "x" not in entry or "y" not in entry:
                    continue
                raw_tiles.append((int(layer_name), tile_set, unit, entry))

        if obj_list is not None:
            for obj, _ in map_nx.children(obj_list):
                entry = {}
                for child, child_name in map_nx.children(obj):
                    if child_name in ("oS", "l0", "l1", "l2", "x", "y", "z", "f", "flip"):
                        entry[child_name] = map_nx.value(child)
                if not all(entry.get(k) is not None for k in ("oS", "l0", "l1", "l2", "x", "y")):
                    continue
                entry["layer"] = int(layer_name)
                raw_objects.append(entry)

    # Backgrounds: a set, an image number, a frame and where it sits. The
    # picture is a full size backdrop, so it gets the tile factors: the same
    # width and height per game pixel as the ground would have.
    back_list = top.get("back")
    if back_list is not None:
        for order, (back, _) in enumerate(map_nx.children(back_list)):
            values = {}
            for child, child_name in map_nx.children(back):
                if child_name in ("bS", "no", "f", "x", "y", "front", "type",
                                  "rx", "ry", "cx", "cy", "ani", "a"):
                    values[child_name] = map_nx.value(child)
            if not values.get("bS") or "x" not in values or "y" not in values:
                continue
            set_name = values["bS"] if values["bS"].endswith(".img") else values["bS"] + ".img"
            image = str(values.get("no", 0))
            frame = str(values.get("f", 0))
            file = None
            for group in ("back", "ani", ""):
                candidate = "back/%s/%s%s/%s.png" % (
                    set_name, group + "/" if group else "", image, frame)
                if candidate in sizes:
                    file = candidate
                    break
            if file is None:
                missing_backs += 1
                continue
            raw_backs.append((order, values, file))

    # Tiles often sit half a cell off (x % 90 = 45, y % 60 = 30). Snap the
    # whole map to its most common offset, so tiles and objects keep the same
    # relation to each other after the grid moves.
    dx = Counter(e["x"] % TILE_W for _, _, _, e in raw_tiles).most_common(1)[0][0] if raw_tiles else 0
    dy = Counter(e["y"] % TILE_H for _, _, _, e in raw_tiles).most_common(1)[0][0] if raw_tiles else 0

    # Newer maps have no `info` bounds. Take the area around everything the map
    # places, with room for the top of a tall object.
    if not width or not height:
        xs = [e["x"] for _, _, _, e in raw_tiles] + [e["x"] for e in raw_objects]
        ys = [e["y"] for _, _, _, e in raw_tiles] + [e["y"] for e in raw_objects]
        if xs:
            x0 = min(xs) - TILE_W
            y0 = min(ys) - 2 * TILE_H
            width = max(xs) - min(xs) + 3 * TILE_W
            height = max(ys) - min(ys) + 4 * TILE_H
        else:
            x0 = y0 = 0
            width, height = 6 * TILE_W, 6 * TILE_H

    for layer_index, tile_set, unit, entry in raw_tiles:
        cell = int(round((entry["x"] - dx - x0) / float(TILE_W)))
        row = int(round((entry["y"] - dy - y0) / float(TILE_H)))
        key = (cell, row)
        # A later layer draws over an earlier one, and inside a layer a higher
        # zM draws last. One cell holds one tile here, so keep the top one.
        order = (layer_index, entry.get("zM", 0) or 0)
        old = tiles.get(key)
        if old is not None and old[0] >= order:
            continue
        tiles[key] = (order, {
            "x": cell, "y": row,
            "file": "tile/%s/%s/0.png" % (tile_set, unit),
            "set": tile_set, "unit": unit,
        })

    for entry in raw_objects:
        frame = str(entry.get("f", 0))
        pic = objects.add(entry["oS"], entry["l0"], entry["l1"], entry["l2"], frame)
        if pic is None:
            continue
        file, fw, fh, ox, oy = pic
        w = max(1, int(round(fw * OBJ_SCALE)))
        h = max(1, int(round(fh * OBJ_SCALE)))
        sx = site_x(entry["x"] - dx - x0) - int(round(ox * OBJ_SCALE))
        sy = site_y(entry["y"] - dy - y0) - int(round(oy * OBJ_SCALE))
        placements.append(((entry["layer"], entry.get("z", 0) or 0), {
            "file": file, "x": sx, "y": sy, "w": w, "h": h,
        }))

    cells = int(round(width / float(TILE_W)))
    rows = int(round(height / float(TILE_H)))

    # The spawn portal is the one named "sp".
    spawn = None
    portals = []
    portal_list = top.get("portal")
    if portal_list is not None:
        for portal, _ in map_nx.children(portal_list):
            entry = {}
            for child, child_name in map_nx.children(portal):
                if child_name in ("pn", "pt", "x", "y", "tn", "script"):
                    entry[child_name] = map_nx.value(child)
            if "x" not in entry or "y" not in entry:
                continue
            point = {"x": site_x(entry["x"] - x0), "y": site_y(entry["y"] - y0)}
            if entry.get("pn") == "sp" and spawn is None:
                spawn = point
            if entry.get("pn") not in (None, "sp"):
                portals.append({"name": entry.get("pn"), "to": entry.get("tn"), **point})

    tiles_out = [entry for _, entry in sorted(tiles.values(), key=lambda kv: kv[0])]
    objects_out = [entry for _, entry in sorted(placements, key=lambda kv: kv[0])]

    backs_out = []
    for order, values, file in raw_backs:
        full_width, full_height = sizes[file]
        width_px = max(1, int(round(full_width * CELL / float(TILE_W))))
        height_px = max(1, int(round(full_height * CELL / float(TILE_H))))
        backs_out.append(((values.get("front", 0) or 0, order), {
            "file": file,
            "x": site_x(values["x"] - x0),
            "y": site_y(values["y"] - y0),
            "w": width_px, "h": height_px,
            "front": values.get("front", 0) or 0,
            "type": values.get("type", 0) or 0,
            "rx": values.get("rx", 0) or 0, "ry": values.get("ry", 0) or 0,
            "cx": values.get("cx", 0) or 0, "cy": values.get("cy", 0) or 0,
        }))
    backs_out = [entry for _, entry in sorted(backs_out, key=lambda kv: kv[0])]
    if not spawn:
        spawn = {"x": 0, "y": site_y(-y0)}

    # The `info` bounds can be smaller than what a map really draws. Grow the
    # map to hold every tile and object, and move the origin to 0, so no
    # content sits at a negative cell.
    if tiles_out or objects_out or backs_out:
        left = min([t["x"] for t in tiles_out] + [o["x"] // CELL for o in objects_out] + [0])
        top = min([t["y"] for t in tiles_out] + [o["y"] // CELL for o in objects_out] + [0])
        right = max([t["x"] + 1 for t in tiles_out] + [o["x"] // CELL + 1 for o in objects_out] + [cells])
        bottom = max([t["y"] + 1 for t in tiles_out] + [o["y"] // CELL + 1 for o in objects_out] + [rows])
        cells, rows = right - left, bottom - top
        for t in tiles_out:
            t["x"] -= left
            t["y"] -= top
        for o in objects_out:
            o["x"] -= left * CELL
            o["y"] -= top * CELL
        spawn = {"x": spawn["x"] - left * CELL, "y": spawn["y"] - top * CELL}
        for portal in portals:
            portal["x"] -= left * CELL
            portal["y"] -= top * CELL
        for back in backs_out:
            back["x"] -= left * CELL
            back["y"] -= top * CELL

    data = {
        "version": 1,
        "cell": CELL,
        "map": {
            "id": map_id,
            "name": name or map_id,
            "street": street or "",
            "source": "Map.nx v154",
            "scale": {"tile": CELL, "object": OBJ_SCALE},
            "width": cells, "height": rows,
            "spawn": spawn,
            "portals": portals,
        },
        "tiles": tiles_out,
        "objects": objects_out,
        "backgrounds": backs_out,
    }
    return data


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--map-nx", default="/tmp/v154/Map.nx")
    parser.add_argument("--string-nx", default="/tmp/v154/String.nx")
    parser.add_argument("--index", default=os.path.join(ART, "index.json"))
    parser.add_argument("--out", default=OUT)
    parser.add_argument("--only", default="", help="comma separated map ids")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--report", action="store_true")
    args = parser.parse_args()

    sizes = read_sizes(args.index)
    map_nx = Nx(args.map_nx)
    string_nx = Nx(args.string_nx) if os.path.exists(args.string_nx) else None
    names = read_names(string_nx) if string_nx else {}
    maps = map_nodes(map_nx)
    objects = Objects(map_nx, sizes)

    wanted = {m.strip() for m in args.only.split(",") if m.strip()}
    ids = sorted(maps)
    if wanted:
        ids = [i for i in ids if i in wanted]
    if args.limit:
        ids = ids[:args.limit]

    os.makedirs(args.out, exist_ok=True)
    rows = []
    skipped = 0
    for i, map_id in enumerate(ids, 1):
        street, name = names.get(map_id, (None, None))
        data = build_map(map_nx, maps[map_id], map_id, name, street, sizes, objects)
        if not data["tiles"] and not data["objects"]:
            # Event and dummy images place nothing; a file for them is noise.
            skipped += 1
            continue
        meta = data["map"]
        path = os.path.join(args.out, map_id + ".json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(data, handle, separators=(",", ":"))
            handle.write("\n")
        rows.append({
            "id": map_id, "name": meta["name"], "street": meta["street"],
            "file": map_id + ".json",
            "width": meta["width"], "height": meta["height"],
            "tiles": len(data["tiles"]), "objects": len(data["objects"]),
            "backgrounds": len(data["backgrounds"]),
            "spawn": meta["spawn"],
        })
        if args.report or i % 200 == 0:
            print("%5d/%d %s %s  %dx%d cells  %d tiles  %d objects"
                  % (i, len(ids), map_id, meta["name"][:24], meta["width"], meta["height"],
                     len(data["tiles"]), len(data["objects"])), flush=True)

    index = {
        "source": "Map.nx v154",
        "cell": CELL,
        "obj_scale": OBJ_SCALE,
        "maps": rows,
    }
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as handle:
        json.dump(index, handle, indent=1)
        handle.write("\n")

    total = sum(r["tiles"] + r["objects"] for r in rows)
    size = sum(os.path.getsize(os.path.join(args.out, r["file"])) for r in rows)
    print("maps: %d (%d empty maps left out), tiles and objects: %d, files: %.1f MB"
          % (len(rows), skipped, total, size / 1e6))
    print("object images with no art: %d" % len(objects.missing))
    for file, count in objects.missing.most_common(5):
        print("  %-58s %d placements" % (file, count))
    return 0


if __name__ == "__main__":
    sys.exit(main())

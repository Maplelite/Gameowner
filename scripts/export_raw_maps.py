#!/usr/bin/env python3
"""Write the raw map data of Map.nx as JSON, with no scaling and no layering.

`scripts/map_nx_files.py` writes the site map files: one tile per cell, on a
16 px grid, objects at 25%. That file is for drawing. This script writes the
data the way Map.nx holds it, so another tool can do the layering itself:

    art/maps/v154-raw/<mapid>.json   one file per map, every record
    art/maps/tile-units.json         every tileset unit and its foothold vectors
    art/maps/obj-info.json           every object image the exported maps place

Rules:
  * coordinates stay in game pixels, unchanged
  * every record is kept, including duplicates and stacked tiles
  * number fields stay numbers, and a node name that is a number becomes one
  * nothing is merged, dropped, snapped or scaled

Map.nx v154 holds the map, tile and object trees in one file:

    Map/Map<0-9>/<mapid>.img/0 ... 7   the 8 layers
    Tile/<set>.img/<unit>/<no>        the tile canvases
    Obj/<set>.img/<l0>/<l1>/<l2>/<f>  the object canvases

    python3 scripts/export_raw_maps.py --maps 000000000-002100000
    python3 scripts/export_raw_maps.py --maps all
    python3 scripts/export_raw_maps.py --maps all --tiles --objs
"""

import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nxread import Nx  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "art")
RAW = os.path.join(ART, "maps", "v154-raw")

# Field order of the records. A field that is not here still goes in, after
# these, so nothing from Map.nx is lost.
ORDER = {
    "tile": ("n", "x", "y", "u", "no", "zM"),
    "obj": ("n", "oS", "l0", "l1", "l2", "x", "y", "z", "zM", "f", "r",
            "name", "tags"),
    "portal": ("pn", "pt", "x", "y", "tm", "tn", "script", "hideTooltip",
               "onlyOnce", "delay"),
    "back": ("bS", "no", "f", "ani", "x", "y", "rx", "ry", "cx", "cy", "a",
             "type", "front"),
    "life": ("type", "id", "x", "y", "cy", "fh", "rx0", "rx1", "mobTime",
             "f", "hide"),
    "foothold": ("layer", "group", "id", "x1", "y1", "x2", "y2", "prev",
                 "next", "piece", "cantThrough", "forbidFallDown", "force"),
    "ladderRope": ("n", "l", "uf", "x", "y1", "y2", "page"),
}
NOT_RECORDS = {"info", "tile", "obj", "back", "portal", "life", "foothold",
               "ladderRope", "reactor", "seat", "miniMap", "area", "canvas"}


def as_number(name):
    try:
        return int(name)
    except ValueError:
        return name


class Reader:
    def __init__(self, path):
        self.nx = Nx(path)

    def children(self, index):
        return self.nx.children(index)

    def value(self, index):
        """A field as a plain JSON value. A canvas becomes its size."""
        _, _, num, ntype, _ = self.nx.node(index)
        if ntype == 5:
            _, width, height = self.nx.value(index)
            return {"width": width, "height": height}
        if ntype == 4:
            x, y = self.nx.value(index)
            return {"x": x, "y": y}
        if ntype == 6:
            return None
        return self.nx.value(index)

    def fields(self, index, order=()):
        """Every child of a node as a dict, in `order` first, then the rest."""
        found = {}
        for child, name in self.children(index):
            _, _, num, ntype, _ = self.nx.node(child)
            if num and name not in NOT_RECORDS:
                # A sub node that is not a known record: keep its shape.
                found[name] = self.tree(child)
            elif name in ("canvas", "map"):
                continue
            else:
                found[name] = self.value(child)
        out = {}
        for name in order:
            if name in found:
                out[name] = found.pop(name)
        out.update(found)
        return out

    def tree(self, index):
        """A nested node as a dict, or a list when its children are numbered."""
        kids = self.children(index)
        if not kids:
            return self.value(index)
        rows = self.fields(index)
        return rows

    def vectors(self, index):
        """The foothold vectors stored on a canvas: [[x, y], ...]."""
        vectors = []
        for child, _ in self.children(index):
            _, _, num, ntype, _ = self.nx.node(child)
            if ntype == 4 and not num:
                x, y = self.nx.value(child)
                vectors.append([x, y])
        return vectors

    def bitmap(self, index):
        _, _, _, ntype, _ = self.nx.node(index)
        if ntype != 5:
            return None
        _, width, height = self.nx.value(index)
        return width, height


def map_ids(reader):
    """Every map id, and the node of its image."""
    found = {}
    top = reader.nx.resolve("Map")
    if top is None:
        return found
    for folder, name in reader.children(top):
        if not re.fullmatch(r"Map\d", name):
            continue
        for node, map_name in reader.children(folder):
            if map_name.endswith(".img"):
                found[map_name[:-4]] = node
    return found


def read_names(reader):
    """id -> (street, name) from String.nx Map.img."""
    names = {}
    root = reader.nx.resolve("Map.img")
    if root is None:
        return names
    for group, _ in reader.children(root):
        for entry, map_id in reader.children(group):
            if not map_id.isdigit():
                continue
            street = reader.nx.resolve(
                "Map.img/%s/%s/streetName" % (group_name(reader, group), map_id))
            title = reader.nx.resolve(
                "Map.img/%s/%s/mapName" % (group_name(reader, group), map_id))
            names[map_id] = (
                reader.nx.value(street) if street is not None else None,
                reader.nx.value(title) if title is not None else None,
            )
    return names


def group_name(reader, node):
    name, _, _, _, _ = reader.nx.node(node)
    return reader.nx.string(name)


def read_map(reader, map_id, node, names):
    """One map, every record, in Map.nx order and in game pixels."""
    info_node = child_index(reader, node, "info")
    info = reader.fields(info_node) if info_node is not None else {}
    out = {
        "id": map_id,
        "name": names.get(map_id, (None, None))[1] or map_id,
        "street": names.get(map_id, (None, None))[0] or "",
        "source": "Map.nx v154",
        "unit": "game pixels",
        "info": info,
        "layers": [],
        "footholds": [],
        "ladderRope": [],
        "portals": [],
        "backgrounds": [],
        "life": [],
        "reactors": [],
        "seats": [],
    }

    counts = {"tiles": 0, "objs": 0}
    for layer in range(8):
        layer_node = child_index(reader, node, str(layer))
        row = {"layer": layer, "tS": "", "tiles": [], "objs": []}
        if layer_node is not None:
            layer_info = child_index(reader, layer_node, "info")
            if layer_info is not None:
                ts = child_index(reader, layer_info, "tS")
                if ts is not None:
                    row["tS"] = reader.nx.value(ts) or ""
            tiles = child_index(reader, layer_node, "tile")
            if tiles is not None:
                for tile, name in reader.children(tiles):
                    rec = reader.fields(tile, ORDER["tile"])
                    rec = {"n": as_number(name), **rec}
                    row["tiles"].append(rec)
            objs = child_index(reader, layer_node, "obj")
            if objs is not None:
                for obj, name in reader.children(objs):
                    rec = reader.fields(obj, ORDER["obj"])
                    rec = {"n": as_number(name), **rec}
                    row["objs"].append(rec)
        counts["tiles"] += len(row["tiles"])
        counts["objs"] += len(row["objs"])
        out["layers"].append(row)

    foothold = child_index(reader, node, "foothold")
    if foothold is not None:
        for layer_node, layer_name in reader.children(foothold):
            for group_node, group in reader.children(layer_node):
                for fh, fh_id in reader.children(group_node):
                    rec = reader.fields(fh, ORDER["foothold"])
                    rec = {"layer": as_number(layer_name), "group": as_number(group),
                           "id": as_number(fh_id), **rec}
                    out["footholds"].append(rec)

    ladders = child_index(reader, node, "ladderRope")
    if ladders is not None:
        for rope, name in reader.children(ladders):
            rec = reader.fields(rope, ORDER["ladderRope"])
            out["ladderRope"].append({"n": as_number(name), **rec})

    portals = child_index(reader, node, "portal")
    if portals is not None:
        for portal, name in reader.children(portals):
            rec = reader.fields(portal, ORDER["portal"])
            out["portals"].append({"n": as_number(name), **rec})

    backs = child_index(reader, node, "back")
    if backs is not None:
        for back, name in reader.children(backs):
            rec = reader.fields(back, ORDER["back"])
            out["backgrounds"].append({"n": as_number(name), **rec})

    lives = child_index(reader, node, "life")
    if lives is not None:
        for life, name in reader.children(lives):
            rec = reader.fields(life, ORDER["life"])
            out["life"].append({"n": as_number(name), **rec})

    reactors = child_index(reader, node, "reactor")
    if reactors is not None:
        for reactor, name in reader.children(reactors):
            out["reactors"].append({"n": as_number(name), **reader.fields(reactor)})

    seats = child_index(reader, node, "seat")
    if seats is not None:
        for seat, name in reader.children(seats):
            out["seats"].append({"n": as_number(name), **reader.fields(seat)})

    minimap = child_index(reader, node, "miniMap")
    if minimap is not None:
        out["miniMap"] = reader.fields(minimap)

    out["counts"] = {
        "tiles": counts["tiles"],
        "objs": counts["objs"],
        "footholds": len(out["footholds"]),
        "ladderRope": len(out["ladderRope"]),
        "portals": len(out["portals"]),
        "backgrounds": len(out["backgrounds"]),
        "life": len(out["life"]),
        "reactors": len(out["reactors"]),
        "seats": len(out["seats"]),
    }
    return out


def header_counts(reader, node):
    """Tiles and objects a map holds, counted from the node headers.

    This is a second way to count, not the list the writer builds: the NX
    header of each `tile` and `obj` node gives the number of children it has.
    """
    tiles = objs = 0
    for layer in range(8):
        layer_node = child_index(reader, node, str(layer))
        if layer_node is None:
            continue
        for kind in ("tile", "obj"):
            found = child_index(reader, layer_node, kind)
            if found is None:
                continue
            num = reader.nx.node(found)[2]
            if kind == "tile":
                tiles += num
            else:
                objs += num
    return tiles, objs


def child_index(reader, node, name):
    for child, child_name in reader.children(node):
        if child_name == name:
            return child
    return None


def tile_units(reader, out_path):
    """Every tileset unit: its canvas size, origin, z and foothold vectors."""
    root = reader.nx.resolve("Tile")
    sets = []
    for set_node, set_name in reader.children(root):
        info = child_index(reader, set_node, "info")
        set_info = reader.fields(info) if info is not None else {}
        units = []
        for unit_node, unit in reader.children(set_node):
            if unit == "info":
                continue
            for number_node, number in reader.children(unit_node):
                width, height = reader.bitmap(number_node) or (None, None)
                fields = reader.fields(number_node)
                origin = fields.get("origin") or {}
                foothold = child_index(reader, number_node, "foothold")
                units.append({
                    "u": unit,
                    "no": as_number(number),
                    "z": fields.get("z"),
                    "zM": fields.get("zM"),
                    "width": width,
                    "height": height,
                    "originX": origin.get("x") if isinstance(origin, dict) else None,
                    "originY": origin.get("y") if isinstance(origin, dict) else None,
                    "foothold": reader.vectors(foothold) if foothold is not None else [],
                })
        sets.append({
            "set": set_name[:-4] if set_name.endswith(".img") else set_name,
            "info": set_info,
            "units": units,
        })
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump({"source": "Map.nx v154", "sets": sets}, handle,
                  separators=(",", ":"))
        handle.write("\n")
    return sum(len(row["units"]) for row in sets), len(sets)


def obj_info(reader, used, out_path):
    """Every frame of every object image that the exported maps place."""
    records = {}
    missing = []
    for path in sorted(used):
        o_s, l0, l1, l2 = path.split("|")
        node = reader.nx.resolve("Obj/%s.img/%s/%s/%s" % (o_s, l0, l1, l2))
        if node is None:
            missing.append(path)
            continue
        frames = []
        for frame_node, frame in reader.children(node):
            width, height = reader.bitmap(frame_node) or (None, None)
            fields = reader.fields(frame_node)
            origin = fields.get("origin") or {}
            foothold = child_index(reader, frame_node, "foothold")
            seat = child_index(reader, frame_node, "seat")
            frames.append({
                "path": "%s/%s/%s/%s/%s" % (o_s, l0, l1, l2, frame),
                "width": width,
                "height": height,
                "originX": origin.get("x") if isinstance(origin, dict) else None,
                "originY": origin.get("y") if isinstance(origin, dict) else None,
                "z": fields.get("z"),
                "foothold": reader.vectors(foothold) if foothold is not None else None,
                "seat": reader.fields(seat) if seat is not None else None,
                "delay": fields.get("delay"),
            })
        records[path] = {
            "path": "%s/%s/%s/%s" % (o_s, l0, l1, l2),
            "frames": len(frames),
            "delay": [f["delay"] for f in frames],
            "frameList": frames,
        }
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump({"source": "Map.nx v154", "objects": records,
                   "missing": missing}, handle, separators=(",", ":"))
        handle.write("\n")
    return len(records), len(missing)


def parse_maps(spec):
    """--maps 000000000-002100000, --maps all, or a comma separated list."""
    if spec.strip() == "all":
        return None
    wanted = set()
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            low, high = part.split("-", 1)
            wanted.add((int(low), int(high)))
        else:
            wanted.add((int(part), int(part)))
    return wanted


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--nx", default="/tmp/v154/Map.nx")
    parser.add_argument("--string", default="/tmp/v154/String.nx")
    parser.add_argument("--out", default=RAW)
    parser.add_argument("--maps", default="000000000-002100000",
                        help="a range, a list, or all")
    parser.add_argument("--tiles", action="store_true",
                        help="also write art/maps/tile-units.json")
    parser.add_argument("--objs", action="store_true",
                        help="also write art/maps/obj-info.json")
    parser.add_argument("--report", action="store_true")
    args = parser.parse_args()

    reader = Reader(args.nx)
    names = read_names(Reader(args.string)) if os.path.exists(args.string) else {}
    maps = map_ids(reader)
    wanted = parse_maps(args.maps)
    if wanted is None:
        keep = sorted(maps)
    else:
        keep = sorted(m for m in maps
                      if any(low <= int(m) <= high for low, high in wanted))
    print("%d maps in Map.nx, %d selected" % (len(maps), len(keep)))

    os.makedirs(args.out, exist_ok=True)
    used = set()
    total = 0
    for map_id in keep:
        row = read_map(reader, map_id, maps[map_id], names)
        path = os.path.join(args.out, "%s.json" % map_id)
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(row, handle, separators=(",", ":"))
            handle.write("\n")
        size = os.path.getsize(path)
        total += size
        for layer in row["layers"]:
            for obj in layer["objs"]:
                used.add("%s|%s|%s|%s" % (obj.get("oS"), obj.get("l0"),
                                          obj.get("l1"), obj.get("l2")))
        if args.report:
            print("  %s %-28s tiles %4d objs %4d %.1f kB"
                  % (map_id, row["name"][:28], row["counts"]["tiles"],
                     row["counts"]["objs"], size / 1e3))
    print("%d files, %.1f kB, %.1f kB each" % (len(keep), total / 1e3,
                                              total / 1e3 / max(1, len(keep))))

    # The check the README asks for: the records in a file must equal the
    # counts Map.nx gives for that map.
    bad = []
    for map_id in keep:
        path = os.path.join(args.out, "%s.json" % map_id)
        with open(path, encoding="utf-8") as handle:
            row = json.load(handle)
        tiles, objs = header_counts(reader, maps[map_id])
        if (tiles, objs) != (row["counts"]["tiles"], row["counts"]["objs"]):
            bad.append((map_id, tiles, objs, row["counts"]["tiles"],
                        row["counts"]["objs"]))
    print("check: %d maps, %d with a count that differs from Map.nx"
          % (len(keep), len(bad)))
    for row in bad[:5]:
        print("  " + str(row))

    if args.tiles:
        count, sets = tile_units(reader, os.path.join(ART, "maps", "tile-units.json"))
        print("tile-units.json: %d units in %d sets" % (count, sets))
    if args.objs:
        count, missing = obj_info(reader, used,
                                  os.path.join(ART, "maps", "obj-info.json"))
        print("obj-info.json: %d objects, %d not in Obj.nx" % (count, missing))
        for path in []:
            print("  " + path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Write the raw map data of the v83 client as JSON, with no scaling and no layering.

This is `export_raw_maps.py` adapted for the v83 files. The output has the same
format as `art/maps/v154-raw/<mapid>.json`, so a tool that reads one reads the
other. The data is v83 only:

    Map.wz     the maps, and the Tile, Obj and Back trees inside it
    String.wz  Map.img for the name and the street, Mob.img for a monster name
    Mob.wz     each monster's level, max HP and elemAttr

    python3 scripts/export_raw_maps_v83.py --list
    python3 scripts/export_raw_maps_v83.py

Four sets of maps are written:

  maple-island    every map whose id is below 3000000
  mushroom-castle every map of the v83 Mushroom Castle street, plus the maps
                  its portals lead to inside that region
  florina         every map of the Florina Road street, plus the maps its
                  portals lead to inside that region
  low-fields      the outdoor field maps of Victoria Island whose monsters are
                  level 25 or lower

Rules:
  * coordinates stay in game pixels, unchanged
  * every record is kept, including duplicates and stacked tiles
  * number fields stay numbers, and a node name that is a number becomes one
  * nothing is merged, dropped, snapped or scaled
"""

import argparse
import json
import os
import re
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nxread import Nx  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "art")
RAW = os.path.join(ART, "maps", "v83-raw")

# Field order of the records, the same as art/maps/v154-raw. A field that is
# not here still goes in, after these, so nothing from Map.wz is lost.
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

# The four sets. `EXCLUDE` holds maps that match a rule but are not a field to
# draw: party quests, event maps, tutorials and interiors with a monster in them.
BLOCKS = {"mushroom": (106020000, 106029999), "florina": (110000000, 110999999)}
STREETS = {"mushroom": "Mushroom Castle", "florina": "Florina Road"}

FIELD_STREETS = ("Victoria Road", "Hidden Street")
VICTORIA = (100000000, 110999999)
FIELD_MAX_LEVEL = 25
# A field map usually carries a tile set. Ellinia's forest fields are made of
# objects and ropes only, so a map with a name like these counts as a field too.
FIELD_WORDS = ("forest", "field", "road", "mountain", "hill", "beach",
               "garden", "swamp", "site", "corner", "domain", "beach",
               "valley", "sky")
INDOOR_WORDS = (
    "store", "shop", "salon", "surgery", "hall", "library", "school", "market",
    "park", "station", "subway", "train", "ticket", "dungeon", "cave", "temple",
    "tower", "mine", "sewer", "room", "house", "hospital", "wedding", "tent",
    "office", "interior",
)
# A map that matches the field rule but is a party quest, an event or a
# tutorial map, so it is not a field of Victoria Island.
FIELD_EXCLUDE = {
    "100010100": "event mob on Nefarious Hill",
    "103000804": "1st Accompaniment party quest",
    "103000805": "1st Accompaniment party quest",
    "108000100": "Bowman tutorial ant tunnel",
    "108000101": "Bowman tutorial ant tunnel",
    "108000102": "Bowman tutorial ant tunnel",
    "108000300": "Warrior tutorial map",
    "108000301": "Warrior tutorial map",
    "108000302": "Warrior tutorial map",
    "108010101": "The Other Dimension, event map",
    "108010201": "The Other Dimension, event map",
    "108010301": "The Other Dimension, event map",
    "108010401": "The Other Dimension, event map",
    "109010200": "event mob in Southern Field",
    "109010201": "event mob in Hidden Place in South",
    "109010202": "event mob in Hidden Place in South",
    "109010203": "event mob in Hidden Place in South",
    "109080001": "Coconut Harvest event",
    "109080002": "Coconut Harvest event",
}


def as_number(name):
    try:
        return int(name)
    except ValueError:
        return name


def bare(name):
    return name[:-4] if name.endswith(".img") else name


class Reader:
    def __init__(self, path):
        self.nx = Nx(path)

    def children(self, index):
        return self.nx.children(index)

    def kids(self, index):
        """name -> node index, for the children of a node."""
        return {name: child for child, name in self.children(index)}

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
        kids = self.children(index)
        if not kids:
            return self.value(index)
        return self.fields(index)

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
    """id -> node index, for every map image under Map/Map0 ... Map/Map9."""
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
    """int id -> (street, name) from String.wz Map.img."""
    names = {}
    root = reader.nx.resolve("Map.img")
    if root is None:
        return names
    for group_node, group in reader.children(root):
        for _, map_id in reader.children(group_node):
            if not map_id.isdigit():
                continue
            street = reader.nx.resolve(
                "Map.img/%s/%s/streetName" % (group, map_id))
            title = reader.nx.resolve(
                "Map.img/%s/%s/mapName" % (group, map_id))
            names[int(map_id)] = (
                reader.value(street) if street is not None else None,
                reader.value(title) if title is not None else None,
            )
    return names


def child_index(reader, node, name):
    for child, child_name in reader.children(node):
        if child_name == name:
            return child
    return None


def info_value(reader, node, name):
    info = child_index(reader, node, "info")
    if info is None:
        return None
    field = child_index(reader, info, name)
    return reader.value(field) if field is not None else None


def layer_sets(reader, node):
    """The tile set of each layer that has one, in layer order."""
    found = []
    for layer in range(8):
        layer_node = child_index(reader, node, str(layer))
        if layer_node is None:
            continue
        ts = info_value(reader, layer_node, "tS")
        if ts:
            found.append(ts)
    return found


def map_mobs(reader, node):
    """Every monster id a map spawns, in node order, as ints."""
    mobs = []
    lives = child_index(reader, node, "life")
    if lives is None:
        return mobs
    for life, _ in reader.children(lives):
        fields = reader.kids(life)
        kind = fields.get("type")
        if kind is not None and reader.value(kind) != "m":
            continue
        ident = fields.get("id")
        if ident is None:
            continue
        value = reader.value(ident)
        try:
            mobs.append(int(str(value)))
        except (TypeError, ValueError):
            continue
    return mobs


def map_portals(reader, node):
    """The target map id of each portal that names one."""
    targets = []
    portals = child_index(reader, node, "portal")
    if portals is None:
        return targets
    for portal, _ in reader.children(portals):
        fields = reader.kids(portal)
        tm = fields.get("tm")
        if tm is None:
            continue
        value = reader.value(tm)
        if value is None:
            continue
        text = str(value)
        if text.isdigit():
            targets.append(text)
    return targets


def mob_table(reader, string_reader):
    """id string -> its v83 name, level, max HP and elemAttr."""
    table = {}

    def add(mob_id):
        key = str(mob_id).zfill(7)
        if key in table:
            return table[key]
        base = "%s.img/info" % key
        row = {
            "id": int(mob_id),
            "name": None,
            "level": None,
            "maxHP": None,
            "elemAttr": None,
            "wz": key,
        }
        for field in ("level", "maxHP", "elemAttr"):
            node = reader.nx.resolve("%s/%s" % (base, field))
            if node is not None:
                row[field] = reader.value(node)
        if string_reader is not None:
            node = string_reader.nx.resolve("Mob.img/%s/name" % int(mob_id))
            if node is None:
                node = string_reader.nx.resolve("Mob.img/%s/name" % key)
            if node is not None:
                row["name"] = string_reader.value(node)
        table[key] = row
        return row

    return add


def expand_region(reader, seed, in_region):
    """Add the maps that the portals of `seed` lead to inside the region."""
    keep = set(seed)
    todo = list(seed)
    while todo:
        map_id = todo.pop()
        node = MAPS.get(map_id)
        if node is None:
            continue
        for target in map_portals(reader, node):
            if target in keep or target not in MAPS:
                continue
            if not in_region(int(target)):
                continue
            keep.add(target)
            todo.append(target)
    return keep


def in_block(block):
    low, high = BLOCKS[block]
    return lambda number: low <= number <= high


def choose_sets(reader, names, mob_add):
    """The four map sets, as sorted lists of ids."""
    sets = {}

    sets["maple-island"] = sorted(
        (m for m in MAPS if int(m) < 3000000), key=int)

    for block in ("mushroom", "florina"):
        street = STREETS[block]
        seed = [m for m in MAPS if (names.get(int(m), (None, None))[0] == street
                                    or in_block(block)(int(m)))]
        sets[block if block == "florina" else "mushroom-castle"] = sorted(
            expand_region(reader, seed, in_block(block)), key=int)

    fields = []
    for map_id in MAPS:
        number = int(map_id)
        if not (VICTORIA[0] <= number <= VICTORIA[1]):
            continue
        street, title = names.get(number, (None, None))
        if street not in FIELD_STREETS:
            continue
        node = MAPS[map_id]
        if info_value(reader, node, "town"):
            continue
        title = (title or "").lower()
        if any(word in title for word in INDOOR_WORDS):
            continue
        if not layer_sets(reader, node) and not any(
                word in title for word in FIELD_WORDS):
            continue
        if map_id in FIELD_EXCLUDE:
            continue
        mobs = map_mobs(reader, node)
        if not mobs:
            continue
        levels = []
        for mob_id in mobs:
            row = mob_add(mob_id)
            if isinstance(row["level"], int):
                levels.append(row["level"])
        if not levels or max(levels) > FIELD_MAX_LEVEL:
            continue
        fields.append(map_id)
    sets["low-fields"] = sorted(fields, key=int)
    return sets


def read_map(reader, map_id, node, names, mob_add):
    """One map, every record, in Map.wz order and in game pixels."""
    info_node = child_index(reader, node, "info")
    info = reader.fields(info_node) if info_node is not None else {}
    street, title = names.get(int(map_id), (None, None))
    out = {
        "id": map_id,
        "name": title or map_id,
        "street": street or "",
        "source": "Map.wz v83",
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
            ts = info_value(reader, layer_node, "tS")
            if ts:
                row["tS"] = ts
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
                    rec = {"layer": as_number(layer_name),
                           "group": as_number(group), "id": as_number(fh_id),
                           **rec}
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
    """Tiles and objects a map holds, counted from the NX node headers."""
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


def tile_units(reader, sets_wanted, out_path):
    """Every unit of every tile set the maps use: size, origin, foothold."""
    root = reader.nx.resolve("Tile")
    rows = []
    if root is None:
        return 0, 0
    for set_node, set_name in reader.children(root):
        name = bare(set_name)
        if sets_wanted and name not in sets_wanted:
            continue
        info = child_index(reader, set_node, "info")
        row = {
            "set": name,
            "info": reader.fields(info) if info is not None else {},
            "units": [],
        }
        for unit_node, unit in reader.children(set_node):
            if unit == "info":
                continue
            for number_node, number in reader.children(unit_node):
                width, height = reader.bitmap(number_node) or (None, None)
                fields = reader.fields(number_node)
                origin = fields.get("origin") or {}
                foothold = child_index(reader, number_node, "foothold")
                row["units"].append({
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
        rows.append(row)
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump({"source": "Tile.wz v83", "sets": rows}, handle,
                  separators=(",", ":"))
        handle.write("\n")
    return sum(len(row["units"]) for row in rows), len(rows)


def obj_info(reader, used, out_path):
    """Every frame of every object image the exported maps place."""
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
        json.dump({"source": "Obj inside Map.wz v83", "objects": records,
                   "missing": missing}, handle, separators=(",", ":"))
        handle.write("\n")
    return len(records), len(missing)


def back_canvas(reader, b_s, no):
    """The canvas size of a background, from Back/<set>.img in Map.wz."""
    for folder in ("back", "ani"):
        node = reader.nx.resolve("Back/%s.img/%s/%s" % (b_s, folder, no))
        if node is None:
            continue
        size = reader.bitmap(node)
        if size:
            return folder, size
        for child, _ in reader.children(node):
            size = reader.bitmap(child)
            if size:
                return folder, size
    return None, None


def used_art(reader, maps, out_path, art_dir):
    """Tiles, objects and backgrounds the maps place that art/ does not hold."""
    tiles, objs, backs = set(), set(), set()
    for row in maps:
        for layer in row["layers"]:
            for tile in layer["tiles"]:
                if layer["tS"] and tile.get("u"):
                    tiles.add((layer["tS"], tile["u"], as_number(tile.get("no"))))
            for obj in layer["objs"]:
                if obj.get("oS") and obj.get("l2") is not None:
                    objs.add((obj["oS"], obj.get("l0") or "", obj.get("l1") or "",
                              obj["l2"]))
        for back in row["backgrounds"]:
            if back.get("bS") and back.get("no") is not None:
                backs.add((back["bS"], as_number(back["no"])))

    missing = {"tiles": [], "objects": [], "backgrounds": []}
    for set_name, unit, number in sorted(tiles, key=lambda t: (t[0], t[1], str(t[2]))):
        path = "tile/%s.img/%s/%s.png" % (set_name, unit, number)
        if os.path.exists(os.path.join(art_dir, path)):
            continue
        node = reader.nx.resolve("Tile/%s.img/%s/%s" % (set_name, unit, number))
        size = reader.bitmap(node) if node is not None else None
        width, height = size if size else (None, None)
        missing["tiles"].append({
            "path": path, "set": set_name, "u": unit, "no": number,
            "width": width, "height": height,
            "artWidth": 16, "artHeight": 16,
        })

    # A v83 object record has no frame field: `f` is the flip flag, so one
    # image can be placed twice, mirrored. The pictures an image needs are all
    # the frames the Obj tree holds under it.
    for o_s, l0, l1, l2 in sorted(objs):
        node = reader.nx.resolve("Obj/%s.img/%s/%s/%s" % (o_s, l0, l1, l2))
        # Only a canvas is a picture; `seat`, `delay` and the rest are fields.
        frames = [name for child, name in reader.children(node)
                  if reader.nx.node(child)[3] == 5] if node is not None else ["0"]
        for frame in frames:
            path = "obj/%s.img/%s/%s/%s/%s.png" % (o_s, l0, l1, l2, frame)
            if os.path.exists(os.path.join(art_dir, path)):
                continue
            frame_node = reader.nx.resolve(
                "Obj/%s.img/%s/%s/%s/%s" % (o_s, l0, l1, l2, frame))
            size = reader.bitmap(frame_node) if frame_node is not None else None
            width, height = size if size else (None, None)
            missing["objects"].append({
                "path": path,
                "oS": o_s, "l0": l0, "l1": l1, "l2": l2, "f": as_number(frame),
                "width": width, "height": height,
                "artWidth": int(round(width * 0.25)) if width else None,
                "artHeight": int(round(height * 0.25)) if height else None,
            })

    for b_s, number in sorted(backs, key=lambda b: (b[0], str(b[1]))):
        hit = False
        for folder in ("back", "ani"):
            base = os.path.join(art_dir, "back", "%s.img" % b_s, folder, str(number))
            if os.path.isdir(base) and any(f.endswith(".png") for f in os.listdir(base)):
                hit = True
        if hit:
            continue
        folder, size = back_canvas(reader, b_s, number)
        width, height = size if size else (None, None)
        missing["backgrounds"].append({
            "path": "back/%s.img/%s/%s" % (b_s, folder or "back", number),
            "bS": b_s, "no": number,
            "width": width, "height": height,
            "artWidth": int(round(width * 0.25)) if width else None,
            "artHeight": int(round(height * 0.25)) if height else None,
        })

    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump({"source": "Map.wz v83 against art/",
                   "note": ("path is where the PNG must go in art/. width and "
                            "height are the v83 canvas size in game pixels. "
                            "artWidth and artHeight are the size the site art "
                            "needs: a tile is a 16x16 crop, an object and a "
                            "background are 25%."),
                   "tiles": missing["tiles"],
                   "objects": missing["objects"],
                   "backgrounds": missing["backgrounds"]},
                  handle, separators=(",", ":"))
        handle.write("\n")
    return (len(missing["tiles"]), len(missing["objects"]),
            len(missing["backgrounds"]))


def write_mobs(rows, out_path):
    """Every monster the selected maps spawn, with its v83 numbers."""
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump({"source": "Mob.wz v83 and String.wz v83",
                   "note": ("elemAttr is the letter Map.wz uses: F fire, I ice, "
                            "L lightning, P poison, S holy, D dark. null means "
                            "the monster has no element."),
                   "mobs": rows}, handle, separators=(",", ":"))
        handle.write("\n")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--map-nx", default="/tmp/v83/Map.nx")
    parser.add_argument("--string-nx", default="/tmp/v83/String.nx")
    parser.add_argument("--mob-nx", default="/tmp/v83/Mob.nx")
    parser.add_argument("--out", default=RAW)
    parser.add_argument("--art", default=ART)
    parser.add_argument("--list", action="store_true",
                        help="print the four sets and stop")
    parser.add_argument("--all", action="store_true",
                        help="write every map of Map.wz, not only the four sets")
    args = parser.parse_args()

    global MAPS
    reader = Reader(args.map_nx)
    string_reader = Reader(args.string_nx)
    names = read_names(string_reader)
    MAPS = map_ids(reader)
    mobs = Reader(args.mob_nx)
    mob_add = mob_table(mobs, string_reader)
    print("%d maps in Map.wz, %d names in String.wz, %d monsters in Mob.wz"
          % (len(MAPS), len(names), mobs.nx.node_count))

    sets = choose_sets(reader, names, mob_add)
    for name, ids in sets.items():
        print("%-16s %3d maps" % (name, len(ids)))
    if args.all:
        sets["all"] = sorted(MAPS, key=int)
        print("%-16s %3d maps" % ("all", len(sets["all"])))
    if args.list:
        for name, ids in sets.items():
            print("\n" + name)
            for map_id in ids:
                street, title = names.get(int(map_id), (None, None))
                print("  %s  %-20s %s" % (map_id, (street or "")[:20], title or ""))
        return 0

    os.makedirs(args.out, exist_ok=True)
    wanted = sorted({m for ids in sets.values() for m in ids}, key=int)
    rows = {}
    empty = []
    used = set()
    for map_id in wanted:
        row = read_map(reader, map_id, MAPS[map_id], names, mob_add)
        # A few v83 map ids are placeholders with no record at all. They hold
        # nothing to draw, so no file is written for them.
        if not any(row["counts"].values()):
            empty.append(map_id)
            continue
        rows[map_id] = row
        with open(os.path.join(args.out, "%s.json" % map_id), "w",
                  encoding="utf-8") as handle:
            json.dump(row, handle, separators=(",", ":"))
            handle.write("\n")
        for layer in row["layers"]:
            for obj in layer["objs"]:
                used.add("%s|%s|%s|%s" % (obj.get("oS"), obj.get("l0"),
                                          obj.get("l1"), obj.get("l2")))

    every = sorted(rows, key=int)
    sets = {name: [m for m in ids if m in rows] for name, ids in sets.items()}
    if empty:
        print("skipped %d empty placeholder images: %s"
              % (len(empty), " ".join(empty)))

    sizes = sum(os.path.getsize(os.path.join(args.out, "%s.json" % m))
                for m in every)
    print("%d map files, %.1f kB total" % (len(every), sizes / 1e3))

    # The check: the records in a file must equal the counts Map.wz gives.
    bad = []
    for map_id in every:
        with open(os.path.join(args.out, "%s.json" % map_id), encoding="utf-8") as handle:
            row = json.load(handle)
        tiles, objs = header_counts(reader, MAPS[map_id])
        if (tiles, objs) != (row["counts"]["tiles"], row["counts"]["objs"]):
            bad.append((map_id, tiles, objs, row["counts"]["tiles"],
                        row["counts"]["objs"]))
    print("check: %d maps, %d with a count that differs from Map.wz"
          % (len(every), len(bad)))
    for row in bad[:5]:
        print("  " + str(row))

    sets_wanted = set()
    for row in rows.values():
        for layer in row["layers"]:
            if layer["tS"]:
                sets_wanted.add(bare(layer["tS"]))
    units, set_count = tile_units(reader, sets_wanted,
                                  os.path.join(args.out, "tile-units.json"))
    print("tile-units.json: %d units in %d sets" % (units, set_count))

    count, obj_missing = obj_info(reader, used,
                                  os.path.join(args.out, "obj-info.json"))
    print("obj-info.json: %d objects, %d not in Map.wz" % (count, obj_missing))

    # Every monster in a life record, once, sorted by id.
    mob_rows = []
    for map_id in every:
        for life in rows[map_id]["life"]:
            if life.get("type") != "m":
                continue
            try:
                mob_rows.append(mob_add(int(str(life["id"]))))
            except (TypeError, ValueError):
                continue
    seen = {}
    for row in mob_rows:
        seen[row["wz"]] = row
    write_mobs([seen[k] for k in sorted(seen)], os.path.join(args.out, "mobs.json"))
    print("mobs.json: %d monsters" % len(seen))

    counts = used_art(reader, rows.values(),
                      os.path.join(args.out, "missing-art.json"), args.art)
    print("missing-art.json: %d tiles, %d objects, %d backgrounds" % counts)

    with open(os.path.join(args.out, "sets.json"), "w", encoding="utf-8") as handle:
        json.dump({"note": ("map ids per set, as written; a map can be in more "
                            "than one set"),
                   "sets": {name: ids for name, ids in sets.items()}},
                  handle, indent=1)
        handle.write("\n")
    print("sets.json written")

    with open("/tmp/v83-export-report.json", "w", encoding="utf-8") as handle:
        json.dump({"sets": sets, "names": {m: names.get(int(m)) for m in every},
                   "mobs": seen, "missing": counts, "check_bad": bad,
                   "empty": empty,
                   "units": units, "set_count": set_count,
                   "obj_missing": obj_missing, "total_kb": sizes / 1e3},
                  handle, indent=1)
    return 0


MAPS = {}

if __name__ == "__main__":
    raise SystemExit(main())

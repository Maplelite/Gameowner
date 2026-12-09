#!/usr/bin/env python3
"""Tag every map sprite with the regions that use it and with what it is.

`art/index.json` lists the sprites. This script adds two fields to each entry
and writes the file back:

    "t": "bush"        what the sprite is (bush, tree, plant, fence, ...)
    "r": [0, 3]        region ids, indexing the top-level "regions" list

Regions come from the map data itself. Each map places tiles, objects and
backgrounds, so a sprite is in every region that has a map using it. A region is the town a map
belongs to: the map id rounded down to its town block, named from String.nx
(Amherst, Southperry, Lith Harbor, Henesys, ...).

    python3 scripts/map_usage.py            # rewrite art/index.json
    python3 scripts/map_usage.py --report   # also print the biggest regions
"""

import argparse
import json
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nxread import Nx  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "web-client", "assets")
ART = os.path.join(ROOT, "art")

# First match wins. Words are checked against "set/group/image" in lower case.
TYPE_WORDS = (
    ("bush", ("bush", "shrub", "hedge")),
    ("tree", ("tree", "branch", "palm", "log")),
    ("flower", ("flower", "rose", "tulip", "sunflower", "daisy", "petal", "blossom")),
    ("plant", ("grass", "plant", "leaf", "leaves", "vine", "fern", "moss", "cactus",
               "weed", "reed", "crop", "wheat", "stalk", "nature", "forest", "bamboo")),
    ("fence", ("fence", "railing", "barrier")),
    ("trap", ("trap",)),
    ("npc", ("npc",)),
    ("sign", ("sign", "board", "billboard", "poster", "banner", "flag")),
    ("water", ("water", "river", "fountain", "waterfall", "sea", "wave", "well", "pond",
               "shore")),
    ("rock", ("rock", "stone", "boulder", "cliff", "brick", "rubble", "cave", "mine")),
    ("snow", ("snow", "ice", "frost")),
    ("light", ("lamp", "light", "torch", "candle", "lantern", "fire")),
    ("bridge", ("bridge", "stair", "step", "ladder", "rope")),
    ("effect", ("effect", "eff", "spark", "glow", "smoke", "mist", "aura", "dust",
                "ani", "anim", "scene", "sequence")),
    ("platform", ("platform", "obstacle", "obsticle")),
    ("prop", ("barrel", "crate", "box", "chest", "cart", "wagon", "boat", "ship",
              "cannon", "pot", "basket", "statue", "monument", "column", "pillar",
              "chair", "table", "bench", "furniture", "deco", "machine", "device",
              "lever", "switch")),
    ("ground", ("ground", "floor", "dirt", "soil", "sand", "path", "road", "pavement",
                "foot", "terrain")),
)

# Checked last: these words name the whole place, not the object inside it. So
# "town/ladder" is a bridge (a ladder), not a building.
PLACE_WORDS = (
    ("building", ("house", "building", "roof", "wall", "window", "door", "gate", "castle",
                  "tower", "shop", "hut", "tent", "temple", "ruin", "town", "city",
                  "room", "inside", "outside", "entrance", "library", "school")),
)


def usage_key(kind, parts):
    """The key the map data uses for one sprite, from its path parts.

    `parts` is the path below the kind, without the frame: set/unit for a tile,
    set/l0/l1/l2 for an object and set/no for a background. A background set
    keeps a still under `back/` and its frames under `ani/`, so that level is
    not part of the key.
    """
    parts = [p[:-4] if p.endswith(".img") else p for p in parts]
    if kind == "back":
        return "back/%s/%s" % (parts[0], parts[-1])
    return kind + "/" + "/".join(parts)


def classify(kind, text):
    """What a sprite is, from the words in its set, groups and image name."""
    if kind == "tile":
        return "tile"
    if kind == "back":
        return "background"
    text = text.lower()
    for group in (TYPE_WORDS, PLACE_WORDS):
        for name, words in group:
            for word in words:
                if word in text:
                    return name
    return "other"


def read_map_names(string_nx):
    """id string -> (streetName, mapName) from String.nx Map.img."""
    names = {}
    root = string_nx.resolve("Map.img")
    if root is None:
        return names
    for group_node, group in string_nx.children(root):
        for entry, map_id in string_nx.children(group_node):
            if not map_id.isdigit():
                continue
            street = string_nx.resolve("Map.img/%s/%s/streetName" % (group, map_id))
            title = string_nx.resolve("Map.img/%s/%s/mapName" % (group, map_id))
            names[map_id] = (
                string_nx.value(street) if street is not None else None,
                string_nx.value(title) if title is not None else None,
            )
    return names


def map_nodes(map_nx):
    """id string -> node index, for every map image in Map/Map0 ... Map/Map9."""
    found = {}
    top = map_nx.resolve("Map")
    if top is None:
        return found
    for folder_node, folder in map_nx.children(top):
        if not re.fullmatch(r"Map\d", folder):
            continue
        for node, name in map_nx.children(folder_node):
            if name.endswith(".img"):
                found[name[:-4]] = node
    return found


def map_references(map_nx, node):
    """Return the tile, object and background keys one map places."""
    tiles, objs, backs = set(), set(), set()
    for layer, name in map_nx.children(node):
        if not name.isdigit():
            continue
        set_name = None
        tile_list = obj_list = None
        for child, child_name in map_nx.children(layer):
            if child_name == "info":
                for field, field_name in map_nx.children(child):
                    if field_name == "tS":
                        set_name = map_nx.value(field)
            elif child_name == "tile":
                tile_list = child
            elif child_name == "obj":
                obj_list = child

        # A tile does not name its set; its layer does.
        if tile_list is not None and set_name:
            for tile, _ in map_nx.children(tile_list):
                for field, field_name in map_nx.children(tile):
                    if field_name == "u":
                        unit = map_nx.value(field)
                        if unit:
                            tiles.add("%s/%s" % (set_name, unit))
                        break

        # oS is the object set. l0, l1 and l2 are the folders inside it, in the
        # same order as the Obj tree: obj/<set>/<l0>/<l1>/<l2>/<frame>.png.
        if obj_list is not None:
            for obj, _ in map_nx.children(obj_list):
                fields = {}
                for field, field_name in map_nx.children(obj):
                    if field_name in ("oS", "l0", "l1", "l2"):
                        fields[field_name] = map_nx.value(field)
                if fields.get("oS") and fields.get("l2"):
                    objs.add("%s/%s/%s/%s" % (
                        fields["oS"], fields.get("l0") or "",
                        fields.get("l1") or "", fields["l2"]))

    # The background list sits on the map itself, not in a layer. A background
    # names its set (bS) and its image number (no): newer sets keep both in the
    # entry, older ones in an info node inside it.
    for child, child_name in map_nx.children(node):
        if child_name != "back":
            continue
        for back, _ in map_nx.children(child):
            fields = {}
            holders = [back] + [kid for kid, kid_name in map_nx.children(back)
                                if kid_name == "info"]
            for holder in holders:
                for field, field_name in map_nx.children(holder):
                    if field_name in ("bS", "no") and field_name not in fields:
                        fields[field_name] = map_nx.value(field)
            if fields.get("bS") and fields.get("no") is not None:
                backs.add("%s/%s" % (fields["bS"], fields["no"]))
    return tiles, objs, backs


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", default=os.path.join(ART, "index.json"))
    parser.add_argument("--assets", default=ASSETS,
                        help="folder with Map.nx and String.nx")
    parser.add_argument("--only", default="",
                        help="comma separated kinds to tag; default every kind")
    parser.add_argument("--report", action="store_true")
    args = parser.parse_args()

    with open(args.index, encoding="utf-8") as handle:
        index = json.load(handle)
    # A run on a new kind of sprite must not retag the rest: their type and
    # regions come from the set they were built with.
    kinds = {k.strip() for k in args.only.split(",") if k.strip()}
    images = [e for e in index["images"] if not kinds or e["kind"] in kinds]

    map_nx = Nx(os.path.join(args.assets, "Map.nx"))
    string_nx = Nx(os.path.join(args.assets, "String.nx"))

    names = read_map_names(string_nx)
    maps = map_nodes(map_nx)
    print("%d maps in Map.nx, %d names in String.nx" % (len(maps), len(names)))

    # The tile and object trees keep the ".img" in set names; the map data does
    # not. Drop it on both sides so the two can be compared.
    def bare(name):
        return name[:-4] if name.endswith(".img") else name

    usage = defaultdict(set)          # key -> set of map ids
    for map_id, node in maps.items():
        tiles, objs, backs = map_references(map_nx, node)
        for kind, found in (("tile", tiles), ("obj", objs), ("back", backs)):
            for key in found:
                usage[usage_key(kind, key.split("/"))].add(map_id)

    def region_of(map_id):
        """The town a map belongs to: its id rounded down to the town block."""
        number = int(map_id)
        anchor = number - number % 1000000
        if anchor and str(anchor) in names:
            return str(anchor)
        street = names.get(map_id, (None, None))[0]
        if street:
            return "street:" + street
        return "other"

    def region_label(key):
        if key == "other":
            return "Other maps"
        if key.startswith("street:"):
            return key[7:]
        street, title = names.get(key, (None, None))
        # Event and hidden maps share the "Hidden Street" label; keep it.
        if street == "Hidden Street":
            return street
        return title or street or "Other maps"

    # Region names are the identity: every map that calls itself "Henesys" and
    # every map without a name ("Other maps") fold into one region each.
    region_maps = defaultdict(set)    # region name -> set of map ids
    for map_id in maps:
        region_maps[region_label(region_of(map_id))].add(map_id)

    # The regions list is the identity of an id, so an existing list keeps its
    # order and its map counts. Only a label it does not know yet is added.
    regions = list(index.get("regions", []))
    region_id = {row["name"]: i for i, row in enumerate(regions)}
    if regions:
        for name, map_set in region_maps.items():
            if name not in region_id:
                region_id[name] = len(regions)
                regions.append({"name": name, "maps": len(map_set)})
        region_rows = sorted(((row["name"], set()) for row in regions), key=lambda kv: kv[0])
    else:
        region_rows = sorted(region_maps.items(), key=lambda kv: (-len(kv[1]), kv[0]))
        regions = [{"name": name, "maps": len(map_set)} for name, map_set in region_rows]
        region_id = {name: i for i, (name, _) in enumerate(region_rows)}

    def regions_for(map_ids):
        return sorted({region_id[region_label(region_of(m))] for m in map_ids})

    counted = defaultdict(int)
    tagged = 0
    for entry in images:
        parts = [bare(p) for p in entry["file"].split("/")]
        # The key drops the frame name, so all frames of one image share it.
        key = usage_key(entry["kind"], parts[1:-1])
        map_ids = usage.get(key, ())
        ids = regions_for(map_ids)
        entry["t"] = classify(entry["kind"], "/".join(parts[1:-1]) + "/" + entry["image"])
        if ids:
            entry["r"] = ids
        else:
            entry.pop("r", None)
        counted[entry["t"]] += 1
        tagged += bool(ids)

    index["regions"] = regions
    index["types"] = sorted(set(index.get("types", [])) | set(counted))
    with open(args.index, "w", encoding="utf-8") as handle:
        json.dump(index, handle, separators=(",", ":"))
        handle.write("\n")

    print("sprites with a region: %d of %d (%.0f%%)"
          % (tagged, len(images), 100.0 * tagged / max(1, len(images))))
    print("regions: %d, types: %s" % (len(regions), ", ".join(
        "%s %d" % (name, count) for name, count in sorted(counted.items(), key=lambda kv: -kv[1]))))
    print("index size: %.1f MB" % (os.path.getsize(args.index) / 1e6))
    if args.report:
        print("\nbiggest regions:")
        for name, map_set in region_rows[:25]:
            print("  %-32s %5d maps" % (name, len(map_set)))
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Split the "Hidden Street" region of `art/index.json` into real areas.

`scripts/map_usage.py` tags every sprite with the regions whose maps place it.
A map whose street in `String.nx` is "Hidden Street" gave the sprite the label
"Hidden Street", which names no place, so one region came to hold 18,527 of the
63,233 sprites.

The v154 map files say which map places each picture, and
`art/maps/regions.json` says which area a hidden map belongs to (the area of
its map id, see `scripts/map_regions.py`). So the sprite can take the area of
the hidden maps that place it: 910000000 is the Free Market, 101000000 is
Ellinia.

This script reads the v154 map files, then rewrites the `r` field of every
sprite that had a "Hidden Street" region, and rebuilds the region list so an
area that no sprite uses is not in the menu.

    python3 scripts/sprite_regions.py             # rewrite art/index.json
    python3 scripts/sprite_regions.py --dry-run   # only print the counts

A sprite that only older or removed maps place gets no region: the v154 files
are the only map data in the repository.
"""

import argparse
import glob
import json
import os
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "art")
MAPS = os.path.join(ART, "maps")
HIDDEN = "Hidden Street"


def usage_key(kind, parts):
    """The key a map file and a sprite share, as `map_usage.usage_key` builds it.

    `parts` is the path below the kind, without the frame. The ".img" suffix is
    part of neither side, and a background drops its "back" level.
    """
    parts = [p[:-4] if p.endswith(".img") else p for p in parts]
    if kind == "back":
        return "back/%s/%s" % (parts[0], parts[-1])
    return kind + "/" + "/".join(parts)


def sprite_key(entry):
    return usage_key(entry["kind"], entry["file"].split("/")[1:-1])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", default=os.path.join(ART, "index.json"))
    parser.add_argument("--regions", default=os.path.join(MAPS, "regions.json"))
    parser.add_argument("--maps", default=os.path.join(MAPS, "v154"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    with open(os.path.join(args.maps, "index.json"), encoding="utf-8") as handle:
        v154 = {row["id"]: row for row in json.load(handle)["maps"]}
    with open(args.regions, encoding="utf-8") as handle:
        area_of = {}
        for region in json.load(handle)["regions"]:
            for map_id in region["maps"]:
                area_of[map_id] = region["name"]

    # A hidden map is one without a street, or with the street "Hidden Street".
    hidden = {map_id for map_id, row in v154.items()
              if (row.get("street") or "").strip() in ("", HIDDEN)}

    # key -> the hidden maps that place that picture.
    places = defaultdict(set)
    files = [p for p in glob.glob(os.path.join(args.maps, "*.json"))
             if not p.endswith("index.json")]
    for path in files:
        map_id = os.path.basename(path)[:-5]
        if map_id not in hidden:
            continue
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
        for kind, field in (("tile", "tiles"), ("obj", "objects"),
                            ("back", "backgrounds")):
            for row in data.get(field) or []:
                places[usage_key(kind, row["file"].split("/")[1:-1])].add(map_id)

    with open(args.index, encoding="utf-8") as handle:
        index = json.load(handle)
    regions = index["regions"]
    old_count = [row["maps"] for row in regions]
    old_name = [row["name"] for row in regions]
    hidden_ids = {i for i, name in enumerate(old_name)
                  if name.strip().startswith("Hidden Street")}

    # A new area counts the hidden maps of the v154 files that it holds.
    area_maps = Counter(area_of[map_id] for map_id in hidden)

    used = Counter()                     # area name -> sprites that use it
    kept = Counter()                     # old region name -> sprites that keep it
    placed = unplaced = 0
    for entry in index["images"]:
        ids = entry.get("r") or []
        if not hidden_ids.intersection(ids):
            for i in ids:
                kept[old_name[i]] += 1
            continue
        areas = {area_of[m] for m in places.get(sprite_key(entry), ())}
        ids = [i for i in ids if i not in hidden_ids]
        for area in areas:
            used[area] += 1
        if areas:
            placed += 1
        elif not ids:
            unplaced += 1
        for i in ids:
            kept[old_name[i]] += 1

    # The menu keeps the order it had, then the new areas by size.
    hidden_names = {name for name in old_name
                    if name.strip().startswith(HIDDEN)}
    order = [name for name in old_name if kept[name] and name not in hidden_names]
    new = [name for name in used if name not in set(old_name)]
    new.sort(key=lambda name: (-area_maps.get(name, 0), name.lower()))
    order += new
    region_id = {name: i for i, name in enumerate(order)}
    first = {}
    for i, name in enumerate(old_name):
        first.setdefault(name, i)
    counts = [old_count[first[name]] if name in first else area_maps.get(name, 0)
              for name in order]

    tag_counts = Counter()
    for entry in index["images"]:
        ids = entry.get("r") or []
        if not hidden_ids.intersection(ids):
            continue
        areas = {area_of[m] for m in places.get(sprite_key(entry), ())}
        ids = sorted({region_id[a] for a in areas} |
                     {region_id[old_name[i]] for i in ids if i not in hidden_ids})
        if ids:
            entry["r"] = ids
            tag_counts[entry["t"]] += 1
        else:
            entry.pop("r", None)

    index["regions"] = [{"name": name, "maps": counts[i]}
                        for i, name in enumerate(order)]

    print("hidden maps in v154: %d, areas: %d" % (len(hidden), len(area_maps)))
    print("sprites moved to an area: %d, left with no region: %d"
          % (placed, unplaced))
    print("regions: %d -> %d" % (len(old_name), len(order)))
    print("biggest new areas:")
    for name in new[:15]:
        print("  %-34s %5d maps  %6d sprites" % (name, area_maps.get(name, 0),
                                                 used[name]))
    if args.dry_run:
        return 0
    with open(args.index, "w", encoding="utf-8") as handle:
        json.dump(index, handle, separators=(",", ":"))
        handle.write("\n")
    print("index size: %.1f MB" % (os.path.getsize(args.index) / 1e6))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

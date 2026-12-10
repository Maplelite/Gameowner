#!/usr/bin/env python3
"""Group the v154 map files into regions, and split "Hidden Street".

`art/maps/v154/index.json` gives each map its `street` from `String.nx`. Most
maps sit in a named street (Henesys, Kerning City, Ellinia, ...). 1,036 maps
have the street "Hidden Street", which names no place at all: it is the label
the game gives to fields that hang off a town, an event or a dungeon.

This script gives each of those maps the area of its map id. A map id starts
with a three digit block, and a block belongs to one area: 101 is Ellinia,
103 is Kerning City, 926 is Ariant. The name of a block is

1. the map `<block>000000`, when that map exists and has a real street name
   (`101000000` is Ellinia);
2. the name in `BLOCK_NAMES` below, for the blocks whose first map is itself a
   hidden field (`910000000` is the Free Market entrance);
3. the most common real street among the maps of the block;
4. `Unnamed maps`, for the dummy maps that nothing names.

The result is `art/maps/regions.json`:

    {"source":"Map.nx v154",
     "regions":[{"name":"Henesys","maps":["100000000","100000001"]}]}

    python3 scripts/map_regions.py            # write art/maps/regions.json
    python3 scripts/map_regions.py --report   # also print every region
"""

import argparse
import json
import os
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAPS = os.path.join(ROOT, "art", "maps")

# Blocks whose first map is a hidden field, named from the maps inside them.
BLOCK_NAMES = {
    "108": "Pirate Test Room",      # 108000500 Pirate Test Room, off Nautilus
    "109": "Event Fields",          # 109010000 Find the Jewel, 109020001 Ola Ola
    "552": "Space Station",         # 552000010 Space Station Hectare 1
    "670": "Amoria Wedding",        # 670000100 Purplewood Forest, Amorian Challenge
    "681": "Shalom Temple",         # 681000000 Shalom Temple
    "686": "Battle Rooms",          # 686000001 Battle Room
    "861": "Visitor",               # 861000000 Spaceship Crash Site, Bizarre Alien Dimension
    "820": "Event Hall",            # 820000000 Event Hall
    "864": "SAO Dungeon",           # 864000000 SAO Dungeon Entrance
    "889": "Snow Man's Land",       # 889100001 Snow Man's Land
    "910": "Free Market",           # 910000000 Free Market Entrance
    "920": "Tower of Goddess",      # 920010000 Tower of Goddess <Entrance>
    "926": "Ariant",                # 926000000 Ariant Back Street, Nett's Pyramid
    "927": "Temple of Time",        # 927000000 Temple of Time Corridor 1
    "991": "Zakum's Cave",          # 991000000 Zakum's Cave within a Dream
}

HIDDEN = "Hidden Street"
UNNAMED = "Unnamed maps"


def street_of(map_row):
    return (map_row.get("street") or "").strip()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", default=os.path.join(MAPS, "v154", "index.json"))
    parser.add_argument("--out", default=os.path.join(MAPS, "regions.json"))
    parser.add_argument("--report", action="store_true")
    args = parser.parse_args()

    with open(args.index, encoding="utf-8") as handle:
        data = json.load(handle)
    maps = data["maps"]
    by_id = {row["id"]: row for row in maps}

    real_streets = defaultdict(Counter)
    for row in maps:
        name = street_of(row)
        if name and name != HIDDEN:
            real_streets[row["id"][:3]][name] += 1

    def block_name(block):
        town = by_id.get(block + "000000")
        if town is not None and street_of(town) not in ("", HIDDEN):
            return town["name"]
        if block in BLOCK_NAMES:
            return BLOCK_NAMES[block]
        if real_streets[block]:
            return real_streets[block].most_common(1)[0][0]
        # Dummy maps: ids like 000000000 and 001000000, with no name at all.
        return UNNAMED

    groups = defaultdict(list)
    for row in maps:
        street = street_of(row)
        if street in ("", HIDDEN):
            region = block_name(row["id"][:3])
        else:
            region = street
        groups[region].append(row["id"])

    regions = [{"name": name, "maps": sorted(ids)}
               for name, ids in sorted(groups.items(),
                                       key=lambda kv: (-len(kv[1]), kv[0].lower()))]

    # A name must identify one region: "Hidden Street " with a space is the
    # same street with a typo, so all spellings fold into one name.
    total = sum(len(row["maps"]) for row in regions)
    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump({"source": data.get("source", ""), "regions": regions}, handle,
                  separators=(",", ":"))
        handle.write("\n")

    print("%d maps in %d regions -> %s (%.1f kB)"
          % (total, len(regions), os.path.relpath(args.out, ROOT),
             os.path.getsize(args.out) / 1e3))
    if args.report:
        for row in regions:
            print("  %-34s %4d maps" % (row["name"], len(row["maps"])))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

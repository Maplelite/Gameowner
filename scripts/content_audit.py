#!/usr/bin/env python3
"""Report which server-side content is complete and which is not.

The v83 server reads its own XML in `cosmic/wz`. Nothing checks that the data
it points at exists: a map can send the player through a portal to a field that
is not there, spawn a mob with no image, or drop an item the server cannot name.
This walks the data once and lists every such hole.

    python3 scripts/content_audit.py                 # summary on stdout
    python3 scripts/content_audit.py --json out.json # full detail

Checks:
  * every portal target map exists
  * every mob and NPC a field spawns exists
  * every mob id in the drop table exists (and has an `info` block)
  * every item id in the drop table exists
  * mobs whose maxHP/level are missing (a mob that cannot be balanced)
"""

import argparse
import json
import os
import sys
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WZ = os.path.join(ROOT, "cosmic", "wz")


def ints(node):
    out = {}
    if node is None:
        return out
    for child in node:
        if child.tag == "int" and child.get("name") is not None:
            try:
                out[child.get("name")] = int(child.get("value"))
            except (TypeError, ValueError):
                pass
    return out


def named(node, wanted):
    """Find a child imgdir by its name attribute (XML tags are all 'imgdir')."""
    if node is None:
        return None
    for child in node:
        if child.get("name") == wanted:
            return child
    return None


def text_named(node, wanted):
    child = named(node, wanted)
    return child.get("value") if child is not None else None


def map_files():
    for base, _, names in os.walk(os.path.join(WZ, "Map.wz", "Map")):
        for name in names:
            if name.endswith(".img.xml"):
                yield os.path.join(base, name)


def map_id_of(path):
    return os.path.basename(path)[: -len(".img.xml")]


def mob_ids():
    folder = os.path.join(WZ, "Mob.wz")
    return {name[: -len(".img.xml")]: os.path.join(folder, name)
            for name in os.listdir(folder) if name.endswith(".img.xml")}


def npc_ids():
    folder = os.path.join(WZ, "Npc.wz")
    return {name[: -len(".img.xml")] for name in os.listdir(folder)
            if name.endswith(".img.xml")}


def reactor_ids():
    folder = os.path.join(WZ, "Reactor.wz")
    return {name[: -len(".img.xml")] for name in os.listdir(folder)
            if name.endswith(".img.xml")}


_ITEM_GROUPS = {}


ITEM_COLUMNS = {}


def item_in_image(item_id):
    """True when the item id has its own node inside the group image."""
    path = item_path(item_id)
    if path is None:
        return False
    if path not in _ITEM_GROUPS:
        try:
            _ITEM_GROUPS[path] = {child.get("name") for child in ET.parse(path).getroot()}
        except (ET.ParseError, OSError):
            _ITEM_GROUPS[path] = set()
    names = _ITEM_GROUPS[path]
    # A per-item image is a file of its own; nothing to look up inside it.
    if len(path) > 0 and path.endswith("%08d.img.xml" % item_id):
        return True
    return ("%08d" % item_id) in names


def item_path(item_id):
    """Return the XML file that holds this item id, or None."""
    group = "%04d.img.xml" % (item_id // 10000)
    million = item_id // 1000000
    if million == 1:
        # Equipment lives in Character.wz/<Category>/<8-digit id>.img.xml, one
        # image per item, so look through the category folders.
        base = os.path.join(WZ, "Character.wz")
        for sub in sorted(os.listdir(base)):
            candidate = os.path.join(base, sub, "%08d.img.xml" % item_id)
            if os.path.isfile(candidate):
                return candidate
        return None
    sub = {2: "Consume", 3: "Install", 4: "Etc", 5: "Pet"}.get(million)
    if sub is None:
        return None
    path = os.path.join(WZ, "Item.wz", sub, group)
    return path if os.path.exists(path) else None


def item_image(item_path_, item_id):
    """Return the child name of the item inside its group image (e.g. '02000000')."""
    return "%08d" % item_id


def read_drops():
    """Read (mobid, itemid) pairs straight from the SQL seed, if it is available."""
    pairs = set()
    seed = os.path.join(ROOT, "cosmic", "sql", "")
    for base, _, names in os.walk(seed):
        for name in names:
            if not name.endswith(".sql"):
                continue
            path = os.path.join(base, name)
            try:
                text = open(path, encoding="utf-8", errors="replace").read()
            except OSError:
                continue
            if "drop_data" not in text:
                continue
            import re
            for match in re.finditer(r"INSERT INTO `?drop_data`?[^;]*?VALUES(.*?);", text, re.S | re.I):
                for row in re.finditer(r"\(([^()]*)\)", match.group(1)):
                    parts = [p.strip().strip("'") for p in row.group(1).split(",")]
                    if len(parts) >= 3 and parts[1].isdigit() and parts[2].isdigit():
                        pairs.add((int(parts[1]), int(parts[2])))
    return pairs


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--drops", help="TSV file of 'mobid itemid' drop rows")
    parser.add_argument("--json")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()

    mobs = mob_ids()
    npcs = npc_ids()
    reactors = reactor_ids()

    maps = list(map_files())
    known_maps = {map_id_of(path) for path in maps}

    missing_target = Counter()          # (from map, target) port targets not present
    missing_mob = Counter()             # mob id spawned by a field but missing
    missing_npc = Counter()
    missing_reactor = Counter()
    spawn_by_mob = Counter()
    per_map_problems = defaultdict(list)
    parsed = 0

    for path in maps:
        try:
            root = ET.parse(path).getroot()
        except ET.ParseError as ex:
            per_map_problems[map_id_of(path)].append("unreadable: %s" % ex)
            continue
        parsed += 1
        mid = map_id_of(path)

        portal = named(root, "portal")
        if portal is not None:
            for entry in portal:
                values = ints(entry)
                target = values.get("tm")
                # negative and 999999xxx targets mean "no target"
                if target and target > 0 and target < 999999000:
                    name = "%09d" % target
                    if name not in known_maps:
                        missing_target[(mid, name)] += 1

        life = named(root, "life")
        if life is not None:
            for entry in life:
                values = ints(entry)
                kind = text_named(entry, "type")
                ident = values.get("id")
                if ident is None:
                    continue
                if kind == "m":
                    name = "%07d" % ident
                    spawn_by_mob[name] += 1
                    if name not in mobs:
                        missing_mob[name] += 1
                        per_map_problems[mid].append("mob %s missing" % name)
                elif kind == "n":
                    name = "%07d" % ident
                    if name not in npcs:
                        missing_npc[name] += 1
                        per_map_problems[mid].append("npc %s missing" % name)

        reactor = named(root, "reactor")
        if reactor is not None:
            for entry in reactor:
                ident = ints(entry).get("id")
                if ident is None:
                    continue
                name = "%07d" % ident
                if name not in reactors:
                    missing_reactor[name] += 1
                    per_map_problems[mid].append("reactor %s missing" % name)

    # mobs without the fields the server needs to balance them
    no_info = []
    for name, path in mobs.items():
        root = ET.parse(path).getroot()
        values = ints(named(root, "info"))
        if "maxHP" not in values or "level" not in values:
            no_info.append(name)

    drops = read_drops()
    if args.drops:
        drops = set()
        for line in open(args.drops, encoding="utf-8", errors="replace"):
            parts = line.split()
            if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
                drops.add((int(parts[0]), int(parts[1])))
    # itemid 0 is meso, which has no image of its own.
    drop_mob_missing = sorted({m for m, _ in drops if m and "%07d" % m not in mobs})
    drop_item_missing = sorted({i for _, i in drops if i and not item_in_image(i)})

    report = {
        "maps": {"files": len(maps), "parsed": parsed},
        "mobs": {"files": len(mobs), "without_info": sorted(no_info)},
        "npcs": {"files": len(npcs)},
        "reactors": {"files": len(reactors)},
        "portals": {
            "missing": [{"from": k[0], "to": k[1]} for k in sorted(missing_target)],
            "missing_count": len(missing_target),
        },
        "spawns": {
            "mob_missing": dict(sorted(missing_mob.items())),
            "npc_missing": dict(sorted(missing_npc.items())),
            "reactor_missing": dict(sorted(missing_reactor.items())),
            "maps_with_problems": {k: v for k, v in sorted(per_map_problems.items())},
        },
        "drops": {
            "pairs": len(drops),
            "mob_missing": drop_mob_missing,
            "item_missing": drop_item_missing,
        },
    }

    if args.json:
        with open(args.json, "w", encoding="utf-8") as handle:
            json.dump(report, handle, indent=1, sort_keys=True)
        if not args.quiet:
            print("wrote", args.json)

    if args.quiet:
        return

    print("maps        : %d files, %d parsed" % (len(maps), parsed))
    print("mobs        : %d files, %d without info" % (len(mobs), len(no_info)))
    print("npcs        : %d files" % len(npcs))
    print("portals     : %d targets missing" % len(missing_target))
    print("spawns      : %d mob ids missing, %d npc ids missing, %d reactor ids missing"
          % (len(missing_mob), len(missing_npc), len(missing_reactor)))
    print("drops       : %d pairs, %d mob ids missing, %d item ids missing"
          % (len(drops), len(drop_mob_missing), len(drop_item_missing)))
    if missing_target:
        print("\nfirst missing portal targets:")
        for (mid, name) in sorted(missing_target)[:15]:
            print("  %s -> %s" % (mid, name))
    if missing_mob:
        print("\nmobs a field spawns but the server does not have:")
        for name, count in missing_mob.most_common(15):
            print("  %s in %d fields" % (name, count))
    if drop_item_missing:
        print("\nfirst drop items with no image:")
        print("  " + " ".join(str(i) for i in drop_item_missing[:15]))


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Pre-Big Bang balance for wz data that came from a modern set.

`derive` measures the server's own v83 mob table (`cosmic/wz/Mob.wz`) and writes
the per-level medians of the stats that decide a fight into
`data/balance/prebb.json`. Only field mobs count (ids below 900000): the 9xxxxxx
range is event, PQ and test content whose numbers were never part of the game's
curve. Bosses are measured as a multiplier over the same-level field mob.

`apply` rewrites mob images that were converted from a modern `.nx` so their
stats are the pre-Big Bang values for their level: a level 30 mob from 2014
hits, takes and rewards like a level 30 mob from v83.

    python3 scripts/prebb.py derive --mob-wz cosmic/wz/Mob.wz
    python3 scripts/prebb.py apply  --mobs data/server-wz/Mob.wz

`apply` keeps the level, the body, the attacks, the element and the drops of
the modern mob; only hp, exp, damage, accuracy, avoidance and defences move.
"""

import argparse
import glob
import json
import os
import statistics
import sys
import xml.etree.ElementTree as ET

STATS = ("maxHP", "exp", "PADamage", "MADamage", "PDDamage", "MDDamage", "acc", "eva")

# Mob ids are seven digits. 88xxxxx is expedition/boss body content and 9xxxxxx
# is event, party quest and test content; neither follows the field mob curve, so
# the table is measured from field mobs (which include 81xxxxx Leafre and
# 86xxxxx Temple of Time) and bosses are a measured multiplier over it.
FIELD_MOB_LIMIT = 8800000


def read_int(info, name, default=0):
    node = info.find("int[@name='%s']" % name)
    if node is None:
        return default
    try:
        return int(node.get("value"))
    except (TypeError, ValueError):
        return default


def is_boss(info):
    return read_int(info, "boss", 0) != 0


def mob_id(filename):
    head = os.path.basename(filename).split(".")[0]
    return int(head) if head.isdigit() else None


def xml_mobs(path):
    """Yield (name, info dict) for every mob image in a Mob.wz XML directory."""
    for filename in sorted(glob.glob(os.path.join(path, "*.img.xml"))):
        try:
            root = ET.parse(filename).getroot()
        except ET.ParseError:
            continue
        info = root.find("imgdir[@name='info']")
        if info is None:
            continue
        values = {stat: read_int(info, stat) for stat in STATS}
        values["boss"] = 1 if is_boss(info) else 0
        yield os.path.basename(filename), values, None


def nx_mobs(path):
    """Yield (name, info dict) for every mob image in a Mob.nx file."""
    from nxread import Nx

    nx = Nx(path)
    for index, name in nx.children(0):
        info = None
        for child, child_name in nx.children(index):
            if child_name == "info":
                info = child
                break
        if info is None:
            continue
        values = {}
        for child, child_name in nx.children(info):
            value = nx.value(child)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                values[child_name] = int(value)
        yield name, values, nx


def mob_table(source):
    """{level: {stat: value}} plus boss multipliers, measured from a mob set."""
    samples = {}
    bosses = []
    reader = nx_mobs if source.endswith(".nx") else xml_mobs
    seen = 0
    for name, values, _ in reader(source):
        ident = mob_id(name)
        if ident is None:
            continue
        level = int(values.get("level", 0))
        if level <= 0:
            continue
        stats = {stat: int(values.get(stat, 0)) for stat in STATS}
        if ident >= FIELD_MOB_LIMIT:
            if values.get("boss") and level >= 10:
                bosses.append((level, stats))
            continue
        seen += 1
        samples.setdefault(level, []).append(stats)
    print("measured %d field mobs in %s" % (seen, source))

    levels = {}
    for level in sorted(samples):
        rows = samples[level]
        row = {}
        for stat in STATS:
            values = [r[stat] for r in rows if r[stat] > 0]
            row[stat] = int(statistics.median(values)) if values else 0
        levels[level] = row

    hp_ratios = []
    exp_ratios = []
    for level, stats in bosses:
        normal = levels.get(level)
        if not normal:
            continue
        if normal["maxHP"] > 0 and stats["maxHP"] > 0:
            hp_ratios.append(stats["maxHP"] / normal["maxHP"])
        if normal["exp"] > 0 and stats["exp"] > 0:
            exp_ratios.append(stats["exp"] / normal["exp"])

    def clamp(values, low, high, default):
        if not values:
            return default
        return round(min(max(statistics.median(values), low), high), 2)

    return {
        "source": "v83 field mobs (ids below 8800000)",
        "boss": {
            "hp": clamp(hp_ratios, 1.0, 200.0, 20.0),
            "exp": clamp(exp_ratios, 1.0, 200.0, 20.0),
        },
        "levels": {str(level): row for level, row in levels.items()},
    }


def lookup(table, level):
    levels = table["levels"]
    top = max(int(value) for value in levels)
    level = min(max(level, 1), top)
    if str(level) in levels:
        return dict(levels[str(level)])
    lower = max(int(value) for value in levels if int(value) <= level)
    return dict(levels[str(lower)])


def set_int(info, name, value):
    node = info.find("int[@name='%s']" % name)
    if node is None:
        node = ET.SubElement(info, "int", {"name": name})
    node.set("value", str(int(value)))


def normalise(info):
    """Make a modern mob image readable by the v83 server.

    `mobType` is a string such as "1N" in the modern set and an int here;
    `maxMP`, `undead` and `eva` were dropped when the field was renamed.
    """
    node = info.find("int[@name='mobType']")
    if node is None:
        node = ET.SubElement(info, "int", {"name": "mobType"})
        node.set("value", "0")
    elif not (node.get("value") or "").lstrip("-").isdigit():
        digits = "".join(ch for ch in (node.get("value") or "") if ch.isdigit())
        node.set("value", digits or "0")
    for name in ("maxMP", "undead", "eva", "PDDamage", "MDDamage"):
        if info.find("int[@name='%s']" % name) is None:
            set_int(info, name, 0)


def apply_table(mobs_dir, table, dry_run):
    paths = sorted(glob.glob(os.path.join(mobs_dir, "*.img.xml")))
    changed = 0
    bosses = 0
    above = 0
    examples = []
    top = max(int(value) for value in table["levels"])
    multipliers = table["boss"]
    for path in paths:
        tree = ET.parse(path)
        info = tree.getroot().find("imgdir[@name='info']")
        if info is None:
            continue
        level = read_int(info, "level")
        if level <= 0:
            continue
        boss = is_boss(info)
        target = lookup(table, level)
        if boss:
            target["maxHP"] = int(round(target["maxHP"] * multipliers["hp"]))
            target["exp"] = int(round(target["exp"] * multipliers["exp"]))
            bosses += 1
        before = {stat: read_int(info, stat) for stat in STATS}
        normalise(info)
        for stat, value in target.items():
            set_int(info, stat, value)
        if level > top:
            above += 1
        if before != target:
            changed += 1
            if len(examples) < 3:
                examples.append("%s (lv %d%s): hp %d -> %d, exp %d -> %d"
                                % (os.path.basename(path)[:-8], level,
                                   ", boss" if boss else "",
                                   before["maxHP"], target["maxHP"],
                                   before["exp"], target["exp"]))
        if not dry_run:
            ET.indent(tree, space="  ")
            tree.write(path, encoding="UTF-8", xml_declaration=True)

    print("%d mob images, %d rebalanced to the pre-BB table (%d bosses)%s"
          % (len(paths), changed, bosses, ", dry run" if dry_run else ""))
    if above:
        print("%d of them are above level %d and got the top of the table" % (above, top))
    for line in examples:
        print("  " + line)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)

    derive = sub.add_parser("derive", help="measure a complete v83 mob set into the prebb table")
    derive.add_argument("--source", default="downloads/wz-v83/83/Mob.nx",
                        help="Mob.nx or a Mob.wz XML directory")
    derive.add_argument("--out", default="data/balance/prebb.json")

    apply_ = sub.add_parser("apply", help="rewrite modern mob images to that table")
    apply_.add_argument("--mobs", required=True)
    apply_.add_argument("--table", default="data/balance/prebb.json")
    apply_.add_argument("--dry-run", action="store_true")

    args = parser.parse_args()

    if args.command == "derive":
        table = mob_table(args.source)
        os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as handle:
            json.dump(table, handle, indent=1, sort_keys=True)
            handle.write("\n")
        levels = table["levels"]
        top = max(int(value) for value in levels)
        print("wrote %s: %d levels (1-%d), boss x%.2f hp, x%.2f exp"
              % (args.out, len(levels), top, table["boss"]["hp"], table["boss"]["exp"]))
        for level in (1, 10, 30, 50, 70, 100):
            row = levels.get(str(level))
            if row:
                print("  lv %-3d hp %-7d exp %-6d pad %-5d acc %-4d eva %d"
                      % (level, row["maxHP"], row["exp"], row["PADamage"], row["acc"], row["eva"]))
        return 0

    with open(args.table, encoding="utf-8") as handle:
        table = json.load(handle)
    apply_table(args.mobs, table, args.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())

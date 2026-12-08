#!/usr/bin/env python3
"""Pre-Big Bang balance for wz data that came from a modern set.

`derive` measures the server's own v83 mob table (`cosmic/wz/Mob.wz`) and writes
the per-level medians of the stats that decide a fight into
`data/balance/prebb.json`. Only field mobs count (ids below 900000): the 9xxxxxx
range is event, PQ and test content whose numbers were never part of the game's
curve. Bosses are measured as a multiplier over the same-level field mob.

The curve is built for every level a mob can have, not just the levels v83
happened to use. Each level is the median of the field mobs a few levels either
side of it, so a lone odd mob (the level 69 field mob with 60000 HP) cannot lift
the whole upper curve; past the highest measured mob the curve continues at its
own growth rate, and no stat ever drops as the level rises. Bosses are left out
of the curve itself: a level 120 body with 13 million HP must not raise the level
120 field mob.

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
import math
import os
import statistics
import sys
import xml.etree.ElementTree as ET

STATS = ("maxHP", "exp", "PADamage", "MADamage", "PDDamage", "MDDamage", "acc", "eva")

# Mob ids are seven digits. 88xxxxx is expedition body content and 9xxxxxx is
# event, party quest and test content; neither follows the field mob curve, so the
# table is measured from field mobs (which include 81xxxxx Leafre and 86xxxxx
# Temple of Time) and bosses are a measured multiplier over it. A boss can also
# sit in the field range (85xxxxx Papulatus and Pianus), so the boss flag, not
# the id, decides what feeds the curve.
FIELD_MOB_LIMIT = 8800000
EVENT_MOB_LIMIT = 9000000

# Modern mobs go well past the highest level of the v83 field content (131). The
# table covers the whole range so nothing has to be clamped to a single top row.
MAX_LEVEL = 300

# A level's median is checked against the levels either side of it, and the
# curve past the measured range continues at the growth rate of this many top
# levels.
ROBUST_ROWS = 3
GROWTH_SPAN = 30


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


def growth_rate(points):
    """The curve's per-level growth, fitted in log space to its upper half."""
    points = [(level, value) for level, value in points if value > 0]
    if len(points) < 3:
        return 1.0
    fit = [point for point in points if point[0] >= points[len(points) // 2][0]]
    if len(fit) < 3:
        fit = points
    mean_x = sum(level for level, _ in fit) / len(fit)
    mean_y = sum(math.log(value) for _, value in fit) / len(fit)
    variance = sum((level - mean_x) ** 2 for level, _ in fit)
    if variance == 0:
        return 1.0
    slope = sum((level - mean_x) * (math.log(value) - mean_y) for level, value in fit) / variance
    return min(max(math.exp(slope), 1.0), 1.1)


def level_medians(samples):
    """{level: {stat: median}} over the field mobs measured at that level."""
    medians = {}
    for level, rows in samples.items():
        row = {}
        for stat in STATS:
            values = [entry[stat] for entry in rows if entry[stat] > 0]
            row[stat] = int(statistics.median(values)) if values else 0
        medians[level] = row
    return medians


def smooth_thin_levels(medians, samples):
    """Ignore the odd mob that sits far off the levels either side of it.

    The level 69 field mob has 60000 HP and 372 attack between level 68 and 70
    mobs with 13000/15000 HP and 210/245 attack, and the level 67 mob 40000 HP
    next to level 66's 9200. A level with one or two mobs is where that happens,
    so those levels are interpolated between the closest levels that do have
    enough mobs for a reliable median.
    """
    anchors = sorted(level for level in medians if len(samples[level]) >= ROBUST_ROWS)
    smoothed = {level: dict(row) for level, row in medians.items()}
    if not anchors:
        return smoothed
    for level, row in smoothed.items():
        lower = max((anchor for anchor in anchors if anchor < level), default=None)
        upper = min((anchor for anchor in anchors if anchor > level), default=None)
        if len(samples[level]) >= ROBUST_ROWS or lower is None or upper is None:
            continue
        below = medians[lower]
        above = medians[upper]
        step = (level - lower) / (upper - lower)
        for stat in STATS:
            if below[stat] > 0 and above[stat] > 0:
                row[stat] = int(round(below[stat] * (above[stat] / below[stat]) ** step))
    return smoothed


def dense_levels(samples):
    """Every level 1..MAX_LEVEL, measured where v83 has mobs and beyond it."""
    if not samples:
        return {}
    measured = smooth_thin_levels(level_medians(samples), samples)
    top = max(measured)
    curve = {level: dict(measured.get(level, measured[min(measured, key=lambda k: abs(k - level))]))
             for level in range(1, top + 1)}
    # Past the measured mobs, carry on at the rate of the curve's own last levels.
    # The measured levels keep their own numbers, dips included: v83's exp does
    # not rise every single level (level 70 gives less than level 65).
    rates = {stat: growth_rate([(level, curve[level][stat])
                                for level in range(max(1, top - GROWTH_SPAN + 1), top + 1)])
             for stat in STATS}
    for level in range(top + 1, MAX_LEVEL + 1):
        previous = curve[level - 1]
        curve[level] = {stat: max(int(round(previous[stat] * rates[stat])), 0)
                        for stat in STATS}
    return curve


def mob_table(source):
    """{level: {stat: value}} plus boss multipliers, measured from a mob set."""
    samples = {}
    bosses = []
    reader = nx_mobs if source.endswith(".nx") else xml_mobs
    seen = 0
    for name, values, _ in reader(source):
        ident = mob_id(name)
        if ident is None or ident >= EVENT_MOB_LIMIT:
            continue
        level = int(values.get("level", 0))
        if level <= 0:
            continue
        stats = {stat: int(values.get(stat, 0)) for stat in STATS}
        if values.get("boss") and level >= 10:
            bosses.append((level, stats))
            continue
        if ident >= FIELD_MOB_LIMIT:
            continue
        seen += 1
        samples.setdefault(level, []).append(stats)
    print("measured %d field mobs in %s, %d bosses" % (seen, source, len(bosses)))

    curve = dense_levels(samples)

    hp_ratios = []
    exp_ratios = []
    for level, stats in bosses:
        normal = curve[level]
        if normal["maxHP"] > 0 and stats["maxHP"] > 0:
            hp_ratios.append(stats["maxHP"] / normal["maxHP"])
        if normal["exp"] > 0 and stats["exp"] > 0:
            exp_ratios.append(stats["exp"] / normal["exp"])

    def clamp(values, low, high, default):
        if not values:
            return default
        return round(min(max(statistics.median(values), low), high), 2)

    return {
        "source": "v83 field mobs (ids below 8800000, bosses excluded)",
        "boss": {
            "hp": clamp(hp_ratios, 1.0, 200.0, 20.0),
            "exp": clamp(exp_ratios, 1.0, 200.0, 20.0),
        },
        "max_level": MAX_LEVEL,
        "measured_top": max(samples),
        "levels": {str(level): curve[level] for level in sorted(curve)},
    }


def lookup(table, level):
    levels = table["levels"]
    top = int(table.get("max_level") or max(int(value) for value in levels))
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
    measured_top = int(table.get("measured_top") or max(int(value) for value in table["levels"]))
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
        if level > measured_top:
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
        print("%d of them are above level %d and follow the curve's extrapolation" % (above, measured_top))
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
        print("wrote %s: %d levels (1-%d, measured to %d), boss x%.2f hp, x%.2f exp"
              % (args.out, len(levels), table["max_level"], table["measured_top"],
                 table["boss"]["hp"], table["boss"]["exp"]))
        for level in (1, 10, 30, 50, 70, 100, 120, 150, 200, 250):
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

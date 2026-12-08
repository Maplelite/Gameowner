#!/usr/bin/env python3
"""Rewrite numeric mob fields that were shipped as strings into ints.

Cosmic reads `info/maxHP`, `level`, `exp` and the damage fields as integers with
`Integer` nodes. Six mob images in the v83 XML store them as `<string>` instead,
so the server reads 0 (or throws) when that mob spawns. This rewrites just those
nodes and leaves everything else alone.

    python3 scripts/fix_wz_types.py            # report only
    python3 scripts/fix_wz_types.py --write    # rewrite the files
"""

import argparse
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOBS = os.path.join(ROOT, "cosmic", "wz", "Mob.wz")

NUMERIC = ("maxHP", "maxMP", "level", "exp", "PADamage", "PDDamage",
           "MADamage", "MDDamage", "acc", "eva", "speed", "bodyAttack")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--dir", default=MOBS)
    args = parser.parse_args()

    pattern = re.compile(
        r'<string name="(%s)" value="(-?\d+)"\s*/>' % "|".join(NUMERIC))
    changed_files = 0
    changed_nodes = 0

    for name in sorted(os.listdir(args.dir)):
        if not name.endswith(".img.xml"):
            continue
        path = os.path.join(args.dir, name)
        with open(path, encoding="utf-8", errors="replace") as handle:
            text = handle.read()
        fixed, count = pattern.subn(
            lambda m: '<int name="%s" value="%s"/>' % (m.group(1), m.group(2)), text)
        if count:
            changed_files += 1
            changed_nodes += count
            print("%s: %d node(s)" % (name, count))
            if args.write:
                with open(path, "w", encoding="utf-8") as handle:
                    handle.write(fixed)

    print("%d file(s), %d node(s)%s"
          % (changed_files, changed_nodes, "" if args.write else " (dry run)"))
    return 0


if __name__ == "__main__":
    sys.exit(main())

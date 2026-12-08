#!/usr/bin/env python3
"""Small helpers for finding content in a `.nx` file and reading it back.

    python3 scripts/nxcontent.py locate --nx web-client/assets/Map.nx --id 101030404
        -> Map/Map1/101030404.img

    python3 scripts/nxcontent.py life --xml data/server-wz/Map.wz/Map/Map1/101030404.img.xml
        -> mob 100100
           npc 1012100
"""

import argparse
import os
import sys
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nxread import Nx  # noqa: E402


def locate(args):
    nx = Nx(args.nx)
    wanted = "%d.img" % args.id
    parent = args.under or ""
    start = nx.resolve(parent) if parent else 0
    if start is None:
        print("no %s in %s" % (parent, args.nx), file=sys.stderr)
        return 1
    for child, name in nx.children(start):
        if name == wanted:
            print("%s/%s" % (parent, name) if parent else name)
            return 0
        for grandchild, grandname in nx.children(child):
            if grandname == wanted:
                path = "/".join(part for part in (parent, name, grandname) if part)
                print(path)
                return 0
    print("no image %s under %s in %s" % (wanted, parent or "/", args.nx), file=sys.stderr)
    return 1


def life(args):
    root = ET.parse(args.xml).getroot()
    found = False
    for entry in root.findall("imgdir[@name='life']/imgdir"):
        kind = entry.find("string[@name='type']")
        ident = entry.find("string[@name='id']")
        if kind is None or ident is None:
            continue
        label = {"m": "mob", "n": "npc", "s": "npc"}.get(kind.get("value"), kind.get("value"))
        print("%s %s" % (label, ident.get("value")))
        found = True
    if not found:
        print("no life entries in %s" % args.xml, file=sys.stderr)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)

    loc = sub.add_parser("locate", help="print the path of an image inside an nx file")
    loc.add_argument("--nx", required=True)
    loc.add_argument("--id", type=int, required=True)
    loc.add_argument("--under", help="only look one level below this path, e.g. Map")

    lif = sub.add_parser("life", help="print the mobs and npcs a converted map spawns")
    lif.add_argument("--xml", required=True)

    args = parser.parse_args()
    return locate(args) if args.command == "locate" else life(args)


if __name__ == "__main__":
    sys.exit(main())

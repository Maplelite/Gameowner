#!/usr/bin/env python3
"""Work with data/classes/<class>.json.

    python3 scripts/classdata.py check data/classes/mercedes.json
    python3 scripts/classdata.py icons data/classes/mercedes.json \
        downloads/v154full/Skill.nx data/classes/icons

A class file lists its job tiers and skills. Skill ids are v83 style: the job
image a skill lives in is id / 10000 (23101001 -> 2310.img), which is what the
client derives and what the server's Skill.wz directory layout expects. wzId
records the modern skill the icon and name came from.
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from nxread import Nx  # noqa: E402

TYPES = {"attack", "passive", "buff", "partyBuff", "heal", "summon"}


def skills(data):
    for tier in data["tiers"]:
        for skill in tier["skills"]:
            yield tier, skill


def check(path):
    data = json.loads(pathlib.Path(path).read_text())
    seen = set()
    problems = []
    for tier, skill in skills(data):
        job = tier["jobId"]
        if skill["id"] // 10000 != job:
            problems.append("%s: id %d is not in job %d" % (skill["name"], skill["id"], job))
        if skill["id"] in seen:
            problems.append("%s: duplicate id %d" % (skill["name"], skill["id"]))
        seen.add(skill["id"])
        if skill["type"] not in TYPES:
            problems.append("%s: unknown type %s" % (skill["name"], skill["type"]))
        if skill["type"] in ("attack", "summon"):
            for key in ("lines", "mobs", "damage"):
                if key not in skill:
                    problems.append("%s: attack skill without %s" % (skill["name"], key))
    print("%s: %d tiers, %d skills" % (path, len(data["tiers"]), len(seen)))
    for problem in problems:
        print("  problem:", problem)
    return not problems


def icons(path, nx_path, out_dir):
    data = json.loads(pathlib.Path(path).read_text())
    nx = Nx(nx_path)
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    written = 0
    for _, skill in skills(data):
        wz = skill.get("wzId")
        if not wz:
            print("  no wzId for", skill["name"])
            continue
        source = "%d.img/skill/%d/icon" % (wz // 10000, wz)
        index = nx.resolve(source)
        if index is None:
            print("  missing icon for %s (%s)" % (skill["name"], source))
            continue
        png = nx.bitmap_png(index)
        if png is None:
            print("  bitmap unreadable for %s (%s)" % (skill["name"], source))
            continue
        target = out / ("%d.png" % skill["id"])
        target.write_bytes(png)
        written += 1
        print("  %-24s %s <- %s" % (skill["name"], target.name, source))
    print("wrote %d icons to %s" % (written, out))


def main():
    command = sys.argv[1]
    if command == "check":
        sys.exit(0 if check(sys.argv[2]) else 1)
    if command == "icons":
        icons(sys.argv[2], sys.argv[3], sys.argv[4])
        return
    raise SystemExit(__doc__)


if __name__ == "__main__":
    main()

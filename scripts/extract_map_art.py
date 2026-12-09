#!/usr/bin/env python3
"""Write the map art PNGs out of a Map.nx file.

Every bitmap under `Tile/`, `Obj/` and `Back/` becomes one PNG, at its natural
size, with transparency kept:

    art/tile/<set>/<unit>/<frame>.png
    art/obj/<set>/<group>/<image>/<frame>.png
    art/back/<set>/<image>/<frame>.png

`art/index.json` lists them. The script only adds what is missing, so a run
after the game files changed costs a few seconds:

    python3 scripts/extract_map_art.py                  # add missing files
    python3 scripts/extract_map_art.py --force          # rewrite all files
    python3 scripts/extract_map_art.py --only back      # backgrounds only
    python3 scripts/extract_map_art.py --only back --used

`--used` leaves out an image that no map in Map.nx places. Backgrounds need it:
the whole `Back/` tree is 5.6 GB of pixels, and about half of it is unused.

Run `map_usage.py` afterwards to add the type and the regions to the new
entries.

Needs `scripts/nxread.py` and the LZ4 shared library (`liblz4.so.1`).
"""

import argparse
import json
import os
import sys
import time
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import map_usage  # noqa: E402
from nxread import Nx  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_NX = os.path.join(ROOT, "web-client", "assets", "Map.nx")
ART = os.path.join(ROOT, "art")

# kind -> folder in Map.nx
FOLDERS = {"tile": "Tile", "obj": "Obj", "back": "Back"}

_NX = None         # set in each worker by init()


def init(path):
    global _NX
    _NX = Nx(path)


def bare(name):
    return name[:-4] if name.endswith(".img") else name


def bitmaps(nx, index, path=()):
    """Every bitmap below a node, as (path parts, node index)."""
    for child, name in nx.children(index):
        parts = path + (name,)
        if nx.node(child)[3] == 5:
            yield parts, child
        elif nx.node(child)[3] == 0:
            for found in bitmaps(nx, child, parts):
                yield found


def frames(kind, parts):
    """Path parts that end in a frame name.

    A background still is one bitmap named after its image number, so it sits
    one level up from the frames of an animation. Give it the frame name "0".
    """
    if kind == "back" and len(parts) == 3:
        return parts + ("0",)
    return parts


def used_keys(nx, kinds):
    """kind -> the keys that some map places, from the map data."""
    keys = {kind: set() for kind in kinds}
    for _, node in map_usage.map_nodes(nx).items():
        tiles, objs, backs = map_usage.map_references(nx, node)
        for kind, found in (("tile", tiles), ("obj", objs), ("back", backs)):
            if kind in keys:
                keys[kind].update(map_usage.usage_key(kind, key.split("/"))
                                  for key in found)
    return keys


def follow_source(nx, node, limit=4):
    """The node that holds the pixels when this canvas is a link.

    A WZ canvas can point at another canvas with a `source` string and keep an
    empty picture of the same size. NoLifeWzToNx writes that empty picture, so
    without this step every linked tile, object and background comes out
    transparent. Only a source of the same size is followed, so a small
    placeholder cannot pull in a large picture by mistake.
    """
    for _ in range(limit):
        found = {name: child for child, name in nx.children(node)}
        source = found.get("source")
        if source is None or nx.node(source)[3] != 3:
            return node
        path = nx.value(source)
        target = nx.resolve(path)
        if target is None and path.startswith("Map/"):
            target = nx.resolve(path[4:])
        if target is None or nx.node(target)[3] != 5:
            return node
        _, width, height = nx.value(node)
        _, target_width, target_height = nx.value(target)
        if (width, height) != (target_width, target_height):
            return node
        node = target
    return node


def write(job):
    """Write one bitmap. Returns (relative file, entry or None, error or None)."""
    (parts, node, kind, out_dir, force) = job
    rel = "/".join((kind,) + parts) + ".png"
    dst = os.path.join(out_dir, rel)
    try:
        if _NX.node(node)[3] != 5:
            return rel, None, 0, None
        node = follow_source(_NX, node)
        _, width, height = _NX.value(node)
        entry = {
            "kind": kind,
            "file": rel,
            "image": parts[-2],
            "group": "/".join(parts[:-2]),
            "frame": parts[-1],
            "width": width,
            "height": height,
        }
        # A file on disk is not written again, but it still gets its entry.
        if not force and os.path.exists(dst):
            return rel, entry, 0, None
        data = _NX.bitmap_png(node)
        if data is None:
            return rel, None, "%s: cannot read the bitmap" % rel
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst, "wb") as handle:
            handle.write(data)
        return rel, entry, len(data), None
    except Exception as error:              # noqa: BLE001 - report, do not stop
        return rel, None, 0, "%s: %s" % (rel, error)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--nx", default=DEFAULT_NX)
    parser.add_argument("--art", default=ART)
    parser.add_argument("--only", default="tile,obj,back",
                        help="comma separated kinds: tile, obj, back")
    parser.add_argument("--used", action="store_true",
                        help="only images that a map places")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("-j", "--jobs", type=int, default=4)
    args = parser.parse_args()

    kinds = [k.strip() for k in args.only.split(",") if k.strip()]
    unknown = [k for k in kinds if k not in FOLDERS]
    if unknown:
        raise SystemExit("unknown kind: " + ", ".join(unknown))

    index_path = os.path.join(args.art, "index.json")
    if os.path.exists(index_path):
        with open(index_path, encoding="utf-8") as handle:
            index = json.load(handle)
    else:
        index = {"source": os.path.basename(args.nx), "images": []}

    nx = Nx(args.nx)
    used = used_keys(nx, kinds) if args.used else {}

    jobs = []
    skipped = 0
    for kind in kinds:
        root = nx.resolve(FOLDERS[kind])
        if root is None:
            raise SystemExit("%s not found in %s" % (FOLDERS[kind], args.nx))
        for parts, node in bitmaps(nx, root):
            # A tile is set/unit/frame; an object or a background has one more.
            if len(parts) < 3:
                skipped += 1
                continue
            parts = frames(kind, parts)
            key = map_usage.usage_key(kind, parts[:-1])
            if args.used and key not in used.get(kind, ()):
                skipped += 1
                continue
            jobs.append((parts, node, kind, args.art, args.force))

    started = time.time()
    with Pool(args.jobs, initializer=init, initargs=(args.nx,)) as pool:
        results = pool.map(write, jobs, chunksize=8)

    failed = [error for *_, error in results if error]
    fresh = {rel: entry for rel, entry, _, _ in results if entry is not None}
    total = sum(size for _, _, size, _ in results)
    written = sum(1 for _, _, size, _ in results if size)

    # Entries of the other kinds stay as they are, and an image that was
    # already there keeps the entry it had.
    old = {entry["file"]: entry for entry in index["images"]}
    images = []
    for entry in index["images"]:
        if entry["kind"] in kinds:
            continue
        images.append(entry)
    for rel, _, _, _ in results:
        entry = fresh.get(rel) or old.get(rel)
        if entry is not None:
            images.append(entry)
    images.sort(key=lambda e: e["file"])

    index["images"] = images
    if "source" not in index:
        index["source"] = os.path.basename(args.nx)
    os.makedirs(args.art, exist_ok=True)
    with open(index_path, "w", encoding="utf-8") as handle:
        json.dump(index, handle, separators=(",", ":"))
        handle.write("\n")

    print("%s: %d files, %d written, %d already there, %d left out, %.1f MB, %.0fs"
          % (", ".join(kinds), len(results), written, len(results) - written - len(failed),
             skipped, total / 1e6, time.time() - started))
    print("index: %d images, %.1f MB" % (len(images), os.path.getsize(index_path) / 1e6))
    for error in failed[:5]:
        print("  " + error)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())

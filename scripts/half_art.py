#!/usr/bin/env python3
"""Write a half size copy of the map art, for fields that use 16x16 tiles.

The art in `art/` is at the size the game stores it, for 32x32 tiles. This
copies every PNG to `art16/` at half width and half height, with the same
folder layout, and writes `art16/index.json` with the new sizes, plus the type
and region tags copied from `art/index.json`.

It needs Pillow. In this workspace Pillow lives in `downloads/venv`:

    downloads/venv/bin/python scripts/half_art.py
    downloads/venv/bin/python scripts/half_art.py --scale 0.5 --force
"""

import argparse
import json
import os
import sys
import time
from multiprocessing import Pool

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "art")


def half(job):
    (src, dst, scale, force) = job
    if not force and os.path.exists(dst):
        with Image.open(dst) as done:
            return dst, done.size[0], done.size[1], 0, None
    try:
        with Image.open(src) as img:
            width, height = img.size
            size = (max(1, round(width * scale)), max(1, round(height * scale)))
            # BOX averages each block of pixels; it keeps colours flat, which
            # suits pixel art better than a smoothing filter.
            small = img.resize(size, Image.Resampling.BOX)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            small.save(dst, format="PNG", optimize=False)
        return dst, size[0], size[1], os.path.getsize(dst), None
    except Exception as error:              # noqa: BLE001 - report, do not stop
        return dst, 0, 0, 0, "%s: %s" % (src, error)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--src", default=ART)
    parser.add_argument("--out", default=os.path.join(ROOT, "art16"))
    parser.add_argument("--scale", type=float, default=0.5)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("-j", "--jobs", type=int, default=8)
    args = parser.parse_args()

    index_path = os.path.join(args.src, "index.json")
    with open(index_path, encoding="utf-8") as handle:
        index = json.load(handle)

    jobs = []
    for entry in index["images"]:
        src = os.path.join(args.src, entry["file"])
        dst = os.path.join(args.out, entry["file"])
        jobs.append((src, dst, args.scale, args.force))

    started = time.time()
    with Pool(args.jobs) as pool:
        results = pool.map(half, jobs, chunksize=64)

    sizes = {path: (w, h) for path, w, h, _, _ in results}
    failed = [error for *_, error in results if error]
    written = sum(1 for *_, size, _ in results if size)
    total = sum(size for *_, size, _ in results)

    images = []
    for entry in index["images"]:
        width, height = sizes.get(os.path.join(args.out, entry["file"]), (0, 0))
        if not width:
            continue
        row = dict(entry, width=width, height=height)
        images.append(row)

    out_index = {
        "source": index.get("source", "Map.nx"),
        "scale": args.scale,
        "images": images,
    }
    if "regions" in index:
        out_index["regions"] = index["regions"]
    if "types" in index:
        out_index["types"] = index["types"]

    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as handle:
        json.dump(out_index, handle, separators=(",", ":"))
        handle.write("\n")

    print("%d images, %d new files, %.1f MB, %d failed, %.0fs"
          % (len(images), written, total / 1e6, len(failed), time.time() - started))
    for error in failed[:5]:
        print("  " + error)
    print("index: %s" % os.path.join(args.out, "index.json"))
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())

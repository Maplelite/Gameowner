#!/usr/bin/env python3
"""Resize the map art onto a 32x32 tile grid.

MapleStory ground tiles are 90x60 pixels and sit on a 90x60 lattice, so a
32x32 grid needs two different factors:

    width  x 32/90 = 35.5556%
    height x 32/60 = 53.3333%

Tiles and objects get the same two factors. That keeps an object on the same
spot of ground as before, which uniform scaling would not. Resampling is
nearest neighbour, so pixel art keeps hard edges.

Slope tiles (`slLU`, `slRU`, `slLD`, `slRD`) are cut to the cell first. A slope
image is taller than 60 pixels because it also draws the dirt below the ramp,
and that part lands in the cell under the ramp. Cut, the ramp is 32x32 and
still crosses the cell corner to corner. `--crop none` keeps the extra.

    downloads/venv/bin/python scripts/grid_art.py            # art -> art32
    downloads/venv/bin/python scripts/grid_art.py --force

Needs Pillow (in `downloads/venv`).
"""

import argparse
import json
import os
import sys
import time
from multiprocessing import Pool

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TILE_W, TILE_H = 90, 60      # the source tile size
GRID = 32                    # the target tile size


def cell_box(width, height, unit):
    """The part of a slope image that is inside its own cell."""
    if not unit.startswith("sl"):
        return None
    cells = max(1, round(width / TILE_W))
    box_h = cells * TILE_H
    if height <= box_h:
        return None
    return (0, 0, width, box_h)


def resize(job):
    (src, dst, sx, sy, force, crop, unit) = job
    if not force and os.path.exists(dst):
        with Image.open(dst) as done:
            return dst, done.size[0], done.size[1], 0, None
    try:
        with Image.open(src) as img:
            if crop != "none":
                box = cell_box(img.width, img.height, unit)
                if box:
                    img = img.crop(box)
            size = (max(1, round(img.width * sx)), max(1, round(img.height * sy)))
            small = img.resize(size, Image.Resampling.NEAREST)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            small.save(dst, format="PNG")
        return dst, size[0], size[1], os.path.getsize(dst), None
    except Exception as error:              # noqa: BLE001 - report, do not stop
        return dst, 0, 0, 0, "%s: %s" % (src, error)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--src", default=os.path.join(ROOT, "art"))
    parser.add_argument("--out", default=os.path.join(ROOT, "art32"))
    parser.add_argument("--tile", type=int, default=GRID, help="target tile size")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--crop", choices=["slopes", "none"], default="slopes",
                        help="cut slope tiles to their cell (default) or keep the extra art")
    parser.add_argument("-j", "--jobs", type=int, default=8)
    args = parser.parse_args()

    sx = args.tile / TILE_W
    sy = args.tile / TILE_H

    with open(os.path.join(args.src, "index.json"), encoding="utf-8") as handle:
        index = json.load(handle)

    jobs = [(os.path.join(args.src, e["file"]), os.path.join(args.out, e["file"]), sx, sy,
             args.force, args.crop, e["file"].split("/")[2] if e["file"].startswith("tile/") else "")
            for e in index["images"]]

    started = time.time()
    with Pool(args.jobs) as pool:
        results = pool.map(resize, jobs, chunksize=64)

    sizes = {path: (w, h) for path, w, h, _, _ in results}
    failed = [error for *_, error in results if error]
    written = sum(1 for *_, size, _ in results if size)
    total = sum(size for *_, size, _ in results)

    images = []
    for entry in index["images"]:
        width, height = sizes.get(os.path.join(args.out, entry["file"]), (0, 0))
        if width:
            images.append(dict(entry, width=width, height=height))

    out_index = {
        "source": index.get("source"),
        "tile": args.tile,
        "scale_x": round(sx, 6),
        "scale_y": round(sy, 6),
        "cropped": args.crop == "slopes",
        "images": images,
    }
    for key in ("regions", "types"):
        if key in index:
            out_index[key] = index[key]

    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as handle:
        json.dump(out_index, handle, separators=(",", ":"))
        handle.write("\n")

    print("tile %dx%d from %dx%d: width x%.4f, height x%.4f"
          % (args.tile, args.tile, TILE_W, TILE_H, sx, sy))
    print("%d images, %d new files, %.1f MB, %d failed, %.0fs"
          % (len(images), written, total / 1e6, len(failed), time.time() - started))
    for error in failed[:5]:
        print("  " + error)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())

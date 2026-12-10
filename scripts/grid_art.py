#!/usr/bin/env python3
"""Resize the map art onto a 16x16 tile grid, with smaller objects.

MapleStory ground tiles are 90x60 pixels and sit on a 90x60 lattice, so a
16x16 grid needs two different factors:

    width  x 16/90 = 17.7778%
    height x 16/60 = 26.6667%

The tiles get those two factors, so a `bsc` block is 16x16 and a ramp still
crosses its cell corner to corner. Objects get one factor on both axes, 25% by
default, so an object keeps its own shape instead of being squashed. Map
backgrounds take the same two factors, so they come out at the object size.
Use `--obj-scale` to change it.

`--src-tile` tells the script that the source is already on a grid of that
size, as `art-v83-32` is (it was built from the full size art at 32 px). Then
the tiles split the difference between the two grids and the objects come down
from 25% of the full size image, not from the already smaller file:

    --src-tile 32 --tile 16 --obj-scale 0.25
    tiles   x 16/32 = 50%
    objects x 25% * 90/32 = 70.3125%, y 25% * 60/32 = 46.875%

Resampling is nearest neighbour, so pixel art keeps hard edges.

Slope tiles (`slLU`, `slRU`, `slLD`, `slRD`) are cut to the cell first. A slope
image is taller than one cell because it also draws the dirt below the ramp,
and that part lands in the cell under the ramp. Cut, the ramp fills its cell.
`--crop none` keeps the extra.

A piece that is shorter than a cell, such as a grass cap (`enH0` is 39 px tall),
is drawn over the body of its own set. In the game the same cell also holds a
`bsc` block under the cap, and a map file has room for one tile per cell. Without
the body a cap leaves an empty band in its cell.

    downloads/venv/bin/python scripts/grid_art.py            # art -> art16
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
GRID = 16                    # the target tile size
OBJ_SCALE = 0.25             # object size as a part of the full size image


def cell_box(width, height, unit, cell_w, cell_h):
    """The part of a slope image that is inside its own cell."""
    if not unit.startswith("sl"):
        return None
    cells = max(1, round(width / cell_w))
    box_h = cells * cell_h
    if height <= box_h:
        return None
    return (0, 0, width, box_h)


def resize(job):
    (src, dst, sx, sy, force, crop, unit, cell_w, cell_h, body) = job
    if not force and os.path.exists(dst):
        with Image.open(dst) as done:
            return dst, done.size[0], done.size[1], 0, None
    try:
        with Image.open(src) as img:
            if crop != "none":
                box = cell_box(img.width, img.height, unit, cell_w, cell_h)
                if box:
                    img = img.crop(box)
            if body and img.height < cell_h:
                # A short piece sits on the body of its set, so its cell is
                # full and the ground has no seam under the cap.
                img = img.convert("RGBA")
                full = Image.new("RGBA", (img.width, cell_h), (0, 0, 0, 0))
                with Image.open(body) as base:
                    base = base.convert("RGBA").crop(
                        (0, 0, min(base.width, img.width), min(base.height, cell_h)))
                    full.alpha_composite(base, (0, 0))
                full.alpha_composite(img, (0, 0))
                img = full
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
    parser.add_argument("--out", default=os.path.join(ROOT, "art16"))
    parser.add_argument("--tile", type=int, default=GRID, help="target tile size")
    parser.add_argument("--obj-scale", type=float, default=OBJ_SCALE,
                        help="object size as a part of the full size image (0.25 = 25%%)")
    parser.add_argument("--src-tile", type=int, default=0,
                        help="grid size the source is already on (0 = full size art)")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--crop", choices=["slopes", "none"], default="slopes",
                        help="cut slope tiles to their cell (default) or keep the extra art")
    parser.add_argument("-j", "--jobs", type=int, default=8)
    args = parser.parse_args()

    if args.src_tile:
        # The source is on a square grid already, so both axes take one factor.
        tile_sx = tile_sy = args.tile / args.src_tile
        base_w = base_h = args.src_tile
        tile_w = tile_h = args.src_tile
    else:
        tile_sx = args.tile / TILE_W
        tile_sy = args.tile / TILE_H
        base_w, base_h = TILE_W, TILE_H
        tile_w, tile_h = TILE_W, TILE_H

    # Objects keep one size on both axes. A source on a smaller grid is a part
    # of the full size art already, so the factor is turned back into one.
    obj_sx = args.obj_scale * TILE_W / (args.src_tile or TILE_W)
    obj_sy = args.obj_scale * TILE_H / (args.src_tile or TILE_H)

    with open(os.path.join(args.src, "index.json"), encoding="utf-8") as handle:
        index = json.load(handle)

    jobs = []
    for e in index["images"]:
        is_tile = e["file"].startswith("tile/")
        sx, sy = (tile_sx, tile_sy) if is_tile else (obj_sx, obj_sy)
        unit = e["file"].split("/")[2] if is_tile else ""
        body = ""
        if is_tile and e["file"].split("/")[2] != "bsc":
            candidate = os.path.join(args.src, "tile", e["file"].split("/")[1], "bsc", "0.png")
            if os.path.exists(candidate):
                body = candidate
        jobs.append((os.path.join(args.src, e["file"]), os.path.join(args.out, e["file"]), sx, sy,
                     args.force, args.crop, unit, tile_w, tile_h, body))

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
        "obj_scale": args.obj_scale,
        "scale_x": round(tile_sx, 6),
        "scale_y": round(tile_sy, 6),
        "obj_scale_x": round(obj_sx, 6),
        "obj_scale_y": round(obj_sy, 6),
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
          % (args.tile, args.tile, int(base_w), int(base_h), tile_sx, tile_sy))
    print("objects at %g of full size: width x%.4f, height x%.4f"
          % (args.obj_scale, obj_sx, obj_sy))
    print("%d images, %d new files, %.1f MB, %d failed, %.0fs"
          % (len(images), written, total / 1e6, len(failed), time.time() - started))
    for error in failed[:5]:
        print("  " + error)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())

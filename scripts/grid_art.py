#!/usr/bin/env python3
"""Build the 32x32 tile set and scale the object art onto the same grid.

MapleStory ground art is cut into 11 pieces per set, each drawn at the top-left
corner of a 90x60 cell:

    bsc          the body of the ground, a full cell
    enH0         the grass top band, 90 wide and 10 to 55 tall
    enH1         the top band without grass, 90 wide and 16 to 55 tall
    enV0, enV1   the left and the right side of the ground, 15 to 39 wide
    edU, edD     grass and stone corner tufts, 20 to 84 wide
    slLU, slRU, slLD, slRD   the four ramps, 90 wide and 60 to 106 tall

Drawn one by one, a band or a side leaves the rest of the cell empty, and the
painted map shows gaps. So this script builds each complete cell first: it puts
the pieces on one 90x60 canvas, then shrinks the canvas to 32x32. Every tile it
writes is exactly 32x32 and fills its cell:

    body    the plain ground
    top     ground with grass on the surface
    ledge   ground with the grassless top band
    left    ground with its left side
    right   ground with its right side
    topL, topR, ledgeL, ledgeR   the top and the ledge with a side
    edgeU, edgeD                 the corner tufts over the ground
    slLU, slRU, slLD, slRD       the ramps

The ramps keep their empty sky above the surface, which is correct. All other
tiles cover the whole cell.

Width shrinks by 32/90 (35.5556%) and height by 32/60 (53.3333%), so every
piece keeps its place in the cell. Objects get the same two factors, so an
object stays on the same spot of ground. Resampling is nearest neighbour, so
pixel art keeps hard edges.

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
TILE_W, TILE_H = 90, 60      # the source cell
GRID = 32                    # the target cell

UNITS = ("bsc", "enH0", "enH1", "enV0", "enV1", "edU", "edD",
         "slLU", "slRU", "slLD", "slRD")

# variant name -> the pieces, in drawing order, and where the side ones go
# "R" means the piece sits on the right edge of the cell.
RECIPES = (
    ("body", (("bsc", 0),)),
    ("top", (("bsc", 0), ("enH0", 0))),
    ("ledge", (("bsc", 0), ("enH1", 0))),
    ("left", (("bsc", 0), ("enV0", 0))),
    ("right", (("bsc", 0), ("enV1", "R"))),
    ("topL", (("bsc", 0), ("enH0", 0), ("enV0", 0))),
    ("topR", (("bsc", 0), ("enH0", 0), ("enV1", "R"))),
    ("ledgeL", (("bsc", 0), ("enH1", 0), ("enV0", 0))),
    ("ledgeR", (("bsc", 0), ("enH1", 0), ("enV1", "R"))),
    ("edgeU", (("bsc", 0), ("edU", 0))),
    ("edgeD", (("bsc", 0), ("edD", 0))),
    ("slLU", (("slLU", 0),)),
    ("slRU", (("slRU", 0),)),
    ("slLD", (("slLD", 0),)),
    ("slRD", (("slRD", 0),)),
)

MAX_FRAMES = 8               # animated sets keep up to this many frames


def load(path):
    with Image.open(path) as img:
        return img.convert("RGBA")


def place(canvas, img, x=0, y=0):
    """Draw img on the cell at x, y, with the part over the edge cut away."""
    width = min(img.width, canvas.width - x)
    height = min(img.height, canvas.height - y)
    if width <= 0 or height <= 0:
        return
    canvas.alpha_composite(img.crop((0, 0, width, height)), (x, y))


def build_cell(recipe, parts):
    """One 90x60 cell with the pieces of a recipe drawn on it."""
    cell = Image.new("RGBA", (TILE_W, TILE_H), (0, 0, 0, 0))
    for unit, where in recipe:
        img = parts.get(unit)
        if img is None:
            continue
        x = TILE_W - img.width if where == "R" else 0
        place(cell, img, x, 0)
    return cell


def frame_of(frames, index):
    return frames[index % len(frames)]


def set_entry(set_name, variant, frame, size, regions):
    return {
        "kind": "tile",
        "file": "tile/%s/%s/%d.png" % (set_name, variant, frame),
        "image": variant,
        "group": set_name,
        "frame": str(frame),
        "width": size,
        "height": size,
        "t": "tile",
        "r": sorted(regions),
    }


def read_set(entries, src):
    """unit -> list of frame paths, and unit -> the regions that use it."""
    frames, regions = {}, {}
    for e in entries:
        parts = e["file"].split("/")
        unit = parts[2]
        if unit not in UNITS:
            continue
        frames.setdefault(unit, []).append(e["file"])
        regions.setdefault(unit, set()).update(e.get("r") or ())
    for unit in frames:
        frames[unit].sort(key=lambda path: int(os.path.basename(path).split(".")[0])
                          if os.path.basename(path).split(".")[0].isdigit() else 0)
    return frames, regions


def build_tiles(job):
    """Write every 32x32 variant of one tile set. Returns index entries."""
    (set_name, entries, src, out, size, force) = job
    frames, regions = read_set(entries, src)
    if not frames:
        return []
    count = min(MAX_FRAMES, max(len(paths) for paths in frames.values()))
    written = []
    for variant, recipe in RECIPES:
        if not any(unit in frames for unit, _ in recipe):
            continue
        used = set()
        for unit, _ in recipe:
            used |= regions.get(unit, set())
        for frame in range(count):
            dst = os.path.join(out, "tile", set_name, variant, "%d.png" % frame)
            if not force and os.path.exists(dst):
                written.append(set_entry(set_name, variant, frame, size, used))
                continue
            parts = {}
            for unit, _ in recipe:
                paths = frames.get(unit)
                if paths:
                    parts[unit] = load(os.path.join(src, frame_of(paths, frame)))
            cell = build_cell(recipe, parts)
            small = cell.resize((size, size), Image.Resampling.NEAREST)
            if small.getbbox() is None:
                continue                 # every piece of this frame is blank
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            small.save(dst, format="PNG")
            written.append(set_entry(set_name, variant, frame, size, used))
    return written


def resize(job):
    (src, dst, sx, sy, force) = job
    if not force and os.path.exists(dst):
        with Image.open(dst) as done:
            return dst, done.size[0], done.size[1], 0, None
    try:
        with Image.open(src) as img:
            size = (max(1, round(img.width * sx)), max(1, round(img.height * sy)))
            small = img.convert("RGBA").resize(size, Image.Resampling.NEAREST)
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
    parser.add_argument("-j", "--jobs", type=int, default=8)
    args = parser.parse_args()

    sx = args.tile / TILE_W
    sy = args.tile / TILE_H

    with open(os.path.join(args.src, "index.json"), encoding="utf-8") as handle:
        index = json.load(handle)

    sets = {}
    objects = []
    for entry in index["images"]:
        if entry.get("kind") == "tile":
            sets.setdefault(entry["file"].split("/")[1], []).append(entry)
        else:
            objects.append(entry)

    started = time.time()
    tile_jobs = [(name, entries, args.src, args.out, args.tile, args.force)
                 for name, entries in sorted(sets.items())]
    with Pool(args.jobs) as pool:
        built = pool.map(build_tiles, tile_jobs, chunksize=1)
    tiles = [entry for chunk in built for entry in chunk]

    obj_jobs = [(os.path.join(args.src, e["file"]), os.path.join(args.out, e["file"]),
                 sx, sy, args.force) for e in objects]
    with Pool(args.jobs) as pool:
        results = pool.map(resize, obj_jobs, chunksize=64)
    sizes = {path: (w, h) for path, w, h, _, _ in results}
    failed = [error for *_, error in results if error]

    scaled = []
    for entry in objects:
        width, height = sizes.get(os.path.join(args.out, entry["file"]), (0, 0))
        if width:
            scaled.append(dict(entry, width=width, height=height))

    out_index = {
        "source": index.get("source"),
        "tile": args.tile,
        "scale_x": round(sx, 6),
        "scale_y": round(sy, 6),
        "cell_complete": True,
        "sets": len(sets),
        "images": tiles + scaled,
    }
    for key in ("regions", "types"):
        if key in index:
            out_index[key] = index[key]

    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as handle:
        json.dump(out_index, handle, separators=(",", ":"))
        handle.write("\n")

    print("tile %dx%d from a %dx%d cell: width x%.4f, height x%.4f"
          % (args.tile, args.tile, TILE_W, TILE_H, sx, sy))
    print("%d tiles (%d sets), %d objects, %d failed, %.0fs"
          % (len(tiles), len(sets), len(scaled), len(failed), time.time() - started))
    for error in failed[:5]:
        print("  " + error)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())

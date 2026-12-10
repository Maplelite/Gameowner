#!/usr/bin/env python3
"""Export every v83 Map.wz/Tile piece at full size and on the 16 px cell grid.

The site tiles in `art/tile/` are cut to their cell before they shrink, so a
slope (`slLU`, `slRU`, `slLD`, `slRD`) loses the dirt below the ramp. This
script keeps the whole canvas instead:

    art/tile-full/raw/<set>/<piece>.<n>.png    the v83 canvas, original size
    art/tile-full/16/<set>/<piece>.<n>.png     the same canvas on the 16 px cell
    art/tile-full/16p/<set>/<piece>.<n>.png    the 16 file after the palette

A v83 tile cell is 90x60 game pixels, so the 16 px cell takes both factors of
the site art, and nothing is round-tripped through 32 px:

    width  x 16/90 = 17.7778%
    height x 16/60 = 26.6667%

Resampling is nearest neighbour, so pixel art keeps hard edges. No canvas is
cropped, so a 90x94 slope stays 16x25 and its `origin` stays at the corner the
game draws it from.

The palette step is `scripts/palette_art.py` with the settings of the site art:
`art/palette.txt`, 128 colours, ramp tolerance 8, speckle 30, lightness 20,
area radius 3, 3 passes. It changes colours only, so every 16p file must keep
the exact size of its 16 file; the script checks all of them and lists any that
differ in `size-mismatch.json`.

`tiles.json` records every canvas: set, piece, variant, size and origin at both
sizes, `z`, the foothold properties, and for a slope the top grass edge read
from both images: the first non-transparent pixel of each column.

    downloads/venv/bin/python scripts/export_tile_full.py \
        --map-nx /tmp/v83/Map.nx --palette art/palette.txt

Needs Pillow and numpy, and `liblz4.so.1` for `nxread.py`.
"""

import argparse
import io
import json
import os
import shutil
import subprocess
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nxread import Nx, TYPES          # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CELL_W, CELL_H = 90, 60               # the v83 tile cell in game pixels
GRID = 16                             # the site cell

# The order the site art uses, so the file reads the same way.
PIECE_ORDER = ["bsc", "enH0", "enH1", "enV0", "enV1", "edU", "edD",
               "slLU", "slRU", "slLD", "slRD"]


def piece_key(name):
    return (PIECE_ORDER.index(name), "") if name in PIECE_ORDER else (len(PIECE_ORDER), name)


def variant_key(name):
    return (0, int(name), "") if str(name).isdigit() else (1, 0, str(name))


def scaled(value, target, cell):
    """A game pixel length or point on the site cell, rounded like the size is."""
    return int(round(value * target / cell))


def children_dict(nx, index):
    return [(cidx, cname) for cidx, cname in nx.children(index)]


def foothold_of(nx, canvas):
    """The foothold properties of a canvas, as v83 keeps them, or None."""
    foot = None
    maps = None
    for cidx, cname in children_dict(nx, canvas):
        if cname == "foothold":
            foot = cidx
        elif cname == "map":
            maps = cidx
    if foot is None and maps is None:
        return None

    record = {}
    if foot is not None:
        points, nodes = [], []
        for cidx, cname in children_dict(nx, foot):
            kind = TYPES[nx.node(cidx)[3]]
            if kind == "vector":
                points.append([int(v) for v in nx.value(cidx)])
            else:
                nodes.append({"name": cname, "type": kind})
        record["points"] = points
        record["emptyNodes"] = len(nodes)
        if nodes:
            record["nodeNames"] = [n["name"] for n in nodes]
    if maps is not None:
        entries = []
        for cidx, cname in children_dict(nx, maps):
            kind = TYPES[nx.node(cidx)[3]]
            entry = {"name": cname, "type": kind}
            if kind != "none":
                entry["value"] = nx.value(cidx)
            entries.append(entry)
        record["map"] = entries
    return record


def top_edge(path):
    """First non-transparent pixel of each column: its start, its end, its count."""
    with Image.open(path) as img:
        alpha = np.asarray(img.convert("RGBA"))[..., 3]
    height, width = alpha.shape
    edge = []
    for x in range(width):
        rows = np.nonzero(alpha[:, x] > 0)[0]
        if rows.size:
            edge.append((x, int(rows[0])))
    if not edge:
        return None
    return {
        "start": [edge[0][0], edge[0][1]],
        "end": [edge[-1][0], edge[-1][1]],
        "columns": len(edge),
        "canvas": [width, height],
    }


def write_png(data, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--map-nx", default="/tmp/v83/Map.nx")
    parser.add_argument("--out", default=os.path.join(ROOT, "art", "tile-full"))
    parser.add_argument("--palette", default=os.path.join(ROOT, "art", "palette.txt"))
    parser.add_argument("--grid", type=int, default=GRID)
    parser.add_argument("--no-palette", action="store_true",
                        help="only write raw/ and 16/")
    parser.add_argument("-j", "--jobs", type=int, default=8)
    args = parser.parse_args()

    out = args.out
    raw_dir = os.path.join(out, "raw")
    grid_dir = os.path.join(out, "16")
    pal_dir = os.path.join(out, "16p")
    for folder in (raw_dir, grid_dir, pal_dir):
        os.makedirs(folder, exist_ok=True)

    nx = Nx(args.map_nx)
    root = nx.resolve("Tile")
    if root is None:
        raise SystemExit("no Tile node in %s" % args.map_nx)

    sx = args.grid / CELL_W
    sy = args.grid / CELL_H

    tiles = []
    missing = []
    empty = []
    pieces_seen = {}
    sets = {}

    for sidx, sname in children_dict(nx, root):
        set_pieces = {}
        for pidx, pname in children_dict(nx, sidx):
            canvases = []
            meta = {}
            for cidx, cname in children_dict(nx, pidx):
                kind = TYPES[nx.node(cidx)[3]]
                if kind == "bitmap":
                    canvases.append((cidx, cname))
                else:
                    meta[cname] = nx.value(cidx)
            set_pieces[pname] = {"variants": len(canvases), "meta": meta}
            for cidx, cname in sorted(canvases, key=lambda c: variant_key(c[1])):
                variant = int(cname) if str(cname).isdigit() else cname
                rel_no = int(variant) if isinstance(variant, int) else variant
                raw_path = os.path.join(raw_dir, sname, "%s.%s.png" % (pname, rel_no))
                grid_path = os.path.join(grid_dir, sname, "%s.%s.png" % (pname, rel_no))
                pal_path = os.path.join(pal_dir, sname, "%s.%s.png" % (pname, rel_no))
                base = {"tileset": sname, "piece": pname, "variant": variant,
                        "path": "%s/%s.%s.png" % (sname, pname, rel_no)}

                data = nx.bitmap_png(cidx)
                if not data:
                    missing.append(dict(base, reason="canvas does not decode"))
                    continue
                try:
                    with Image.open(io.BytesIO(data)) as img:
                        size = img.size
                        rgba = img.convert("RGBA")
                except Exception as error:                       # noqa: BLE001
                    missing.append(dict(base, reason="canvas does not open: %s" % error))
                    continue
                if size[0] < 1 or size[1] < 1:
                    missing.append(dict(base, reason="canvas is %dx%d" % size))
                    continue

                write_png(data, raw_path)

                origin = [0, 0]
                z = None
                for gidx, gname in children_dict(nx, cidx):
                    if gname == "origin":
                        origin = [int(v) for v in nx.value(gidx)]
                    elif gname == "z":
                        z = int(nx.value(gidx))

                target = (max(1, int(round(size[0] * sx))), max(1, int(round(size[1] * sy))))
                small = rgba.resize(target, Image.Resampling.NEAREST)
                os.makedirs(os.path.dirname(grid_path), exist_ok=True)
                small.save(grid_path, format="PNG")

                if rgba.getchannel("A").getextrema()[1] == 0:
                    empty.append(dict(base, reason="every pixel is transparent"))

                record = dict(base)
                record["raw"] = {
                    "file": os.path.relpath(raw_path, out).replace(os.sep, "/"),
                    "width": size[0], "height": size[1],
                    "originX": origin[0], "originY": origin[1],
                }
                record["grid16"] = {
                    "file": os.path.relpath(grid_path, out).replace(os.sep, "/"),
                    "width": target[0], "height": target[1],
                    "originX": scaled(origin[0], args.grid, CELL_W),
                    "originY": scaled(origin[1], args.grid, CELL_H),
                }
                record["palette"] = os.path.relpath(pal_path, out).replace(os.sep, "/")
                record["z"] = z
                foot = foothold_of(nx, cidx)
                if foot is not None:
                    record["foothold"] = foot
                if pname.startswith("sl"):
                    record["slope"] = {
                        "raw": top_edge(raw_path),
                        "grid16": top_edge(grid_path),
                    }
                tiles.append(record)

        sets[sname] = {
            "pieces": {name: info for name, info in
                       sorted(set_pieces.items(), key=lambda kv: piece_key(kv[0]))},
            "pieceCount": sum(1 for name in set_pieces if name != "info"),
            "variants": sum(info["variants"] for name, info in set_pieces.items()
                            if name != "info"),
        }
        for name, info in set_pieces.items():
            if name == "info":
                continue
            pieces_seen.setdefault(name, 0)
            pieces_seen[name] += info["variants"]

    # --- the palette step, with the settings of the site art ---------------
    palette_result = None
    if not args.no_palette:
        index = {"source": "Map.nx v83", "images": [
            {"file": t["path"], "width": t["grid16"]["width"],
             "height": t["grid16"]["height"]} for t in tiles]}
        index_path = os.path.join(grid_dir, "index.json")
        with open(index_path, "w", encoding="utf-8") as handle:
            json.dump(index, handle, separators=(",", ":"))
        staging = os.path.join(out, "16p")
        command = [sys.executable, os.path.join(ROOT, "scripts", "palette_art.py"),
                   "--palette", args.palette, "--src", grid_dir, "--out", staging,
                   "--force", "-j", str(args.jobs)]
        print(" ".join(command))
        done = subprocess.run(command, capture_output=True, text=True)
        sys.stdout.write(done.stdout[-2000:])
        sys.stderr.write(done.stderr[-2000:])
        if done.returncode != 0:
            raise SystemExit("palette_art.py failed with %d" % done.returncode)
        palette_result = {
            "tool": "scripts/palette_art.py",
            "palette": os.path.relpath(args.palette, ROOT).replace(os.sep, "/"),
            "colours": 128,
            "settings": {"ramp_tolerance": 8.0, "speckle_tolerance": 30.0,
                         "lightness_tolerance": 20.0, "area_radius": 3, "passes": 3},
        }
        os.remove(index_path)
        stale = os.path.join(staging, "index.json")
        if os.path.exists(stale):
            os.remove(stale)

    # --- every 16p file must have the size of its 16 file ------------------
    mismatched = []
    for tile in tiles:
        small = os.path.join(out, tile["grid16"]["file"])
        pal = os.path.join(out, tile["palette"])
        if not os.path.exists(pal):
            mismatched.append({"file": tile["palette"], "grid16": None,
                               "palette": None, "reason": "no palette file"})
            continue
        with Image.open(small) as a, Image.open(pal) as b:
            if a.size != b.size:
                mismatched.append({"file": tile["palette"],
                                   "grid16": list(a.size), "palette": list(b.size),
                                   "reason": "size differs"})
    with open(os.path.join(out, "size-mismatch.json"), "w", encoding="utf-8") as handle:
        json.dump({"checked": len(tiles), "mismatches": mismatched}, handle, indent=1)
        handle.write("\n")

    slopes = [t for t in tiles if t["piece"].startswith("sl")]
    counts = {
        "tilesets": len(sets),
        "pieces": len(pieces_seen),
        "pieceKinds": sorted(pieces_seen),
        "canvases": len(tiles),
        "slopeCanvases": len(slopes),
        "missing": len(missing),
        "empty": len(empty),
        "sizeMismatch": len(mismatched),
    }
    document = {
        "source": "Map.nx v83 (Map.wz/Tile)",
        "version": "v83",
        "unit": "game pixels",
        "grid": args.grid,
        "scale": {"x": round(sx, 6), "y": round(sy, 6),
                  "cell": [CELL_W, CELL_H],
                  "note": "x 16/90 and y 16/60 of the v83 canvas, nearest neighbour, no crop"},
        "palette": palette_result,
        "counts": counts,
        "tilesets": sets,
        "tiles": tiles,
    }
    with open(os.path.join(out, "tiles.json"), "w", encoding="utf-8") as handle:
        json.dump(document, handle, separators=(",", ":"))
        handle.write("\n")
    with open(os.path.join(out, "missing.json"), "w", encoding="utf-8") as handle:
        json.dump({"source": "Map.nx v83 (Map.wz/Tile)", "missing": missing,
                   "empty": empty, "counts": {"missing": len(missing), "empty": len(empty)}},
                  handle, indent=1)
        handle.write("\n")

    print("tilesets %d, pieces %d %s, canvases %d, slopes %d"
          % (counts["tilesets"], counts["pieces"], counts["pieceKinds"],
             counts["canvases"], counts["slopeCanvases"]))
    print("missing %d, empty %d, size mismatches %d"
          % (len(missing), len(empty), len(mismatched)))
    return 0


if __name__ == "__main__":
    sys.exit(main())

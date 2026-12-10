#!/usr/bin/env python3
"""Export every v154 Map.wz/Tile piece at full size and on the 16 px cell grid.

This is the source of `art/tile/`: the v154 `Map.wz` that the client streams as
`web-client/assets/Map.nx`. The site tiles are cut to their cell before they
shrink, so a slope (`slLU`, `slRU`, `slLD`, `slRD`) loses the dirt below the
ramp. This script keeps the whole canvas instead:

    art/tile-full/raw/<set>.img/<piece>.<n>.png    the v154 canvas, original size
    art/tile-full/16/<set>.img/<piece>.<n>.png     the same canvas on the 16 px cell
    art/tile-full/16p/<set>.img/<piece>.<n>.png    the 16 file after the palette

A v154 tile cell is 90x60 game pixels, so the 16 px cell takes both factors of
the site art, and nothing is round-tripped through 32 px:

    width  x 16/90 = 17.7778%
    height x 16/60 = 26.6667%

Resampling is nearest neighbour, so pixel art keeps hard edges. No canvas is
cropped, so a 90x94 slope stays 16x25 and its `origin` stays at the corner the
game draws it from.

The variant number is the canvas name in the WZ, so `<piece>.<n>.png` is the
same tile as `art/tile/<set>.img/<piece>/<n>.png`. A canvas that only holds a
`source` link is followed, as `extract_map_art.py` does, so links are not
written as empty squares.

The palette step is `scripts/palette_art.py` with the settings of the site art:
`art/palette.txt`, 128 colours, ramp tolerance 8, speckle 30, lightness 20,
area radius 3, 3 passes. A slope is palettised twice: once as the whole canvas,
and once cut to its own cell. The cut cells are put back over the top of the
uncropped file, so the cell of a slope holds exactly the pixels of `art/tile`,
while the dirt below keeps its palette colours too.

`mismatch.json` checks that promise on every picture: for each file in
`art/tile` the 16p file is cut to the same spot (the top of the canvas) and
compared, pixel for pixel. It lists every picture that differs and every
variant that only one of the two folders holds, so both lists must be empty.

`tiles.json` records every canvas: set, piece, variant, size and origin at both
sizes, `z`, the foothold properties, and for a slope the top grass edge read
from both images: the first non-transparent pixel of each column.

    downloads/venv/bin/python scripts/export_tile_full.py \
        --map-nx /tmp/v154/Map.nx --palette art/palette.txt

Needs Pillow and numpy, and `liblz4.so.1` for `nxread.py`.
"""

import argparse
import io
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nxread import Nx, TYPES          # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CELL_W, CELL_H = 90, 60               # the v154 tile cell in game pixels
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


def follow_source(nx, node, limit=4):
    """The node that holds the pixels when a canvas is a link.

    Same rule as `extract_map_art.py`: follow a `source` string only while the
    target is a canvas of the same size, so a placeholder cannot pull in the
    wrong picture.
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


def cell_box(width, height):
    """The top part of a slope canvas that art/tile keeps: its own cell."""
    cells = max(1, round(width / CELL_W))
    box_h = cells * CELL_H
    if height <= box_h:
        return None
    return (0, 0, width, box_h)


def foothold_of(nx, canvas):
    """The foothold properties of a canvas, as v154 keeps them, or None."""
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


def run_palette(python, script, palette, src, out, jobs):
    """Run palette_art.py on one folder that holds an index.json."""
    command = [python, script, "--palette", palette, "--src", src, "--out", out,
               "--force", "-j", str(jobs)]
    done = subprocess.run(command, capture_output=True, text=True)
    sys.stdout.write(done.stdout[-2000:])
    sys.stderr.write(done.stderr[-2000:])
    if done.returncode != 0:
        raise SystemExit("palette_art.py failed with %d" % done.returncode)
    stale = os.path.join(out, "index.json")
    if os.path.exists(stale):
        os.remove(stale)
    return done.stdout


def compare_with_site(out_dir, art_dir, grid_dir, pal_dir):
    """Every site picture against the 16p file, cut to the same spot."""
    mismatch, only_site, only_full = [], [], []
    site = {}
    for root, _dirs, files in os.walk(art_dir):
        parts = os.path.relpath(root, art_dir).split(os.sep)
        if len(parts) != 2:
            continue
        tileset, piece = parts
        for name in files:
            if name.endswith(".png"):
                site[(tileset, piece, name[:-4])] = os.path.join(root, name)

    full = {}
    for root, _dirs, files in os.walk(pal_dir):
        tileset = os.path.basename(root)
        for name in files:
            if name.endswith(".png"):
                piece, _, number = name[:-4].partition(".")
                full[(tileset, piece, number)] = os.path.join(root, name)

    for key in sorted(site):
        tileset, piece, number = key
        mine = full.get(key)
        if mine is None:
            only_site.append({"tileset": tileset, "piece": piece, "variant": number,
                              "reason": "in art/tile, not in art/tile-full"})
            continue
        with Image.open(site[key]) as a, Image.open(mine) as b:
            left = np.asarray(a.convert("RGBA"))
            right = np.asarray(b.convert("RGBA"))
        height, width = left.shape[:2]
        crop = right[:height, :width]
        if crop.shape != left.shape:
            mismatch.append({"tileset": tileset, "piece": piece, "variant": number,
                             "site": [width, height], "full": list(right.shape[1::-1]),
                             "reason": "the 16p canvas is smaller than the site picture"})
            continue
        if not np.array_equal(crop, left):
            different = int((crop != left).any(axis=2).sum())
            mismatch.append({"tileset": tileset, "piece": piece, "variant": number,
                             "size": [width, height], "differentPixels": different,
                             "reason": "pixels differ"})

    for key in sorted(full):
        if key not in site:
            tileset, piece, number = key
            only_full.append({"tileset": tileset, "piece": piece, "variant": number,
                              "reason": "in art/tile-full, not in art/tile"})

    return mismatch, only_site, only_full, len(site)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--map-nx", default="/tmp/v154/Map.nx")
    parser.add_argument("--out", default=os.path.join(ROOT, "art", "tile-full"))
    parser.add_argument("--art", default=os.path.join(ROOT, "art", "tile"),
                        help="the site tiles that every 16p file is checked against")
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
    links = 0
    slope_cells = []          # (set, piece, number, cropped 16 image, path)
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
                name = "%s.%s.png" % (pname, rel_no)
                raw_path = os.path.join(raw_dir, sname, name)
                grid_path = os.path.join(grid_dir, sname, name)
                pal_path = os.path.join(pal_dir, sname, name)
                base = {"tileset": sname, "piece": pname, "variant": variant,
                        "path": "%s/%s" % (sname, name)}

                holder = follow_source(nx, cidx)
                if holder != cidx:
                    links += 1
                data = nx.bitmap_png(holder)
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

                # A slope keeps the cell art/tile uses, so its cell can hold the
                # very same pixels later.
                if pname.startswith("sl"):
                    box = cell_box(size[0], size[1])
                    if box:
                        cut = rgba.crop(box)
                        cell = (max(1, int(round(cut.width * sx))),
                                max(1, int(round(cut.height * sy))))
                        slope_cells.append((sname, pname, rel_no,
                                            cut.resize(cell, Image.Resampling.NEAREST),
                                            pal_path))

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
                        "cell": {"width": record["grid16"]["width"],
                                 "height": scaled(CELL_H, args.grid, CELL_H)},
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
        script = os.path.join(ROOT, "scripts", "palette_art.py")
        index = {"source": "Map.nx v154", "images": [
            {"file": t["path"], "width": t["grid16"]["width"],
             "height": t["grid16"]["height"]} for t in tiles]}
        index_path = os.path.join(grid_dir, "index.json")
        with open(index_path, "w", encoding="utf-8") as handle:
            json.dump(index, handle, separators=(",", ":"))
        run_palette(sys.executable, script, args.palette, grid_dir, pal_dir, args.jobs)
        os.remove(index_path)

        # The cell of a slope is palettised on its own, as art/tile was, then
        # put back over the uncropped file.
        cells = 0
        if slope_cells:
            stage = os.path.join(out, ".slope-cell")
            cell_out = os.path.join(out, ".slope-cell-palette")
            entries = []
            for tileset, piece, number, image, _dst in slope_cells:
                rel = "%s/%s.%s.png" % (tileset, piece, number)
                path = os.path.join(stage, rel)
                os.makedirs(os.path.dirname(path), exist_ok=True)
                image.save(path, format="PNG")
                entries.append({"file": rel, "width": image.width, "height": image.height})
            with open(os.path.join(stage, "index.json"), "w", encoding="utf-8") as handle:
                json.dump({"source": "Map.nx v154", "images": entries}, handle,
                          separators=(",", ":"))
            run_palette(sys.executable, script, args.palette, stage, cell_out, args.jobs)
            for tileset, piece, number, image, dst in slope_cells:
                rel = "%s/%s.%s.png" % (tileset, piece, number)
                with Image.open(os.path.join(cell_out, rel)) as cell_img:
                    cell_rgba = cell_img.convert("RGBA")
                with Image.open(dst) as whole:
                    canvas = whole.convert("RGBA")
                if (cell_rgba.width <= canvas.width and cell_rgba.height <= canvas.height
                        and image.size == cell_rgba.size):
                    canvas.paste(cell_rgba, (0, 0))
                    canvas.save(dst, format="PNG")
                    cells += 1
            for folder in (stage, cell_out):
                for root_dir, _dirs, files in os.walk(folder, topdown=False):
                    for name in files:
                        os.remove(os.path.join(root_dir, name))
                    os.rmdir(root_dir)
        palette_result = {
            "tool": "scripts/palette_art.py",
            "palette": os.path.relpath(args.palette, ROOT).replace(os.sep, "/"),
            "colours": 128,
            "settings": {"ramp_tolerance": 8.0, "speckle_tolerance": 30.0,
                         "lightness_tolerance": 20.0, "area_radius": 3, "passes": 3},
            "slopeCellsPainted": cells,
        }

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

    # --- every 16p file against art/tile -----------------------------------
    mismatch, only_site, only_full, site_pictures = compare_with_site(
        out, args.art, grid_dir, pal_dir)
    with open(os.path.join(out, "mismatch.json"), "w", encoding="utf-8") as handle:
        json.dump({
            "source": "Map.nx v154 (Map.wz/Tile)",
            "reference": "art/tile",
            "rule": "the 16p file, cut to the top of the canvas, must equal the art/tile picture",
            "sitePictures": site_pictures,
            "checked": site_pictures,
            "mismatches": mismatch,
            "onlyInArt": only_site,
            "onlyInTileFull": only_full,
            "counts": {"sitePictures": site_pictures, "mismatches": len(mismatch),
                       "onlyInArt": len(only_site), "onlyInTileFull": len(only_full)},
        }, handle, indent=1)
        handle.write("\n")

    slopes = [t for t in tiles if t["piece"].startswith("sl")]
    counts = {
        "tilesets": len(sets),
        "pieces": len(pieces_seen),
        "pieceKinds": sorted(pieces_seen),
        "canvases": len(tiles),
        "slopeCanvases": len(slopes),
        "linkedCanvases": links,
        "missing": len(missing),
        "empty": len(empty),
        "sizeMismatch": len(mismatched),
        "mismatch": len(mismatch),
        "onlyInArt": len(only_site),
        "onlyInTileFull": len(only_full),
    }
    document = {
        "source": "Map.nx v154 (Map.wz/Tile)",
        "version": "v154",
        "unit": "game pixels",
        "grid": args.grid,
        "scale": {"x": round(sx, 6), "y": round(sy, 6),
                  "cell": [CELL_W, CELL_H],
                  "note": "x 16/90 and y 16/60 of the v154 canvas, nearest neighbour, no crop"},
        "palette": palette_result,
        "counts": counts,
        "tilesets": sets,
        "tiles": tiles,
    }
    with open(os.path.join(out, "tiles.json"), "w", encoding="utf-8") as handle:
        json.dump(document, handle, separators=(",", ":"))
        handle.write("\n")
    with open(os.path.join(out, "missing.json"), "w", encoding="utf-8") as handle:
        json.dump({"source": "Map.nx v154 (Map.wz/Tile)", "missing": missing,
                   "empty": empty, "counts": {"missing": len(missing), "empty": len(empty)}},
                  handle, indent=1)
        handle.write("\n")

    print("tilesets %d, pieces %d %s, canvases %d, slopes %d, linked %d"
          % (counts["tilesets"], counts["pieces"], counts["pieceKinds"],
             counts["canvases"], counts["slopeCanvases"], links))
    print("missing %d, empty %d, size mismatches %d"
          % (len(missing), len(empty), len(mismatched)))
    print("against art/tile: mismatches %d, only in art %d, only in tile-full %d"
          % (len(mismatch), len(only_site), len(only_full)))
    for row in mismatch[:5]:
        print("  " + json.dumps(row))
    return 0


if __name__ == "__main__":
    sys.exit(main())

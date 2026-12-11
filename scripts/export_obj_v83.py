#!/usr/bin/env python3
"""Export the v83 map objects that the v83 maps place, in the site art style.

`art/maps/v83-raw/` names every object a v83 field places, and
`art/maps/v83-raw/obj-info.json` gives every frame of those objects: its size,
its origin, its `z` and its foothold points. This script reads the same v83
`Map.wz` (the `Obj` tree) and writes one PNG per frame:

    art/obj-v83/<oS>.img/<l0>/<l1>/<l2>/<frame>.png

so `acc1.img/grassySoil/artificiality/18/0.png` is the picture a map record with
`oS` `acc1`, `l0` `grassySoil`, `l1` `artificiality`, `l2` `18` draws.

The scale is the one `art/obj` uses: 25% on both axes, nearest neighbour. A
tile cell is 90x60, and an object keeps its own shape, so it takes one factor
on width and height, not the two tile factors:

    width  x 0.25
    height x 0.25

A canvas that only holds a `source` link is followed, as `extract_map_art.py`
does. The palette is `scripts/palette_art.py` with the settings of `art/obj`:
`art/palette.txt`, 128 colours, ramp tolerance 8, speckle 30, lightness 20,
area radius 3, 3 passes.

The size of a picture comes from `obj-info.json`, not from the canvas, so a map
that places the object by those numbers lines up. Two `connect.img` ladder
canvases in this `Map.wz` are a little smaller than v83 has them (53x48 against
54x48, and 54x244 against 55x254), so those two are scaled to the obj-info size.

    downloads/venv/bin/python scripts/export_obj_v83.py \
        --map-nx /tmp/v83/Map.nx --palette art/palette.txt

Needs Pillow, numpy and `liblz4.so.1` for `nxread.py`.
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
OBJ_SCALE = 0.25                      # the object scale of art/obj


def children_dict(nx, index):
    return [(cidx, cname) for cidx, cname in nx.children(index)]


def follow_source(nx, node, limit=4):
    """The node that holds the pixels when a canvas is a link."""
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


def foothold_points(nx, canvas):
    """The foothold vector points of an object canvas, as [x, y] pairs."""
    foot = None
    for cidx, cname in children_dict(nx, canvas):
        if cname == "foothold":
            foot = cidx
    if foot is None:
        return []
    points = []
    for cidx, _cname in children_dict(nx, foot):
        if TYPES[nx.node(cidx)[3]] == "vector":
            points.append([int(v) for v in nx.value(cidx)])
    return points


def scaled(value):
    return int(round(value * OBJ_SCALE))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--map-nx", default="/tmp/v83/Map.nx")
    parser.add_argument("--info", default=os.path.join(ROOT, "art", "maps", "v83-raw",
                                                       "obj-info.json"))
    parser.add_argument("--out", default=os.path.join(ROOT, "art", "obj-v83"))
    parser.add_argument("--palette", default=os.path.join(ROOT, "art", "palette.txt"))
    parser.add_argument("--no-palette", action="store_true")
    parser.add_argument("-j", "--jobs", type=int, default=8)
    args = parser.parse_args()

    with open(args.info, encoding="utf-8") as handle:
        source = json.load(handle)
    objects = source["objects"]
    out = args.out
    os.makedirs(out, exist_ok=True)

    nx = Nx(args.map_nx)
    if nx.resolve("Obj") is None:
        raise SystemExit("no Obj node in %s" % args.map_nx)

    images = []
    missing = []
    empty = []
    linked = 0
    stretched = []

    for key in sorted(objects):
        for frame in objects[key]["frameList"]:
            if frame.get("width") is None:
                continue          # a foothold or seat node, not a picture
            path = frame["path"]                       # oS/l0/l1/l2/frame
            parts = path.split("/")
            node_path = "Obj/%s.img/%s" % (parts[0], "/".join(parts[1:]))
            node = nx.resolve(node_path)
            rel = "%s.img/%s.png" % (parts[0], "/".join(parts[1:]))
            record = {
                "path": rel,
                "width": max(1, scaled(frame["width"])),
                "height": max(1, scaled(frame["height"])),
                "originX": scaled(frame["originX"] or 0),
                "originY": scaled(frame["originY"] or 0),
                "z": frame.get("z"),
            }
            if node is None or nx.node(node)[3] != 5:
                missing.append({"path": rel, "reason": "no such canvas in Map.wz"})
                continue

            holder = follow_source(nx, node)
            if holder != node:
                linked += 1
            data = nx.bitmap_png(holder)
            if not data:
                missing.append({"path": rel, "reason": "canvas does not decode"})
                continue
            try:
                with Image.open(io.BytesIO(data)) as img:
                    canvas = img.convert("RGBA")
            except Exception as error:                              # noqa: BLE001
                missing.append({"path": rel, "reason": "canvas does not open: %s" % error})
                continue

            canvas_origin = [0, 0]
            for cidx, cname in children_dict(nx, node):
                if cname == "origin":
                    canvas_origin = [int(v) for v in nx.value(cidx)]
            if ((canvas.width, canvas.height) != (frame["width"], frame["height"])
                    or (scaled(canvas_origin[0]), scaled(canvas_origin[1]))
                    != (record["originX"], record["originY"])):
                stretched.append({"path": rel,
                                  "canvasSize": [canvas.width, canvas.height],
                                  "objInfoSize": [frame["width"], frame["height"]],
                                  "canvasOrigin": canvas_origin,
                                  "objInfoOrigin": [frame["originX"], frame["originY"]]})
            if canvas.getchannel("A").getextrema()[1] == 0:
                empty.append({"path": rel, "reason": "every pixel is transparent"})

            small = canvas.resize((record["width"], record["height"]),
                                  Image.Resampling.NEAREST)
            dst = os.path.join(out, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            small.save(dst, format="PNG")

            points = foothold_points(nx, node)
            if points:
                record["foothold"] = points
            for cidx, cname in children_dict(nx, node):
                if cname == "z":
                    record["z"] = int(nx.value(cidx))
            images.append(record)

    palette_result = None
    if not args.no_palette:
        script = os.path.join(ROOT, "scripts", "palette_art.py")
        index_path = os.path.join(out, "index.json")
        with open(index_path, "w", encoding="utf-8") as handle:
            json.dump({"source": "Map.nx v83 (Obj)",
                       "images": [{"file": r["path"], "width": r["width"],
                                   "height": r["height"]} for r in images]},
                      handle, separators=(",", ":"))
        command = [sys.executable, script, "--palette", args.palette,
                   "--src", out, "--out", out, "--force", "-j", str(args.jobs)]
        done = subprocess.run(command, capture_output=True, text=True)
        sys.stdout.write(done.stdout[-2000:])
        sys.stderr.write(done.stderr[-2000:])
        if done.returncode != 0:
            raise SystemExit("palette_art.py failed with %d" % done.returncode)
        os.remove(index_path)
        palette_result = {
            "tool": "scripts/palette_art.py",
            "palette": os.path.relpath(args.palette, ROOT).replace(os.sep, "/"),
            "colours": 128,
            "settings": {"ramp_tolerance": 8.0, "speckle_tolerance": 30.0,
                         "lightness_tolerance": 20.0, "area_radius": 3, "passes": 3},
        }

    # --- every picture must exist, at the obj-info size and origin --------
    absent = []
    wrong = []
    for record in images:
        path = os.path.join(out, record["path"])
        if not os.path.exists(path):
            absent.append({"path": record["path"], "reason": "no file"})
            continue
        with Image.open(path) as img:
            size = img.size
        if size != (record["width"], record["height"]):
            wrong.append({"path": record["path"], "expected": [record["width"],
                                                             record["height"]],
                          "found": list(size), "reason": "size differs"})

    with open(os.path.join(out, "missing.json"), "w", encoding="utf-8") as handle:
        json.dump({"source": "Map.nx v83 (Obj)",
                   "maps": "art/maps/v83-raw",
                   "missing": missing + absent, "empty": empty,
                   "counts": {"missing": len(missing) + len(absent),
                              "empty": len(empty)}},
                  handle, indent=1)
        handle.write("\n")

    with open(os.path.join(out, "size-mismatch.json"), "w", encoding="utf-8") as handle:
        json.dump({"source": "Map.wz v83 Obj against art/maps/v83-raw/obj-info.json",
                   "scale": OBJ_SCALE,
                   "note": "width, height, originX and originY are round(v83 value x 0.25)",
                   "checked": len(images), "mismatches": wrong,
                   "counts": {"checked": len(images), "mismatches": len(wrong)}},
                  handle, indent=1)
        handle.write("\n")

    document = {
        "source": "Map.wz v83 Obj, the images art/maps/v83-raw places",
        "unit": "site pixels",
        "scale": {"x": OBJ_SCALE, "y": OBJ_SCALE,
                  "note": "25% of the v83 canvas on both axes, nearest neighbour, the scale of art/obj"},
        "palette": palette_result,
        "counts": {"objectImages": len(objects), "pictures": len(images),
                   "linkedCanvases": linked, "missing": len(missing) + len(absent),
                   "empty": len(empty), "sizeMismatches": len(wrong),
                   "canvasDiffers": len(stretched)},
        "canvasDiffers": stretched,
        "images": images,
    }
    with open(os.path.join(out, "obj-info.json"), "w", encoding="utf-8") as handle:
        json.dump(document, handle, separators=(",", ":"))
        handle.write("\n")

    print("object images %d, pictures %d, linked %d"
          % (len(objects), len(images), linked))
    print("missing %d, empty %d, size mismatches %d, scaled to obj-info size %d"
          % (len(missing) + len(absent), len(empty), len(wrong), len(stretched)))
    return 0


if __name__ == "__main__":
    sys.exit(main())

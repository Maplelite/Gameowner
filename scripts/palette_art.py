#!/usr/bin/env python3
"""Map every map art PNG onto one fixed palette, one ramp at a time.

The palette file lists colours in ramps: a blank line or a comment line starts
a new ramp, and the colours of one ramp shade each other. `art/palette.txt`
holds 128 colours in 11 groups, so a grey stays grey, grass stays on the green
ramp and skin stays on the skin ramp.

Nearest colour alone does not keep a ramp. Two ramps can be equally near a dull
pixel, so it jumps between them from one pixel to the next and the art gets a
speckle. This script looks at the pixels around each pixel instead:

1. every pixel takes the nearest palette colour (CIELAB distance, the
   difference the eye sees);
2. every pixel also learns the ramp of its area: the one ramp whose colours fit
   the square of pixels around it best, `--area-radius` half-width. The square
   is wide on purpose, so a ramp that suits a shape carries across it;
3. a pixel on another ramp than its area joins the area, and it also joins the
   ramp most of the nine pixels beside it use. Both moves have a price in
   CIELAB units, `--speckle-tolerance` and `--ramp-tolerance`.

The step repeats `--passes` times, so a ramp can spread from a large area into a
small one. Pixels keep their alpha, and there is no dithering, so the result
stays flat like the game art.

A lone pixel is the exception: fewer than three of the nine pixels around it
share its ramp, so it is a speckle, not a detail. It joins the ramp of its area.

One guard keeps outlines and shadows: a move may not make a pixel's lightness
worse by more than `--lightness-tolerance` units, so a dark line in a light
area stays dark. A ramp of a single colour, like the spot accent, never loses
pixels: it is a choice, not a speckle.

    downloads/venv/bin/python scripts/palette_art.py --palette art/palette.txt
    downloads/venv/bin/python scripts/palette_art.py --palette art/palette.txt \\
        --src art16 --out art16-palette --exclude-type npc -j 8

`--passes 0` is the plain nearest-colour build. A palette file without
separators is one single ramp, so a pixel can never leave it and the result is
the plain nearest colour again.

Needs Pillow and numpy (both in `downloads/venv`), and at most 256 colours.
"""

import argparse
import json
import os
import re
import sys
import time
from multiprocessing import Pool

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHUNK = 4096        # distinct colours worked on at once, to keep memory low
TOLERANCE = 8.0     # what a ramp may cost in CIELAB units, 0 is exact
SPECKLE = 30.0      # what a stray pixel may cost to join the ramp of its area
AREA = 3            # half the width of the square that sets the ramp of an area
LIGHTNESS = 20.0    # how much worse a lone pixel's lightness may get
PASSES = 3          # how often the surrounding ramps are measured

_PALETTE = None     # (P, 3) uint8
_PAL_LAB = None     # (P, 3) float32
_RAMP = None        # (P,) int16, the ramp each palette colour belongs to
_RAMPS = 0
_TOL = TOLERANCE
_SPECKLE = SPECKLE
_LIGHT = LIGHTNESS
_SOLO = None        # (P,) bool, colour of a ramp that holds one colour
_AREA = AREA
_PASSES = PASSES


def read_ramps(text):
    """The palette as a list of ramps, each a list of (r, g, b).

    A line starts a new ramp when it holds no colour, and duplicate colours are
    kept once, in the ramp that names them first.
    """
    seen, ramps, ramp = set(), [], []
    for line in text.splitlines():
        found = re.findall(r"#?\b([0-9a-fA-F]{6})\b", line)
        if not found:
            if ramp:
                ramps.append(ramp)
                ramp = []
            continue
        for code in found:
            value = code.lower()
            if value in seen:
                continue
            seen.add(value)
            ramp.append(tuple(int(value[i:i + 2], 16) for i in (0, 2, 4)))
    if ramp:
        ramps.append(ramp)
    return ramps


def read_palette(text):
    """Every hex colour in the text, in order, without duplicates."""
    return [colour for ramp in read_ramps(text) for colour in ramp]


def to_lab(rgb):
    """sRGB values 0-255, shape (n, 3), to CIELAB with a D65 white point."""
    c = np.asarray(rgb, dtype=np.float32) / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    matrix = np.array([[0.4124, 0.3576, 0.1805],
                       [0.2126, 0.7152, 0.0722],
                       [0.0193, 0.1192, 0.9505]], dtype=np.float32)
    xyz = (c @ matrix.T) / np.array([0.95047, 1.0, 1.08883], dtype=np.float32)
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16.0 / 116.0)
    return np.stack([116.0 * f[:, 1] - 16.0,
                     500.0 * (f[:, 0] - f[:, 1]),
                     200.0 * (f[:, 1] - f[:, 2])], axis=1).astype(np.float32)


def lab_distance(lab, palette_lab):
    """CIELAB difference between (n, 3) and a set of colours, shape (n, m)."""
    delta = lab[:, None, :] - palette_lab[None, :, :]
    return np.sqrt((delta ** 2).sum(axis=2)).astype(np.float32)


def neighbour_mode(grid):
    """The value most of the nine cells around each cell hold."""
    height, width = grid.shape
    padded = np.pad(grid, 1, mode="edge")
    stack = np.stack([padded[y:y + height, x:x + width]
                      for y in range(3) for x in range(3)])
    stack.sort(axis=0)
    best = stack[0].copy()
    best_count = np.ones((height, width), dtype=np.int16)
    count = np.ones((height, width), dtype=np.int16)
    for layer in range(1, stack.shape[0]):
        count = np.where(stack[layer] == stack[layer - 1], count + 1, 1)
        better = count > best_count
        best = np.where(better, stack[layer], best)
        best_count = np.where(better, count, best_count)
    return best


def box_mean(values, weight, radius):
    """The average of the square around each pixel, over the pixels that count."""
    height, width = values.shape

    def box(field):
        sums = np.zeros((height + 1, width + 1), dtype=np.float64)
        sums[1:, 1:] = field.cumsum(0).cumsum(1)
        rows, cols = np.arange(height), np.arange(width)
        top = np.clip(rows - radius, 0, height)[:, None]
        bottom = np.clip(rows + radius + 1, 0, height)[:, None]
        left = np.clip(cols - radius, 0, width)[None, :]
        right = np.clip(cols + radius + 1, 0, width)[None, :]
        return (sums[bottom, right] - sums[top, right]
                - sums[bottom, left] + sums[top, left])

    count = box(weight)
    total = box(values * weight)
    return np.where(count > 0, total / np.maximum(count, 1e-9), values)


def own_count(grid):
    """How many of the nine cells around each cell hold its own value."""
    height, width = grid.shape
    padded = np.pad(grid, 1, mode="edge")
    stack = np.stack([padded[y:y + height, x:x + width]
                      for y in range(3) for x in range(3)])
    return (stack == grid[None, :, :]).sum(axis=0)


def map_image(data):
    """One RGBA image, on the palette, with the ramp of the pixels around it."""
    height, width = data.shape[:2]
    pixels = data[..., :3].astype(np.uint32)
    key = (pixels[..., 0] << 16) | (pixels[..., 1] << 8) | pixels[..., 2]
    unique, inverse = np.unique(key.ravel(), return_inverse=True)
    inverse = inverse.astype(np.int32).reshape(height, width)
    count = len(unique)
    colours = np.stack(((unique >> 16) & 255, (unique >> 8) & 255, unique & 255),
                       axis=1).astype(np.uint8)
    lab = to_lab(colours)

    # Nearest colour of every distinct colour, and its distance.
    chosen = np.empty(count, dtype=np.int16)
    best = np.empty(count, dtype=np.float32)
    for start in range(0, count, CHUNK):
        block = lab_distance(lab[start:start + CHUNK], _PAL_LAB)
        chosen[start:start + CHUNK] = block.argmin(axis=1)
        best[start:start + CHUNK] = block.min(axis=1)

    index = chosen[inverse]
    if not (_PASSES and _RAMPS):
        out = data.copy()
        out[..., :3] = _PALETTE[index]
        return out

    # Nearest colour of every distinct colour inside each ramp the image uses.
    ramps = np.unique(_RAMP[chosen])
    ramps = ramps[ramps >= 0]
    inside = np.empty((count, len(ramps)), dtype=np.int16)
    inside_d = np.empty((count, len(ramps)), dtype=np.float32)
    for column, ramp in enumerate(ramps):
        members = np.nonzero(_RAMP == ramp)[0]
        for start in range(0, count, CHUNK):
            block = lab_distance(lab[start:start + CHUNK], _PAL_LAB[members])
            inside[start:start + CHUNK, column] = members[block.argmin(axis=1)]
            inside_d[start:start + CHUNK, column] = block.min(axis=1)

    def column_of(ramp_grid):
        """Ramp id of each pixel to a column of `inside`, or -1."""
        return np.searchsorted(ramps, ramp_grid)

    # The ramp of the area around a pixel: the ramp whose colours fit the wide
    # square around it best, so a ramp that suits a whole shape carries across
    # the shape instead of two near ramps taking turns down it. A green speckle
    # on brown cannot win this vote.
    weight = (data[..., 3] > 0).astype(np.float32)
    best_cost = np.full((height, width), np.inf, dtype=np.float32)
    area_column = np.zeros((height, width), dtype=np.int32)
    for column in range(len(ramps)):
        cost = box_mean(inside_d[inverse, column], weight, _AREA)
        better = cost < best_cost
        best_cost = np.where(better, cost, best_cost)
        area_column = np.where(better, column, area_column)
    area_ramp = ramps[area_column]
    area_alt = inside[inverse, area_column]
    area_alt_d = inside_d[inverse, area_column]

    ramp_grid = _RAMP[index]
    for _ in range(_PASSES):
        wanted = neighbour_mode(ramp_grid)
        column = column_of(wanted)
        valid = (column < len(ramps)) & (ramps[np.minimum(column, len(ramps) - 1)] == wanted)
        if not valid.any():
            break
        column = np.where(valid, column, 0)
        alternative = inside[inverse, column]
        alternative_d = inside_d[inverse, column]
        alone = own_count(ramp_grid) < 3
        different = valid & (alternative != index) & (_RAMP[alternative] != ramp_grid) \
            & ~_SOLO[index]
        cheap = different & ~alone & (alternative_d <= best[inverse] + _TOL)
        keep_light = np.abs(_PAL_LAB[alternative][..., 0] - lab[inverse][..., 0]) \
            <= np.abs(_PAL_LAB[index][..., 0] - lab[inverse][..., 0]) + _LIGHT
        speckle = different & alone & keep_light & (alternative_d <= best[inverse] + _SPECKLE)

        # A pixel on another ramp than the area around it follows the area, even
        # when it sits in a clump of its own kind: that keeps one ramp across a
        # whole shape.
        area_light = np.abs(_PAL_LAB[area_alt][..., 0] - lab[inverse][..., 0]) \
            <= np.abs(_PAL_LAB[index][..., 0] - lab[inverse][..., 0]) + _LIGHT
        follow = (ramp_grid != area_ramp) & (area_alt != index) \
            & ~_SOLO[index] & area_light
        stray = follow & (area_alt_d <= best[inverse] + _SPECKLE)
        # Two ramps that both fit an area to within a few units must not take
        # turns across it: the area keeps one of them from top to bottom.
        smooth = follow & (area_alt_d <= best[inverse] + _TOL)

        near_area = stray | smooth
        moved = cheap | speckle | near_area
        if not moved.any():
            break
        target = np.where(near_area, area_alt, alternative)
        index = np.where(moved, target, index)
        ramp_grid = _RAMP[index]

    out = data.copy()
    out[..., :3] = _PALETTE[index]
    return out


def init(palette, palette_lab, ramp, ramps, tolerance, speckle, lightness,
         area, passes):
    global _PALETTE, _PAL_LAB, _RAMP, _RAMPS, _TOL, _SPECKLE, _LIGHT, _SOLO
    global _AREA, _PASSES
    _PALETTE, _PAL_LAB, _RAMP, _RAMPS = palette, palette_lab, ramp, ramps
    _TOL, _SPECKLE, _LIGHT, _PASSES = tolerance, speckle, lightness, passes
    _AREA = area
    _SOLO = np.bincount(ramp, minlength=ramps)[ramp] == 1


def convert(job):
    (src, dst, force) = job
    if not force and os.path.exists(dst):
        return dst, 0, None
    try:
        with Image.open(src) as img:
            data = np.asarray(img.convert("RGBA"), dtype=np.uint8)
            out = map_image(data)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            Image.fromarray(out, "RGBA").save(dst, format="PNG")
        return dst, os.path.getsize(dst), None
    except Exception as error:              # noqa: BLE001 - report, do not stop
        return dst, 0, "%s: %s" % (src, error)


def mean_error(src_paths, dst_paths, limit=60):
    """Average CIELAB distance between a sample of the inputs and outputs."""
    total, count = 0.0, 0
    for src, dst in list(zip(src_paths, dst_paths))[:limit]:
        with Image.open(src) as a, Image.open(dst) as b:
            rgba = np.asarray(a.convert("RGBA"))
            mask = rgba[..., 3] > 0
            if not mask.any():
                continue
            left = to_lab(rgba[..., :3][mask])
            right = to_lab(np.asarray(b.convert("RGB"))[mask])
            total += float(np.sqrt(((left - right) ** 2).sum(axis=1)).sum())
            count += int(mask.sum())
    return total / count if count else 0.0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--palette", required=True,
                        help="file with hex colours, or the colours as one text")
    parser.add_argument("--src", default=os.path.join(ROOT, "art16"))
    parser.add_argument("--out", default=os.path.join(ROOT, "art16-palette"))
    parser.add_argument("--exclude-type", default="",
                        help="comma separated sprite types to leave out, e.g. npc")
    parser.add_argument("--ramp-tolerance", type=float, default=TOLERANCE,
                        help="CIELAB units a ramp may cost (0 = nearest colour only)")
    parser.add_argument("--speckle-tolerance", type=float, default=SPECKLE,
                        help="CIELAB units a lone pixel may cost to join its neighbours")
    parser.add_argument("--lightness-tolerance", type=float, default=LIGHTNESS,
                        help="how much worse a stray pixel's lightness may get")
    parser.add_argument("--area-radius", type=int, default=AREA,
                        help="half the width of the square that sets the ramp of an area")
    parser.add_argument("--passes", type=int, default=PASSES,
                        help="how often the surrounding ramps are measured (0 = never)")
    parser.add_argument("--limit", type=int, default=0, help="only the first N images")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("-j", "--jobs", type=int, default=8)
    args = parser.parse_args()

    if os.path.exists(args.palette):
        with open(args.palette, encoding="utf-8") as handle:
            text = handle.read()
    else:
        text = args.palette
    ramps = read_ramps(text)
    colors = [colour for ramp in ramps for colour in ramp]
    if not colors:
        raise SystemExit("no colour found; expected hex codes like #1a1c2c")
    if len(colors) > 256:
        raise SystemExit("the palette has %d colours; at most 256 fit in a PNG" % len(colors))

    skip = {t.strip().lower() for t in args.exclude_type.split(",") if t.strip()}
    with open(os.path.join(args.src, "index.json"), encoding="utf-8") as handle:
        index = json.load(handle)

    entries = [e for e in index["images"] if e.get("t", "").lower() not in skip]
    if args.limit:
        entries = entries[:args.limit]

    jobs = [(os.path.join(args.src, e["file"]), os.path.join(args.out, e["file"]), args.force)
            for e in entries]

    palette = np.array(colors, dtype=np.uint8)
    palette_lab = to_lab(palette)
    ramp_id = np.concatenate([np.full(len(ramp), i, dtype=np.int16)
                              for i, ramp in enumerate(ramps)])

    started = time.time()
    with Pool(args.jobs, initializer=init,
              initargs=(palette, palette_lab, ramp_id, len(ramps),
                        args.ramp_tolerance, args.speckle_tolerance,
                        args.lightness_tolerance, args.area_radius,
                        args.passes)) as pool:
        results = pool.map(convert, jobs, chunksize=16)
    failed = [error for *_, error in results if error]
    written = sum(1 for *_, size, error in results if size and not error)
    total = sum(size for *_, size, error in results if not error)

    done = {dst for dst, _, error in results if not error}
    out_index = {
        "source": index.get("source"),
        "scale": index.get("scale"),
        "palette": ["#%02x%02x%02x" % tuple(c) for c in colors],
        "palette_ramps": [len(ramp) for ramp in ramps],
        "images": [e for e in entries if os.path.join(args.out, e["file"]) in done],
    }
    for key in ("tile", "scale_x", "scale_y", "cropped", "obj_scale",
                "obj_scale_x", "obj_scale_y"):
        if key in index:
            out_index[key] = index[key]
    if "regions" in index:
        out_index["regions"] = index["regions"]
    if "types" in index:
        out_index["types"] = index["types"]
    if skip:
        out_index["excluded"] = sorted(skip)

    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as handle:
        json.dump(out_index, handle, separators=(",", ":"))
        handle.write("\n")

    print("palette: %d colours in %d ramps, nearest by CIELAB distance" % (len(colors), len(ramps)))
    print("ramps: %s" % ", ".join(str(len(ramp)) for ramp in ramps))
    print("ramp tolerance: %g CIELAB units, %d passes" % (args.ramp_tolerance, args.passes))
    print("stray pixels: join the ramp of the area up to %g CIELAB units, lightness %g"
          % (args.speckle_tolerance, args.lightness_tolerance))
    print("area radius: %d pixels" % args.area_radius)
    if skip:
        print("left out: %s" % ", ".join(sorted(skip)))
    print("%d images, %d new files, %.1f MB, %d failed, %.0fs"
          % (len(results), written, total / 1e6, len(failed), time.time() - started))
    print("mean colour error: %.2f (CIELAB units, 0 is exact)"
          % mean_error([job[0] for job in jobs], [job[1] for job in jobs]))
    for error in failed[:5]:
        print("  " + error)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())

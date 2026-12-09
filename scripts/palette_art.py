#!/usr/bin/env python3
"""Map every map art PNG onto one fixed palette, nearest colour per pixel.

Nearest is measured as the plain CIELAB distance, the difference the eye sees
between two colours. This keeps the hue of a sprite. The older CIEDE2000
measure weighted low-chroma colours so little that a dark olive turned grey,
which turned whole tiles into a grey and gold speckle.

Pixels keep their alpha, so transparency stays. There is no dithering, so the
result stays flat like the game art.

The palette is a list of hex colours, one per line or separated by spaces or
commas. `--exclude-type` drops whole kinds of sprite, for example `npc`.

    downloads/venv/bin/python scripts/palette_art.py --palette art/palette.txt
    downloads/venv/bin/python scripts/palette_art.py --palette art/palette.txt \
        --src art16 --out art16-palette --exclude-type npc -j 8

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
BITS = 7            # lookup cube: 2**7 = 128 levels per channel
SHIFT = 8 - BITS
LEVELS = (np.arange(2 ** BITS) << SHIFT) + (1 << (SHIFT - 1))   # bin centres

_LUT = None         # set in each worker by init()


def read_palette(text):
    """Every hex colour in the text, in order, without duplicates."""
    seen, colors = set(), []
    for code in re.findall(r"#?\b([0-9a-fA-F]{6})\b", text):
        value = code.lower()
        if value in seen:
            continue
        seen.add(value)
        colors.append(tuple(int(value[i:i + 2], 16) for i in (0, 2, 4)))
    return colors


def to_lab(rgb):
    """sRGB values 0-255, shape (n, 3), to CIELAB with a D65 white point."""
    c = np.asarray(rgb, dtype=np.float64) / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    matrix = np.array([[0.4124, 0.3576, 0.1805],
                       [0.2126, 0.7152, 0.0722],
                       [0.0193, 0.1192, 0.9505]])
    xyz = (c @ matrix.T) / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16.0 / 116.0)
    return np.stack([116.0 * f[:, 1] - 16.0,
                     500.0 * (f[:, 0] - f[:, 1]),
                     200.0 * (f[:, 1] - f[:, 2])], axis=1)


def lab_distance(lab, palette_lab):
    """CIELAB difference between (n, 3) and a set of colours, shape (n, m)."""
    delta = lab[:, None, :] - palette_lab[None, :, :]
    return np.sqrt((delta ** 2).sum(axis=2))


def build_lut(colors):
    """Map each cell of a 128x128x128 colour cube to its nearest palette colour."""
    r, g, b = np.meshgrid(LEVELS, LEVELS, LEVELS, indexing="ij")
    centres = np.stack([r.ravel(), g.ravel(), b.ravel()], axis=1).astype(np.float64)
    pal = to_lab(np.array(colors))
    best = np.empty(len(centres), dtype=np.uint8)
    for start in range(0, len(centres), 16384):
        chunk = to_lab(centres[start:start + 16384])
        best[start:start + 16384] = lab_distance(chunk, pal).argmin(1)
    return np.array(colors, dtype=np.uint8)[best]


def init(lut):
    global _LUT
    _LUT = lut


def convert(job):
    (src, dst, force) = job
    if not force and os.path.exists(dst):
        return dst, 0, None
    try:
        with Image.open(src) as img:
            data = np.asarray(img.convert("RGBA"), dtype=np.uint8)
            rgb = data[..., :3].astype(np.uint32)
            # Same bit order as the cube built in build_lut(): r, then g, then b.
            index = ((rgb[..., 0] >> SHIFT) << (2 * BITS)) | \
                    ((rgb[..., 1] >> SHIFT) << BITS) | (rgb[..., 2] >> SHIFT)
            out = np.empty_like(data)
            out[..., :3] = _LUT[index]
            out[..., 3] = data[..., 3]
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
    parser.add_argument("--limit", type=int, default=0, help="only the first N images")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("-j", "--jobs", type=int, default=8)
    args = parser.parse_args()

    if os.path.exists(args.palette):
        with open(args.palette, encoding="utf-8") as handle:
            text = handle.read()
    else:
        text = args.palette
    colors = read_palette(text)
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

    started = time.time()
    lut = build_lut(colors)
    with Pool(args.jobs, initializer=init, initargs=(lut,)) as pool:
        results = pool.map(convert, jobs, chunksize=64)
    failed = [error for *_, error in results if error]
    written = sum(1 for *_, size, error in results if size and not error)
    total = sum(size for *_, size, error in results if not error)

    done = {dst for dst, _, error in results if not error}
    out_index = {
        "source": index.get("source"),
        "scale": index.get("scale"),
        "palette": ["#%02x%02x%02x" % c for c in colors],
        "images": [e for e in entries if os.path.join(args.out, e["file"]) in done],
    }
    for key in ("tile", "scale_x", "scale_y", "cropped"):
        if key in index:
            out_index[key] = index[key]
    if "regions" in index:
        out_index["regions"] = index["regions"]
    if "types" in index:
        out_index["types"] = [t for t in index["types"] if t.lower() not in skip]
        if skip:
            out_index["types"] = [t for t in out_index["types"] if t not in skip]
    if skip:
        out_index["excluded"] = sorted(skip)

    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as handle:
        json.dump(out_index, handle, separators=(",", ":"))
        handle.write("\n")

    print("palette: %d colours, nearest by CIELAB distance" % len(colors))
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

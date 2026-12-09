#!/usr/bin/env python3
"""Map every map art PNG onto one fixed palette, nearest colour per pixel.

Nearest is measured with CIEDE2000, the standard perceptual colour difference.
That weighs lightness, chroma and hue the way the eye does, so a dark green
stays a dark green instead of turning blue when the palette holds more blues
than greens. Pixels keep their alpha, so transparency stays.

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
BITS = 6            # lookup cube: 2**6 = 64 levels per channel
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


def ciede2000(lab1, lab2):
    """CIEDE2000 difference between (n, 3) and (n, m, 3) Lab arrays."""
    L1, a1, b1 = (lab1[:, i][:, None] for i in range(3))        # (n, 1)
    L2, a2, b2 = (lab2[..., i] for i in range(3))               # (n, m)

    C1 = np.hypot(a1, b1)
    C2 = np.hypot(a2, b2)
    c_bar = (C1 + C2) / 2.0
    g = 0.5 * (1 - np.sqrt(c_bar ** 7 / (c_bar ** 7 + 25.0 ** 7)))
    a1p = (1 + g) * a1
    a2p = (1 + g) * a2
    C1p = np.hypot(a1p, b1)
    C2p = np.hypot(a2p, b2)

    h1p = np.degrees(np.arctan2(b1, a1p)) % 360.0
    h2p = np.degrees(np.arctan2(b2, a2p)) % 360.0
    h1p = np.where((a1p == 0) & (b1 == 0), 0.0, h1p)
    h2p = np.where((a2p == 0) & (b2 == 0), 0.0, h2p)

    dLp = L2 - L1
    dCp = C2p - C1p
    dhp = h2p - h1p
    dhp = np.where(C1p * C2p == 0, 0.0,
                   np.where(dhp > 180, dhp - 360, np.where(dhp < -180, dhp + 360, dhp)))
    dHp = 2 * np.sqrt(C1p * C2p) * np.sin(np.radians(dhp) / 2.0)

    L_bar = (L1 + L2) / 2.0
    C_barp = (C1p + C2p) / 2.0
    h_sum = h1p + h2p
    h_barp = np.where(C1p * C2p == 0, h_sum,
                      np.where(np.abs(h1p - h2p) <= 180, h_sum / 2.0,
                               np.where(h_sum < 360, (h_sum + 360) / 2.0, (h_sum - 360) / 2.0)))

    t = (1 - 0.17 * np.cos(np.radians(h_barp - 30))
         + 0.24 * np.cos(np.radians(2 * h_barp))
         + 0.32 * np.cos(np.radians(3 * h_barp + 6))
         - 0.20 * np.cos(np.radians(4 * h_barp - 63)))
    d_theta = 30 * np.exp(-(((h_barp - 275) / 25.0) ** 2))
    rc = 2 * np.sqrt(C_barp ** 7 / (C_barp ** 7 + 25.0 ** 7))
    sl = 1 + (0.015 * (L_bar - 50) ** 2) / np.sqrt(20 + (L_bar - 50) ** 2)
    sc = 1 + 0.045 * C_barp
    sh = 1 + 0.015 * C_barp * t
    rt = -np.sin(np.radians(2 * d_theta)) * rc

    term_l = dLp / sl
    term_c = dCp / sc
    term_h = dHp / sh
    return np.sqrt(term_l ** 2 + term_c ** 2 + term_h ** 2 + rt * term_c * term_h)


def build_lut(colors):
    """Map each cell of a 64x64x64 colour cube to its nearest palette colour."""
    r, g, b = np.meshgrid(LEVELS, LEVELS, LEVELS, indexing="ij")
    centres = np.stack([r.ravel(), g.ravel(), b.ravel()], axis=1)
    cube = to_lab(centres)
    pal = to_lab(np.array(colors))
    best = np.empty(len(centres), dtype=np.uint8)
    for start in range(0, len(centres), 4096):
        chunk = cube[start:start + 4096]
        best[start:start + 4096] = ciede2000(chunk, pal[None, :, :]).argmin(1)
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


def mean_delta_e(src_paths, dst_paths, limit=60):
    """Average CIEDE2000 difference between a sample of the inputs and outputs."""
    total, count = 0.0, 0
    for src, dst in list(zip(src_paths, dst_paths))[:limit]:
        with Image.open(src) as a, Image.open(dst) as b:
            rgba = np.asarray(a.convert("RGBA"))
            mask = rgba[..., 3] > 0
            if not mask.any():
                continue
            left = to_lab(rgba[..., :3][mask])
            right = to_lab(np.asarray(b.convert("RGB"))[mask])
            total += float(ciede2000(left, right[:, None, :])[:, 0].sum())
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

    print("palette: %d colours, nearest by CIEDE2000" % len(colors))
    if skip:
        print("left out: %s" % ", ".join(sorted(skip)))
    print("%d images, %d new files, %.1f MB, %d failed, %.0fs"
          % (len(results), written, total / 1e6, len(failed), time.time() - started))
    print("mean colour error: %.2f (CIEDE2000 units, 0 is exact)"
          % mean_delta_e([job[0] for job in jobs], [job[1] for job in jobs]))
    for error in failed[:5]:
        print("  " + error)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())

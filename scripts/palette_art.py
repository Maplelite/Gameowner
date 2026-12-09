#!/usr/bin/env python3
"""Map every map art PNG onto one fixed palette, nearest colour per pixel.

The palette is a list of hex colours, one per line or separated by spaces or
commas; text after a `#` on its own line, when the line starts with `#`, is read
as a colour, not a comment. Pixels keep their alpha, so transparency stays.

Nearest colour is the palette entry closest in red-green-blue space, which

tracks colour, tone and value together. Alpha is kept as it is.

    downloads/venv/bin/python scripts/palette_art.py --palette data/palette.txt
    downloads/venv/bin/python scripts/palette_art.py --palette data/palette.txt \
        --src art16 --out art16-palette -j 8

Needs Pillow (in `downloads/venv`). The palette may hold at most 256 colours.
"""

import argparse
import json
import os
import re
import sys
import time
from multiprocessing import Pool

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read_palette(text):
    """Every hex colour in the text, in order, without duplicates."""
    codes = re.findall(r"#?\b([0-9a-fA-F]{6})\b", text)
    seen, colors = set(), []
    for code in codes:
        value = code.lower()
        if value in seen:
            continue
        seen.add(value)
        colors.append(tuple(int(value[i:i + 2], 16) for i in (0, 2, 4)))
    return colors


def make_palette_image(colors):
    """A P image whose palette is exactly `colors`, one pixel per colour."""
    pal = Image.new("P", (len(colors), 1))
    pal.putdata(list(range(len(colors))))
    flat = []
    for c in colors:
        flat.extend(c)
    # Repeat the last colour past the end: spare entries must not be black.
    flat.extend(list(colors[-1]) * ((768 - len(flat)) // 3))
    pal.putpalette(flat)
    return pal


def convert(job):
    (src, dst, colors, force) = job
    if not force and os.path.exists(dst):
        return dst, 0, None
    try:
        with Image.open(src) as img:
            img = img.convert("RGBA")
            alpha = img.getchannel("A")
            pal = make_palette_image(colors)
            small = img.convert("RGB").quantize(palette=pal, dither=Image.Dither.NONE)
            out = small.convert("RGBA")
            out.putalpha(alpha)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            out.save(dst, format="PNG")
        return dst, os.path.getsize(dst), None
    except Exception as error:              # noqa: BLE001 - report, do not stop
        return dst, 0, "%s: %s" % (src, error)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--palette", required=True,
                        help="file with hex colours, or the colours as one text")
    parser.add_argument("--src", default=os.path.join(ROOT, "art16"))
    parser.add_argument("--out", default=os.path.join(ROOT, "art16-palette"))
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

    with open(os.path.join(args.src, "index.json"), encoding="utf-8") as handle:
        index = json.load(handle)

    jobs = []
    for entry in index["images"][:args.limit or None]:
        jobs.append((os.path.join(args.src, entry["file"]),
                     os.path.join(args.out, entry["file"]), colors, args.force))

    started = time.time()
    with Pool(args.jobs) as pool:
        results = pool.map(convert, jobs, chunksize=64)
    failed = [error for *_, error in results if error]
    written = sum(1 for *_, size, error in results if size and not error)
    total = sum(size for *_, size, error in results if not error)

    os.makedirs(args.out, exist_ok=True)
    written_paths = {dst for dst, _, error in results if not error}
    out_index = {
        "source": index.get("source"),
        "scale": index.get("scale"),
        "palette": ["#%02x%02x%02x" % c for c in colors],
        "images": [e for e in index["images"]
                   if os.path.join(args.out, e["file"]) in written_paths],
    }
    for key in ("regions", "types"):
        if key in index:
            out_index[key] = index[key]
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as handle:
        json.dump(out_index, handle, separators=(",", ":"))
        handle.write("\n")

    print("palette: %d colours" % len(colors))
    print("%d images, %d new files, %.1f MB, %d failed, %.0fs"
          % (len(results), written, total / 1e6, len(failed), time.time() - started))
    for error in failed[:5]:
        print("  " + error)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())

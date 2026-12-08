#!/usr/bin/env python3
"""Write Cosmic-readable wz XML for images taken out of a `.nx` file.

The server reads XML (`cosmic/wz/*.wz/...img.xml`), the client reads `.nx`.
This converts a single image (one map, one mob, ...) from the modern `.nx` set
into the XML the server parses, so modern content can exist server-side.

    python3 scripts/nx2xml.py --nx web-client/assets/Map.nx \
        --image Map/Map1/101030404.img --out data/server-wz/Map.wz/Map/Map1

    python3 scripts/nx2xml.py --nx web-client/assets/Mob.nx \
        --image 0100100.img --out data/server-wz/Mob.wz

Element shapes follow the files Cosmic already ships: `<imgdir name>`,
`<int name value>`, `<float>`, `<string>`, `<vector x y>` and
`<canvas name width height>` with its children. Bitmap pixels and audio are not
written: the server only needs the tree.
"""

import argparse
import os
import struct
import sys
import xml.sax.saxutils as sax

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nxread import Nx, TYPES  # noqa: E402

TYPE_NONE, TYPE_INT, TYPE_REAL, TYPE_STRING, TYPE_VECTOR, TYPE_BITMAP, TYPE_AUDIO = range(7)


def attr(value):
    return sax.escape(str(value), {'"': "&quot;", "\n": "&#10;", "\r": "&#13;", "\t": "&#9;"})


def emit(nx, index, name, out, depth):
    _, _, _, ntype, payload = nx.node(index)
    pad = "  " * depth

    if ntype == TYPE_AUDIO:
        return
    if ntype == TYPE_BITMAP:
        _, width, height = struct.unpack_from("<IHH", payload)
        children = nx.children(index)
        if not children:
            out.write('%s<canvas name="%s" width="%d" height="%d"/>\n'
                      % (pad, attr(name), width, height))
            return
        out.write('%s<canvas name="%s" width="%d" height="%d">\n'
                  % (pad, attr(name), width, height))
        for child, child_name in children:
            emit(nx, child, child_name, out, depth + 1)
        out.write("%s</canvas>\n" % pad)
        return

    children = nx.children(index)
    if ntype == TYPE_INT:
        out.write('%s<int name="%s" value="%d"/>\n'
                  % (pad, attr(name), struct.unpack_from("<q", payload)[0]))
    elif ntype == TYPE_REAL:
        value = struct.unpack_from("<d", payload)[0]
        text = ("%f" % value).rstrip("0").rstrip(".")
        out.write('%s<float name="%s" value="%s"/>\n' % (pad, attr(name), text or "0"))
    elif ntype == TYPE_STRING:
        value = nx.value(index)
        out.write('%s<string name="%s" value="%s"/>\n' % (pad, attr(name), attr(value)))
    elif ntype == TYPE_VECTOR:
        x, y = struct.unpack_from("<ii", payload)
        out.write('%s<vector name="%s" x="%d" y="%d"/>\n' % (pad, attr(name), x, y))
    else:
        if not children:
            out.write('%s<imgdir name="%s"/>\n' % (pad, attr(name)))
            return
        out.write('%s<imgdir name="%s">\n' % (pad, attr(name)))
        for child, child_name in children:
            emit(nx, child, child_name, out, depth + 1)
        out.write("%s</imgdir>\n" % pad)
        return

    if children:  # ints/strings with children do occur; keep the tree intact
        for child, child_name in children:
            emit(nx, child, child_name, out, depth)


def convert(nx, image, out_dir):
    index = nx.resolve(image)
    if index is None:
        return None
    name = image.rstrip("/").split("/")[-1]
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, name + ".xml")
    with open(path, "w", encoding="utf-8") as out:
        out.write('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n')
        out.write('<imgdir name="%s">\n' % attr(name))
        for child, child_name in nx.children(index):
            emit(nx, child, child_name, out, 1)
        out.write("</imgdir>\n")
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--nx", required=True, help="file to read the images from")
    parser.add_argument("--image", action="append", required=True,
                        help="path inside the nx file, e.g. Map/Map1/101030404.img")
    parser.add_argument("--out", required=True, help="directory to write the .xml into")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()

    nx = Nx(args.nx)
    missing = 0
    for image in args.image:
        path = convert(nx, image, args.out)
        if path is None:
            print("missing in %s: %s" % (args.nx, image), file=sys.stderr)
            missing += 1
        elif not args.quiet:
            print("%s -> %s" % (image, path))
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())

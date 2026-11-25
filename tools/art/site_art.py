"""The website's art (owner, 15 November: pixel art; then "forget the castle ... make the
background [move] like the game's background on a real map"). Nothing here is drawn: the map is
the game's own title map put together from its tiles and objects, and the panels and buttons are
cut from a credited pack. Credits: packages/site/assets/art/CREDITS.md.

Run from the repository root:
  pnpm exec tsx tools/art/map-dump.ts tidewick /tmp/tidewick.json
  python3 tools/art/site_art.py /tmp/tidewick.json
"""
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
PACKS = ROOT / 'assets/lpc-packs'
PUB = ROOT / 'packages/client-web/public/assets'
OUT = ROOT / 'packages/site/assets/art'

UI = Image.open(
    PACKS / 'lpc-farming-tilesets-magic-animations-and-ui-elements/ui/scrollsandblocks.png'
).convert('RGBA')
OBJECTS = Image.open(PUB / 'lpc-objects/demo-objects.png').convert('RGBA')
OBJECT_RECTS = json.loads((PUB / 'lpc-objects/demo-objects.json').read_text())['objects']


def cut(sheet, x, y, w, h):
    return sheet.crop((x, y, x + w, y + h))


def save(img, name, colors=None):
    OUT.mkdir(parents=True, exist_ok=True)
    if colors:
        # Fewer colours, no dithering: the same pixels, a smaller file.
        img = img.convert('RGBA').quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    img.save(OUT / name, optimize=True)
    print(name, img.size)


# ---------------------------------------------------------------- the background: a real map


def render_map(dump):
    """The map top-down as the game draws it: its tiles, then its objects by their feet."""
    d = json.loads(Path(dump).read_text())
    terrain = Image.open(PUB / 'opening-tiles/terrain-v7/terrain-v7.png').convert('RGBA')
    starter = Image.open(PUB / 'lpc-tiles/demo.png').convert('RGBA')
    sets = {
        'isle-objects': Image.open(PUB / 'opening-objects/isle/isle-objects.png').convert('RGBA'),
        'opening-objects': OBJECTS,
    }
    img = Image.new('RGBA', (d['w'] * 32, d['h'] * 32), (0, 0, 0, 255))
    cache = {}

    def tile(c):
        if c not in cache:
            src, cols = (terrain, 32) if c > 0 else (starter, 8)
            n = abs(c) - 1
            cache[c] = cut(src, (n % cols) * 32, (n // cols) * 32, 32, 32)
        return cache[c]

    for layer in ('ground0', 'ground1', 'ground2'):
        for y, row in enumerate(d['layers'][layer]):
            for x, c in enumerate(row):
                if c:
                    img.alpha_composite(tile(c), (x * 32, y * 32))
    for o in sorted(d['objs'], key=lambda o: o['y']):
        s, f = o['sprite'], o['foot']
        im = cut(sets[o['set']], s['x'], s['y'], s['w'], s['h'])
        px, py = int(o['x'] * 32 - f['x']), int(o['y'] * 32 - f['y'])
        cx, cy = max(0, -px), max(0, -py)
        img.alpha_composite(im.crop((cx, cy, im.width, im.height)), (px + cx, py + cy))
    return img


def ui_parts():
    """The panels and buttons: the parchment scroll and the bevelled wood block."""
    return {
        'scroll.png': cut(UI, 355, 128, 189, 192),
        'wood.png': cut(UI, 97, 129, 93, 93),
        'plank.png': cut(UI, 0, 129, 95, 93),
    }


def main():
    if len(sys.argv) > 1:
        # The game's title map, whole: the page drifts over it as the game's menus do.
        save(render_map(sys.argv[1]), 'map.png', colors=256)
    for name, img in ui_parts().items():
        save(img, name)


if __name__ == '__main__':
    main()

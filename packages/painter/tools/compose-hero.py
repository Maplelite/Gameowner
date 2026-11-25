"""Compose hub/assets/scene/hero.png: the game world seen from above, for the top of the Kichi
Game Hub's front page (owner, 12 November: the background matches the game's style).

Nothing is drawn: it places the game's credited tiles (hub/assets/strip-grass.png, strip-path.png,
tile-paving.png) and its credited objects (mmorpgmaker's demo-objects.png, each object by its
sprite rectangle and foot point in demo-objects.json, with its shadow) as the game places them.
The road along the bottom (ROAD_Y) is kept clear, so the animals that walk it on the page never
cross an object; the page reads ROAD from the image's bottom edge (hub.css, .hero-world).
Run: python3 tools/compose-hero.py <path to demo-objects.png> <path to demo-objects.json>
"""
import json, random, sys
from PIL import Image

W, H, T = 1920, 480, 32
ROAD_Y = 12  # tile row of the road: 384..416 px, 64 px above the bottom edge
HUB = 'hub/assets/'
sheet = Image.open(sys.argv[1]).convert('RGBA')
objects = json.load(open(sys.argv[2]))['objects']
grass = Image.open(HUB + 'strip-grass.png').convert('RGBA')
path = Image.open(HUB + 'strip-path.png').convert('RGBA')
paving = Image.open(HUB + 'tile-paving.png').convert('RGBA')
cut = lambda im, i: im.crop((i * T, 0, i * T + T, T))
GRASS = [cut(grass, i) for i in range(grass.width // T)]
PATH = [cut(path, i) for i in range(path.width // T)]

rnd = random.Random(12)
out = Image.new('RGBA', (W, H))
plaza = (23, 5, 37, 12)  # tiles x0, y0, x1, y1: the square ends where the road begins
for ty in range(H // T):
    for tx in range(W // T):
        if plaza[0] <= tx < plaza[2] and plaza[1] <= ty < plaza[3]: tile = paving
        elif ty == ROAD_Y: tile = PATH[(tx + ty) % len(PATH)]
        else: tile = GRASS[0 if rnd.random() < .78 else 1 if rnd.random() < .7 else 2]
        out.alpha_composite(tile, (tx * T, ty * T))

placed = []
road_top, road_bottom = ROAD_Y * T, (ROAD_Y + 1) * T
def put(name, fx, fy):
    o = objects[name]; sp = o['sprite']; foot = o['foot']
    top = fy - foot['y']; bottom = top + sp['h']
    # Nothing on the road: an object stands wholly above it or wholly below it.
    if bottom > road_top and top < road_bottom: return
    placed.append((fy, name, fx))

# The square: a fountain, lamps, benches, stalls, a statue.
x0, x1, top = plaza[0] * T, plaza[2] * T, plaza[1] * T
cx = (x0 + x1) // 2
put('statue', cx, top + 44)
put('tall-fountain', cx, 9 * T + 4)
for x in (x0 + 20, x1 - 20): put('lamp-post', x, top + 40); put('lamp-post', x, road_top - 4)
for dx in (-150, 150): put('garden-bench', cx + dx, 11 * T - 4)
put('flower-stall', x0 + 100, top + 72); put('potion-stall', x1 - 96, top + 100)
for x in (x0 - 40, x1 + 40): put('round-flower-bed', x, 7 * T); put('round-flower-bed', x, 10 * T + 20)
# Beside the road: flower beds above it; hedges and flowers below it.
for x, n in ((180, 'flowers-roses'), (420, 'flowers-blue'), (560, 'tulips-red'), (1440, 'flowers-purple'), (1600, 'flowers-orange'), (1760, 'flowers-yellow')):
    put(n, x, road_top - 4)
for x, n in ((90, 'hedge-bed'), (300, 'flowers-yellow'), (520, 'twin-hedge-bed'), (1380, 'hedge-bed'), (1560, 'flowers-roses'), (1820, 'twin-hedge-bed')):
    put(n, x, H - 6)
put('gazebo', 1560, 8 * T); put('dolmen', 320, 8 * T + 4); put('boulder', 640, 10 * T + 10); put('rock-pile', 1290, 10 * T + 14)
put('standing-stone', 120, 10 * T + 20); put('chest', 1380, 10 * T + 20)
# The forest's edge along the top and the sides.
trees = ['oak', 'leafy-tree', 'round-tree', 'broadleaf', 'tall-tree', 'fir', 'spruce', 'fir-small', 'fruit-tree', 'blossom-tree', 'fir-huge']
for row, (lo, hi), step in ((0, (40, 80), (60, 100)), (1, (120, 170), (80, 130))):
    x = -30 + row * 40
    while x < W + 60:
        if row == 0 or not (x0 - 60 < x < x1 + 60): put(rnd.choice(trees), x, rnd.randint(lo, hi))
        x += rnd.randint(*step)
for _ in range(14):
    fx, fy = rnd.randint(0, W), rnd.randint(200, 330)
    if not (x0 - 50 < fx < x1 + 50): put(rnd.choice(['bush-round', 'bush-small', 'shrub']), fx, fy)

for fy, name, fx in sorted(placed):
    o = objects[name]; sp = o['sprite']; foot = o['foot']
    at = (int(fx - foot['x']), int(fy - foot['y']))
    if 'shadow' in o:
        sh = o['shadow']; layer = Image.new('RGBA', (W, H)); layer.paste(sheet.crop((sh['x'], sh['y'], sh['x'] + sh['w'], sh['y'] + sh['h'])), at); out.alpha_composite(layer)
    layer = Image.new('RGBA', (W, H)); layer.paste(sheet.crop((sp['x'], sp['y'], sp['x'] + sp['w'], sp['y'] + sp['h'])), at); out.alpha_composite(layer)
out.convert('RGB').save(HUB + 'scene/hero.png', optimize=True)
print('saved', len(placed), 'objects')

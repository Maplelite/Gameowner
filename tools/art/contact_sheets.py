import json, os, sys, glob
from PIL import Image, ImageDraw
SRC, OUT, REF = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)
CELL, COLS, ROWS = 300, 4, 4
packs = sorted(p for p in os.listdir(SRC) if os.path.isdir(os.path.join(SRC, p)))
ref = Image.open(REF).convert('RGBA')
entries = []
for p in packs:
    pngs = [f for f in glob.glob(os.path.join(SRC, p, '**', '*.png'), recursive=True)]
    gifs = [f for f in glob.glob(os.path.join(SRC, p, '**', '*.gif'), recursive=True)]
    files = pngs or gifs
    if not files: continue
    best = None
    for f in files:
        try:
            with Image.open(f) as im: w, h = im.size
        except Exception: continue
        score = w * h
        if best is None or score > best[0]: best = (score, f, w, h)
    if best: entries.append((p, best[1], best[2], best[3], len(files)))
sheets = []
for s in range(0, len(entries), COLS * ROWS):
    chunk = entries[s:s + COLS * ROWS]
    img = Image.new('RGBA', (COLS * CELL, ROWS * (CELL + 28)), (60, 64, 72, 255))
    d = ImageDraw.Draw(img)
    for i, (p, f, w, h, n) in enumerate(chunk):
        x, y = (i % COLS) * CELL, (i // COLS) * (CELL + 28)
        try:
            im = Image.open(f).convert('RGBA')
            # top-left crop of up to 4 rows of 64px frames so frames stay readable, then fit
            crop = im.crop((0, 0, min(w, 512), min(h, 256)))
            scale = min((CELL - 8) / crop.width, (CELL - 8 - 70) / crop.height, 2.0)
            crop = crop.resize((max(1, int(crop.width * scale)), max(1, int(crop.height * scale))), Image.NEAREST)
            img.alpha_composite(crop, (x + 4, y + 30))
            # an LPC character (64x64 walk frame) at the same scale for size comparison
            r = ref.resize((max(1, int(64 * scale)), max(1, int(64 * scale))), Image.NEAREST)
            img.alpha_composite(r, (x + CELL - r.width - 4, y + CELL + 28 - r.height - 2))
        except Exception as e:
            d.text((x + 6, y + 40), 'unreadable', fill=(255, 120, 120, 255))
        d.text((x + 6, y + 4), f"{s+i+1}. {p[:34]}", fill=(255, 255, 255, 255))
        d.text((x + 6, y + 16), f"{w}x{h}, {n} files", fill=(200, 200, 210, 255))
    path = os.path.join(OUT, f'sheet-{s // (COLS * ROWS) + 1}.png')
    img.save(path); sheets.append(path)
json.dump([e[:1] + e[2:] for e in entries], open(os.path.join(OUT, 'index.json'), 'w'))
print(len(entries), 'packs on', len(sheets), 'sheets')

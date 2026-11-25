"""Writes docs/progress.md: every engine row of docs/PLAN.md once, weighted by size.

Inputs (kept beside this script): sizes.json (row id -> weight 1/3/8/20, area, name) and
partial.json (row id -> [share merged, note] for rows in progress). Umbrella rows whose work
is split into lettered parts (H5, H6, H7, H8) are left out so nothing counts twice.
Run: python3 tools/progress/report.py
"""
import json, re, os
from collections import defaultdict

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.dirname(os.path.dirname(here))
UMBRELLAS = {'H5', 'H6', 'H7', 'H8'}
# Sample game rows are test game content, not engine work.
TEST_GAME = re.compile(r'^(O|K|G|J)\d|^B9\.1')
rows, seen = [], {}
for line in open(os.path.join(root, 'docs/PLAN.md')):
    m = re.match(r'^(?:\| \[(x| |~)\] \| |- \[(x| |~)\] )\*\*([A-Za-z]+[0-9][A-Za-z0-9.]*)', line)
    if not m: continue
    st, rid = (m.group(1) or m.group(2)), m.group(3)
    if TEST_GAME.match(rid) or rid in UMBRELLAS: continue
    if rid in seen:
        if st == 'x': seen[rid]['state'] = 'x'
        continue
    seen[rid] = {'id': rid, 'state': st}; rows.append(seen[rid])
sz = json.load(open(os.path.join(here, 'sizes.json')))
part = json.load(open(os.path.join(here, 'partial.json')))
# Extra systems (owner, 12 November): built after basic completion, not counted towards it.
extra = json.load(open(os.path.join(here, 'extra.json')))
extras = [r for r in rows if r['id'] in extra and r['id'] in sz]
rows = [r for r in rows if r['id'] not in extra]
rows = [r for r in rows if r['id'] in sz]
def done(r): return 1.0 if r['state'] == 'x' else part.get(r['id'], [0])[0]
T = sum(sz[r['id']]['w'] for r in rows); D = sum(sz[r['id']]['w'] * done(r) for r in rows)
area = defaultdict(lambda: [0, 0, 0, 0])
for r in rows:
    a, w = sz[r['id']]['area'], sz[r['id']]['w']
    area[a][0] += w; area[a][1] += w * done(r); area[a][2] += 1; area[a][3] += r['state'] == 'x'
# The hub rows are dropped on the own-game branch, so the area can hold nothing at all.
hubT = area['Creator hub'][0] if 'Creator hub' in area else 0
hubD = area['Creator hub'][1] if 'Creator hub' in area else 0
hub_note = f' Without the creator hub: {100*(D-hubD)/(T-hubT):.0f}%.' if hubT else ''
nd = sum(1 for r in rows if r['state'] == 'x')
order = sorted(area, key=lambda a: -area[a][0])
L = ['# KichiCreator progress\n',
     'Every engine row of docs/PLAN.md once (the test game rows O, K, G and J are left out), weighted by size: 1 small (one rule, one screen fix), 3 medium (one feature or editor panel), 8 large (a whole system), 20 foundational (the kernel, accounts, the editor shell, the server app). Hub and website rows count at most medium, since they build on accounts, the server app and the website that exist (payments stay large); umbrella rows split into parts (H5, H6, H7, H8) count through their parts only. Sizes are estimates; a row in progress counts the share merged. Made by tools/progress/report.py.\n',
     f'**Basic completion: {100*D/T:.0f}% of the work** ({D:.0f} of {T} points).{hub_note} By plain row count: {nd} of {len(rows)} rows ({100*nd/len(rows):.0f}%).\n',
     '## By area\n', '| Area | Rows done | Work done | Share of all work |', '|---|---|---|---|']
for a in order:
    w, d, n, x = area[a]
    if w == 0: continue
    L.append(f'| {a} | {x} of {n} | {100*d/w:.0f}% | {100*w/T:.0f}% |')
L += ['\n## In progress\n', '| Row | What | Size | Done | Adds when finished |', '|---|---|---|---|---|']
for r in rows:
    if r['state'] != 'x' and r['id'] in part:
        w = sz[r['id']]['w']; f, note = part[r['id']]
        L.append(f"| {r['id']} | {sz[r['id']]['name']} ({note}) | {w} | {100*f:.0f}% | {100*w*(1-f)/T:.1f}% |")
L.append('\n## To come\n\nIn the order of docs/PLAN.md; "Adds" is how much the total rises when the row is done.')
for a in order:
    items = [r for r in rows if sz[r['id']]['area'] == a and r['state'] != 'x' and r['id'] not in part]
    if not items: continue
    L += [f'\n### {a}\n', '| Row | What | Size | Adds |', '|---|---|---|---|']
    L += [f"| {r['id']} | {sz[r['id']]['name']} | {sz[r['id']]['w']} | {100*sz[r['id']]['w']/T:.1f}% |" for r in items]
eT = sum(sz[r['id']]['w'] for r in extras); eD = sum(sz[r['id']]['w'] * done(r) for r in extras)
L += ['\n## Extra, after basic completion (not counted above)\n', f'Owner, 12 November: "Our goal is to reach basic completion- the extra stuff is on top of that." {len(extras)} rows, {100*eD/eT:.0f}% done.\n', '| Row | What | Size | Done |', '|---|---|---|---|']
L += [f"| {r['id']} | {extra[r['id']]} | {sz[r['id']]['w']} | {100*done(r):.0f}% |" for r in extras]
L.append('\n## Done')
for a in order:
    items = [r for r in rows if sz[r['id']]['area'] == a and r['state'] == 'x']
    if items: L += [f'\n### {a} ({len(items)} rows)\n', ', '.join(f"{r['id']} {sz[r['id']]['name']}" for r in items) + '.']
open(os.path.join(root, 'docs/progress.md'), 'w').write('\n'.join(L) + '\n')
hub = f' without hub {100*(D-hubD)/(T-hubT):.1f}%;' if hubT else ''
print(f'{100*D/T:.1f}% ({D:.0f}/{T});{hub} rows {nd}/{len(rows)}')

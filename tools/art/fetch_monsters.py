import json, os, re, subprocess, sys, zipfile, html, urllib.parse
SRC, OUT = sys.argv[1], sys.argv[2]
d = json.load(open(SRC))
seen = set(); packs = []
for batch in d['finds']:
    for f in batch:
        u = f['url'].strip()
        if u.rstrip('/').lower() in seen: continue
        if f['name'].startswith(('NOT A FIT', 'Repository check', 'Universal LPC generator')): continue
        seen.add(u.rstrip('/').lower()); packs.append(f)
def slug(s):
    s = re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-'); return s[:50] or 'pack'
KEEP = ('.png', '.gif', '.txt', '.md', '.csv')
def curl(url, dest, maxmb):
    r = subprocess.run(['curl', '-sSL', '--max-time', '120', '--max-filesize', str(maxmb*1024*1024), '-o', dest, url], capture_output=True, text=True)
    return r.returncode == 0 and os.path.exists(dest)
report = []
os.makedirs(OUT, exist_ok=True)
for f in packs:
    name = slug(f['name']); base = os.path.join(OUT, name); i = 2
    while os.path.exists(base): base = os.path.join(OUT, f'{name}-{i}'); i += 1
    url = f['url'].strip(); status = ''
    if 'opengameart.org' not in url:
        report.append({'pack': os.path.basename(base), 'name': f['name'], 'url': url, 'status': 'manual (not OpenGameArt)', 'files': 0}); continue
    os.makedirs(base)
    page = os.path.join(base, '.page.html')
    if not curl(url, page, 5):
        report.append({'pack': os.path.basename(base), 'name': f['name'], 'url': url, 'status': 'page failed', 'files': 0}); os.remove(page) if os.path.exists(page) else None; continue
    text = open(page, encoding='utf-8', errors='replace').read(); os.remove(page)
    links = sorted(set(html.unescape(m) for m in re.findall(r'href="(https://opengameart\.org/sites/default/files/[^"]+)"', text)))
    links = [l for l in links if l.lower().split('?')[0].endswith(('.png', '.gif', '.zip'))]
    got = 0
    for l in links[:30]:
        fn = urllib.parse.unquote(l.split('/')[-1].split('?')[0])
        fn = re.sub(r'[^A-Za-z0-9._ ()-]', '_', fn)
        dest = os.path.join(base, fn)
        if not curl(l, dest, 25): continue
        if fn.lower().endswith('.zip'):
            try:
                with zipfile.ZipFile(dest) as z:
                    for m in z.infolist():
                        if m.is_dir() or not m.filename.lower().endswith(KEEP) or m.file_size > 25*1024*1024: continue
                        safe = re.sub(r'[^A-Za-z0-9._ ()/-]', '_', m.filename).replace('..', '_').lstrip('/')
                        target = os.path.join(base, os.path.splitext(fn)[0], safe)
                        if not os.path.realpath(target).startswith(os.path.realpath(base) + os.sep): continue
                        os.makedirs(os.path.dirname(target), exist_ok=True)
                        with z.open(m) as src, open(target, 'wb') as dst: dst.write(src.read())
                        got += 1
            except zipfile.BadZipFile:
                pass
            os.remove(dest)
        else:
            got += 1
    meta = {k: f.get(k) for k in ('name', 'url', 'artist', 'licence', 'creatures', 'frame_size', 'directions', 'animations')}
    json.dump(meta, open(os.path.join(base, 'pack.json'), 'w'), indent=2)
    report.append({'pack': os.path.basename(base), 'name': f['name'], 'url': url, 'status': 'ok' if got else 'no files found', 'files': got})
    print(f"{got:3d} {os.path.basename(base)}", flush=True)
json.dump(report, open(os.path.join(OUT, '.fetch-report.json'), 'w'), indent=2)
print('done', len(report))

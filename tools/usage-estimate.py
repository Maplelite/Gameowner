# Sums weighted token cost from this session's transcripts (main + all subagents) between two UTC times.
# Weights: price ratios per model (input 1, cache write 1.25, cache read 0.1, output 5) x model factor.
import json, sys, os, glob
from datetime import datetime, timezone
ROOT = '/root/.claude/projects/-home-user-mmorpgmaker'
def ts(s): return datetime.fromisoformat(s.replace('Z', '+00:00'))
start = ts(sys.argv[1]); end = ts(sys.argv[2]) if len(sys.argv) > 2 else datetime.now(timezone.utc)
FACT = lambda m: 1.0 if (m and 'opus' in m) else (0.6 if (m and 'sonnet' in m) else (0.2 if (m and 'haiku' in m) else 1.0))
tot = {}; seen = set()
files = glob.glob(ROOT + '/**/*.jsonl', recursive=True)
for f in files:
    try:
        if datetime.fromtimestamp(os.path.getmtime(f), timezone.utc) < start: continue
        for line in open(f, errors='ignore'):
            if '"usage"' not in line: continue
            try: d = json.loads(line)
            except Exception: continue
            t = d.get('timestamp'); m = d.get('message') or {}
            u = m.get('usage'); mid = m.get('id')
            if not t or not u: continue
            if mid:
                if mid in seen: continue
                seen.add(mid)
            tt = ts(t)
            if tt < start or tt > end: continue
            w = (u.get('input_tokens', 0) + 1.25 * u.get('cache_creation_input_tokens', 0) + 0.1 * u.get('cache_read_input_tokens', 0) + 5 * u.get('output_tokens', 0)) * FACT(m.get('model'))
            k = m.get('model') or '?'
            tot[k] = tot.get(k, 0) + w
    except Exception as e:
        pass
s = sum(tot.values())
for k, v in sorted(tot.items(), key=lambda x: -x[1]): print(f'{k}: {v/1e6:.2f}M units')
print(f'TOTAL {s/1e6:.2f}M units')

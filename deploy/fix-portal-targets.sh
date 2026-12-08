#!/usr/bin/env bash
# Make every portal lead somewhere.
#
# The server knows 5292 fields, but a field can send the player through a portal
# to a map the server does not have. This reads the audit, takes every missing
# portal target that exists in the client's Map.nx, imports it with
# deploy/import-server-content.sh (map, its mobs and NPCs, pre-BB balance) and
# repeats until nothing more can be imported.
#
#   deploy/fix-portal-targets.sh          # up to 5 rounds
#   deploy/restart-server.sh              # load the new maps
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ASSETS=${ASSETS:-$ROOT/web-client/assets}
PY=${PY:-python3}
ROUNDS=${ROUNDS:-5}
cd "$ROOT"

if [ ! -f "/tmp/drops.txt" ]; then
  echo "note: no /tmp/drops.txt, the audit will skip drop checks"
fi

drops_arg=()
[ -f "/tmp/drops.txt" ] && drops_arg=(--drops /tmp/drops.txt)

for round in $(seq 1 "$ROUNDS"); do
  "$PY" scripts/content_audit.py "${drops_arg[@]}" --json data/content-audit.json >/dev/null

  ids=$("$PY" - <<'EOF'
import json, subprocess, os
d = json.load(open('data/content-audit.json'))
out = []
for entry in d['portals']['missing']:
    target = entry['to']
    found = subprocess.run(
        ['python3', 'scripts/nxcontent.py', 'locate', '--nx',
         os.environ.get('ASSETS', 'web-client/assets') + '/Map.nx',
         '--id', target, '--under', 'Map'],
        capture_output=True)
    if found.returncode == 0:
        out.append(target)
print(' '.join(out))
EOF
)

  if [ -z "$ids" ]; then
    echo "round $round: no missing portal target is importable"
    break
  fi

  echo "round $round: importing $ids"
  deploy/import-server-content.sh $ids | tail -3
done

"$PY" scripts/content_audit.py "${drops_arg[@]}" --json data/content-audit.json

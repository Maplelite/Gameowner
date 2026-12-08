#!/usr/bin/env bash
# Import a full modern (GMS v154) wz set as the client's NX assets.
#
#   deploy/import-v154.sh                # into web-client/assets
#   OUT_DIR=/tmp/assets deploy/import-v154.sh
#
# Each .wz is pulled out of the split setup on the Internet Archive with
# scripts/wzpick.py (HTTP range reads, no full client download), converted with
# the same NoLifeWzToNx build deploy/nx.sh uses, and the .wz is deleted again so
# the workspace only holds the .nx the client streams.
#
# Sound.wz is skipped: it is the biggest file and only carries music.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${OUT_DIR:-$ROOT/web-client/assets}"
WORK="${WORK:-$ROOT/downloads/v154full}"
BIN="$ROOT/.cache/tools/bin/NoLifeWzToNx"

FILES=(
  Base String Item Etc Reactor Morph TamingMob
  Npc Effect Character Map Mob Skill Quest UI Sound
)

mkdir -p "$OUT_DIR" "$WORK"
[[ -x "$BIN" ]] || { echo "missing $BIN (run deploy/nx.sh once)" >&2; exit 1; }

for name in "${FILES[@]}"; do
  nx="$OUT_DIR/$name.nx"
  if [[ -s "$nx" && "$name" != "Sound" ]]; then
    echo "== $name: already imported ($(du -h "$nx" | cut -f1))"
    continue
  fi

  wz="$WORK/$name.wz"
  if [[ ! -s "$wz" ]]; then
    echo "== $name: downloading"
    python3 -u "$ROOT/scripts/wzpick.py" get "$name.wz" "$wz"
  fi

  echo "== $name: converting"
  ( cd "$WORK" && "$BIN" "$name.wz" -c )
  if [[ ! -s "$WORK/$name.nx" ]]; then
    echo "!! $name: converter produced no NX" >&2
    exit 1
  fi

  mv "$WORK/$name.nx" "$nx"
  rm -f "$wz"
  echo "== $name: done ($(du -h "$nx" | cut -f1)), $(df -h "$OUT_DIR" | tail -1 | awk '{print $4}') free"
done

echo "imported into $OUT_DIR:"
ls -la "$OUT_DIR"/*.nx

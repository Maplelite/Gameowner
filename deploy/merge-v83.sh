#!/usr/bin/env bash
# Put the v83 images that newer asset sets dropped back into the client's .nx.
#
#   deploy/merge-v83.sh                    # Map, the file that loses the most
#   FILES="Map Npc" deploy/merge-v83.sh    # add another category
#
# The client reads one .nx per game file, so a v154 Map.nx only holds the maps
# that still exist in v154 (2252 of the server's 5262) and every other field
# comes up black. scripts/nxmerge.py writes the union of both files instead,
# with the modern one winning wherever it has the same image.
#
# Map is the only default: Npc was measured too and the v83 client set covers
# just 1620 of the server's 6962 NPC ids, so merging it adds 10 images.
#
# Needs the v83 .nx set as well (deploy/nx.sh writes one from a v83 client).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ASSETS="${ASSETS:-$ROOT/web-client/assets}"
V83="${V83_DIR:-$ROOT/downloads/wz-v83/83}"
FILES="${FILES:-Map}"

for name in $FILES; do
  modern="$ASSETS/$name.nx"
  old="$V83/$name.nx"
  stamp="$modern.merged-v83"

  if [[ ! -s "$modern" ]]; then
    echo "== $name: no $modern, skipping"
    continue
  fi
  if [[ ! -s "$old" ]]; then
    echo "== $name: no v83 copy at $old, skipping"
    continue
  fi
  if [[ -f "$stamp" ]] && [[ "$(cat "$stamp")" == "$(stat -c '%s %Y' "$old")" ]]; then
    echo "== $name: already merged with $(basename "$V83")"
    continue
  fi

  echo "== $name: merging $(du -h "$modern" | cut -f1) modern with $(du -h "$old" | cut -f1) v83"
  temp="$ASSETS/$name.merged.nx"
  python3 -u "$ROOT/scripts/nxmerge.py" --base "$modern" --fill "$old" --out "$temp"
  mv -f "$temp" "$modern"
  echo "$(stat -c '%s %Y' "$old")" > "$stamp"
  echo "== $name: done ($(du -h "$modern" | cut -f1)), $(df -h "$ASSETS" | tail -1 | awk '{print $4}') free"
done

#!/usr/bin/env bash
# Import modern maps into the server's wz, with pre-Big Bang mob stats.
#
#   deploy/import-server-content.sh 101030404 101030405
#
# For each map id this converts the map image from the client's Map.nx into the
# XML the server reads, then converts the mobs, npcs and reactors that map
# spawns, rebalances those mobs to the v83 curve (scripts/prebb.py) and copies
# everything that the server does not already have into cosmic/wz. Bitmaps and
# sound are not converted: the server never reads pixels.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
ASSETS=${ASSETS:-$ROOT/web-client/assets}
WZ=${WZ:-$ROOT/cosmic/wz}
OUT=${OUT:-$ROOT/data/server-wz}
PY=${PY:-python3}

if [ $# -lt 1 ]; then
    echo "usage: deploy/import-server-content.sh <map id> [map id ...]" >&2
    exit 2
fi

mkdir -p "$OUT"
maps=0
mobs_total=0
installed=0

for id in "$@"; do
    path=$("$PY" "$ROOT/scripts/nxcontent.py" locate --nx "$ASSETS/Map.nx" --id "$id" --under Map) || {
        echo "== $id: not in $ASSETS/Map.nx, skipped"
        continue
    }
    folder=$(basename "$(dirname "$path")")
    map_out="$OUT/Map.wz/Map/$folder"
    "$PY" "$ROOT/scripts/nx2xml.py" --nx "$ASSETS/Map.nx" --image "$path" --out "$map_out" >/dev/null
    xml="$map_out/$id.img.xml"
    maps=$((maps + 1))

    life=$("$PY" "$ROOT/scripts/nxcontent.py" life --xml "$xml" 2>/dev/null || true)
    mob_ids=$(printf '%s\n' "$life" | awk '$1=="mob"{print $2}' | sort -u)
    npc_ids=$(printf '%s\n' "$life" | awk '$1=="npc"{print $2}' | sort -u)

    new_mobs=0
    for mob in $mob_ids; do
        padded=$(printf '%07d' "$mob")
        if [ -f "$WZ/Mob.wz/$padded.img.xml" ] && [ ! -f "$OUT/Mob.wz/$padded.img.xml" ]; then
            continue
        fi
        if "$PY" "$ROOT/scripts/nx2xml.py" --nx "$ASSETS/Mob.nx" \
                --image "$padded.img" --out "$OUT/Mob.wz" --quiet; then
            new_mobs=$((new_mobs + 1))
        fi
    done

    new_npcs=0
    for npc in $npc_ids; do
        padded=$(printf '%07d' "$npc")
        if [ -f "$WZ/Npc.wz/$padded.img.xml" ]; then
            continue
        fi
        if "$PY" "$ROOT/scripts/nx2xml.py" --nx "$ASSETS/Npc.nx" \
                --image "$padded.img" --out "$OUT/Npc.wz" --quiet; then
            new_npcs=$((new_npcs + 1))
        fi
    done

    printf '== %s: map from %s, %d mobs, %d npcs\n' "$id" "$path" "$new_mobs" "$new_npcs"
    mobs_total=$((mobs_total + new_mobs))
done

if [ -f "$OUT/prebb.json" ]; then
    table="$OUT/prebb.json"
else
    table="$ROOT/data/balance/prebb.json"
fi

if [ -d "$OUT/Mob.wz" ] && [ -n "$(ls -A "$OUT/Mob.wz" 2>/dev/null)" ]; then
    "$PY" "$ROOT/scripts/prebb.py" apply --mobs "$OUT/Mob.wz" --table "$table"
fi

for file in $(find "$OUT" -name '*.img.xml'); do
    relative=${file#"$OUT"/}
    if [ -f "$WZ/$relative" ]; then
        continue
    fi
    mkdir -p "$WZ/$(dirname "$relative")"
    cp "$file" "$WZ/$relative"
    installed=$((installed + 1))
done

echo "== $maps maps, $mobs_total new mobs, $installed images installed into $WZ"
echo "   restart the server to pick them up"

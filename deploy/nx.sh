#!/usr/bin/env bash
# Build the WZ -> NX converter and turn a folder of real .wz archives into the
# .nx files the browser client streams (web-client/assets/).
#
#   deploy/nx.sh /path/to/v83/wz              # output goes to web-client/assets
#   WZ_DIR=/path/to/wz OUT_DIR=/tmp/nx deploy/nx.sh
#
# The folder must contain the actual Client .wz archives (Base.wz, Character.wz,
# Item.wz, Map.wz, Mob.wz, Npc.wz, Skill.wz, String.wz, Effect.wz, Etc.wz,
# Quest.wz, Reactor.wz, Sound.wz, TamingMob.wz, UI.wz ...). Cosmic's own
# `cosmic/wz` folder is NOT usable: it is server-side XML with no bitmaps.
#
# Client asset rules (from web-client/README.md):
#   * every .wz from v83 except UI.wz
#   * UI.wz from v153 or newer
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WZ_DIR="${1:-${WZ_DIR:-}}"
OUT_DIR="${OUT_DIR:-$ROOT/web-client/assets}"
CACHE="$ROOT/.cache/tools"
SRC="$CACHE/NoLifeWzToNx"
BIN="$CACHE/bin/NoLifeWzToNx"
ZLIB="${ZLIB_PREFIX:-$HOME/tools/zlib}"
LZ4="${LZ4_PREFIX:-$HOME/tools/mysql}"

die() { echo "error: $*" >&2; exit 1; }

[[ -n "$WZ_DIR" ]] || die "usage: $0 <folder with .wz archives>"
shopt -s nullglob
wz_files=()
for candidate in "$WZ_DIR"/*.wz; do
  [[ -f "$candidate" ]] && wz_files+=("$candidate")
done
[[ ${#wz_files[@]} -gt 0 ]] || die "no .wz archives in $WZ_DIR (extracted XML folders such as cosmic/wz cannot be converted; supply the client's binary .wz files)"

# --- converter -----------------------------------------------------------------
if [[ ! -x "$BIN" ]]; then
  echo "building NoLifeWzToNx"
  [[ -d "$SRC/.git" ]] || git clone --depth 1 https://github.com/ryantpayton/NoLifeWzToNx "$SRC"
  mkdir -p "$CACHE/bin"
  [[ -f "$ZLIB/include/zlib.h" ]] || die "zlib headers not found at $ZLIB (set ZLIB_PREFIX)"
  [[ -f "$LZ4/include/lz4.h" ]] || die "lz4 headers not found at $LZ4 (set LZ4_PREFIX)"
  if grep -q "std::experimental::filesystem" "$SRC/NoLifeWzToNx.cpp"; then
    sed -i 's/std::experimental::filesystem/std::filesystem/g' "$SRC/NoLifeWzToNx.cpp"
  fi
  ( cd "$SRC" && g++ -std=c++17 -O2 -Iincludes/libsquish -I"$ZLIB/include" -I"$LZ4/include" \
      NoLifeWzToNx.cpp Keys.cpp includes/libsquish/*.cpp "$ZLIB/lib/libz.a" \
      -L"$LZ4/lib" -Wl,-rpath,"$LZ4/lib" -llz4 -o "$BIN" )
fi

# --- convert -------------------------------------------------------------------
mkdir -p "$OUT_DIR"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp -f "${wz_files[@]}" "$STAGE"/

for wz in "$STAGE"/*.wz; do
  base="$(basename "$wz")"
  [[ "$base" == "List.wz" ]] && { echo "skip List.wz"; continue; }
  echo "converting $base"
  "$BIN" "$wz" -c
done

shopt -s nullglob
made=("$STAGE"/*.nx)
[[ ${#made[@]} -gt 0 ]] || die "converter produced no .nx files"
cp -f "${made[@]}" "$OUT_DIR"/

# The classic Cash Shop art is read from UI_83.nx; when the supplied UI.wz is a
# v83 file it doubles as both sets.
if [[ -f "$OUT_DIR/UI.nx" && ! -f "$OUT_DIR/UI_83.nx" ]]; then
  cp -f "$OUT_DIR/UI.nx" "$OUT_DIR/UI_83.nx"
fi

echo
echo "assets in $OUT_DIR:"
ls -lh "$OUT_DIR"/*.nx
echo
echo "rebuild the client (it embeds the asset list):"
echo "  cd $ROOT/web-client && ./scripts/build_wasm.sh"

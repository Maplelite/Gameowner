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
  # codecvt_utf8_utf16<wchar_t> cannot convert a u16string where wchar_t is 32
  # bits wide (Linux): the buffer reinterpretation turns every two UTF-16 units
  # into one bogus code point and conversion throws range_error on every archive
  # that contains strings. Swap in a plain UTF-16 -> UTF-8 conversion.
  python3 - "$SRC/NoLifeWzToNx.cpp" <<'PATCH'
import sys

path = sys.argv[1]
with open(path, encoding="utf-8") as handle:
    source = handle.read()

start = source.find("    std::string convert_str(std::u16string const & p_str) {")
end = source.find("    id_t add_string(std::string str) {", start)
if start != -1 and end != -1:
    replacement = '''    std::string convert_str(std::u16string const & p_str) {
        std::string out;
        out.reserve(p_str.size());
        for (std::size_t i = 0; i < p_str.size(); ++i) {
            char32_t cp = p_str[i];
            if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < p_str.size()) {
                char32_t lo = p_str[i + 1];
                if (lo >= 0xDC00 && lo <= 0xDFFF) {
                    cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    ++i;
                }
            }
            if (cp < 0x80) {
                out.push_back(static_cast<char>(cp));
            } else if (cp < 0x800) {
                out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
                out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
            } else if (cp < 0x10000) {
                out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
                out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
                out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
            } else {
                out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
                out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
                out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
                out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
            }
        }
        return out;
    }
'''
    source = source[:start] + replacement + source[end:]
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(source)
PATCH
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

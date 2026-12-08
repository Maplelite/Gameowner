#!/usr/bin/env bash
# Start the browser client services on Linux (no Docker).
#
#   deploy/web.sh up      # start page + proxy + asset server + gateway
#   deploy/web.sh down    # stop them again
#
# Assumes Cosmic is already listening on 127.0.0.1:8484.
# The gateway puts all three client endpoints behind one port, which is what a
# single-port preview needs: http://localhost:${GATEWAY_PORT}/ plays the game.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLIENT="$ROOT/web-client"
VENV="$ROOT/deploy/.venv"
PY="$VENV/bin/python"
LOGS="$ROOT/deploy/logs"
TARGET_HOST="${GAME_HOST:-127.0.0.1}"
TARGET_PORT="${GAME_PORT:-8484}"
GATEWAY_PORT="${GATEWAY_PORT:-3000}"

if [[ ! -x "$PY" ]]; then
  echo "creating virtualenv in deploy/.venv"
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install -q -r "$CLIENT/web/requirements.txt"
fi
mkdir -p "$LOGS"

start() {
  local name=$1
  shift
  if [[ -f "$LOGS/$name.pid" ]] && kill -0 "$(cat "$LOGS/$name.pid")" 2>/dev/null; then
    echo "$name: already running (pid $(cat "$LOGS/$name.pid"))"
    return
  fi
  (cd "$CLIENT" && setsid nohup "$@" > "$LOGS/$name.log" 2>&1 < /dev/null & echo $! > "$LOGS/$name.pid")
  echo "$name: started (pid $(cat "$LOGS/$name.pid"), log $LOGS/$name.log)"
}

stop() {
  local name=$1
  if [[ -f "$LOGS/$name.pid" ]]; then
    kill "$(cat "$LOGS/$name.pid")" 2>/dev/null || true
    rm -f "$LOGS/$name.pid"
    echo "$name: stopped"
  fi
}

sync_ui() {
  # ui/mobile/ is ours; the wasm client serves everything under web-client/,
  # so mirror the custom page there instead of editing the submodule.
  local src="$ROOT/ui/mobile"
  local dst="$CLIENT/web/mobile"
  [[ -d "$src" ]] || return 0
  rm -rf "$dst"
  mkdir -p "$dst"
  cp -R "$src/." "$dst/"
  echo "ui: mirrored $src -> $dst"
}

case "${1:-up}" in
  up)
    sync_ui
    # -u keeps the logs line-buffered: the proxy is the only place that shows
    # which TCP server each browser connection asked for, and block buffering
    # hides it until the process exits.
    start http   "$PY" -u web/server.py
    start proxy  "$PY" -u web/ws_proxy.py --ws-port 8080
    start assets "$PY" -u web/assets_server.py --port 8765 --directory .
    # One port for the page, the asset stream and the game socket, so the
    # preview URL is playable as it is. It forwards to the three above.
    start gateway "$PY" -u "$ROOT/deploy/gateway.py" --port "$GATEWAY_PORT"
    echo
    echo "preview: http://localhost:$GATEWAY_PORT/            (all endpoints on one port)"
    echo "client:  http://localhost:8000/web/mobile/           (custom mobile UI)"
    echo "stock:   http://localhost:8000/web/index.html"
    echo "proxy target is chosen by the client; point it at $TARGET_HOST:$TARGET_PORT"
    ;;
  down)
    stop gateway
    stop http
    stop proxy
    stop assets
    ;;
  *)
    echo "usage: $0 [up|down]" >&2
    exit 1
    ;;
esac

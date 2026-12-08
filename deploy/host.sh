#!/usr/bin/env bash
# Point the browser client at a public host and print the Linux hosting steps.
#
#   deploy/host.sh 203.0.113.10            # public IP or DNS name
#   deploy/host.sh game.example.com --tls  # wss:// for a TLS-terminating proxy
#
# Writes web-client/web/config.json (untracked, submodule file) and restarts
# the client services if they are running.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$ROOT/web-client/web/config.json"
HOST="${1:-}"
TLS="ws"
if [[ "${2:-}" == "--tls" ]]; then TLS="wss"; fi

if [[ -z "$HOST" ]]; then
  echo "usage: $0 <public-host-or-ip> [--tls]" >&2
  exit 1
fi

cat > "$CONFIG" <<JSON
{
  "AssetsServerIP": "$HOST",
  "AssetsServerPort": 8765,
  "AssetsServerProtocol": "$TLS",
  "MapleStoryServerIp": "127.0.0.1",
  "MapleStoryServerPort": 8484,
  "ProxyIP": "$HOST",
  "ProxyPort": 8080
}
JSON

echo "wrote $CONFIG"
cat "$CONFIG"

if [[ -x "$ROOT/deploy/web.sh" ]]; then
  "$ROOT/deploy/web.sh" down >/dev/null 2>&1 || true
  "$ROOT/deploy/web.sh" up
fi

cat <<EOF

Hosting checklist (Linux)
-------------------------
Firewall / security group must allow:
  8000/tcp   client page       http://$HOST:8000/web/index.html
  8080/tcp   websocket proxy   (game packets)
  8765/tcp   asset streaming   (LazyFS)
  8484/tcp   Cosmic login      only if you bypass the proxy
  7575-7577  Cosmic channels   only if you bypass the proxy

Cosmic must be running on this host (deploy/systemd/gameowner-cosmic.service).
Long-lived services: copy deploy/systemd/*.service to /etc/systemd/system and
  systemctl enable --now gameowner-cosmic gameowner-web-page gameowner-web-proxy gameowner-web-assets

TLS: terminate TLS in front of ports 8000/8080/8765 (nginx/caddy), keep the
same ports, and re-run this script with --tls so the page uses wss://.
EOF

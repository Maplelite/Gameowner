#!/usr/bin/env bash
# Restart the Cosmic server and wait until it is really online.
#
# The shutdown hook closes channels slowly, so a plain "kill and start" hits
# "Address already in use" on ports 7575-7577 and leaves a half-started server.
# This waits for the old process to exit and for the ports to be free, then
# starts one server and checks the boot banner.
#
#   deploy/restart-server.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG="$ROOT/deploy/logs/cosmic.log"
JAVA_HOME="${JAVA_HOME:-$HOME/tools/amazon-corretto-21.0.13.1.2-linux-x64}"
JAVA="$JAVA_HOME/bin/java"

port_free() {
  ! ss -lnt 2>/dev/null | awk '{print $4}' | grep -qE ":(8484|7575|7576|7577)$"
}

if pgrep -f 'jar target/Cosmic.jar' >/dev/null; then
  echo "stopping the running server"
  pkill -f 'jar target/Cosmic.jar' || true
  for _ in $(seq 1 30); do
    pgrep -f 'jar target/Cosmic.jar' >/dev/null || break
    sleep 1
  done
  if pgrep -f 'jar target/Cosmic.jar' >/dev/null; then
    echo "still alive after 30s, killing"
    pkill -9 -f 'jar target/Cosmic.jar' || true
    sleep 2
  fi
fi

for _ in $(seq 1 30); do
  port_free && break
  sleep 1
done
if ! port_free; then
  echo "ports 8484/7575-7577 are still busy:" >&2
  ss -lntp 2>/dev/null | grep -E ':(8484|7575|7576|7577)$' >&2 || true
  exit 1
fi

mkdir -p "$ROOT/deploy/logs"
cd "$ROOT/cosmic"
setsid nohup "$JAVA" -Dwz-path=./wz -jar target/Cosmic.jar > "$LOG" 2>&1 < /dev/null &

for _ in $(seq 1 60); do
  if grep -q 'Cosmic is now online' "$LOG" 2>/dev/null; then
    echo "server online (pid $(pgrep -f 'jar target/Cosmic.jar' | head -1))"
    grep -cE ' (ERROR|WARN) ' "$LOG" | sed 's/^/error and warning lines: /'
    exit 0
  fi
  sleep 2
done

echo "server did not come online in 120s, last lines:" >&2
tail -20 "$LOG" >&2
exit 1

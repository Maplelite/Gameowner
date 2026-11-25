#!/bin/sh
# Start over with a fresh world (docs/host-on-pc.md, "Start over"). This deletes everything.
cd "$(dirname "$0")" || exit 1
echo "WARNING: this deletes every account, every character and every editor change."
echo "Press Ctrl+C now to keep them, or Enter to start over."
read -r _
docker compose -f docker-compose.pc.yml down -v
docker compose -f docker-compose.pc.yml up --build

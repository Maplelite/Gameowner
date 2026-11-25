#!/bin/sh
# Update the game on this computer (docs/host-on-pc.md, "Update to the newest build").
# First pull the newest code in GitHub Desktop (Fetch origin, then Pull), then run this file.
# Accounts, characters and your editor changes are kept. New maps and content arrive by themselves.
cd "$(dirname "$0")" || exit 1
echo "Building the newest game and starting it (your world is kept)..."
docker compose -f docker-compose.pc.yml up --build

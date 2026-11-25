@echo off
rem Update the game on this computer (docs/host-on-pc.md, "Update to the newest build").
rem First pull the newest code in GitHub Desktop (Fetch origin, then Pull), then double-click this file.
rem Accounts, characters and your editor changes are kept. New maps and content arrive by themselves.
cd /d "%~dp0"
echo Building the newest game and starting it (your world is kept)...
docker compose -f docker-compose.pc.yml up --build
pause

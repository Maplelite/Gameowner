@echo off
rem Start over with a fresh world (docs/host-on-pc.md, "Start over"). This deletes everything.
cd /d "%~dp0"
echo WARNING: this deletes every account, every character and every editor change. Close this window now to keep them.
pause
docker compose -f docker-compose.pc.yml down -v
docker compose -f docker-compose.pc.yml up --build
pause

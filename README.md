# KichiCreator

KichiCreator (the program's name since 7 November; it was "MMORPG Maker") is a modular toolset for building and hosting real-time action MMORPGs: a web editor with a
Perspective 2D map system, an authoritative modular server backed by PostgreSQL, and a
browser client built to move to PC and Android.

The design lives in [docs/design/design.md](docs/design/design.md) (v1.4, the single source of truth). Two rules run through it: all
game data lives in SQL, and a creator never needs code.

## Status

The engine, the server, the editor and the web client are being built block by block; the
plan and what is done are in [docs/PLAN.md](docs/PLAN.md), and the newest changes in the
[Releases](https://github.com/Maplelite/mmorpgmaker/releases) notes.

## Get started: host the game with KichiCreator Server

Hosting needs no code, no GitHub tools and no Docker: one Windows app carries its own
database and runs the game, the editor and a control panel.

1. On the repository's **Releases** page, download `kichicreator-server-win-x64.zip` from the
   newest **KichiCreator Server** release.
2. Unzip it inside your user folder (for example `C:\Users\<you>\KichiCreator Server`) and
   double-click **KichiCreator Server.exe**. Keep its window open while the game runs.
3. The control panel opens in your browser (`http://127.0.0.1:7777`). Press **Launch**; the
   first start takes a few minutes.
4. Play at the first address under **Addresses**; the editor is the same address with
   `/editor/` at the end. To become the admin, put your email under **Settings**, save,
   **Restart**, then sign up in the game with that email.
5. New versions come through the panel's **Update** button.

The whole guide: [The server app](docs/server-app.md). Letting friends and phones in, and a
link that stays the same: [Host the game on your own computer](docs/host-on-pc.md). On a rented server (Ubuntu 24.04,
https, as a service, one command): [Put KichiCreator Server on a VPS](docs/vps.md).

Working on the engine's code instead: [Running the engine from source](docs/developer-quickstart.md).

## Commands (developers)

| Command                                                     | What it does                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                                  | Postgres, the server (port 3000), the browser client (port 5173) and the editor (port 5174)                                                                                                                                                                                                                                                    |
| `pnpm test`                                                 | The test parts of a release (unit with 3 workers, the builds, the 3 slow server app tests, every e2e file one at a time; no checks), the way `pnpm test:release` runs them. For a few files by hand use `pnpm vitest run <paths>`. Database tests need `TEST_DATABASE_URL` (default `postgres://postgres:postgres@127.0.0.1:5432/mmorpg_test`) |
| `pnpm test:release`                                         | Every check a release needs (typecheck, lint, format, unit, the production builds, the 3 slow server app tests, every e2e file) and a one-screen summary; see below                                                                                                                                                                            |
| `pnpm typecheck`                                            | TypeScript strict over every package                                                                                                                                                                                                                                                                                                           |
| `pnpm lint`                                                 | ESLint, then the module lint (layers, cycles, manifests, imports, table ownership)                                                                                                                                                                                                                                                             |
| `pnpm format` / `pnpm format:check`                         | Prettier                                                                                                                                                                                                                                                                                                                                       |
| `pnpm test:disable`                                         | Boots the server once per enabled module with that module disabled                                                                                                                                                                                                                                                                             |
| `pnpm db:migrate`, `db:seed`, `db:reset --yes`, `db:backup` | Database operations; `db:seed` writes and publishes the modules' starter content                                                                                                                                                                                                                                                               |
| `pnpm console <command> '<json>'`                           | Runs a console command against the database, for example granting a role with `accounts.role`; no command lists them                                                                                                                                                                                                                           |
| `docker build -t mmorpgmaker .`                             | The deploy image ([deploy.md](docs/deploy.md)); `IMAGE_TEST=1 pnpm vitest run tests/e2e/deploy.test.ts` builds it and plays it in a browser                                                                                                                                                                                                    |

### Running the tests

Test files run in parallel, **3 workers** by default (`TEST_WORKERS=2 pnpm test` changes it; the e2e part of a release run uses **1**, `E2E_WORKERS=2` changes it; at 2 on the 4-core test machine files failed that pass alone, Chromium ERR_INSUFFICIENT_RESOURCES and timeouts). Each worker has its own database, the name from `TEST_DATABASE_URL` (or `.test-database-url`) plus `_w<worker id>` (`mmorpg_test_w1`, ...), made when missing (the Postgres user needs `CREATEDB`; CI's `postgres` has it; without a Postgres, files that use no database still run), and ports come from the system. `LIVE_TEST_DATABASE_URL` (a second database, for a live server beside a test one) gets the same `_w<id>` suffix. Database cloning from a template was measured, not adopted yet: on a migrated database (162 tables) `CREATE DATABASE ... TEMPLATE` took 0.1 to 0.5 s, against 1.1 to 2.2 s for `DROP SCHEMA` plus replaying that schema as plain SQL (the real migrations through the kernel cost more), so a clone is faster. It is not used because a file's tables come from the modules that file boots (a handful for most, all for some), so one template needs the module set and a hash of those modules' migrations, which is the server's boot, not test support; and a clone fails while any connection is open on the template. Worth doing as its own block. A few files run one at a time because they share something a second worker would break (a real Postgres on the first free port from 5432, a CPU-time budget per frame); the list, with the reason for each, is `SERIAL_FILES` in `vitest.config.ts`.

`pnpm test:release` runs the parts in order and prints each part's result and time; a failed part does not stop the rest, and each part's full output is in `tests/.tmp/release/<part>.log`. `TEST_RELEASE_ONLY=unit,slow` runs some parts. `TEST_E2E_LOCK=<lock file>` runs the e2e part under `flock` on that file, taken once for the whole part, for several checkouts on one machine (default: `.e2e.lock` beside the checkout when that file exists; the summary says whether the e2e part ran under a lock). `pnpm test:release` builds the game client and the editor itself (the `build` part) and the e2e files, deploy and pc-admin included, then skip their own builds (`TEST_RELEASE_BUILT`); run alone, the files that build (website, creator-hub, web-apps, deploy, pc-admin, server-tab, hub-launch-stop) are in the serial group because a build empties `packages/*/dist`. The slow server app tests need the game client and the editor built first (`pnpm --filter @mmorpg/client-web build`, `pnpm --filter @mmorpg/editor build`) and say so in a second if not. A game that does not answer `/healthz` fails with the last lines of its log when its log has been silent for 30 s (a start that keeps logging, such as applying migrations, is not cut off; four times that is the ceiling); `TEST_GAME_START_SECONDS=120` widens the silence budget on a machine other work keeps busy (each slow test's own time limit grows with it). `TEST_SCOPE=unit|slow|e2e pnpm vitest run` runs one part by hand.

## Layout

```
packages/shared        binary codecs and the frame format
packages/sdk           the public module API (the only import a module may use)
packages/core          the kernel: loader, tick, ECS, protocol, content, persistence, registries
packages/client-core   protocol client and platform interfaces; no DOM, runs headless
packages/client-web    browser client: Three.js stage, React overlay, browser platform layers
packages/editor        editor web app: content browser, generated forms, publish panel
modules/               built-in modules (from M3); modules.json picks which load
tools/                 module lint, disable test, database scripts
tests/                 integration tests and shared test support
docs/                  architecture, protocol, module guide, design documents
```

## Documentation

- [Architecture](docs/architecture.md)
- [Wire protocol](docs/protocol.md)
- [Writing a module](docs/writing-a-module.md)
- [Design v1.4](docs/design/design.md), [source documents](docs/design/README.md) and [review](docs/design/REVIEW.md)
- [Build plan](docs/PLAN.md) and [conversation log](docs/conversation-log.md)
- [The server app](docs/server-app.md), [host on your own computer](docs/host-on-pc.md) and [running from source](docs/developer-quickstart.md)
- [Handover](docs/HANDOVER.md): where things stand, for whoever picks the work up next
- [Deploy on Railway](docs/deploy.md): the image, the link, the first staff account, a reset

# @mmorpg/server-app

The server app (docs/server-app.md, plan H1/H2). Since H5a it is the host agent
(`packages/agent`) with **one install** in its folder and this package's local control panel; the
manager, Postgres, game process, backups and updates now live in `packages/agent`, and the one-line
files in `src/` (`manager.ts`, `postgres.ts`, ...) only re-export them so the tests and the panel are
unchanged. It runs, in one process:

- its own **Postgres** (`embedded-postgres`; data in `<home>/data/postgres`, port 5432 or the next free one),
- the **game server** as a child process, exactly as the Dockerfile does (`node --import tsx packages/core/src/main.ts`),
- a **control panel** on `http://127.0.0.1:7777` (Launch, Restart, Shutdown, live log, backups, announcements, Save to GitHub, settings); its Addresses show only the public address, and the ones on this computer and the home network are under More options (H4e; `test/addresses-browser.test.ts`); the page shows `info().addresses` and builds none itself (issue 37),
- the **website setting** (`website` in `data/app.json`, "Website at the front of this address" in Settings, `WEBSITE=1` for the game): off by default; on, the game is at `/client` and `/` is our own website, `packages/website` (docs/server-app.md). The zip carries `packages/website` (pages, art, font; its tests stay behind),
- **backups** into `<home>/backups` (`src/dump.ts`, `src/rotation.ts`): every 15 minutes by default; the Backups card sets them (H4g, `backups` in `data/app.json`: scheduled on or off, every 15 or 30 minutes, every 1 to 24 hours, daily or weekly at a time; keep by the default rule, the newest N or N days; the backups before an update, a restore and a shutdown each on or off). Tests: `packages/agent/test/backups.test.ts`, `test/backups-browser.test.ts`, the H4g part of `test/update-flow.test.ts`.

```
pnpm server-app:start -- --no-open          # development: home is ./.server-app, game files are this repository
pnpm server-app:build                       # the Windows and Linux zips (tools/server-app/build.mjs)
pnpm vitest run packages/server-app         # the tests; app.test.ts, app-signal.test.ts and game-exit.test.ts are slow (about 30 s each)
```

The three slow tests start the real game. They check first (`test/support/live-app.ts`) that the game client and the editor are built (`pnpm --filter @mmorpg/client-web build`, `pnpm --filter @mmorpg/editor build`) and that the app's Postgres files are installed, and fail within a second naming the command when not. Every wait is on the game's own `/healthz` (it fails when the game's log is silent for 30 s, or at four times that, with the last lines of the log in the failure). The game's ports come from the system, but `app.test.ts` and `app-signal.test.ts` stay in the serial group (`SERIAL_FILES` in `vitest.config.ts`) because their Postgres takes the first free port from 5432 (`test/prereq.test.ts` checks the helpers).

Options: `--home <folder>`, `--app <folder>`, `--panel-port <n>`, `--no-open`, `--launch`.

| File               | What                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `src/main.ts`      | starts an `Agent` with one install (`users: 'off'`) and the panel                            |
| `src/manager.ts`   | re-export of `packages/agent` (`Install`, called `Manager` here): what the buttons do        |
| `src/state.ts`     | the status (stopped, starting, running, stopping) and the restart-after-crash rule           |
| `src/postgres.ts`  | the embedded Postgres (Windows stops it with `pg_ctl`, not a kill)                           |
| `src/game.ts`      | the game process, its environment, and the stop (message, then SIGTERM, then kill)           |
| `src/dump.ts`      | save and restore the database with no `pg_dump` (not in the npm packages)                    |
| `src/lock.ts`      | one app per folder: `data/app.lock` with the process id (stale locks are taken over)         |
| `src/rotation.ts`  | which backups to keep (default: all 24 h, hourly 7 days, daily 30 days), the next one        |
| `src/panel.ts`     | the localhost panel: Host check, per-run token, no CORS                                      |
| `src/releases.ts`  | H4: list the GitHub releases, download one, check its SHA-256; the token is scrubbed         |
| `src/keys.ts`      | H2c: the Keys and tokens page: the app's own keys, the game's keys through the door, Test    |
| `src/keys-page.ts` | H2c: that card's style, markup and script, put into `page.ts`                                |
| `src/update.ts`    | H4: unpack a release zip safely, check it, the plan and state files shared with the launcher |

The game's side: `packages/core/src/local-admin.ts` (`POST /local-admin/announce`, the secret routes
below, only with
`ADMIN_TOKEN` set, from this machine, with no proxy header, with the token) and a stop message
over the child's IPC channel in `packages/core/src/main.ts` (Windows has no SIGTERM for another
process; if the manager dies, the channel closes and the game saves everyone and stops).

## The hub asks the panel (W0s1, W0s2)

`main.ts` tells the manager the panel's port (`attachControlPanel`); each start of the **hub** (the website, apart from the
game) makes a fresh token for it (`PANEL_URL`, `PANEL_TOKEN` in the hub's environment; memory only; the game never has
them) that the panel takes for `HUB_ROUTES` only: status (without the settings and addresses; with `hub` and `gamePort`),
logs, backups (list, back up now), restore, versions check, update, go back, restart, announce, and `POST /api/game/launch`
and `POST /api/game/stop` (the game only; the app's own launch, shutdown and quit are not in the list). Any other route
with it, and any wrong or missing token, is 403; the token stops working when the hub stops, and works while the game is
stopped, so the hub can launch it again. The hub uses it for the Server tab of its creator hub (`docs/server-app.md`).
The page shows the website, the game and the database separately. Tests: `test/game-control.test.ts` (the closed list),
`test/hub-lifecycle.test.ts` (Launch, Stop, Restart and Shutdown with a fake game), the update by the hub's token against
the fake release source in `test/update-flow.test.ts`, and `tests/e2e/hub-launch-stop.test.ts` (the real thing).

## Settings from the command line (B1)

`--set key=value` (repeatable; `staffEmail`, `gamePort`, `publicUrl`, `website`, `tunnel`, `releaseRepo`) and `--settings-only` in
`src/main.ts`; the checks are `applySettingOptions` in `packages/agent/src/settings.ts` (the Settings form's own). Used by
`tools/vps/install.sh` (docs/vps.md). Test: `test/set-option.test.ts`.

## Releases and the Update button (H4)

The manager downloads and checks a release (`releases.ts`), unpacks it to `<home>/update/next/`
(`update.ts`), saves the game, makes a `_before-update` backup, writes `update/state.json` and
`update/plan.json`, and ends with **exit code 75**. The launcher (`tools/server-app/launcher-core.cjs`,
inside the .exe, outside `app` and `node`) moves the folders and starts the manager again, because
the manager cannot rename its own folders (Windows) and the launcher is the one part an update cannot
replace. The new manager (`Manager.resumeUpdate`) starts the game; if the game will not start it asks
for the way back (exit 75 with an `undo-update` plan), and the old manager restores the backup.
The launcher also goes back by itself if the new manager's process ends badly while the state is
still `swapped`. Contract with the launcher: `KICHI_LAUNCHER=2` in the environment (older launchers
set nothing; the Update button then refuses), `app/packages/server-app/src/main.ts` stays the entry
path, and `app/release.json` says which version a folder is.

Decisions (D71) where the hub design (docs/design/hub.md 4.5, H5f) is silent or different:

- **Rollback puts the data back too.** The design restores the data to the point taken at the stop,
  because migrations only go forward. Here the backup made at the stop is restored when the new
  version's game did not start (no player could have played). A crash of the new version's
  program before the check does not restore, since players may have played; the log says where
  the backup is.
- **The checksum file is not a signature.** It guards against damage and swapped files, not a
  changed release; H5f's signed manifest replaces it. Nothing here blocks that: the release source
  is one class (`ReleaseSource`), and the swap and the way back do not care where the zip came from.
- **No release floor yet** (H5k): going down to any listed version is allowed, with a warning.
- **One previous version.** Matches "the previous images stay until the next update" (4.5).
- The token goes only to the GitHub API host, never to the host a download is redirected to,
  and is cut out of every log line and error (`scrub`).

Hardening from the H4 review: the unpacker gives the executable bit back from the zip's central
directory (`zipModes`; without it every Linux update crashed in esbuild and rolled back); the
launcher fsyncs its journal and, with no readable journal and a missing `app` or `node`, finishes or
undoes the swap as a pair (`restoreMissing`); `resumeUpdate` believes the version that really runs
over `state.json`; a source on https refuses any address or redirect that is not https; the browser
the app opens starts from the user's home folder, not `app` (a Windows browser would hold `app`
open); the release workflow builds with read-only rights and publishes only after the owner
approves the `releases` environment.

Tests: `test/update-flow.test.ts` (whole flow with a local fake release server and the real
launcher-core), `test/releases.test.ts`, `test/update.test.ts`, `tools/server-app/launcher-core.test.ts`.

## Keys and tokens (H2c)

`src/keys.ts` (`KeysService`, made by the manager as `manager.keys`) and the panel routes
`GET /api/keys`, `POST /api/keys/set`, `/clear` and `/test`. The page is `src/keys-page.ts`,
spliced into `page.ts` at three marked places, so the page and the service are one piece that the
agent (H5a) can move with the manager.

- **Never a value out.** The list holds a key's name, purpose, steps, `set`, `changedAt`, `readable`,
  `canTest` and `forLater`. A value is only ever written: nothing returns it, logs it or puts it in
  an error (errors are fixed sentences; a bad JSON body gets "could not be read", not
  `JSON.parse`'s own text, which quotes the start of the body). `keys.test.ts` plants a value and
  searches every response, the page, the status and the log.
- **The app's keys** (today the release token, `app:releaseToken`) live in `data/app.json`
  (`settings.ts`), written to a temp file with mode 600, `chmod`ed, and renamed; every start writes
  the file again so a file that was loose is closed. `keyChangedAt` in the same file holds only times.
  The Cloudflare tunnel has no token in this app (the "tunnel" setting is a switch), so there is no
  row for it.
- **The game's keys** (`game:<group>:<path>`) are not kept by the app. They are listed and written
  through the game's local door (`GET /local-admin/secrets`, `POST /local-admin/secrets/set`, with
  `value: null` to remove, and `POST /local-admin/secrets/test`; see `packages/core/README.md`). The
  list is every `secret()` field of every settings group, so a later module's key appears by itself;
  `describeGameKey` only adds words (Google, Discord and the other sign-in providers, the mail
  password as "for later", a GitHub token), and a key it has no words for still shows with a generic
  name and the field's own description.
- **Test.** The release token is tried against `GET /repos/<release source>/releases` (the call Check
  for updates makes) and the answer says which of "wrong or expired", "cannot find the repository",
  "rate limited" or "works" it was. A game key's Test runs inside the game (the value never leaves
  it): for a sign-in provider it fetches the OpenID discovery document and sends a token request with
  a code that cannot be right; `invalid_grant` means the client id and secret are known,
  `invalid_client` means they are wrong (Twitch and Facebook are asked for an app token, Apple's key
  is checked and signed). The Save to GitHub token (H4b) has a Test too: the game's editor module
  runs it (`SettingsInfo.testSecret`) and says whether GitHub accepts the token, whether it sees the
  repository and may write to it, and whether the branch exists.

  The manager sends keys and the door token to the port the game was **started on**
  (`runningPort`), never to a port saved in Settings for the next start.

**Sign-in cards.** `GET /api/sign-in` and `POST /api/sign-in/settings` (`KeysService.signIn`,
`saveSignIn`) go through two more door routes, `GET /local-admin/sign-in` and
`POST /local-admin/sign-in/settings`. They read and write the plain settings of the accounts
module's sign-in providers (`enabled`, `clientId`, Apple's `teamId` and `keyId`) and its public
address with `ConfigAdmin.save` (author `server app`), so there is one source of truth: the editor's
Settings screen. The redirect address is the editor's own note (`signInNotes`). The secret of a
provider is the same key row as any other (`game:accounts:signIn.<id>.clientSecret`, with
`section: 'signin'`, so the general list leaves it to the cards). When the game refuses a setting
(for example "turn on" without a client id) its own sentence is shown.

Decisions (D80) where the hub design (docs/design/hub.md, 2.3 and the game panel) is unclear:

- The keys code takes its settings, its saver and the game's door as plain functions (`KeysDeps`), so
  H5a can give the agent the same service for each install, and the hub's sealed `install.settings`
  command can call the same door routes with a secret instead of a person typing it.
- The Test of a game key is a third door route, not a call from the app that reads the value: the
  safer choice, because then the value never leaves the game process.
- No Database tab, and no key is ever held in a page, a test or a log. Test keys in the tests are
  made-up strings.

## Save to GitHub (H4b)

The panel's **Save the game to GitHub** card and **Download as a zip** call the game's local
door (`POST /local-admin/save-game` and `/local-admin/game-zip`, same rules as the announcement
door). The game runs the save with the repository, branch and Save token in the editor's
settings, so the token never reaches this app, the panel page or its log; this app only
relays the message and the answer (`manager.saveGame`, `manager.gameZip`, panel routes
`/api/save-game` and `/api/game-zip`). It starts the game with `ENGINE_VERSION` (the running release tag, for `game.json`). The
Read-only token for releases (H4) is a different token and stays here. Owner how-to:
[docs/server-app.md](../../docs/server-app.md#save-the-game-to-github).

## The hub's games (K2)

`src/games.ts` runs the games of the hub's licences as installs of a second agent (`<home>/games`, an account each when this
runs as root): make one (starter world, the licence's limits, the public address, then the owner's account once the game is
up), start one with its limits, stop one. The panel's closed list for the hub's token gains `GET /api/machine`,
`GET /api/games`, `POST /api/games/create`, `POST /api/games/launch`, `POST /api/games/stop` and `POST /api/games/remove` (a failed game's install, database and folder); the page's own token needs
none of them. A hosted game's own Server page (K5) adds, by the game's id (never the owner's game `main`): `GET /api/games/status`,
`GET /api/games/logs`, `GET /api/games/backups`, `POST /api/games/backup`, `POST /api/games/restore`, `POST /api/games/restart` and
`POST /api/games/stop-game` (the creator's Stop: the game only, the install's website and database stay up; the full shutdown is
`/api/games/stop`), and `POST /api/games/start-site` (L17: the install's database and website without its game, for a game its creator stopped, at the machine's start; nothing when they are up; a Launch asked at the same time waits for it and then starts the game). Restore, restart and stop-game answer 409 at once while the install is busy (the status leaves out the install's settings and addresses; restore and restart answer 202 and finish in the background);
the hub's token reaches them, and so does the front's. Tests: `test/games.test.ts`.

## The VPS hub (K4)

`--hub --domain <name>` (`HUB_MODE`, `HUB_DOMAIN`, `--hub-port`, default 8080) starts the Kichi hub as an install of its own under
`<home>/hub` (own database and secrets key, no game); the app's main install stays the owner's own game, listed to the hub as the game
`main` (`GamesController` `main`). The panel gives the hub's token only `HUB_FRONT_ROUTES` (the games routes and
`POST /api/hub/claim-link`) and shows the one-time claim link at the top of the page. An update backs up every game and the hub
(`machine-update.ts`) and the automatic way back after a failed start restores them (the Go back button restores no data). `tools/vps/install.sh --hub` sets this up (docs/vps.md). Tests: `test/hub-machine.test.ts`,
`test/update-machine.test.ts`, `test/hub-real.test.ts` (slow).

After the first review (K4): in hub mode `--launch` starts the owner's game through the games controller (one launch at a time; a failed
launch never marks a running game failed); the panel route `POST /api/hub/owner-address` (hub token) saves the address the claim picked
as the owner's game's `publicUrl`; the claim banner shows a clickable link and a local end time.

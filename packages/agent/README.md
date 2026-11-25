# @mmorpg/agent

The host agent (the hub design, 8.1; block H5a). It holds **many installs** on one
machine. An install is one game with its own folder, Postgres, game port, settings, backups and
(on Linux) account. The server app (`packages/server-app`) is this package with one install and the
local control panel. No hub link yet (H5b) and no containers (H5d): this is the process runner.

```
pnpm vitest run packages/agent        # about 10 s: real embedded Postgres, a stand-in for the game
```

## What is here

| File              | What                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `src/agent.ts`    | `Agent`: opens its folder (one agent per folder), makes and lists installs, keeps their game ports apart, picks free ports |
| `src/install.ts`  | `Install` (the server app's old manager): one install's database, game, backups, updates, settings. One thing at a time    |
| `src/users.ts`    | an account per install on Linux (`useradd`), the install id rule                                                           |
| `src/game.ts`     | the game process, its environment from an **allowed list**, and the stop                                                   |
| `src/postgres.ts` | the embedded Postgres; ports it hands out are claimed, so installs that start together get different ones                  |
| `src/settings.ts` | one install's `data/app.json`                                                                                              |
| the rest          | `state`, `lock`, `dump`, `rotation`, `releases`, `update`, `save-game`: moved from the server app unchanged                |

## Layout

```
<agent home>/agent.json            the installs (id, folder); the machine id and keys come with H5b
<agent home>/app.lock              one agent per folder
<agent home>/installs/<id>/        data/app.json, data/postgres, backups/, update/   (what the server app has)
```

`Agent.attach(id, folder)` holds an install whose folder already exists and writes no `agent.json`:
that is how the server app uses it (its `--home` folder is the install, as before).

## The addresses

`addressesFor` (src/install.ts) is the one rule for every address the panel shows: this
computer (`http://localhost:<gamePort>`), the home network (`http://<network address>:<gamePort>`)
and the public address when one is set, each with the game at `/play/` when the website is on
(else `/`) and the editor at `/editor/`. `info().addresses` is it, and the server app's page shows
it as given. The `networkAddress` option is how a test fixes the home network address (by default
the machine's own, `networkAddress()`). Tests: `test/addresses.test.ts`.

## What a game sees

- **Its environment** is built, not copied: `gameEnv` starts empty and takes only the names in
  `ALLOWED_ENV` from the agent's own environment (`PATH`, language and time zone, the temp folders,
  the Windows system variables, and `TWO_STEP`, the owner's documented switch), then adds what the
  install's settings say. A token, a key, a database address or any other name set in the agent's
  environment never reaches a game. (Before H5a the game inherited the whole environment, so a
  `LOG_LEVEL` or `TICK_RATE` set in the shell reached it; it no longer does.)
- **Two programs** (W0s2): `launch()` starts the database, the **hub** (`gameEnv({ role: 'hub' })`: the website and the
  accounts on the public port) and the **game** (`role: 'game'`: `HOST=127.0.0.1` on the next free port, `TRUST_PROXY=1`,
  `SERVER_MODE=game`), both from `packages/core/src/main.ts`; the hub is checked on `/hub/healthz`, the game on `/healthz`.
  `launchGame()` and `stopGameOnly(message)` are the hub's Launch and Stop: only the game stops (players told, saved and
  signed out), the hub and the database stay. `restart()` and `restore()` restart the game only; `shutdown()` and `quit()`
  stop the game, then the hub, then the database; an update or going back closes the app (hub included) for the swap. The
  hub restarts itself up to three times if it dies. `info()` has `hub` and `gamePort`; the log's `source` is `hub` for it.
- **The panel's address and its token** (W0s1, W0s2): when the manager has a panel (`attachControlPanel(port)`), the **hub**
  gets `PANEL_URL` (127.0.0.1 and the port) and `PANEL_TOKEN`, a new random token at every start of the hub, kept in
  memory, never written or logged, no good once the hub stops, and good while the game is stopped (`isHubToken`). The
  game never gets them. The hub and the game also share `HUB_TOKEN`, made at the hub's start.
  The panel takes the panel token for a closed list of routes.
- **The database's environment** is the same list (`databaseEnv`, minus `TWO_STEP`, plus
  `LC_MESSAGES=C`), for initdb, `postgres` and `pg_ctl`. The database runs as the install's own account
  and the game signs in to it as its superuser, so anything the database held would be the game's.
  `NODE_OPTIONS`, `LD_PRELOAD` and every key or token are not passed. The agent runs initdb itself (the
  `embedded-postgres` package is used only for its program files): the first-launch password file is made
  `0600` in a `0700` folder beside `data/postgres` (`data/.initdb-*`, owned by the install's account,
  removed afterwards), never in the shared `/tmp`, and the data folder is made by initdb as that account,
  so there is no recursive `chown` by root over a tree the account controls (only a folder left under
  another owner by an older run is handed over, once).
- **No Unix socket.** Postgres starts with `unix_socket_directories=` (empty): the agent and the game use
  `127.0.0.1`, so there is no socket or `.s.PGSQL.<port>.lock` in the shared `/tmp`, where a lock left by
  another account (a killed database) used to stop the next install on that port from starting. (Windows
  has no Unix sockets; its `pg_ctl start` is unchanged.)
- **The game can be reached.** Before an install's first launch as its own account the agent checks that
  the account can enter every folder on the way to the app folder and the node program and read
  `packages/core/src/main.ts`; if not, Launch says which folder to move or `chmod o+x`, instead of
  `spawn EACCES`. The real game as an install's account is not run by these tests (it needs the built
  client); the stand-in is.
- **Its account** (Linux, agent running as root, `users: 'auto'`): each install's database and game run as
  `kc-<id>`, a system account with no login. The agent's folder and `installs/` are `0711` (enter, not
  list). In an install's folder the **settings (`app.json`: the secrets key, the database password, the
  release token) and the backups stay the agent's** (`0600`, `0700`); only `data/postgres` belongs to the
  install's account. So a game cannot read the agent's key or `agent.json`, another install's settings,
  backups or database files, or even its own `app.json`. Tests: `test/agent.test.ts`, with a control that
  shows the same read works when the game runs as the agent's user.
- **Where there is no split**: Windows (the server app runs without administrator rights, so the games run
  as the same user as the agent: say so in the self-host guide), and Linux when the agent is not root. The
  agent reports it in `agent.isolation` (`mode: 'none'` with the reason).

## Decisions where the design was silent

- The server app passes `users: 'off'`, so it runs exactly as before (the game as the user that started it,
  Postgres as `postgres` when that is root). An agent that serves many installs uses `'auto'`.
- `Install` keeps the name `Manager` as an alias, and the server app's `src/*.ts` files that moved are
  one-line re-exports, so its tests and the panel are unchanged.
- Install ids are `[a-z0-9-]`, up to 24 characters (they become folder names and account names).
- Game ports are checked between installs (in Settings and at start), on top of the check that nothing
  listens on the port. A new install gets the first free port from 3000.
- Postgres on Linux as root: `initdb` still runs as `postgres` (the npm package does it), then the folder
  passes to the install's account.

The hub's settings (website, tunnel, address, staff email, port) are remembered when it starts; Restart and Launch start it
again when they changed. A hub that restarts on its own keeps the link secret while the game runs (`linkToken` is made once
per run of the game).

## Limits, a starter world and machine facts (K2)

`Agent.create(id, { world, limits, settings })` makes an install seeded with a world (`GAME_WORLD`, the starter world `demo` for
a creator's game), with memory and CPU limits, and with the public address and website switched on; they are kept in
`agent.json`, and `setLimits` changes the limits for the next start. `gameCommand` (game.ts) builds the game's command: wrapped
in `systemd-run --scope -p MemoryMax -p CPUQuota` when this process is root on Linux with systemd (`limitModeFor` says which),
else with Node's `--max-old-space-size` (three quarters of the limit), else as it was. `Install.info().limits` reports the mode.
`Install.createAdmin(email, password)` makes the owner's account in a running game through its local door. `machineFacts(dir)`
reads memory, cores and the disk of the games' folder for the capacity guard.

## The Kichi hub's install and updates of the machine (K4)

`new Agent({ install: { hubFront: { domain, ownerGamePort }, licences: true } })` makes installs that are the Kichi hub: `gameEnv`
adds `HUB_FRONT`, `HUB_DOMAIN` and `OWNER_GAME_PORT`, and `Install.launchHub()` starts the install's own database and its hub process
with no game behind it (its own Postgres and `SECRETS_KEY`, as every install has). `Install.backupForUpdate()` and
`restoreForUpdate(name)` save and put back an install's database for an update of the machine; `InstallOptions.updateExtras` is what an
update asks before it hands over (back up every game and the hub; a failure stops the update with nothing changed) and what the
automatic way back (after a failed start) asks to restore them (the Go back button restores no data); the names are kept in `update/state.json` (`extras`). Tests: `packages/server-app/test/update-machine.test.ts`.

After the first review (K4): `AgentOptions.reservedPorts` keeps the owner's game port and the hub's from a new game; install options
`kichiKey` (K6, the server app's key, made at each start) gives each hosted game its `KICHI_URL`, `KICHI_CLIENT_ID` (the install id) and
`KICHI_CLIENT_SECRET` (`kichiClientSecret(key, id)`) at every start, and the hub's front `KICHI_LINK_KEY`; a game never gets the key.
`hostedGame` and `hubPublicUrl` give a game behind the hub the `__Host-` cookie switch and the hub's address; `Install.websiteUp` says the
website runs while the game process is stopped. `machine-backup-real.test.ts` (server-app) runs the update's backup and the automatic way back over two
real installs.

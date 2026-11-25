# Architecture

The engine is a kernel with no gameplay plus modules that add every feature (design 2.1,
2.9). This page covers the kernel, the packages and the rules every module follows.

## Packages

```mermaid
flowchart LR
  shared["@mmorpg/shared<br/>binary codecs, framing"]
  sdk["@mmorpg/sdk<br/>the only public surface"]
  core["@mmorpg/core<br/>kernel"]
  client["@mmorpg/client-core<br/>protocol client, platform interfaces"]
  modules["modules/*<br/>35 built-in modules"]
  sdk --> shared
  core --> sdk
  core --> shared
  client --> sdk
  client --> shared
  modules --> sdk
```

- `packages/shared`: binary reader and writer, codecs, frame format. No dependencies.
- `packages/sdk`: types and helpers a module may use: `defineModule`, `defineMessage`,
  `defineEvent`, `defineContentType`, codecs, zod, and every service interface. Built-in
  and third-party modules use it the same way (design 2.2).
- `packages/core`: the kernel. Implements the SDK interfaces.
- `packages/client-core`: protocol client and platform interfaces (Renderer, Input, Audio,
  Storage, Transport, Clock). No DOM or React; it runs headless.
- `modules/`: the 35 built-in modules; `modules.json` picks which load. Third-party modules
  load from `/modules`.
- `tools/`: module lint, disable test, database scripts.

- `packages/client-web`: the browser client. Vite, a Three.js stage that implements the
  Renderer interface, a React and Zustand overlay, and browser platform layers.
- `packages/render-core`: the renderer the game and the editor share (the P2D camera, tiles,
  paper dolls, atmosphere and buildings).
- `packages/editor`: the editor web app.
- `packages/server-app`: KichiCreator Server, the app that runs a game on a Windows or Linux PC.

## Kernel services

```mermaid
flowchart TB
  subgraph kernel["@mmorpg/core"]
    loader[Module loader]
    tick[Tick scheduler 20 Hz]
    ecs[ECS + spaces]
    bus[Event bus]
    net[Transport + protocol registry]
    interest[Spatial hash + interest]
    content[Content registry]
    db[Persistence + write-behind]
    http[HTTP host]
    regs["Registries: expressions, conditions,<br/>effects, commands, schedule triggers"]
    clock[Reset clock]
    sessions[Session registry]
    platform["Platform: config, logs, metrics, roles,<br/>audit, strings, settings, jobs, mailer"]
  end
  pg[(PostgreSQL 16)]
  db --> pg
  content --> db
  clock --> pg
  sessions --> pg
```

| Service                    | Where                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Module loader              | `modules/plan.ts`, `server.ts` | Validates manifests, semver, layers, meta rules and cycles; loads in dependency order; hot reload with serialize and restore; a failed reload puts the old version back                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Tick scheduler             | `scheduler.ts`                 | Phases input, simulate, post-simulate, replicate; systems run once per tick or once per space                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ECS and spaces             | `ecs.ts`, `spaces.ts`          | No built-in components. Spaces have uuid ids and keep the content version they were created on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Event bus                  | `events.ts`                    | Typed events; a failing handler never stops the others                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Transport                  | `net/`                         | Rate limits per message type, per connection and per address; a decaying violation score that flags then closes; flags for staff (`Connection.flag`, B3.1b); the trusted-proxy address; silent connections dropped and `core.updated` sent (B3.10b). See [protocol.md](protocol.md)                                                                                                                                                                                                                                                                                                                     |
| Interest                   | `interest.ts`                  | Spatial hash over any component a module marks as a position                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Content registry           | `content/registry.ts`          | Drafts with revisions (a stale save is a conflict), publish to immutable versions under an advisory lock, hot swap, rollback, last 20 kept, schema migrations in memory, the content audit table, and the type list tools such as the editor work from; many drafts saved in one transaction and a dry-run validate for imports (B4.2b); `publishRows` publishes only named drafts (the active version plus those rows, checked as that game, other drafts untouched, E12)                                                                                                                              |
| Persistence                | `db/persistence.ts`            | Per-module SQL migrations with checksums, transactions, ordered row locks, write-behind                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Expression engine          | `registries/expressions.ts`    | The formula language of design 2.19.1, compiled to a step-budgeted instruction list                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Conditions, effects, costs | `registries/`                  | Design 2.19.2 and 2.19.3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Commands                   | `registries/commands.ts`       | Permission-checked; GM use is audited                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Schedule triggers          | `registries/triggers.ts`       | Design 2.19.5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Reset clock                | `platform/reset-clock.ts`      | Daily and weekly resets in a time zone; fires each boundary once across restarts and processes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Session registry           | `platform/sessions.ts`         | One live session per character, enforced by a primary key, with heartbeat takeover                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Asset store                | `platform/assets.ts`           | Files by sha256 in `core_assets`, served at `/assets/<hash>.<ext>` with a cache that never expires (2.26.4). Maps are core-world's payloads by hash; clients keep both on the device (B3.10b)                                                                                                                                                                                                                                                                                                                                                                                                           |
| String table               | `platform/strings.ts`          | Default text from modules, translations in `i18n_strings`; clients fetch a locale's text from `GET /api/strings/:locale`, with the content version it goes with (B3.10b), the locale it is in (the one asked, one of its language, or the default) and every locale the game has, for the settings window (B2.19b)                                                                                                                                                                                                                                                                                      |
| Settings                   | `platform/services.ts`         | Module settings per game, the registry the settings screen lists, `watch` and the `core.settings.changed` event so a saved change applies at once (B4.2c)                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Config admin               | `platform/config-admin.ts`     | The settings screen's `ctx.config` (modules whose manifest says `configAdmin`): every module's settings and the server's editable config, checked, stored as what differs from the defaults, audited, applied at once or marked for a restart                                                                                                                                                                                                                                                                                                                                                           |
| Secrets                    | `platform/secrets.ts`          | Secret settings fields in `core_secrets`, AES-256-GCM with `SECRETS_KEY` from the environment, bound to their game, module and field; never returned, logged or audited (B4.2c)                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Game transfer              | `platform/transfer.ts`         | A whole game between servers (B4.8b, the `ctx.transfer` of `configAdmin` modules): reads the active version, the assets its content names (and those the caller asks for), the translations and the settings that travel (not `serverLocal()` fields, fields bound to a secret, secrets or the server's config); an import is checked as a whole, then written in one transaction under the publish lock (drafts of the file's types replaced, a new active version in which the other types keep their live rows, assets, translations, settings, the caller's own rows, an audit entry) or not at all |
| Mailer                     | `platform/services.ts`         | `log` mode writes mail to the log (development); `smtp` mode queues it and sends it in the background through a mail server (`platform/smtp.ts`), with its password from the secrets, tried again twice; a send never waits or fails                                                                                                                                                                                                                                                                                                                                                                    |

Everything a module registers is tracked by owner and removed when the module stops or
reloads.

### One image online (B9.0b)

`docker build` makes one image (the repository's `Dockerfile`): the server run through tsx,
with the production builds of the game client and the editor. The server serves them on its
own port (`CLIENT_DIR` at `/`, `EDITOR_DIR` at `/editor/`, `net/static.ts`), beside the
API, `/assets/<hash>`, `/healthz` and the `/ws` socket, so everything is one origin behind
one HTTPS proxy: cookies, the same-origin checks and `wss://<host>/ws` need nothing more.
Every other GET path gets the app's file, or its `index.html` for a page path; the bundle
lives in `bundle/` (hashed names, kept for a year), not `assets/`, which is the content
assets' route. Text is gzipped; files carry an ETag. At start the kernel migrates (as
always) and, with `SEED_EMPTY`, a database with nothing published gets the modules' seeds,
published once (`Server.seedIfEmpty`, under its own advisory lock; a seed that fails takes
back its drafts and stops the start, and one killed part way leaves a note in
`core_seeding`, so the next start takes back what it wrote before seeding again).
`main.ts` also empties the database once per `RESET_DATABASE` word and gives `STAFF_EMAIL`
the admin role as the account signs in (`deploy.ts`). Every deployed server holds the live
lock shared while it runs and listens for resets; a reset asks the running servers to stop
(they save their players), waits for the lock alone, then wipes and keeps its word in one
transaction. The steps on Railway are in [deploy.md](deploy.md).

### The hub and the game, two processes (W0s2)

The server app (`packages/server-app`, `packages/agent`) runs the engine twice from one code base, each in its own process
(`SERVER_MODE`): the **hub** (`hub`) holds the accounts module, the website, the creator hub and the Server tab on the
game's public port and is up whenever the app and its Postgres run; the **game** (`game`) holds every module, listens on
127.0.0.1 on the next free port, and is what Launch and Stop start and stop. Both use one database, so a sign-in made at
one is read at the other. The hub passes everything it has no route of its own for to the game (`net/hub.ts`), WebSocket
included, and answers an offline page while the game is away. The one process (`single`, the default) stays what the
Dockerfile, a cloud deploy and the tests run. The steps are in [server-app.md](server-app.md).

### Test and live servers (B4.8b)

One install runs as a test server (to build and try the game) or a live one (for players),
set by `SERVER_ROLE` in the environment (`test` by default), never by the settings screen.
Each has its own database. The same code and modules run in both; gameplay never branches
on the role: `/healthz`, the editor's header and the game client say which server it is
(`ctx.serverRole` for modules), and the import report says where a game file came from.
The editor moves a whole game from one to the other as one file (modules/editor README).

The content registry also gives a snapshot of the drafts as saved (`draftSnapshot`, a
version id below zero, new each call) for the editor's Play from here: core-world runs it
in a private copy of the world, and spaces created for it carry that version
(`spaces.create(kind, { contentVersion })`). Nothing is published or activated.

## Boot sequence

```mermaid
sequenceDiagram
  participant M as main.ts
  participant S as Server
  participant DB as Postgres
  M->>M: discover module packages, read modules.json
  M->>S: new Server(config, modules)
  S->>S: plan (manifests, semver, layers, cycles)
  S->>S: register hooks in dependency order
  S->>DB: core + module migrations (advisory lock)
  S->>DB: load strings and the active content version
  S->>DB: crash recovery for sessions, reset clock catch-up
  S->>S: start hooks in dependency order
  S->>S: listen (HTTP + /ws), start ticking
```

Shutdown runs the other way: stop logins, stop ticking, stop modules in reverse order,
flush write-behind, disconnect clients with the `shutdown` reason, release sessions.

## Database

All persistent data is in PostgreSQL (design 2.5). The kernel owns only operational tables:

| Table                                                                         | Purpose                                                                                                                     |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `core_migrations`                                                             | Applied migrations per module, with checksums                                                                               |
| `core_module_versions`                                                        | Last loaded version of each module                                                                                          |
| `core_content_versions`, `core_content_version_schemas`, `core_content_state` | Published content versions, the schema version of each content type in them, and the active version per game                |
| `core_content_audit`                                                          | Every draft save, delete and rollback                                                                                       |
| `core_module_settings`                                                        | Module settings per game (JSONB, validated by the module's schema), with a revision; `core` holds the server's saved config |
| `core_secrets`                                                                | Secrets from the settings screen, encrypted (ciphertext, nonce, key id); who changed one is in the audit log                |
| `core_reset_clock_state`                                                      | Last daily and weekly boundary fired                                                                                        |
| `character_sessions`                                                          | Session registry (a test play's characters claim it too; they are rows of `characters` with `test_play`, B4.8b)             |
| `i18n_strings`                                                                | Translations                                                                                                                |
| `core_audit_log`                                                              | GM commands and other audited actions                                                                                       |

Content tables belong to their module and carry four standard columns
(`contentTableSql` in the SDK): `game_id`, `content_version_id` (0 is the draft set),
`revision` and `schema_version`. Publishing copies the drafts into a new version inside one
transaction; a scoped publish (`publishRows`) copies the active version's rows and just the
named drafts. Versions older than the last 20 are deleted, and their rows go with them by
foreign key.

## Module rules

| Rule                                                                                            | Enforced by                                        |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Layers: a module depends only on its own layer or lower ones                                    | Loader at boot, `pnpm lint:modules`                |
| Meta modules have only optional dependencies                                                    | Loader, lint                                       |
| Required plus optional dependencies form an acyclic graph                                       | Loader, lint                                       |
| A missing required dependency fails fast and names it                                           | Loader (`ModuleLoadError.missing`), disable test   |
| Modules import only `@mmorpg/sdk`, never another module's internals                             | ESLint, lint                                       |
| Modules use another module only through a declared dependency                                   | Lint (imports), runtime (`ctx.modules.api` throws) |
| No module touches another module's or the kernel's tables                                       | Lint                                               |
| Names are namespaced by module id (messages, systems, content types, strings, formula contexts) | Kernel at registration                             |

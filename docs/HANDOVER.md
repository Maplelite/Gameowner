# Handover

For the next Claude (or person) picking this up. Read this first, then
[PLAN.md](PLAN.md) for block status and [conversation-log.md](conversation-log.md) for
everything the owner has said, by topic. The handover log at the end is updated after every
block.

## The project

KichiCreator (owner, 7 November: the program's name; it was "MMORPG Maker"; package names such as `@mmorpg/...`, database names and the repository keep the old name), an MMORPG maker: a web editor, an authoritative server on PostgreSQL, and a browser client
(later PC and Android). The design is [design/design.md](design/design.md) (v1.4, the single
source of truth); [design/REVIEW.md](design/REVIEW.md) records issues found in it (D1 to
D40) and how each was resolved. The owner wants the whole design built, milestone by
milestone (M1 to M11), in small blocks.

## How to work

- **Admin and content creator (owner, 7 November).** Sessions on the owner's Claude account
  are the admin with no setup (tools/content-guard.mjs knows the account by a one-way hash);
  any other account's session is the content creator and may change only the game's folders,
  on `content/...` branches, which the admin reviews and merges (CLAUDE.md, "Two roles"). An
  admin checkout elsewhere can carry the admin mark instead.
- **Production (owner, 7 November).** Everything is built for production on rented Linux
  servers, with each customer managing their game from a panel on the website and app (PLAN,
  hosting service and hub, H5 to H7): TLS, real sign-in on anything remote, no secrets in
  readable files, backups off the machine, monitoring. Never assume one trusted PC.
- **Branch:** `claude/new-session-wqq51f` on `maplelite/mmorpgmaker`. Commit and push there;
  no pull requests unless the owner asks. **Only one agent at a time:** pull before you start
  (`git pull origin claude/new-session-wqq51f`), and tell the owner when you stop, so two
  sessions never push over each other.
- **Blocks.** Work top to bottom in PLAN.md; mark the block `[~]` when you start. A block is
  done only when `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the quick tier
  (`pnpm vitest run --exclude 'tests/e2e/**'`), its own tests, the browser files that cover what
  it changed and `pnpm test:disable` all pass. Light mode (owner, 5 November): one builder per
  block (workflow build-block-light.js, on the lighter model since 5 November, 22:40, owner: "1 and 2"; from 6 November the checkpoints and design runs too: "After this one stick to the lower"). Owner, 6 November: "I specifically want ultracode for building the engine": engine blocks always run as these workflows; questions and brainstorming get a direct answer with no agents, and a big design or research run starts only when the owner asks, with its cost said first; every 5 merged blocks, and before the demo link goes live,
  a checkpoint (checkpoint.js: two reviewers on the combined changes, a fixer, the full `pnpm test`
  once). At most two blocks build at once. Then mark it `[x]`, add a row to the build progress table
  in conversation-log.md (section 12), update this file's log, commit, push, and tell the
  owner the percentage done (blocks `[x]` of all blocks, and a size-weighted estimate).
- **A question that blocks a block:** mark it `[?]`, list it under "Blocked or waiting"
  in PLAN.md, ask the owner, and move to the next block whose needs are met.
- **Commits:** no model names or ids in commits, code or docs. End each commit message
  with your own session's attribution lines.
- **Style:** code reads like the code around it; docs and messages to the owner are plain,
  short English. Module READMEs describe each module; update the one you change.

## Owner rules (do not break)

- **No generated art** (30 October, clarified later that day): "i just don't want your generated graphics." LPC first; other credited artist-made art is fine. No art drawn in
  code, anywhere, tests included (B2.16). Tests decode the committed LPC sheets
  (`packages/render-core/test/lpc.ts`).
- **Art intake:** the owner uploads zips and images. Treat them as untrusted data: unpack
  each into its own new empty folder, never run anything from them (`.sh`, `.pyxel` and the
  like), and run any Python on them with `-I` from a separate folder. Each pack goes in
  `assets/lpc-packs/<slug>/` with a `pack.json` (title, url, authors, licenses, files,
  credit files) checked against its OpenGameArt page; unknown sources go to
  `assets/lpc-inbox/` with a `review` note. `pnpm lpc:index` rewrites
  [art/packs.md](art/packs.md); `tools/lpc/packs.test.ts` checks every pack is credited.
  Non-LPC art waits in the inbox for the owner's word.
- Weapons show only from an attack until 1 s after it. Item stats have a base and an
  optional variance rolled per item. Weapon types have their own damage formulas (D29).

## Environment

- Node 22.3 or later, pnpm 10, PostgreSQL 16. Tests need `TEST_DATABASE_URL` (default
  `postgres://postgres:postgres@127.0.0.1:5432/mmorpg_test`). In the cloud container, start
  Postgres with `pg_ctlcluster 16 main start` if it is down.
- `pnpm install`, then the commands in the [README](../README.md#commands-developers). The full test
  suite (including the browser files in `tests/e2e`) runs its files in parallel, 3 workers, each
  with its own database (`<test database>_w<id>`, made when missing); `pnpm test:release` runs
  every release check with a summary (README, "Running the tests"); run one module with
  `pnpm vitest run modules/<name>`. A test that cannot share its Postgres port or its timing goes
  in `SERIAL_FILES` in `vitest.config.ts` with the reason.
  `LIVE_TEST_DATABASE_URL`, when set, gets the same per-worker suffix.
- The LPC art the game uses is committed (`packages/client-web/public/assets/`), so a fresh
  clone needs no import. To re-import, clone the Universal LPC Spritesheet Character
  Generator and run `pnpm lpc:import --source <clone>` (see [art/README.md](art/README.md)).

## Layout and key ideas

- `packages/`: `shared` (codecs, map grid, sprite definitions), `sdk` (the only import a
  module may use), `core` (kernel: tick, ECS, protocol, content, persistence, registries),
  `client-core` (headless protocol client), `render-core` (Three.js renderer, paper-doll
  baking), `client-web` (the game), `editor` (the editor web app).
- `modules/`: one package each; `modules.json` picks which load. Built so far:
  core-world, accounts, characters, classes, paperdoll, p2d, audio, movement, sessions,
  combat, status-effects, skills, targeting, mobs, summons, items, inventory, shops, mail, loot, hints,
  demo-world, npcs, events, quests, chat, security, parties, friends, factions, editor. `pnpm lint:modules` enforces layers (foundation, gameplay, social, meta),

  combat, status-effects, skills, targeting, mobs, summons, items, inventory, shops, crafting, mail, loot, hints,

  combat, status-effects, skills, targeting, mobs, summons, themes, items, inventory, shops, mail, loot, hints,
  demo-world, npcs, events, quests, chat, security, parties, factions, editor. `pnpm lint:modules` enforces layers (foundation, gameplay, social, meta),
  no cycles, declared dependencies and table ownership.

- All game data is content in SQL (drafts, publish, rollback). A new content field needs a
  migration in its module. A new content type is edited in the editor with no extra UI
  (forms are generated from the zod schema).
- Formulas (`formula('<context>')` fields) are checked at publish and in the editor.
- Modules talk through public APIs, standard events (`packages/sdk/src/standard-events.ts`)
  and registries (conditions, effects, characters' relations, groups, guards, equipment).

## Things that bite

- The kernel's interest index learns new entities on the next tick: in tests, run a tick
  after spawning before anything searches near it.
- Module settings saved in the settings screen, or with `server.settings.set`, reach the
  module at once (`ctx.settings.watch`, B4.2c); the once-a-minute reload stays for other
  processes. The screen needs a session that used the authenticator code: tests sign in with
  `signUpWithTwoStep` (tests/support/accounts.ts). In `smtp` mode mail goes out in the
  background: tests wait with `server.mailer.idle()`.
- Test modules that call another module's API must declare it in their manifest.
- A character has left the world when `character.left-world` comes, after the save. Sessions
  drops its presence as the leave starts, so a test that waits for `presence()` to go and
  then checks combat, or enters again, races the save: wait for the event.
- Sign-in providers (B3.1c) are tested with `FakeProvider` (tests/support/oidc.ts), a real
  OpenID Connect and OAuth 2 provider on 127.0.0.1 with no network; `providerTrip` walks a
  browser through it. Point `publicUrl` at the test server (or the client in browser
  tests), and give the server a `secretsKey` so the client secret can be stored. Refused
  sign-ins count toward the address's login lockout, so a test that refuses many in a row
  raises `freeFailures` (a provider that is down, `fake.broken`, counts for nothing).
  `CookieJar.header(url)` sends only the cookies whose `Path` fits, as a browser does. An
  authenticator app needs a confirmed email: test helpers confirm before they turn one on.
- `assets/lpc-packs` and `assets/lpc-inbox` are ignored by Prettier; run
  `pnpm prettier --write docs/art/packs.md` after `pnpm lpc:index`.
- Clients send input at most per their frame; tests that walk should wait on distance,
  not time (see `tests/e2e/m3.test.ts`).
- The kernel drops a connection that sends nothing for `connectionTimeoutMs` (10 s, B3.10b).
  `GameClient` pings every 4 s on its own; a raw `ws` test client that stays silent longer
  is dropped. Browser tests reach the device's downloads and the screens' store through
  `window.mmorpgDebug.content` and `.game` (dev server only); `tests/e2e/rejoin.test.ts`
  hides a page as a phone does by redefining `document.visibilityState`.

- A content field that names another row is marked with `ref()` (B4.2b), and a formula key
  function whose keys name rows has `keyType`; the editor's "where is this used" sees only
  marked fields and functions. Validators added with `addValidator` can name
  the row's type as the third argument of `error`/`warning`, so a spreadsheet check shows the
  problem with its row instead of under "elsewhere".

- A test play (B4.8b) runs in a core-world copy of the world on a draft snapshot. A module
  that opens map spaces or reads map content for a space must use the space's snapshot
  (`world.instance(spaceId).snapshot`) and, for a copy, `copyField`, never `field`: else a
  tester walks out of the copy into the live world. Content read with
  `ctx.content.snapshot()` is the published version in a test play.
- Settings a server keeps for itself when a game moves (addresses, sign-in providers,
  security switches) are marked with `serverLocal()` in the module's settings schema; a new
  one must be marked, or an import from the test server overwrites it on live.
- The game client's and the editor's production bundles go in `bundle/`, not Vite's
  `assets/`: on a deployed server `/assets/<one name>` is the kernel's content-asset route
  (B9.0b). The game's own art stays under `public/assets/lpc*` (more than one segment).
- `ctx.modules.api()` gives a proxy (so callers survive a hot reload): setting a property
  through it does not reach the module. Tests change a module through its methods (loot's
  `rollWith`).
- Tests that need two servers at once (B4.8b) give the second `LIVE_DATABASE_URL`
  (`mmorpg_test_live`, made by `ensureDatabase` when missing; tests/support/db.ts).
- An effect that writes the database writes through the effect context's `transaction.tx`
  when it is set (an item use, B6.3) and leaves memory, events and messages to
  `transaction.afterCommit`: a use holds its pooled connection while its effects run, so an
  effect that took a second one could wait for ever (ten at once used to stall the pool).

## Open questions to the owner

- What the red numbers 1 to 6 on the annotated cliff sheet mean (likely cliff pieces for
  autotiling); kept in `assets/lpc-inbox/owner-images-2026-10-30/image-28.png`.
- Whether to use non-LPC art anyway: Pixel Predator Plant (CraftPix, credited, in the
  inbox), and some pasted images (a town tileset and two character sheets).
- Whether shields hide like weapons do; which weapon types the sample game uses; what to
  add to the script API (log section 8); a cut-off message that began "Why is the".
- The 34 pasted images in the inbox need their OpenGameArt pages.

## Timers on the owner's account

Only one timer: a 15-minute check-in in the working session (at :04, :19, :34 and :49). The
owner asked for no hourly timers; the old hourly scheduled task is gone. The timer lives only
in that session, so a new session starts with none and the owner decides whether to add one.

## Resuming after a stop

The weekly usage limit can stop a session at any moment (owner, 1 November: "Keep working
after 96 but keep it safe"). So the block in progress is always saved, pushed, as
`docs/wip/<block>.patch` (made with `git add -N . && git diff`), and PLAN.md marks it `[~]`.
To pick it up: pull, `git apply docs/wip/<block>.patch` on a fresh branch from the branch head,
read the block's row and its research notes in the patch's README or HANDOVER changes, and
carry on with the remaining checks. A full test run or a merge is never left half-done: main
always passes.

## The hub's admin: the team and the keys vault (H7g2)

The hub's staff are the website's own **team**, not a game's roles (`core_hub_team`; rules in `packages/core/src/platform/hub-admin.ts`,
the fixed table of roles in `packages/core/src/net/hub-roles.ts`, routes `/api/hub-admin/*` in `packages/core/src/net/website-admin.ts`,
the page `packages/website/src/pages/hub-admin.js`). Roles: owner, admin, support, moderator, finance, read-only. The first game owner
(the `game.transfer` permission, the editor's admin role) to open Admin on a database with no team owner becomes the team owner, so an
existing live database needs no manual step. There is always one owner; an owner is only changed or removed by themselves; the last
owner cannot leave. People join by an invitation for an existing Kichi account (accepted while signed in) or a one-time link (single
use, 7 days, only its hash is kept, shown once). Every change is in the audit log (`hub.team.*`, `hub.vault.*`).
The **keys vault** stores secrets with `CoreSecrets` under the module id `hub` (`SECRETS_KEY`, see docs/vps.md); `core_hub_vault_meta`
holds the last four characters (only for values of 16 characters or more), who and when; a value is never returned, logged or audited. A change needs a fresh authenticator code
(sent with the request, or entered at `/step-up`, good for five minutes). Hub services read secrets through `HubAdmin.readSecret`;
the mail sender reads the SMTP group (`smtp.*`) before the server's mail setting. Not built here: payments (H7p), passkeys (H7g),
per-game team roles (W0g).

**Licences and games for staff (K2, merged onto H7g2 on 13 November).** The staff screens of licences and games are the Admin
page's **Licences and games** tab (`#/app/admin/staff`, `packages/website/src/pages/staff-hub.js`; routes `/api/staff/*` in
`packages/core/src/net/website-games.ts`). They answer only the team, through the same check as the Admin routes (`teamGate` in
`website-admin.ts`: the team role, the CSRF token and the fresh code with its five-minute window, each code taken once): the
permissions `accounts.view` and `games.view` see the tab (owner, admin, support, moderator, read-only), `licences.change` gives
or ends a licence and `games.change` suspends or resumes a game (owner and admin only). A game's admin role alone is refused.
The actions are in the team's audit log (`hub.licence.*`, `hub.game.*`, `hub.staff.refused`), shown on the Activity tab.
K2's tables are core migrations `0007_hub_licences` and `0008_hub_slug_free_on_end` (H7g2's `0006_hub_admin` comes first).
Proof: `packages/core/test/website-games.test.ts` (each of the six roles on each staff route, and a game admin off the team),
`packages/core/test/team-code.test.ts`, `tests/e2e/hub-licences.test.ts`.

**The hub's front, its own database and the install's hub mode (K4, 13 November).** With `HUB_FRONT=1` (the server app's `--hub`,
set by `install.sh --hub`) the hub process is the Kichi hub: an install of its own under `<home>/hub` (its own Postgres and
`SECRETS_KEY`; `Install.launchHub` in `packages/agent/src/install.ts`, `hubFront` in `gameEnv`), not the main install's database.
`packages/core/src/net/hub-front.ts` reads the Host (`slugOfHost`, `answerFor`), `net/hub.ts` passes `<slug>.<games domain>` to the
game's port (HTTP and upgrades, never `/hub-link`, `/local-admin`, `/metrics`) and answers `/hub/tls-ask` (on-demand TLS for
Caddy: the apex, `www` and games not ended; 60 refusals a minute, yes answers never limited). The owner's own game is the app's main install, listed to the hub
as the game `main` (`GamesController`, `packages/server-app/src/games.ts`) and registered as a hosted game by the claim link
(`net/hub-claim.ts`, table `core_hub_claims`, migration `0009_hub_claim`: only a hash is kept, once, 24 hours; `HubAdmin.makeOwner`
makes the team owner; `HubGames.registerOwnerGame`; the slug `play` is reserved for creators but allowed for the owner). The
session cookie of the hub on HTTPS is `__Host-kichi_session` (`hostCookies`, `modules/accounts/src/http.ts sessionCookieName`;
`HUB_FRONT` with an https `PUBLIC_URL`); every game behind the hub (the main install and New game installs, `hostedGame` install option
-> `HUB_HOST_COOKIES=1` on https) uses the same `__Host-` name, a PC game keeps `mmorpg_session`. The front routes by whether the install's
website runs (`HostGame.websiteUp`), not the game process, so Stop keeps Launch reachable; slug rows are remembered one second
(`HubGames.frontOf`); the agent never gives the owner's game port or the hub's to a new game (`reservedPorts`); the claim tells the
panel the picked address (`POST /api/hub/owner-address`). The panel gives the hub install's token only
`HUB_FRONT_ROUTES` (the games routes and the claim link). An update asks `UpdateExtras` (`packages/server-app/src/machine-update.ts`)
to back up every game and the hub (`Install.backupForUpdate`), keeps their names in `update/state.json` (`extras`) and puts them all
back when the new version fails to start and the old one returns (`restoreForUpdate`); the Go back button restores no data. `tools/vps/install.sh --hub` writes the Caddyfile (`on_demand_tls`), the root service with
`Delegate=yes`, the journald cap and the owner's game address `play.<domain>`. Proof: `packages/core/test/hub-front.test.ts`,
`hub-claim.test.ts`, `packages/server-app/test/hub-machine.test.ts`, `update-machine.test.ts`, `hub-real.test.ts` (slow),
`tools/vps/install-hub.test.ts`, `tests/e2e/hub-addresses.test.ts`. Not here: Sign in with Kichi Account in each game, each game's
panel for its creator, several machines, wildcard certificates, payments.

## Handover log

- **8 November (island shadows).** The owner asked why the beach's shadows go different ways.
  They did not: every cast shadow uses the map's one sun, but a sprite's caster card was as
  wide as the sprite and centred on its foot, so half a wide rock's shadow lay in front of it
  (46-64% below the foot line) while a narrow person's lay to the left. The card's foot is now
  never south of the foot line (`casterFootOffset`, `sprites/batch.ts`). Painted rock shadows
  were already hidden while the sun casts, so no flag was needed. Tests:
  `render-core/test/shadow-casters.test.ts`, `tests/e2e/island-shadows.test.ts`.
- **8 November (H5a).** The agent package (branch `claude/h5a-agent`). `packages/agent` is the
  server app's manager made into an agent: `Agent` (`agent.ts`) holds many `Install`s (`install.ts`,
  the old `Manager`), each with its own folder `installs/<id>/`, Postgres, game port and, on Linux
  with the agent running as root, an account `kc-<id>` (`users.ts`) that runs its database and game.
  The game's environment is built from an allowed list (`ALLOWED_ENV` in `game.ts`), not copied from
  the agent's. The server app (`packages/server-app`) is now `main.ts`, `panel.ts` and `page.ts` on top of
  `Agent.attach('main', home)` with `users: 'off'`; the files that moved left one-line re-exports in
  `packages/server-app/src/` so its tests pass unchanged (they do: 103 in the 10 files that run without
  the built client). Decisions and what differs from the hub design are in `packages/agent/README.md` and
  hub.md 8.1 ("Built as H5a"). Things to know: `postgres.ts` no longer uses `import.meta.resolve` (the
  test runner lacks it); ports given to databases are claimed process-wide so installs that start
  together get different ones; a game port in use by another install is refused in Settings and at
  start; `build.mjs` copies `packages/agent` into the zip. Tests: `packages/agent/test/agent.test.ts`
  (two installs side by side, the environment, the database's environment read from /proc, no password file in /tmp, a stale /tmp lock, creates at once, the launch-time port refusal, the door per install, the account split with a control, port refusals, the
  lock). H5a review: the database gets the allowed environment too, initdb runs here as the install's account with its password file in a private folder, Postgres has no Unix socket, the game's reachability is checked, `create` reserves its id and port. Mutations tried: dropping `runAs`, the allowlist or the port check each fails a test. Checked:
  the Windows zip builds (`pnpm server-app:build -- --target win-x64`), and the Linux build started the
  real game and stopped it. Not done: no hub link (H5b), no containers (H5d), `install.json` rename
  and the Connect to KichiCreator panel part wait for H5b. H2c was merged in afterwards: `keys.ts` moved
  to `packages/agent/src/keys.ts` and every `Install` makes its own `KeysService` (its settings, its
  game door), so two installs have two separate Keys pages' data; `keys-page.ts` stays in the server app.
- **8 November (H7a0).** Auth-kit move (branch `claude/h7a0-auth-kit`). The pure sign-in code of
  modules/accounts is now `packages/auth-kit`: tokens and hashes, base32 and TOTP, argon2 password
  hashing (with a check that costs the same for a missing account), the lockout delay rule, and the
  OpenID Connect and OAuth client (PKCE, signing keys, RS256 and ES256 ID-token checks, Apple's
  client secret). `@mmorpg/sdk` re-exports all of it; modules/accounts uses it through the SDK, and
  its `crypto.ts` and `oauth.ts` stay as one-line re-exports so its tests are unchanged. Gaps:
  modules/accounts has no recovery codes, so none moved (H7a adds them); the lockout counts stay in
  SQL, so the rule exists in code and in SQL, checked equal by `lockout-rule.test.ts`. See
  packages/auth-kit/README.md. No manifest changed. Review: the server app build now copies packages
  by following `@mmorpg/*` dependencies (auth-kit was missing), engines is Node 22.3 or later,
  `ageCheck` moved to auth-kit, `lockSeconds(1, 0, _)` is 0 as in the SQL, and the module lint
  forbids `@mmorpg/auth-kit`.
- **8 November (B4.6b).** The look builder (branch `claude/b4.6b-look-builder`). A Database
  tab "Looks" (`packages/editor/src/looks/LooksTab.tsx`) with the builder as its form
  (`LookBuilder.tsx`): live preview turning through four directions and playing every
  animation, body type, a row per kind of part (all 100+ layers in groups) with colours and
  swatches, parts listed with pictures and searched by kind, name and colour, randomise all
  or one layer, undo, parts made for another body marked and left out (of the preview and of
  what is saved), and the typed code in the builder. The preview turns through the four
  directions by itself; a direction button holds it on one, pressed again it turns again.
  A new look starts on a body and head (they wait for the art's parts to load). Saved as `paperdoll.look` rows (migration `0003_looks`); NPCs and monsters
  name one as `look:<key>`, and "Build look" buttons in the NPCs, Monsters and Items tabs open
  the builder (NPCs and monsters can also pick a saved look or save what they built; items get
  the parts back, without the body and head unless the item had them, and keep their
  empty-part entries). **The client resolves `look:<key>`** (not the
  server): npcs and mobs never ask paperdoll (D44), so no manifest changes; the client loads
  `GET /api/paperdoll/looks` as a world loads and again on every content update (a test
  play loads the drafts' looks), and publish refuses a `look:<key>` that is not saved. Rules in
  `packages/render-core/src/paperdoll/look-builder.ts` (tests `look-builder.test.ts`, on the
  real art); `parseMobLook(text, resolve)` and `savedLookCode` in shared. Browser test
  `tests/e2e/look-builder.test.ts` (random looks valid, a misfit marked and left out, a look
  of 18 layers in four directions and two animations, saved, a second NPC picks it, both NPCs
  drawn as paper dolls in the game, with the layers and colours of the saved look). Review
  (8 November): the extras nobody asked for were removed (redo, start again, monster-parts and
  play toggles, the read-only field list); the misfits fix, the empty first state, the item
  round trip, saved looks in test play and mid-session, and the publish check were fixed.
  **Not done, so B4.6b stays `[~]` in PLAN:** the creation screen's premade choices (needs the
  creation flow to take whole looks) and costume previews beyond the Items tab's "Start from a
  saved look"; a where-used list for saved looks (publish refuses a deleted one in use).

- **8 November (H2c).** Keys and tokens in one place, built by an engine builder on branch
  `claude/h2c-keys-and-tokens` (not merged). The panel has a **Keys and tokens** card
  (`packages/server-app/src/keys.ts`, `keys-page.ts`, routes `/api/keys`, `/set`, `/clear`,
  `/test`): each key with its name, purpose, steps, set or not, last changed, a field to
  set/replace/remove and a Test where one is possible. The release token moved here from
  Settings (its check stays); `app.json` is written with mode 600 and again at every start;
  `keyChangedAt` holds times only. There is **no tunnel token** in the app (the tunnel is a
  switch), so no row. The game's keys go through two new local-door routes in
  `packages/core/src/local-admin.ts` (list with state only; set, replace or clear with the
  author `server app` in the audit log) plus a third, Test, which runs inside the game so the
  value never leaves it. Size limit 20 KB, rate limits, 404 for a stranger before the body is read.
  Mail password shows as "for later". A bad JSON body in the panel no longer echoes its start.
  The Save to GitHub token (H4b) is listed with words and a Test (`SettingsInfo.testSecret` of the
  editor module). Review fixes (8 November): keys go to the port the game runs on, not the port
  saved for the next start; Twitch, Facebook and Apple Tests work; saving a changed client id says
  the secret was removed (`clearedSecrets`), a card's Save writes its plain settings before the
  secret; one public address (card, Settings and the game agree; empty means the default); the
  door also refuses `X-Real-IP` and the like and any Host but this machine's; `app.json` is
  written through a new `wx` temp file. Tests:
  `packages/core/test/local-secrets.test.ts`, `packages/server-app/test/keys.test.ts`, a step in
  `packages/server-app/test/app.test.ts`, and one in `modules/editor/test/settings.test.ts`.
  Docs: docs/server-app.md, packages/server-app/README.md, packages/core/README.md (new).
  **OAuth cards (admin addition):** a card per sign-in provider (Google, Discord, Apple, Twitch,
  Facebook, other) with on/off, client id, redirect address (the editor's own note), public address
  field, steps and the secret row; two more door routes, `GET /local-admin/sign-in` and
  `POST /local-admin/sign-in/settings` (plain fields only, through `ConfigAdmin.save`). Tests in
  `modules/editor/test/settings.test.ts`, `packages/server-app/test/keys.test.ts` and `app.test.ts`.
  Hub (D80): `KeysService` takes plain functions, so the agent (H5a) can reuse it per install.
- **8 November (B2.16b, review fixes).** The whole LPC generator is in
  `packages/client-web/public/assets/lpc`: 18,722 parts (male 3,706, female 3,939, muscular
  3,222, teen 3,530, pregnant 3,286, child 1,033), 19,824 sheets in 20,272 files, 59 MB of
  content (138 MB on disk), index 52 KB, imported in 336 s on three threads
  (`pnpm lpc:import --threads 3 --source <checkout>`); 34 item entries, 260 layers and 33
  colour slots are listed in `skipped.json` with reasons. 386 of 386 old parts keep their ids
  and pixels (`tools/lpc/golden-parts.json`). Review fixes: libraries over one manifest share
  the "parts file settled" flags (a missing part in a second library is missing, not pending
  forever); the Sprites tab rows are memoised and the kind index uses a version counter, not
  key counts; mask layers are not imported; a layer the checkout lacks is listed; a failed
  import leaves the old folder; every palette version is imported; unrecolourable colour slots
  are listed; the item art finder saves `lpc.{body}.X` and warns when other creation bodies lack
  it; NPC and monster looks have a finder (`LookCodePicker`); the finder splits face colours
  and starts a face in the look's skin; creation refuses NPC-only and effect layers and the
  child body; the layer `eyes` is now `glasses`. Not built here: the wheelchair (needs the sit
  and roll animations), colour slots after the first, B6.14's rules for which faces and eye
  colours are offered. The start-up limit in `tests/e2e/lpc-startup.test.ts` says how it was
  measured.
- **8 November (B5.9e).** Windows, the quest tracker and two sizes (branch
  `claude/b5.9e-windows`). The owner's asks of 8 and 10:50 pm November: the quest tracker has an
  X (`#quest-tracker-close`, finger-sized on a phone) and a per-device setting "Show quest tracker"
  (`ui.quest_tracker`) that the quests window ("Show tracker") and pinning a quest turn back on;
  Interface size goes 50 to 150 and scales only the interface; the new Controls size (50 to 200,
  `ui.controls_size`, shown where touch controls are on) scales only the phone controls and the Menu
  button. How: `ui/layout.ts` measures two spaces (`useScreen().controls` is the controls'); an element
  whose id `isControl()` is placed in it and drawn with `zoom: CONTROLS_ZOOM` (controls size over
  interface size, so it comes to the controls size inside `#ui`'s zoom; `--controls-scale` is set in
  main.tsx). The bars and the tracker start where the Menu button ends, and the controls clear the EXP
  bar, for every pair of sizes (`phoneAdjusted`). The phone tracker is 150 wide now (was 140) so its X fits.
  Part 2: every window (`GameWindow`, and the settings window) drags by its title bar with mouse and
  finger (`ui/window-drag.ts`), stays whole on the screen, keeps its place per device and orientation
  (`ui/windows.ts`), and is never taller than the screen: its body scrolls. "Reset window positions"
  (settings, Interface tab). The skills window's lists no longer stop a finger's scroll reaching the
  window (`overscroll-behavior`). Tests: `packages/client-web/test/settings.test.ts`, browser
  `tests/e2e/window-sizes.test.ts` and `tests/e2e/window-places.test.ts` (and
  `phone-hud.test.ts`, `settings-window.test.ts` follow the new sizes). Screenshots:
  `docs/art/controls-size-200.png`, `docs/art/interface-size-50.png`. Notes: at Controls size 50 a
  button is 22 pixels, half the usual 44 (the owner's range); the layout editor (B4.11) must keep
  the controls in their own space. Known: the whole quick tier stalls in this container (a slow
  packages/server-app or DB test), so it was run by the paths that cover the change.

- **8 November.** W1 engine website built (branch `work/site`, a worker of the engine session;
  the domain step waits for the first production setup). `pnpm site:build` (`site/build.ts`)
  writes `site/dist/` (the static site: `index.html`, `docs/<slug>.html` for the 54 pages,
  `shots/`, `search.json`, `site.css`) and `site/preview/` (the same for a private claude.ai
  page: CSS inline, the front page as page content only, nothing external but Google Fonts).
  The front page comes from `site/capabilities.json` (the inventory: 130 built features in 12
  areas, the facts with how they were counted, the planned list marked as not built); the docs
  from `site/docs-map.ts` (`NAV`, `EXCLUDED`, `DROP_SECTIONS`, and `EDITS`, the privacy
  rewrites: a `find` that stops matching stops the build). Links follow the link rules (code
  files become code text until `SOURCE_BASE` is set; excluded files become plain text). The
  screenshots are in `site/shots/` (`take.ts` retakes them on the test database). Test:
  `site/site.test.ts` (pages, links and anchors, README coverage, e-mails, text from excluded
  files by 12-word runs, preview rules and sizes). Also: `docs/architecture.md` no longer says
  it stops at M1, and its diagram shows the 35 modules. Not done: the hub's hosting item and
  this site are left off the planned list on purpose; mermaid diagrams show as source. How to
  add a page: `site/README.md`. Checked the same day: every front-page line against the code
  (seven feature lines and two facts corrected), the working branch's name taken out of the published steps
  (the clone and deploy steps use the default branch), and the search results kept on screen on
  phones; the site test now fails if a page names a session branch or id.
- **7 November (B3.1e).** Trusted devices. Table `accounts_trusted_devices` (migration 0006,
  account, device hash, trust-token hash, user agent, address, first/last use, end) and
  `accounts_sessions.mfa_trusted`. The trust is made after a typed code with `trustDevice` (password
  login, provider finish, `POST /totp/verify`), needs the device cookie and the separate
  `mmorpg_trust` cookie, and is checked at the password login and the provider sign-in before
  the code is asked. Settings: accounts `trustedDeviceDays` (30, 0 off) and `trustCodeRoles`,
  editor `codeOnPublish` (a trusted session gets 403 `code_required` on publish and rollback; the
  editor's `call()` shows its code prompt and retries). Trust ends on a password reset or claim,
  a new authenticator, a lock (the delays), deletion, expiry and Remove / Remove all (those keep
  the asking session). Lists: the editor's File, Account and the game's Account screen. The game
  login now asks for the authenticator code when the account has one (before, only the provider
  sign-in did). `HttpSession.trusted` is new in the SDK. No manifest change, so no Review entry.
  Tests: modules/accounts/test/trusted-devices.test.ts, sign-in.test.ts (provider),
  modules/editor/test/editor.test.ts (publish), tests/e2e/trusted-devices.test.ts (editor),
  tests/e2e/account.test.ts (game), and the lists in tests/integration/privacy.test.ts and
  security-audit.test.ts.
  Review fixes: a lock from wrong passwords no longer ends trust (only wrong codes do);
  the browser has one trust cookie shared by its accounts (`TrustService.add` keeps a token
  already trusted on the device; Remove clears the cookie only when no account still trusts
  it); Remove, Remove all and every end also close the game connections that trust let in
  (`accounts.disconnect.untrusted`); a game file import and a save of the `editor` or
  `accounts` settings group need the typed code while `codeOnPublish` is on; the ends of
  trust run inside the reset, new-authenticator, deletion and claim transactions
  (`TrustService.endIn` then `ended`); 0 days deletes all trust, and fewer days shorten
  existing trust; the privacy text and play-data-safety name the trust cookie and table.

- **8 November (B7.6b).** Player name tags and the player menu built: a new module
  `players` (social; requires characters and core-world; Review D76, and D77 for friends
  gaining optional players) keeps who is on each map in memory and sends `players.roster`
  (name, level, facts, tag look), `players.style` (the editor's look) and `players.profile`
  on request (same map or a friend; never account, email, gold or bag; rate limited, in the
  security audit). Other modules add through its api: facts (parties adds `party`),
  profile checks (friends), badges (B8.1b's honor ranks) and tag styles (B6.13's label
  rings). Settings (editor, `players`): name tag colours, text size, box colour and
  see-through, show level and guild, show names by default, each staff role's own text and
  box colours (only the colours reach other clients, never the role), badges on or off and
  how each id looks. Client: name tags under the feet in `#player-tags` (`game/players.ts`,
  the `Overheads` layer gained a box/size/frame/badge look and a row for badges), the menu
  as a registry (`game/player-menu.ts`: modules add entries with a check; friends, parties,
  chat and players add theirs), the profile window, per-player show/hide settings (own name,
  others, monsters, badges: undefined until chosen, so the game's default holds) and
  "Others may see my gear". A click on a player opens the menu and never targets;
  tests/e2e/targeting.test.ts now selects the player on the server. Tests:
  modules/players/test (16, with the real friends module), packages/client-web/test/
  player-menu.test.ts, tests/e2e/player-menu.test.ts (computer and phone), the editor's
  settings in tests/e2e/settings.test.ts. Docs: modules/players/README.md, the friends,
  parties and chat READMEs, packages/client-web/README.md. Pitfalls: every new character
  enters on the same spot, so a two-player browser test walks one away first; a monster is
  clickable only once its body is drawn and the targeting `range` allows it. Not built:
  report (no hook yet), guild invite, trade, fame, duel (they register when built), the
  honor badge itself (B8.1b), the label ring items (B6.13), sitting and emotes (B7.6e).
- **8 November (B5.9g).** Controller support built (engine session, branch
  `claude/b5.9g-controller`; Review D82). client-core: `pad-layout.ts` (layout model, L and R
  quick slots, Auto-Switch and Fixed, `PadBindings` under `controls.pad`) and `gamepad.ts`
  (`GamepadInput`: buttons as actions, left stick in eight directions, right stick cursor,
  menu mode). client-web: `platform/gamepad.ts`, `game/pad.ts`, `ui/ControllerTab.tsx` (the
  Keys tab's two pages), `ui/focus.ts` and `ui/PadMenu.tsx` (windows by pad), HUD button
  names. New module `controls` (the game's default layout, editor Settings group
  `controls`, `GET /api/controls/layout`). `lucide-react` added to client-web. Hooks in
  shared files are small: `main.tsx` (poller, `Inputs`), `store.ts`, `Settings.tsx` (tab and
  width), `App.tsx` (`PadMenu`), `MenuBar.tsx` (`useEntries` exported), `world.ts`
  (`cursorTarget`, `announce`), `targeting.ts` (`cursor`), `ui/keys.ts` (`actionKey`). Tests:
  client-core/test/gamepad.test.ts, client-web/test/gamepad.test.ts, modules/controls,
  tests/e2e/controller.test.ts (`SCREENSHOTS=1` rewrites docs/art/controller-bindings.png).
  **Pitfall:** a Playwright `dragTo` between two slots can fail to start the drag when the
  target is scrolled out of view; the test drags with the mouse in steps.

- **7 November (B3.1f).** Email confirmation only when mail is set up. Accounts setting
  `emailConfirmation` (auto, always, off; serverLocal): `auto` asks only while the mail mode
  is `smtp` (the SDK `Mailer` now has `mode`, read at each use). Not asked for: staff roles
  count without a confirmed email (two-step still applies), `isVerified`, the
  `accounts.verified` condition and `GET /me` `verified` are true, so no prompt asks, and
  `requireVerifiedEmail` is not enforced. `GET /me` also gives `heldBack` (role and what it
  waits for), `confirmed`, `confirmationRequired`, `mailSetUp`; the editor shows a held-back
  screen ("Admin is waiting for: ...") with Resend / Check again and the two-step setup
  instead of "no editor role". Tests that are about confirming set `always` in their setup
  (accounts.test.ts, sign-in.test.ts). New: modules/accounts/test/confirmation.test.ts,
  tests/e2e/held-back.test.ts. Docs: modules/accounts/README.md, docs/server-app.md,
  docs/deploy.md and docs/host-on-pc.md (the risk: sign up with the staff email first).
  docs/usage.md is the token ledger, so the risk is not written there. Review fixes: a
  password reset confirms the email first (so the squatter's authenticator and sign-ins go);
  `off` keeps the staff gate while mail is smtp (`staffConfirmationRequired`); STAFF_EMAIL's
  role goes through `accounts.role whenConfirmed` (never parked on an unconfirmed account);
  `requireVerifiedEmail` is not enforced for providers either; the game client's sign-up
  message shows only when `verified` is false; the confirmed-event fires only for a real
  confirmation.

- **8 November.** H4b Save the game to GitHub built (engine session, branch
  `claude/h4b-save-game`). The published game is written as readable files under
  `game/<world>/`, one file per row in a folder per content type (`items.item/12.json`, with
  `items.item/_type.json`; the admin asked for GF's layout while this was built;
  `modules/editor/src/gamefiles.ts`), committed to a `content/...` branch
  through GitHub's git data API with a Save token (`github.ts`, `gamesave.ts`), from the
  editor (Publish panel after a publish, Transfer tab: `SaveToGitHub.tsx`) and from the server
  app panel (through new `/local-admin/save-game` and `/local-admin/game-zip` calling the
  console commands `game.save-github` and `game.files-zip`; the app's side is only
  `packages/server-app/src/save-game.ts`, so H5a can move it). Settings: `github.*` and
  `worldName` in the editor's settings (the token is a bound secret; the group is
  `serverLocal`). `pnpm game:export` and `pnpm game:check game/<world>` (`tools/game`);
  docs/game-files.md. Tests use `tests/support/fake-github.ts`. Decisions: the panel reaches
  the save through the local door and console commands, not a staff session (the door's
  bearer token on loopback is its trust, as for announcements); `game.json` carries the time so
  it is compared apart from the other files (a save with no other change makes no commit); text files go into GitHub's tree request many at a time, not one request per file (GitHub limits created files per minute), and a rate limit is waited out; files removed from the
  game are removed from `game/<world>/` on the branch; the editor's repository is empty until the
  owner names the game's own repository (never the public release source); `settings.reset`
  also clears the Save token (bound secrets); the operator's legal name, email and address are
  server-local and never in the files; the commit message never holds the play address; the
  save and zip routes allow a burst of 2 and share a one-at-a-time guard; zips store pictures
  uncompressed.

- **8 November.** H4 releases and the Update button built (engine session, branch
  `claude/h4-releases`; D71). The release workflow now builds the Windows and Linux zips, writes
  `SHA256SUMS.txt` and short notes, and publishes to this repository and, when the secret
  `RELEASES_TOKEN` exists, to the public releases-only repository `maplelite/kichicreator-releases`
  (a workflow setting `RELEASES_REPO` and the default in `settings.ts`; the owner makes the
  repository and the secret, steps in docs/server-app.md). The server app's panel has Check for
  updates (newest first, with notes), Update, Go back and a Release source with an optional
  read-only token (in `data/app.json`, never logged or sent to the page). Files:
  `packages/server-app/src/releases.ts`, `update.ts`, `manager.ts` (update, goBack, resumeUpdate),
  `tools/server-app/launcher-core.cjs` (the swap, inside the .exe), `build.mjs` (release.json,
  checksums), `release-notes.mjs`. **The .exe changed** (protocol 2): the swap needs it, because the
  app cannot rename its own folders on Windows. A copy from an older .exe keeps working and its
  Update button says to unzip once more. Decisions: a start failure also restores the backup
  made at the stop (the hub design's rollback point, since migrations only go forward; no player
  could have played); a crash of the new program before the check goes back without a restore;
  the checksum file is not a signature (H5f replaces it); one previous version. Not done: signed
  releases and the release floor (H5f/H5k); the editor app's own update (H3). Tests:
  `packages/server-app/test/update-flow.test.ts` (fake release server, real launcher-core),
  `releases.test.ts`, `update.test.ts`, `tools/server-app/launcher-core.test.ts`. **Next:** H5a
  and H5i (same server app files).
  **H4 review fixes (8 November):** Linux unpacking keeps the executable bit; the release
  workflow is two jobs (read-only build, then publish in the `releases` environment that needs the
  owner's approval, where `RELEASES_TOKEN` is kept; the owner must create that environment and a
  `server-*` tag ruleset, steps in docs/server-app.md); the launcher journal is fsynced with a
  fallback when it is unreadable; `resumeUpdate` checks the running tag; https-only redirects; the
  hand-install steps (close the old app first) are in docs and the release notes. Not real:
  docs/usage.md is the usage-limit ledger, not a user guide, so nothing was added there.

- **8 November.** Bag fixes from the owner's testing (branch `fix/bag`, not pushed). Mail is
  out of the bag (its menu entry and key stay; `MailButton` is deleted). Sort: the server
  merged, packed and ordered correctly all along (browser test `tests/e2e/inventory-sort.test.ts`
  and `modules/inventory/test/sort.test.ts`); what the player saw was a bag already in id order
  with nothing to change, no grouping by kind, and a Sort button squeezed into the tab row. It
  now orders by kind, equipment slot, item id, grade, bound, stack size (inventory README, "Sort
  order") and sits apart from the tabs. Tooltips: the hover tooltip was drawn in the inventory
  layer, under the bag window (windows live in `#windows`, which is above it); it is now in that
  layer with a high z-index. One click or tap on an item opens an item card (`ui/ItemInfo.tsx`:
  lines, comparison with the worn piece, buttons); a double click or tap wears, takes off or
  uses (350 ms, `mmorpgDebug.doubleTapMs` lets a test widen it); a finger drags past the slide
  distance (no native drag for touch). Item views of inventory, shops and mail now carry
  `value`, and shops and mail also `equipType`, `description`, `stats`, `minimums`. Icons
  from LPC sheets are cropped to their opaque pixels and fill the slot.

- **8 November.** B5.4e skill window like MapleStory classic (branch
  `claude/b5.4e-skill-window`, an engine worker). Server: `SkillService.window` lists a tab's
  own job's skills only; new skills setting `showUnlearned` (`hide` default, `raisable`, `all`);
  new skill field `lend_only` (content version 8, migration `0009_lend_only`) which the trial
  kits set, and their `job` is now the base job the trial is for, so a lent skill shows only
  while lent, under that job's tab (a tab appears for it), at level 1; every skill carries
  `current` and `maxLevel` numbers from the level table. Client (`SkillsWindow.tsx`, its store):
  fixed-height list that scrolls by wheel and finger, a skill card (beside the window on a
  computer, in place of the list on a phone, with the slot picker), names that wrap, a letter
  frame for a skill with no icon. **Not done:** the opening's skills have no icon art yet (a
  pick from a credited pack is a content job); there is no "before" screenshot (the old window
  is gone from this branch), the "after" shots are in `docs/art/b5.4e-*.png`. Existing e2e
  tests (`player-windows`, `m5`) now set `showUnlearned: 'all'` and open the card for the slot
  picker. Pre-existing: `tests/e2e/bow.test.ts` fails `pnpm typecheck` (`intervals` option).

- **8 November.** Bow fix (owner: "Im using a bow weapon and it only does melee damage? Do I
  need arrows for a bow?"; branch `fix/bow`, a worker of the engine session). Cause: the bow
  was read correctly (range 280, ammo `arrow`), but the island's Wooden Arrows and Bolts needed
  level 10 and the store sold them only from level 10, and `inventory.ammo` counts only ammo the
  character meets, so a level-1 bow character had no usable ammo; combat then refused every
  shot (`cost`, "no_ammo") with no word to the client, and a new character got no arrows. Fix:
  basic arrows and bolts need no level (the Iron Star keeps level 10), 100 cost 30 gold (a
  new character's 50 gold buys a bundle), a character who picks the bow starts with 300 arrows
  (new kit field `only_with`, characters), `inventory.ammo` tells the client the held weapon's
  ammo and count (HUD: `#hud-ammo` beside the skill bar, `#touch-ammo` under the attack
  button), and an attack with no ammo is refused with "No arrows." (`combat.out-of-ammo`,
  once a second at most). **Choice: refusal, not a melee fallback**: the code had no
  deliberate fallback (the refusal was silent), and the line shape with bare-hand reach would
  hide the problem. Existing worlds: the seed's new `Writer.amend` corrects rows an old seed
  wrote while a field still has the old value (item level, shop entry condition and price, the
  kit), so editor changes stay; it runs at every start with the other parts. inventory gains
  an optional dependency on combat (reads the weapon type's ammo; lint: 0 upward edges, 0
  cycles). No crossbow is offered at creation (its bolts are sold too); the slingshot needs no
  ammo. Tests: `modules/opening/test/bow.test.ts`, `tests/e2e/bow.test.ts`.

- **7 November.** H8a licence library built (`packages/licence`, branch `claude/h8a-licence`;
  no engine file touched). Key certificates with purposes (licence, command, release, OpenID
  Connect), licences (install, database system id, machine, nonce, `hosted`), commands, numbered
  revocation lists, the release floor and signed release manifests, canonical JSON (RFC 8785) and
  the checks, on Node's `crypto` and zod only. 52 tests with test keys made in the tests; each
  refusal the block names has its own test, and each guard was switched off in turn to see a test
  fail. Decisions (README, hub.md 3.2): the floor is numbered like the lists; a hosted licence is
  judged at its issue day, not today; a revoked key still refuses a hosted licence. **Next:** H7s
  signer and H8b need this; H8c reads it in the engine. Review fixes (8 November): duplicate
  member names in JSON text are refused (`src/strict-json.ts`); floor numbers are safe integers
  and a root floor replaces a release-key floor (`acceptHeldFloor`); commands last at most 10
  minutes and an install command names its install; the key's start gets the clock skew;
  `Trust.revocations` and the `floor` option are required; sparse arrays throw. `pnpm typecheck`
  still stops at `tests/e2e/bow.test.ts` (base commit, not this block).

- **8 November.** B4.10 game UI theme editor built (engine session worker; new foundation module
  `themes`, Review D73, requires nothing). **Module:** `themes.theme` (the game's own themes:
  id, name key, title and reading font, 21 colours in light and dark) and `themes.choice` (one
  row, key `game`) as content in migration `0001_themes`; the ten premade themes (Classic,
  Ocean, Forest, Ember, Amethyst, Rose, Slate, Desert, Mint, Copper) are code, each light and
  dark, with a test that every text and background pair keeps its contrast; the setting
  `available` list on the choice row (each theme marked available to players or not); a
  character's pick kept on the server in `themes_player` (migration `0002`, messages
  `themes.choose` and `themes.chosen`, purged with the character) so it follows the character
  to any device; `GET /api/themes/theme`. Four fonts added with credit and licence in
  `packages/client-web/public/fonts` (Press Start 2P, Silkscreen, Atkinson Hyperlegible, Lora).
  **Game:** `game/theme.ts` sets `--ui-*` variables on `#ui`; windows, menus, buttons, notices
  and the HP, MP and EXP bars now read tokens instead of colours (new tokens: highlight,
  danger, good, button, button text and edge, menu, menu text, bar HP, MP and EXP); the settings
  window's Interface tab has Colours (light, dark, follow my device; dark by default so nothing
  changes until chosen) and a Theme list of the themes marked available. What is drawn over the world
  (damage numbers, touch controls, the boss bar, the logo) keeps its own colours. **Editor:** a
  **UI theme** Database tab (icon Palette) with the themes, a copy editor and a live preview in
  light and dark; its name is in `DATABASE_TABS` in tests/support/editor.ts. **Tests:**
  modules/themes/test, tests/e2e/ui-themes.test.ts (premade theme to game in light and dark; a
  custom button colour and font to game; players' light, dark, device and theme picks kept
  across reloads; conflict and delete refusal), a case in tests/e2e/settings-window.test.ts.
  **Things that bite:** a window that needs a colour adds a token to `themes` (`COLOUR_KEYS`,
  `themeVars`, `ui/theme.ts`), never a hex value; the premade themes' names are plain on
  purpose. **Not done:** the theme does not change the colours of art drawn in the world,
  and the pixel font on the loading title stays Pixelify Sans.

- **7 November.** B5.10 M5 acceptance built (light mode; no module, manifest or dependency
  change). `tests/e2e/m5.test.ts` uses only the editor's screens: a new map (New map, grass, a
  portal back, and a portal from the opening's town where new characters appear), a job (the
  Classes tab), three monsters (picture, a stat, drops and gold), five skills (an attack, a heal
  that grows with Spirit, a damage over time, a buff, a revive), a spawner for each monster
  (dragged on the map), text for the new keys, Publish. Then a player of the class (the job is
  set through classes' `setJob`, as a teacher or quest would) walks the portal, learns the five
  skills in the skill window, puts them on the bar, uses each (the buff and the heal on
  herself, the revive on a friend who was killed, the damage over time and the attack on the
  monsters), kills each monster type and picks up EXP, gold and the drops. Gaps found and
  closed in the editor: the map editor has a **Spawner** tool (no way to place spawners
  before); a monster's screen edits its **stats** and **drops** (its loot table, `mob_<id>`,
  made on save; before, only a table name); the Skills tab picks the **job**, sets **damage**
  and adds a **damage over time** or a **buff** with a status of its own; the Classes tab lists
  **Skills of this job**. Small checks for each: `tests/e2e/class-builder.test.ts`. Details in
  packages/editor/README.md ("Making a hunting ground and a class"). Pitfalls: the opening
  uses map ids up to 41 (New map offers the next free id, do not type one); a job made in the
  generated form has `parent` as a "none" switch to turn off first; a map's painted changes
  must be saved (Save) before leaving it, spawners and portals save at once. The B5.10 box in
  PLAN.md is left for the merge. **Next:** the next block in PLAN.md.

- **7 November.** B7.1b fighting NPCs and escorts built (engine session; Review D65: npcs gains
  optional combat and characters, mobs gains optional npcs). An `npcs.npc` row gains `fight` (a
  town guard: level, HP, attack, defense, weapon, aggro radius, who it attacks (monsters,
  outlaws, a list of sides), leash, run speed, respawn time) and `escort` (follow or path, speed,
  follow and wait distances, left-behind distance and time, HP and defense); schema version 2,
  migration 0004. Guards are combatants (`fighting.ts`): npcs registers one relation provider in
  characters' registry (a monster is an enemy of an escort and of a guard set to hit monsters; a
  player only of a guard whose rules call them an outlaw or of an enemy side, so a peaceful
  player is never attacked and cannot attack it). **Outlaws:** no module makes them yet; npcs owns
  an `outlaws` registry (`npcs.fighting.outlaws.register(name, characterId => boolean)`) that
  player killing (B8.2b) fills. **Sides** are read through factions' condition `factions.side`,
  so npcs names neither module. A guard picks the most threat, else the nearest enemy within its
  aggro radius and leash, chases, swings with combat's `basicAttack` (target first), gives up
  past the leash or when stuck, walks home, forgets the fight and heals, dies and stands up whole
  at its post after its time. Escorts (`escorts.ts`): quests' new objective kind `escort`
  (`npc`, goal `point` and `radius`) asks npcs (`escorts.sync`, source `quests`) for an escort
  beside the player when the step is current (again when they re-enter the world); only that
  player is sent it as shown; monsters look at it (mobs asks `npcs.fightersIn`); it ends by the
  standard events `escort.arrived` (done) or `escort.failed` (`died`, `left_behind`: the quest
  fails and can be taken again). A player leaving the world takes the escort away quietly; the
  escort's map without a player still runs the escort's watch, so leaving by a portal fails it.
  Client: `npcs.info` gains `hp` and `maxHp`; guards and escorts get the HP bar on their tag
  when hurt (`Npcs.setHp`, fed by `Fight`); the quest arrow points at the goal. Editor: the NPCs
  tab has "Fights" and "Escort" sections and the quest builder the step "Escort an NPC to a
  place". Tests: tests/integration/guards.test.ts (14 first, 23 after the review) and escorts.test.ts (14 first, 19 after),
  modules/quests/test/escort.test.ts (9), packages/client-web/test/npcs.test.ts (the bar),
  tests/e2e/guards.test.ts (browser) and tests/e2e/escort-editor.test.ts (editor). Pitfalls: a map
  nobody is on sleeps, so a guard's fight pauses when the last player leaves (it resumes at the
  next player's first think); a follower stops `follow_distance` from the player, so a goal
  radius smaller than that only counts through the "player at the goal, escort beside them" rule.
  **Not built:** guards that use skills, a party sharing one escort, escort start at a map
  placement (it always appears beside the player), the outlaw rules themselves (B8.2b).
  **Next:** the guard posts and escort quests of the opening are content (O9, O15, O22).

  **B7.1b review (D65), fixes after the owner's 7 November words.** The aggro area is a choice,
  not a yes or no: guards `fight.aggro_area` (`around_self` the old radius round the guard with
  its leash, `around_post`, `region` + `aggro_region`; npcs schema version 3 turns the first
  `fixed_area` into it) and `return_to_post` (default on; off: it stays, heals and stands idle
  where the fight ended, its leash counting from there). Monsters (B5.6c, done): `aggro_area`
  (`around_self`, `around_home`, `region`), `aggro_region`, `return_home` on the monster; the same
  on spawners (`aggro_area` `map`, ...; `return_home` `map`/`yes`/`no`) and map rules (`monster`
  keeps each one's own), resolved spawner, then rule, then monster (mobs content schema versions
  3, 2, 2; migration 0004, which also turns 0003's `aggro_from_home` into it). A fixed area keeps
  `reset_ms` (a monster that cannot reach anyone still gives up) and, with `aggro_area` not
  `around_self`, picks the highest threat _inside_ the area, going home only when none is. The
  editor: NPCs tab Fights section and Monsters tab have "Aggro area" and "Walks back" in plain
  words with a region picker (`people/AggroArea.tsx`); the spawner and map-rule forms are the
  generated ones with explanatory descriptions. Escorts: leaving the world parks the escort
  (`escorts.parked`: map, spot, HP, path point, time), so coming back soon restores it as it was
  and coming back late, on another map or far from it fails it as left behind (relog no longer
  heals it or skips the walk); a map replaced under an escort fails it; an escort-def NPC that
  merely stands in town is no combatant (combat is added when a player escorts it). Loot: a kill
  where NPCs did over half the damage rolls no drops and gold (`Kill.noDrops`; EXP unchanged).
  A guard's leash of 0 means no leash. The goal map of the escort step is a map picker. The
  lockfile had lost every platform binary in the first commit and was restored from the block's
  base with only the importer changes. Not built: the guard's aggro region is the region number
  on whatever map it stands on (a definition is shared by placements); a region area does not
  check at publish that the region is on the map; a restored escort's `parked` is lost on a server
  restart; no loot rule for kills shared half-and-half beyond the half test.

- **7 November.** B6.5 enhancement built (engine session worker, light mode; branch
  `claude/b6.5-enhancement`; Review D61 adds `characters` to the module's requirements, in
  `tools/module-lint/design-graph.ts`). New module `modules/enhancement` (README there): scroll
  families, slot tables by gear kind and tier, and support items (protect, luck, safeguard with a
  scroll; restore and reset alone) as content; the odds go by the gear's level (`success_step`,
  `destroy_step`) and the gain by its tier. An attempt is one transaction: inventory's new
  `inspect` (rows locked, request id), the scroll and helpers spent, the roll on the server, the
  gear changed or destroyed (`setUpgrades`, `destroy`) and a row in `enhancement_log` (odds,
  outcome, level, slots and bonuses before and after); tests inject a crash after each step and
  race two scrolls for the last slot. Scroll bonuses are flat modifiers under the gear's own
  source (`equipModifiers`, read as stats load); `upgradeSlots` gives the bag the slots of gear
  never scrolled. Client: the Scrolls window (a scroll smith NPC with the `enhancement` role opens it, one in Tidewick and in each capital; pick or drag a scroll, gear and
  helpers; the server's numbers for that pick, what failing costs, the result in words) and
  tooltip lines for scroll level, bonuses and slots. Editor: the Enhancement Database tab
  (family builder, slots, support items, odds preview by level) and the slots line in the item
  editor. Tests: modules/enhancement/test, tests/e2e/enhancement.test.ts,
  tests/e2e/enhancement-editor.test.ts. Open: randomizer scrolls and bonus lines (B6.5b); the
  island gear has no slots (opening.md C3), so O37 writes the opening's scrolls and slots.
  Review fixes (D61): the `menuButton` setting (off by default) brings back the menu button and
  the N key; the server takes attempts only while a smith's window is open (or `menuButton` is
  on); Port Saffron has its scroll smith (Noor Halewind, id 440, the twin of Ivo Marsh); the
  window asks for new odds after every answer; an unexpected error is answered; a reset is
  logged at 100%. Two
  sessions sharing one test database collide (`core_migrations does not exist`): give each its
  own `TEST_DATABASE_URL`. **Next:** B6.5b, B6.10.

- **7 November.** B7.4 friends built (engine block, branch `claude/b7.4-friends`; Review
  D63). A new social module `friends` (requires characters; chat and core-world optional): a
  friend list of 20 (setting; an expansion item adds places through `expand`, capped by
  `maxExtraFriends`), requests by name that the other side accepts, refuses or that expire
  (`requestDays`, 14), a request both ways making friends at once, a group and a note each
  side keeps for its own view, and the block list. The block is one guard registered in
  characters' guards: it refuses `whisper`, `party.invite`, `trade`, `mail`, `guild.invite`
  and `chat` (the setting `blockKinds` says which) from the blocked player to the blocker,
  never the other way; chat, parties and mail already asked the guard, and trade and guilds
  will. A block also ends the friendship and every request between the two. Online state,
  map (by name) and level are sent to friends only; a request or a block shows a name and
  nothing else. Review D63 adds core-world as an optional dependency, for the map's name.
  The tables use `character_id` and `other_id` (the owner of the row and the other player),
  so the privacy test and docs/legal/play-data-safety.md list them. Client: a friends window
  (B, or the menu on a phone) with friends by group, requests, notes, the block list and
  whisper and party-invite buttons. Editor: the settings show in the Settings section through
  the registry; no content, so no Database tab. Tests: modules/friends/test (real chat,
  parties and mail, and a probe for trade and guild invites), tests/e2e/friends.test.ts.
  Open: reports and moderation (B7.4b) build on the block. **Next:** B7.6 trade and B7.7
  guilds can ask the guard.
  Review fixes (8 November): the expansion is now an effect, `friends.expand`, that item use
  rows can list (joins the use's transaction; refuses at the cap so the item is kept);
  `blockKinds` is a list of fixed choices; friend chat is built as the group kind `friends`
  (chat's `/friends` channel); a flood guard (`maxSentRequests`, `reaskSeconds`); the queue no
  longer waits for name reads; a saved setting reaches open windows; a removed friend is told;
  deleted characters are hidden; a late window never replaces a newer one. Parties' away-time
  writes are now ordered per member. Tests: factions (friends across sides), the probe for
  trade and guild invites, the studio's Settings section in the browser.

- **7 November.** B6.3b item services built (engine block with its editor side; no manifest or
  dependency change, so no design Review number was needed). **Items** gain `expires_after_s`
  (seconds from getting it), `expires_at` (a date), `one_of_a_kind` and `bind_to` (`character` or
  `account`, used with bound on pickup or on equip), and a new content type `items.token`
  (currencies with a `cap`, 0 for none, an icon and `source`, where it comes from). **Inventory**
  stamps `expiresAt` and `boundAccount` on every instance (migration 0003) and carries them with
  a stack through storage, mail and the ground. An expired item is removed at the start of any
  operation that would meet it (ledger `expired`, to `gone`), by a timer for characters in the
  world and by the sweep (`expiry.sweepSeconds`) for storage and away players; a refused
  operation undoes that removal, so a clean-up of its own follows. One-of-a-kind is checked in
  `putIn` with the storage row locked (`unique_held`). Binding: `transfer` and mail allow an
  account-bound item between the account's own characters only, `drop` refuses all bound items,
  shared storage takes account-bound ones. Tokens: `tokens.add/spend/balance/all`, capped
  adds with the lost amount reported, a token ledger, the effect `inventory.token`, the commands
  `inventory.give-token` and `inventory.take-token`, and the messages `inventory.tokens` and
  `inventory.expired`. **Mail** leaves expired attachments out of the window and a claim and clears
  them with the job `mail.items`; **loot** removes expired ground items each tick. **Client:**
  the tooltip says "Expires in 2 h 5 min" (a date from a week out), "Bound to your account" and
  "One of a kind"; the bag lists each token with its cap and says when a cap stopped a gain or an
  item ran out. **Editor:** the item creator and editor have Expires (never, after a time, at a
  date), Bound (not bound, character, account; when picked up or worn) and One of a kind, and
  the list tags such items; a Tokens Database tab (icon from lucide-react `Coins`) lists each
  token with its icon, cap and where it comes from (its words, and the items whose use gives
  it), with a creator and "Every field". Tests: modules/inventory/test/services.test.ts,
  modules/mail/test/services.test.ts, modules/loot/test/expiry.test.ts, items content tests,
  client tests, tests/e2e/item-services.test.ts and two new cases in
  tests/e2e/items-editor.test.ts. Decisions: one of a kind is per character (its bag, body and
  storage, the account's when storage is shared); tokens are per character; an expiring item
  counts from when it reaches a bag; a stack with another moment of expiry does not merge.
  Not done: nothing uses tokens yet (honor ranks, guild points and the cash shop come with
  B7.x and B8.x and will spend them); the opening game defines no tokens or expiring items.
  Review fixes: a withdraw from shared storage checks one of a kind (leaving the withdrawn
  instance out of the count); a dungeon chest passes items refused as unique_held or expired to
  mail and still pays; mail's claim-all passes over such mails; held items follow an "expires at"
  date set or moved later (restamped by the sweep, once per change of the dates); tooltips say
  what will bind an unbound item ('Binds to your account when worn'); unbinding in the editor
  gives trading back; `tokens.add` needs an amount of 1 or more and has `upTo`, `tokens.spend`
  has `clamp`, and the player is told of a cap's loss only after the commit; a mail
  attachment expiry index (mail migration 0002); the dungeons tests open the connect rate
  limit. Guild points are NOT tokens (they belong to a guild): B7.7 keeps its own pool.

- **7 November.** B6.10 crafting built (engine builder; Review D62: crafting also requires
  characters and core-world). A new module: professions with levels that grow with use,
  recipes (ingredients, gold, profession level, conditions, a timer, a success chance and a
  loss share), gathering nodes placed on maps with a respawn time, and disassembly tables.
  A craft, a gather and a disassembly are each one transaction with a request id; a craft
  that takes time takes nothing until its end, so leaving, walking away or Stop changes
  nothing; a full bag keeps the ingredients, the gear and the node. The `crafting` NPC role
  and the `crafting.open` command open the window; nodes use the context key. Client: the
  crafting window (recipes with what is missing, a craft button with its bar, Take apart,
  profession levels) and the gather button, on PC and phone. Editor: a Crafting tab in the
  Database window (recipes with the product and ingredients picked by name with icons,
  professions, gathering nodes with a placements list, disassembly tables). Tests:
  modules/crafting/test (51), tests/e2e/crafting.test.ts, tests/e2e/crafting-editor.test.ts.
  Open: learning recipes from books, quests or NPCs, catalysts, quality, the node's picture
  on the map (needs credited art), a map editor tool for nodes (the list with map and
  position does it for now), and the opening's crafting content (O38, O39). **Next:** O38 and
  O39 write the opening's crafting content.
  **Review fixes (8 November):** the dead and stunned cannot work and damage breaks a gather
  (setting `interruptOnDamage`); a full bag is refused before a gather's wait; `item.obtained`
  is told for crafts, gathers and take-aparts; upgrade recipes take the cheapest copy of the
  old gear; a profession can carry its own points curve (`xp_table`); the window carries the
  take-apart fee, results and a double check for upgraded or high-grade gear; profession
  levels show in the character window; nodes draw as rings on the ground; the Crafting tab
  leases both maps when a placement moves, can place on a chosen map and keeps a lease the
  designer already held; publish warns about craft-and-break-down loops. Not done, on the plan
  as B6.10b: a recipe grade floor and recipes taught by items.

- **6 November.** G7 faction line, ferry and Candlemere built (light mode; no manifest change).
  Quests FQ-01 to FQ-07 (211 to 217), Elsabet and Idris on the piers with E3 and E4 as common
  events (7411, 7412), the gangway (map event 7401) running E6 (7413), two ferry maps (38, 39) with
  the E7 crossing as an autorun event, the `left_island` switch (2), the welcome letters, the watch
  event in the loft, and `faction.choose` as the choice. Candlemere (map 40, rooms 41 to 50, people
  300 to 325, eight guards) and the outside of Port Saffron (map 60) come from one layout
  (`src/capitals/`, fed by a `Kingdom` record); G8 adds Port Saffron's rooms and people on top.
  Each capital is named in the factions rows and its maps are marked as that side's land. Tests:
  modules/opening/test/faction-line.test.ts, tests/e2e/opening-faction-line.test.ts (a bot on a
  real client picks each side, rides and lands). Open: the smaller-side satchel (needs a hook from
  factions), fighting guards, the island mist on the world map (B8.8). **Next:** G6 and G8.

- **7 November.** G20 polish and the show built (light mode; no new module, no manifest or
  dependency change). `tests/e2e/opening-run.test.ts`: a bot plays levels 1 to 10 at EXP rate 1
  (wake-up, MS-01 to MS-14, the postcard mail, the Orchard Heart, the Tollbearer trial and
  Kichi); it found no stuck step. Pace (opening.md C11, C8): quests paid 72 percent of the EXP
  of 1 to 10, so MS-13 now pays 30 percent (not 100) and 500 gold (not 1,000), and Hollowbough
  pays 1,030 EXP (not 3,090); a run is about 140 kills and 4,200 gold. Existing worlds keep their
  rows. Test characters: console command `opening.test-character` (`character` name or id,
  `job` one of the five bases or `none`, `level` 10, 20 or 30) and `OpeningApi.testCharacter`,
  for a new character only; gear is the island gear (nothing above 10 exists yet). New:
  `docs/demo-script.md` (what to show, the exact clicks), README section "What is playable
  now". The bot also takes the faction choice (Aurenhold) and the ferry to Candlemere (G7).
  **Next:** G8, then the world map's groups and bands 10 to 40.

- **6 November.** G6 the Orchard Heart and the level-10 trials built (light mode;
  modules/opening, parts `orchard-heart` and `trials`; Review D58: opening also uses dungeons).
  The Orchard Heart is a dungeon (instance 24 x 24, solo or party): Hollowbough has a boss row
  with three phases (sweep and root snare; ash slimes at 60 and 40 percent with the ash cloud;
  withered in the last quarter), and an ending event turns the fog green and the trees to fruit
  trees in each copy; a sleeping Hollowbough stands in the Hollow after MS-13, which now asks
  for his kill. Five trials, one per base job (Pier Gate - Tollbearer, Rat Cellar - Whetborn,
  Star Lamp Loft - Sparkbound, Fish Rack Dunes - Tracer, Shrine Yard - Longhand): the teacher's
  talk at level 10 offers the CL quest (stat minimums by the condition `opening.job-ready`), the
  door leads into a solo dungeon whose hidden `parallel` event runs the trial with instance
  counters, the win runs `classes.set-job` and counts the quest, a loss keeps the quest for a
  free retry. The trial kit is two lent skills per job: skills gained `lend`/`unlend` (memory
  only, first keys of the bar) and the commands `skills.lend` and `skills.unlend`; opening lends
  and takes back the kit on `map.changed`. Tests: modules/skills/test/lend.test.ts,
  modules/opening/test/trials.test.ts, tests/e2e/opening-trials.test.ts (bots play all five
  trials, a lost trial and its retry, and the three phases of Hollowbough). Stand-ins in the
  opening README (no Tam with HP; marks for foes standing at the gate and the flame; the
  trial is won when the last foe falls). **Next:** G20 and G7.

- **6 November.** G5 island story built (light mode; Review D53: opening gains events, quests and
  mail as optional dependencies). The quests MS-01 to MS-14 (`quests.quest` 101 to 114) with the
  design's givers, prerequisites and rewards; a kill or collect objective with no NPC gets a
  hunting-spot `point` for the arrow. Scripts: E1 (map event, autorun, starts MS-01 and Kichi's
  walk), E2 (five teacher common events with a choice), E5 (Kichi speaks, starts and completes
  MS-14, gives Kichi's Bell), Kichi's placements K1 to K5, K7 and K9 by `kichi_step` and
  `kichi_spoke`, K6 by MS-01, the postcard mail (MS-08, then the post office) and Gus at the cave
  (quest role, MS-11). Stand-ins: MS-08 by a talk, MS-10 by Honeycomb and a talk, MS-13 by 14
  Ashcap Walkers (Hollowbough and the Orchard Heart come with the boss block); the Shell Earring and
  Heartwood Ring are not items yet. The waking happens at Tidewick's spawn (new characters start
  there). Engine change: events registers its interpreter commands at `register` (not `start`), so
  a seed's publish check knows them; the deploy boot publishes the seed before the modules start. Tests: `modules/opening/test/story.test.ts` (content, walkable reach) and
  `story-play.test.ts` (a bot on a real server plays MS-01 to MS-03). **Next:** the envoys and
  the teachers' class pick (E3 to E6, CL quests), the Kichi K8 and boss pieces when those blocks
  land, gathering and crafting for MS-10. Pitfall: `.test-database-url` may be shared with another
  checkout; a second run on the same database resets it, so give the run its own
  `TEST_DATABASE_URL`.
- **6 November.** B8.1 factions (slim) built (light mode; Reviews D55 to D57). New module
  `factions` (gameplay): `factions.faction` (name, colour, emblem, capital map) and
  `factions.mark` (a map or portal marked with a side, 0 for shared land) as content, and a
  character's side in `factions_members` (set once; all kept in memory). The event command
  `faction.choose` sets it (level 10, a setting); a side at least 10% smaller than the biggest
  (members who played in 14 days) gives 2000 gold and optional effects (owner, W7). Maps and
  portals marked by side refuse the other side and the undecided; shared land takes both.
  core-world gained `addEntryRule` and `addReturnRule` (and `returnPoint(space, entity)`,
  `characterOf`); the return scroll and respawn go to the side's capital from marked maps
  (W6). Chat lines, party invites, mail, trade and guild invites stay within a side, with
  chat and party invites crossing in shared land only: a guard of characters plus the
  checks parties and mail already had (their checks now run before the guards, so the
  refusal says why). Conditions `factions.side` and `factions.chosen` serve quests, shops,
  NPCs and portals. The `faction` group exists. The side shows on the name tag: client-web
  draws it over every body in view (`factions.tag`). The opening seeds Aurenhold and
  Solmara (capitals and marks come with the kingdoms' maps). Not here: PvP (B8.2), ranks and
  points, switching sides (faction-switching), the confirm screen (event dialogue in FQ-06),
  the Fair Wind Satchel by mail. Whispers stay shared. Tests: `modules/factions/test/`,
  core-world's rule hooks, `modules/opening/test/factions.test.ts`,
  `packages/client-web/test/factions.test.ts`. The Review numbers D55 to D57 follow B7.2's
  D53.

- **6 November.** G4 island fields built (light mode; Review D52: opening gains mobs and loot as
  optional dependencies). Maps 20 to 24 (beach, meadow, marsh, cave, orchard) laid out in code
  from LPC tiles and objects, with six portal links (Tidewick's south, north and east gates;
  meadow to marsh and to the cave; marsh to orchard), the 16 island monsters with the A2
  formulas, spawners, 17 parts and quest items (ids 3001 on), per-monster drop tables with gold,
  and the island and potion shared tables. All passive. Tests: `modules/opening/test/fields.test.ts`
  (walkable maps, links, numbers), `fields-play.test.ts` (a bot on a real server walks to each
  field, kills for EXP, a drop and gold, and plays from level 1 to 10 at a raised `expRate`) and
  `tests/e2e/opening-fields.test.ts` (a browser bot on foot, about 7 minutes). A level 1
  character takes real damage from level 3 monsters with the club: the bot in the browser test
  levels up between fields and drinks a tonic when low. Left: gathering spots, the Orchard Heart
  door, the beach at dawn for the login view, the Old Gnawtooth call effect (boss block).

- **6 November.** B7.2 dungeons and B8.4 bosses built (light mode; Review D53: dungeons requires
  core-world and characters, optional mobs, items and inventory). **core-world** gains two hooks,
  `addPortalRoute` (asked by `usePortalRouted`, which the use-portal message calls; a route may be
  slow and may refuse with its own string key) and `addEntryRoute` (sessions asks it as a character
  enters, with the saved map and point). **dungeons** (new): `dungeons.dungeon` rows (template
  instance map, level and party rules, entry limit per day or week counting entries or only
  clears, time limit, grace, boss, exit, chest); a copy per party (`characters.groups`, kind
  `party`) or per player, made on entry through the door portal, entries one after another; party
  members join their copy; a member away longer than `grace_s` loses the place; an empty copy
  closes after `grace_s`; a cleared copy stays `linger_s`; the dead wake at the entry hall; one
  chest per player written with the reward in one transaction (`dungeons_rewards`), items mailed
  when the bag is full or the player is away; event commands `dungeons.counter-set`,
  `counter-add`, `count-mobs`, `clear`, `fail`, `set-fog` and the condition `dungeons.counter`
  (opening gap 3); HUD messages `dungeons.status`, `dungeons.chest`, `dungeons.fog`. **mobs**
  (bosses): `mobs.boss` rows (phases by HP percent with shouts, effects, adds and waves, an enrage
  timer, helper effects), the pool's `phase` picks attacks (warnings are the skills' own zones),
  a boss that gives up starts over; `mobs.field-boss` rows (public times in UTC or a wait after
  death, spots in turn, server-wide shouts, `mobs_field_boss_state`, the schedule trigger
  `mobs.field-boss`); the condition `mobs.hp` (an NPC's HP, gap 3); messages `mobs.boss-bar`,
  `mobs.shout`, `mobs.announce`; settings `bossBarMs` and `bossBarRange`. client-web: boss bar and
  shouts (`ui/BossBar.tsx`), dungeon name, clock and chest (`ui/DungeonHud.tsx`), the fog change
  applied over the map's atmosphere. Left for later: the fade of a fog change (sent, not used),
  instance scope for events' own switches and variables (counters stand in), tiers and raids
  (B8.4b), the dungeon and boss content of A9 and A10. Tests: `modules/dungeons/test`,
  `modules/mobs/test/boss.test.ts`, `boss-bar.test.ts`, `modules/core-world/test/world.test.ts`,
  `tests/e2e/dungeons.test.ts`.

- **6 November.** G3 Tidewick built (light mode; Review D51: opening gains npcs and shops as
  optional dependencies). The town (map 10, 56 x 48) and its eight rooms (maps 11 to 18) with
  doors both ways, built with the B2.18 walls and roofs and the LPC object atlas; the 17 people
  and Kichi (ids 100 to 117, talks in pages, roles shop, mail and storage); the island gear,
  potions, food, 13 tonics, other consumables and first ammo; the General Store, smithy and herb
  garden shops; the starting kit (club, sailcloth, 10 Petal and 5 Dewdrop Tonics, 50 gold) with
  tonics on keys 2 and 3; level gifts at 5, 10, 20 and 30; the login view is Tidewick. New small
  APIs: `seedSettings` on core-world's world service and on inventory's service (a seed stores
  another module's settings). `tidewick-spot` is gone (its kit moved to `island-items`). Left for
  later blocks: portals to the beach, meadow and orchard, the Landing gift, the level 15 and 25
  scrolls, the Mortar, the story-driven Kichi spots. Tests: `modules/opening/test/tidewick.test.ts`,
  `tests/e2e/opening-tidewick.test.ts`.

- **6 November.** J1 the five base jobs at 10 built (light mode; no manifest or dependency
  change). Whetborn, Tollbearer, Longhand, Tracer and Sparkbound are jobs 1 to 5 of
  `modules/opening` (tier 1 from the Beginner, level 10, 3 SP a level and on the advance, so
  60 points over 10 to 29, five stats minimums from `BASE_MINIMUMS`), with every skill of
  jobs.md 2.1, 3.1, 4.1, 5.1 and 6.1 (ids 10 to 60, helpers 95 to 97), level tables, statuses
  and growth: `src/jobs/*.ts` (one file a job, `kit.ts` for the level helper),
  `parts/jobs-base.ts`. No class bar: each core mechanic is a stack on the buff row. Stand-ins
  for what the engine lacks (no status cost, so no skill spends a stack; no monster slow, so
  roots; no turret, so a zone) are listed in the module README. A job change by the set-job
  command or `classes.advance` is enough to learn the skills. Tests:
  `modules/opening/test/jobs-base.test.ts` (it turns off items, inventory and the modules that
  need them to hold its own weapon), `tests/e2e/opening-jobs-base.test.ts`. **Next:** branches
  at 30 (take skill ids from 100), the class pick NPC and the starter weapons for each base.

- **6 November.** G1 game foundations built (light mode; a new content module, `opening`,
  Review D50; the real game, levels 1 to 40, written by a seed when `GAME_WORLD=opening`).
  The deploy image, `docker-compose.pc.yml`, `docs/deploy.md` and `docs/host-on-pc.md` now
  build the opening (`GAME_WORLD=opening`, `DEMO_WORLD=0`); the demo world stays for its
  tests and as the editor's sample (`GAME_WORLD=demo`, or `DEMO_WORLD=1` with no
  `GAME_WORLD`; `opening` turns it off). Parts: every later block adds a file under
  `modules/opening/src/parts/` and one line in `parts/index.ts` (see the module README;
  `Writer.save` skips a content type whose module is off). G1 wrote: the five stats (rolled
  4 to 9 adding to 25, one AP a point, floor 4) with derived HP, MP, regen, defense, accuracy,
  avoid, crit and block; the Beginner (job 0, 5 AP a level, a driftwood club, Swing on key 1);
  `BASE_MINIMUMS` (the ten stat minimums, for G2's base jobs); the EXP table to 40 and the
  `expFormula`; 17 weapon types of the five bases with their LPC animations; the
  `magic_weapon` equip type (the weapon slot takes it) and the `engine_part` ammo type;
  grades; the monster kit (13 kinds x 4 bands x 4 damage tiers, `monsterSkillId`; warned
  skills are ground zones whose delay is the band's warning time); a starting kit at
  `TIDEWICK_SPAWN` on a placeholder grass map under Tidewick's id (G3 replaces it). Gear
  looks imported through `tools/lpc` (wand, rapier, katana, saber, flail, halberd, scythe,
  trident, cane, crossbow (muscular too), slingshot (male and female: it needs shoot art), gloves, seven helmets); the club and the crystal do not
  import (reverse slash only; no slot) and the 496-icon item set is not in the repository.
  New characters API: `seedSettings` (a seed stores the dice total and the EXP formula in the
  characters settings; it replaces what is stored, so only a seed on an empty database calls
  it). Tests: `modules/opening/test/opening.test.ts`, `tests/e2e/opening-foundations.test.ts`.
  **Next:** G2 (base jobs and class pick), G3 (Tidewick).

- **6 November.** G2 monster art for every band (O2, O3; light mode; no manifest or
  dependency change). `tools/monsters` (`pnpm monsters:build`) cuts the credited packs in
  `assets/` into the client's `monsters.json` format: frames padded to squares, a row a
  direction, one-sided art mirrored, plain backgrounds keyed out, recolours (the Ash Slime,
  the wolves, the tuxedo Kichi) and bigger drawings as sheets of their own (`goat-old` is the
  goat 1.5x; a mob needs no scale or tint field). 153 sheets, 141 new images, credited in
  `lpc-monsters/CREDITS.md`. `MONSTER_ART` (`packages/shared/src/art/monster-art.ts`) names the
  sprite text of every monster of A4 to A7, A9 and A10, including the three paper-doll monsters
  (smugglers, the Fencing Yard fencers, the Ash-Crowned King) from parts the library has;
  `modules/opening/README.md` lists them (the only file there until G1). A sheet with no death
  frames now fades out and sinks (`SheetLayer`, engine gap 6); the client loads each image
  once. Tests: `packages/client-web/test/monster-art.test.ts` (every entry's sheet and frames
  load), a `SheetLayer` unit test, `tests/e2e/monster-art.test.ts` (a hen fades and sinks, the
  Tide Slime plays its strip, the smuggler is drawn). Art is cut from the sheets by layout
  guesses: look at a sheet in the game and fix its entry in `tools/monsters/specs.ts` if a
  facing is wrong.

- **7 November.** B5.13 healer kit and the editor's Skills tab built (light mode; no manifest or
  dependency change). **Heal power:** `combat.heal` and `combat.shield` take a `formula` of the
  new `combat.power` context (`heal_power` is the caster stat `combat` settings `stats.healPower`
  names, `spirit` by default, or the skill's `power.heal_stat`; also `skill_level`, `level`,
  `target_max_hp`, `c.stat(key)`), added to the amount; `CombatService.power(...)`,
  `AttackSpec.data` (skills sends `skillLevel`, `healStat`, `tickStat`). **Tick power:** status
  rows have `tick_damage_formula` and `tick_heal_formula` (context `status-effects.tick`:
  `tick_power`, `skill_level`, `level`, `c.stat`), worked out when the status is applied and kept
  (a later stat change leaves running ticks alone; a refresh or stack takes the new numbers).
  **Revive:** skills content `revive.hp_percent` (level column `revive_percent`); a revive wakes
  the nearest fallen friend in range, or the one named in the new `skills.cast-on`, in place,
  through characters' `deaths.revive` (the respawn wait ends); refused on the living or already
  woken (`not_fallen`), enemies (`not_ally`), other maps, out of range and with nobody down;
  both players get `skills.revived` and strings, and the client prints them (`combat.revived`
  already stands the body up). Schema versions: skills 7 (migration 0008), status-effects 5
  (0005). **Editor:** a Skills tab in the Database window (`packages/editor/src/skills`): list
  with kind filter and search, a plain form (heals and shields with the formula field, Heal
  power and Tick power stats, the status ticks of statuses a skill applies, the revive share) and
  "What it does", worked out by the server's `/formulas/check` at a chosen level and Spirit.
  Tests: modules/skills/test/healer.test.ts, tests/e2e/skills-editor.test.ts. Pitfall:
  `defaultsOf` does not fill nested groups; the Skills creator completes them (`complete`).
- **6 November.** B5.11 class kit I and B5.12 class bars built (light mode; no manifest or
  dependency change). The mechanics many jobs share, as content fields with tests
  (`modules/skills/test/classkit.test.ts`). **Class bars:** `characters.resource-def` is
  schema version 2 (`jobs`, `icon`, `start`, `level_refill`, `display`, `rules`, `decay`,
  `swing`; migration 0007): only the jobs it names (and jobs that grew from them, via classes'
  `lineageIds`) see, fill or spend a bar; it can start empty and skip the level refill;
  condition `characters.resource`; the HUD message carries `icon` and `pips` and the one bar
  style draws a colour, an icon and pips. skills' new `ClassBars` (bars.ts) runs the fill rules
  (hit, tip hit, crit, kill, hurt, dodge, skill used, distance walked, standing still, timer),
  decay (out of combat, still, no gain), the timer swing and death; effects `skills.bar-add`
  and `skills.bar-flip`; skills spend a bar (`cost.resource`, `cost.all`) and read it
  (`damage.bar`). **Class kit:** the tip ring (`damage.tip`, done in combat's `strike`, tip
  hits told in `entity.damaged.tip`); charge stages (`charge.stages`, a stage may cast another
  skill; `skills.charge-stage` to the owner, stage on the slot on PC and touch); chains of
  forms (`follow`, the next form shown on the bar like a transformation); the weapon-animation
  fallback (`casting.weapon_animations`, combat weapon type `animations`, resolved by
  `animationFor` into `skills.cast-start` and `cast-release`); fire on spears needed nothing
  (the element is the skill's, tested with a spear). Messages changed: cast-start gains
  `animation`, cast-release gains `stage` and `animation`, characters.resources gains `icon`
  and `pips`. Schema versions: skills 6 (migration 0007, `follow`), combat weapon types 3
  (0004, `animations`). Pitfalls: bars run on skills' tick time (tests step `api.casting.step`);
  a swing bar goes empty to full in half its period. **Not built (B5.11b and later):** pulls,
  taunts, zones, links, reflects, dodges, stealth and the rest of jobs.md 7.1 groups 4 to 16;
  PLAN's older B5.11 row (aura fix, trigger forms, HP in formulas, PvP-only diminishing
  returns) is still open; no class bar has art or content yet (J1 onward).
- **6 November.** B7.1 quests, B7.1b NPC conditions, a slim B8.19 pointer and the event commands
  built (light mode; a new module, Review D49: quests also requires core-world and gains optional
  mobs and npcs; classes gains `classes.set-job`). A quest is one content row (`quests.quest`):
  giver and turn-in NPCs, prerequisites (level, earlier quests, job, an item, a switch, any
  condition), steps of objectives (talk, kill, collect, region, use, an event key), start items,
  quest items, rewards (EXP, gold, items, a choice of one, effects) and a repeat rule (once,
  repeatable, daily or weekly on the reset clock). `character_quests` holds each character's state;
  it is kept in memory and every change goes through one queue per character. A hand-in is one
  transaction with a guarded UPDATE (a second request finds nothing to give; tested with eight at
  once), the collected items, gold and reward items in it, a full bag mailed through inventory's
  overflow registry and refused whole when mail is off; EXP and effects (the job change) follow
  the commit. Progress comes from standard events (`entity.killed` by contributors, party quests
  share to nearby party members, `item.obtained`, `item.used`, `region.entered`, `npc.interacted`
  without a role). Quest state is the condition `quests.state`, used by event pages and NPC
  placements (B7.1b); events gains the conditions `events.switch` and `events.variable` and the
  standard event `events.value-changed`, and npcs shows or hides a placement as a level, job or
  switch changes. Commands: `quests.start/advance/complete/fail/abandon/reset`, `classes.set-job`
  (an effect too). npcs gets the `quests` role, markers (ready, available, in progress) and the
  offer window; the arrow points at the first tracked quest's next target, or at the next giver
  below level 15. client-web: `QuestWindow` (the L key; the offer; Accept and Hand in with a
  choice), `QuestTracker` (a tracker with a button that opens the log, also on phones),
  `QuestToast` and `QuestPointer` (a plain arrow in a ring round the player). Tests:
  modules/quests/test (quests 27, validate 4, bags 1) and tests/e2e/quests.test.ts (an NPC gives a
  quest, kills count on the tracker, the hand-in pays, a second quest makes a knight; a phone).
  **Next:** B7.1b's fighting NPCs (town guards) and escorts are still to build (they need B5.6 mob
  AI on NPCs); the quest editor panels are B4.9; B8.19's per-quest tutorial pointers (a ring on a
  slime, a quick slot) are content for the opening blocks; chat, trade, friend and enhancement
  objectives wait for their modules' events (`event` objectives stand in).

- **6 November.** B6.4 mail built (light mode; a new module, Review D48: mail also requires items
  and asks npcs only when it is on; chat asks mail when it is on). One mailbox for players and
  systems. Player mail takes the gold, the postage and the items out of the sender's bag in one
  transaction (inventory's `removeInstance` with the caller's `tx`, characters' gold helper, a
  request id in `mail_requests`) and keeps each item as a stack in `mail_attachments`, so a claim
  returns the same instance with its rolled stats and the item ledger shows `character -> mail ->
character`. System mail (`MailApi.sendSystem`, the `mail.send` command, `mail.template` content)
  holds only a definition and rolls the item when it is taken; with the caller's `tx` it joins
  their transaction, and the player hears of it through `notify` (a five-second job, or at once).
  Claims lock the mail row and set `claimed_at` with the bag and the gold, so two at once give it
  once (tested with eight at once); a full bag refuses and keeps the mail whole. Expiry runs on
  `reset.daily`: `expires_at` is the reset after the days, unclaimed player mail returns to its
  sender once, the rest is deleted with its items written to the ledger as gone. Capacity: player
  mail to a full box is refused, system mail waits out of sight and moves in as room is made.
  Hooks: `addSendCheck` (B8.1's faction rule goes here; characters' `mail` guard is asked too),
  `addTextCheck` (chat's word filter), the standard event `mail.received` (B8.21), inventory's new
  overflow registry (a level gift with no room is mailed in the same transaction) and
  `ledger.record`. Play first: an account that has not confirmed its email cannot send
  (`verifiedOnly`). client-web: `MailWindow` (Inbox with unread marks, letter, Take, Take all,
  Delete, Write with bag slots and gold), the new-mail notice and a Mail button in the bag window (the phone's top menu has no room); the M
  key and the NPC role `mail` or `mail.open` open it. Tests: modules/mail/test (28: send, refusals,
  parallel claims, full bag, expiry and return, capacity, created items, level gift, purge, the
  window), tests/e2e/mail.test.ts (PC and phone: one player mails a sword and gold, the other
  takes them with a double tap), and the privacy test lists the new tables. Pitfall: names need at
  least 3 letters in tests. **Next:** quests (B7.1) send rewards through `sendSystem`.

- **6 November.** B6.9b event and dialogue editor built (light mode; no new module, no new
  Review number). Editor web app (`packages/editor/src/events`): the **Events** tab (common
  events with a command list each, switches, variables: names, scope, where used) and the map
  editor's **Event** and **NPC** tools and overlays (click places, drag moves, Shift-click or
  Delete removes, double click opens; the NPC form links a talk event, with "New talk event"
  making one at the NPC's spot). The event editor has pages as tabs (new, copy, delete,
  earlier and later swap numbers), conditions, look (object picture or sprite), behaviour, and
  an RPG Maker style command list (`commandList.ts`: insert with closers, indent, branches kept
  whole by move, copy, cut and delete, choices kept in step with their `when` branches, undo
  and redo; unit tested). Command and condition pickers and forms come from the new route
  `GET /api/events/registry` (events; `describeRegistry`), so quests' commands appear without
  editor changes. `describeSchema` moved to the SDK, `ConditionRegistry.params` was added, and
  a content type can say more text keys with `textKeys(row)`: events pages and common events
  list the dialogue keys in their commands, so the Text panel and the publish check see them.
  Dialogue text can be a string key (`events.text.page<id>.<n>`, made by "Use a string key",
  text saved in the default locale). **Check** shows publish problems on the command they
  concern; **Test run** starts a test play at the event's tile. Tests:
  packages/editor/test/command-list.test.ts, modules/events/test/registry.test.ts,
  tests/e2e/event-editor.test.ts (the done-when: an NPC placed on the canvas, a two-page talk
  with a choice that sets a switch and opens a shop, published, played in a test play).
  Pitfalls: a test play reads shops and items as published (publish them first); the
  event editor saves each page row at its own revision, so two tabs on one event conflict as
  forms do. **Next:** mail (B6.4), quests (B7.1). Not built: move routes, a quest panel,
  choosing a sprite from a picture list.

- **6 November.** B6.7 shops built (light mode; a new module, Review D47: shops also requires
  characters and asks npcs only when it is on). Content: `shops.shop` (name, conditions for a
  shop meant for one side or class, `buys`, `sell_percent`, `buyback_size`, `hide_locked`) and
  `shops.entry` (item, `bundle`, price, gold or an item as tokens, unlimited stock, stock for each
  player until the daily reset or shared stock that refills on a timer or at the reset, any
  registered condition with `locked_text`). items gained `value` and `sellable` (new migration).
  An NPC with the `shop` role opens its shop on `npc.interacted`; the script command `shops.open`
  opens one for an event. Buy, sell and buy-back are one transaction each with a request id in
  `shops_requests`, in the order stock, tokens, item (inventory, with the caller's transaction and
  `changed` after it), gold, so a refusal rolls everything back and a resend applies once. A
  double click cannot buy twice: `ShopClient` sends one request at a time, and the server refuses
  a second buy of the same entry and amount within `repeatGuardMs` (`too_fast`). Sold items are
  kept whole in `shops_buyback` until logout or `buybackMinutes`. npcs gained `inReach`, which
  closes the window when the player walks away. client-web: `ShopWindow` (Buy, Sell and Buy back
  tabs, quantity, refusals, phone-sized with larger buttons). Tests: modules/shops/test (server,
  stock, client), tests/e2e/shops.test.ts (PC and phone, double click, sell, buy back), and the
  privacy test lists the new tables. **Next:** mail (B6.4); faction shops need B8.1's conditions
  and the cash shop (B6.3b) can add token currencies.

- **5 November.** B6.9 events II built (light mode; no new module, no new Review number):
  message, flow, state and script commands on B6.8's interpreter. The interpreter gained
  `resume` and `accepts` for prompting commands (an answer goes to the command that asked; one
  that does not fit is ignored), `Run.dialog` (the box closes when the run ends, however it
  ends) and the `callDepth` setting. Commands carry an `indent` (RPG Maker's way); publish
  checks the shape of every list (`flow.ts`). `events.dialog` and `events.dialog-close` show
  pages, a question with 2 to 6 choices (a cancel choice) and a number box in the dialogue box
  with the speaker's own sprite (client-web `game/event-dialogue.ts`, on B6.6's
  `dialogue.show`, `add` and `goTo`); text is a string key or plain text with `{player}`,
  `{gold}`, `{level}` and `{v12}` filled by the server. Values are set through `RunValues`,
  which keeps a test play's whole-server values in its copy. `events.script` runs QuickJS
  (`quickjs-emscripten`, a fresh world for each script) with a clock cap, a memory cap and
  MZ-style names (Review D25); commands and messages a script queues run after it on the
  interpreter. Tests: modules/events/test/commands.test.ts, packages/client-web/test/
  event-dialogue.test.ts, tests/e2e/events-dialogue.test.ts (PC and phone). **Next:** B6.9b
  (the event editor) and quests (B7.1) build on these commands; common events started by a
  switch are not built yet.

Newest first. One entry per block or session: what was done, what is next.

- **6 November.** B6.12 player windows built (light mode; no new module, no new Review
  amendment). Server: skills `GET /api/skills/:id/window` (a tab for each job of the lineage
  with its points, each skill's level, cost, prerequisites with met flags, why a level is
  refused, and what the next level changes); characters' stats lines carry `apGain`, the
  setting `windowResetGold` (empty by default: no reset in the window) and
  `POST /api/characters/:id/reset-ap` (gold and refund in one transaction); inventory item
  views carry `description`, base `stats` and `minimums` for tooltips. Client: the stats window
  (C, Stats button) with AP buttons, the job minimums from classes' advancement options and
  the reset; the skills window (K, Skills button) with learning, prerequisites, a tooltip for
  the next level, a drag to the skill bar and a tap-a-slot picker for phones; item tooltips
  with the change against the worn piece of the same equip type (`game/item-tooltip.ts`).
  The storage window already existed (B6.2) and is unchanged. Keys C and K were free. Tests:
  skills and characters tests for the new routes, `item-tooltip.test.ts`,
  `tests/e2e/player-windows.test.ts` (PC and phone). **Next:** J1 (the base jobs) fills the
  skill window with real skills; crafting and enhancement windows come with their blocks.

- **6 November.** Checkpoint 2 (B6.6, B6.8, B7.3, B6.9, B7.5) review fixes. EXP coupons: loot
  passes characters' `progress.award` a `rate` (each receiver's own multiplier), applied to
  every share after the party split, so a coupon doubles what its holder receives and nobody
  else's. Parties: only the invited player can end an invite; a test play's character finds
  nobody to invite (chat's group channels also keep to the speaker's realm); a member who
  leaves the world while its join is written is away from then; the offline handover goes to
  the most recently active member in the world (map change, EXP, a party action), and a
  member taken out while away hears so on its next login (`parties_notes`, migration 0002); a
  purge mends a party only the tables hold (the lead passes on, one of one ends); a hot reload
  keeps the names read. Events: a resumed connection keeps its values in memory, a load never
  replaces memory and puts writes made meanwhile over what it read; writes to one value that
  wait for their save are saved once (a script loop writes one row); a run's scripts may take
  `scriptMs` in all per tick. NPCs: a role window (storage) closes when the player walks away
  from the keeper, changes maps, dies or the NPC goes (the role's `closed`). The flaky HUD test
  in combat's death.test.ts: the `critical: true` was the basic swing at the default 5 percent
  crit, never a heal (a heal message has no `critical`); critRate is 0 there now, and its MP
  and HP checks read the server's numbers, as the 10 s regeneration jobs run on their own
  timers. Chat's pace test stops the clock; the history test checks whispers with a newcomer
  who blocks nobody. The privacy test sees `leader_character_id` and `other_id`. The full
  suite found two more: on a narrow computer window (640 wide) B7.3's chat box covered the
  world bar's portal button (buildings e2e), so the box now goes above the world bar when the
  two would meet (measured, chat e2e checks it); accounts' age check test failed when a random
  password hash held "FR" (it now checks every value but the hashes, as a whole); the deploy
  e2e's restart test compared the saved whole pixel with the rounded snapshot, which is sent
  in 1/8 px and can round one off (711.45 is sent as 711.5): it now allows 0.5 + 1/16.
  Timing misses under load (frame-rate, combat-screen, bot) passed when run again.

- **6 November.** B7.5 parties built (a new module, Review D46: parties also requires
  core-world; chat and loot stay optional): persistent parties (`parties_defs`, `parties_members`,
  `parties_log`; one party per character by the primary key; every change one transaction, run
  one after another so two accepts at once cannot pass the size cap of 6), invites by name that
  expire (30 s, memory only), accept, decline, leave, kick, pass the lead, disband, loot rule;
  a party of fewer than two ends; the group provider of kind `party` (chat's `/p` and party tab
  need nothing more); characters' EXP distributor (members on the map within 15 levels, 10
  percent bonus per extra member, kills only); loot's ownership rule (shared, free, leader,
  round robin) and gold split (picker 25 percent more); offline rules (leader away a day passes
  the lead to a member in the world; a member away 14 days leaves; the clock is saved, so a
  restart keeps it; the block asked for them, the design says off by default, so they are on and
  0 turns them off); a hook for factions (`addInviteCheck`, refusal `wrong_faction`, B8.1);
  chat slash commands when chat is on (`/invite`, `/pinvite`, `/paccept`, `/pdecline`, `/pleave`,
  `/pkick`, `/plead`). Party state (name, level, class id, map, HP percent, away) goes to
  members when it changes, at most every 500 ms. Client: the party window (P, the Party button
  on a phone), the invite prompt, names with HP bars over members' heads in the party colour.
  Tests: modules/parties/test/parties.test.ts (flows, refusals, size cap race, EXP, loot, gold,
  offline rules, restart), client.test.ts (the messages, chat, no chat or loot), and
  tests/e2e/parties.test.ts. **Next:** dungeons (B7.2) read `groups.of(character, 'party')`;
  factions (B8.1) register the invite check; join requests and party quests wait.

- **5 November.** B6.8 events I built (light mode; a new module, Review D45: events also
  requires movement, which owns a blocker registry; items stay inventory's kernel script
  commands and its `inventory.has` condition, so events depends on no module whose
  commands it runs). Content: `events.event` (map, square, name for the button, whose self
  switches), `events.page` (number, conditions: two switches, a variable, a self switch, an
  item carried, any registered condition; look `object:<set>/<object>`, a sprite or
  nothing; solid; priority; trigger action, touch, autorun, parallel or none; runs for each
  player or the map; commands), `events.common`, `events.switch` and `events.variable`
  (player or global scope). The active page is the highest whose conditions hold, for each
  player apart; values save per character (`events_state_player`, `events_state_self`) and
  for the server (`events_state_global`; a test play keeps its own in memory). The
  interpreter: a run per list with a call stack, a tick budget (`budget` 100 commands a
  tick; a run at its budget `runawayTicks` in a row is stopped), waits, prompts answered
  with `events.answer` (B6.9's messages), `goto`/`call`/`end` steps; checked before each
  slice (left, dead, gone); a failing command ends the run and tells the player. Commands:
  `events.wait`, `self-switch`, `look`, `transfer`, and inventory's `give`/`take` (now also
  script commands). Solid pages block per player through movement's `addBlocker` (and the
  client's prediction). npcs placements can name an event or a common event, run in place of
  the greeting. Client: events drawn from `events.info` (objects on an `ObjectLayer`, which
  can now remove what it placed; sprites like NPCs), E, click and tap use them, "Check Chest
  (E)" button. Art: an LPC chest, open chest (lpc-containers), door and open door
  (lpc-submissions-merged) added to the client's object atlas (`pnpm lpc:objects`). Tests:
  modules/events/test (pages, scopes and saving, the chest per player, a full bag, the door,
  every trigger, the NPC link, the budget, the runaway stop, leaving mid-run, prompts and
  timeouts, hot reload, publish checks; the client half), tests/e2e/events.test.ts (the
  done-when, PC and phone), the privacy test. **Next:** B6.9 adds messages through
  `game/dialogue.ts`, flow control (an `indent` per command, `goto`), the state commands
  and the script command (events' README, "What B6.9 adds"); B6.9b the event editor; B7.1
  registers quest state as a condition and calls `events.refresh`.
- **5 November.** B7.3 chat built (light mode; a new social module, requires characters
  only, as the design graph has it after D4: no Review number). Channels: `map` (everyone on
  the speaker's map space; the line carries the speaker's entity for the bubble), `world`
  (everyone; 1 per 10 s, 2 at once), whispers by character name to an online player only
  (`/w`, `/tell`, `/r`; the sender sees "To Ana"; logged in `chat_whisper_log` for reports,
  30 days), `system` notices (`notice(to, key, params)`), and a channel for every group kind
  in characters' groups (Review D4: parties' `party`, guilds' `guild`, factions' `faction`
  need no dependency; `groupChannels` setting gives each its command and colour; chat
  refreshes the channel list on `party.joined`/`left`, `guild.*`, `faction.changed` or
  `refresh(id)`). Registries: `channels.register` (a module's own channel: joined,
  canSpeak, audience) and `commands.register` (slash commands; a `permission` hides a GM
  command from players). Built in: /w /r /me /help, /map /world and each group's command,
  GM /mute and /unmute (`gm.chat`). Moderation: the mute (per account, `chat_mutes`, with
  an end time, audit `chat.mute`/`chat.unmute`; console `chat.mute`, `chat.unmute`,
  `chat.mutes`, `chat.announce`), length (`maxLength` 120 letters), a pace per channel and
  player, the repeat check, the `chat.flood` flag after `floodFlag` refusals a minute, the
  gateway's own limit on `chat.say` (its flood score, `core.flood`), and the word filter as
  content (`chat.word`: mask or block, whole word or part). History: the last 20 lines of
  each map space and of the world (10 minutes) for a player who enters or changes maps.
  Hooks for B7.4/B7.4b: line ids and sender ids, `lineById`, `recent`, and characters'
  guards (kind `chat` hides lines, `whisper` refuses whispers). Test plays chat apart from
  the live world. characters gained `service.findByName` (GM mutes by name). client-web:
  the chat box at the bottom left on PC (Enter, Escape, tabs, channel picker, colours, a
  name clicked starts `/w name`), bubbles over speakers (`game/chat.ts`), and on phones a
  Chat button in the world bar (not under the menu as in the owner's shot: the skill ring
  reaches there at the largest interface size) opening a phone-sized window. Tests:
  modules/chat/test (chat, chat-only, text, client), packages/client-web/test/chat.test.ts,
  tests/e2e/chat.test.ts; the security audit and privacy tests list the new message and
  tables. Pitfall: the gateway lets `chat.say` through 3 a second (6 at once), so a test
  that sends many lines waits between bursts (`rest()` in chat.test.ts); client messages
  are read in the tick, so server tests run ticks while they wait. **Next:** parties
  (B7.5) register `party` in characters' groups and emit `party.joined`/`left`; friends
  (B7.4) register a guard answering `chat` and `whisper`; B7.4b's report button sends a
  line's id (`lineById`, `recent`, `chat_whisper_log`); item and quest links, hiding
  channels and the artist's bubble skin (B6.12) are not built.

- **5 November.** B6.6 npcs built (light mode; a new module, Review D44, as B9.0 took D42
  and D43: requires core-world and movement, not paperdoll; inventory gains optional npcs;
  npcs drops optional quests). Content: `npcs.npc` (name, look written as a monster's
  `sprite`, greeting with pages, roles with parameters, marker, size, speed, talk range) and
  `npcs.placement` (map, spot, facing, wander radius, `show_if`; leased with its map like
  spawners; placed by map and coordinates in the generated form, not on the map editor's
  canvas). NPCs spawn on a map's first tick with a player there (from the space's version,
  drafts in a test play), wander inside their area with movement's collision (never step out
  of it), turn to whoever speaks to them and stand `faceMs` after; never combatants; a stale
  empty map loses them so it can switch. `npcs.talk` (rate limited): on the player's map,
  shown, in range, alive; answers `npcs.dialogue` (greeting, the role buttons of modules that
  are on) and emits `npc.interacted` (no `role`); `npcs.role` checks again and emits it with
  `role` and the role's params (the SDK event gained `role`), ending the talk (a refused role
  ends it too); walking away, a map change, death, a closed connection or the NPC going ends
  it (`npcs.closed`). Registries: roles (`roles.register`; a `button: false` role is a tag,
  `withRole` finds guards for B7.1b), markers (providers for quests, B7.1) and `refresh` for
  `show_if`. inventory registers `storage` and opens storage on its choice. client-web: NPCs
  drawn like monsters, yellow name tags and markers (`#npc-tags`), click/tap talks
  (`Targeting.onPick`), E talks when an NPC is nearer than the portal and turns pages, a
  "Talk to …" context button, and the dialogue box with the NPC's own sprite drawn larger
  (`game/dialogue.ts`'s API for B6.8 and B6.9: pages, choices, add, goTo); on a phone the
  box covers the bottom. The interact key's label is now "Talk or use a portal". Tests:
  modules/npcs/test (npcs, client), tests/integration/npcs.test.ts (a storage keeper made
  with the editor's routes opens storage), packages/client-web/test/npcs.test.ts,
  tests/e2e/npcs.test.ts (the done-when, PC and phone). Pitfall: talks are 4 a second, so a
  test that talks many times waits between. **Next:** shops (B6.7) register `shop`; quests
  (B7.1) register `quests` and a marker provider; events (B6.8, B6.9) drive `dialogue.show`
  from their own messages; B7.1b uses `show_if`, `refresh` and `withRole`. Not built: NPC
  placement on the map editor's canvas, patrol routes (the EXP charm came with checkpoint 1).
- **5 November.** Checkpoint 1 (B5.7, B5.7b, B5.9c, B6.3, B9.0) review fixes. Item use: the
  effects that write (skills' teach, mastery and SP reset, characters' AP reset and slot
  coupon, loot's coupon) run in the use's transaction through the SDK's new
  `EffectContext.transaction` (`EffectTransaction`: `tx` and `afterCommit`), so the item and
  its effect commit together and the pool cannot stall; a refusal now undoes what earlier
  effects wrote. A short wait reads in tenths ("0.2 s"), and the client sends no use while
  its group waits or one is on its way. Revive items: a use whose conditions ask for
  `combat.dead` is for the dead (items warns about a revive without it). The row's charm
  and gift boxes are built (they were left to B6.6, the NPC block): inventory's
  `deathCharms` (a charm in the bag is used up and the death costs no EXP; characters'
  death penalties may now wait) and `levelGifts` (given once per level, a full bag waits for
  the next entry; table `inventory_level_gifts`). inventory's `add` and the rest no longer
  reject after their commit when telling the bag fails (loot could leave a picked-up item on
  the ground for a second player). Loot: gold shares are made whole and change rows in
  character id order; any failed pickup answers `loot.error.failed`. Demo: the starting
  potions are on keys 6 and 7 (the touch potion buttons; `starterItems`), the skills hint
  names them, and demo-world has `starting(characterId)` for tests. host-on-pc: the game's
  links take `PUBLIC_URL` from `.env` (step 5). Tests: the use rollback and the pool, the
  wait across leaving and in the queue, revive, charm, gifts (use.test.ts); whole gold
  shares, a commit then a failed bag read, rate sources and their hot reload, a coupon in a
  rolled back transaction (loot); demo-world without fixed sleeps, its potions over a
  connection, its monster looks against the client's art; the bot kills its first slime with
  J alone, drinks with 6 and 7 and sees the War Axe the Bone King drops; touch waits for the
  slime before the attack button.

- **5 November.** B6.3 item use built (light mode; no dependency changes). inventory's
  `use(characterId, { tab, slot } | { item })`, the client messages `inventory.use` (a bag
  slot) and `inventory.use-item` (an item id: the first stack, for skill bar keys and touch
  quick slots; 20 a second), and `inventory.used` back. One transaction: in the world (a
  connection with an entity), the slot, a use row (ammo never), not dead, not stopped by a
  status (`items`), the item's requirements, the use's conditions, the cooldown group
  (`cooldown_group` or `item:<id>`, in memory, kept while away; potions have none, owner
  combat-potions), every effect's handler (`no_effect` keeps the item), then one used up
  and the effects run in order with `data.tx`; a refusal rolls back and keeps the item, with
  the other module's own string key when it has one (`skills.error.*`,
  `characters.error.*`); the cooldown starts inside the queue and is given back on a
  refusal. inventory's own effects join the use's transaction (`joining`): the new
  `inventory.give` (gift boxes), `inventory.expand`, `inventory.expand-storage`. New
  effects: `combat.heal` takes `over_ms` (one part a second, adding up to the whole),
  `characters.restore` (MP or another resource, flat, percent, over time),
  `movement.return-to-town` (core-world's `returnPoint`; owner, town-travel). skills sends
  the reader `skills.master-rolled`. Client: bag double-click uses a usable item, a usable
  item drags onto a skill bar slot, the slot and the touch quick slots show the item's name,
  count and group wait and use it (`Hud.setItemUse`), a refused use and a mastery roll say
  so in the world bar. Tests: modules/inventory/test/use.test.ts (potions by slot and by id,
  the client messages and repeated ids, the last potion used once by two at once, over time,
  shared groups, a refused use starts no wait, refusals, buff and return scrolls, skill and
  mastery books with chance and needed level, gift box, reset scrolls),
  tests/integration/item-use.test.ts (the done-when: the four items made through the
  editor's routes, published, used from the bag), tests/e2e/item-use.test.ts (PC: drag to
  the bar, the key, the bag) and tests/e2e/touch.test.ts (the touch potion slot drinks a real
  potion now). **Next:** gift boxes at milestone levels (`levelRewards`) and the EXP charm
  (B6.6); pets drink through `use` (B7.9b); a touch way to put items on quick slots (B6.12);
  B9.0's demo potions and return scroll are plain content rows now.
- **5 November.** B9.0 demo world built: two new modules (Review D42, D43). **demo-world**
  (gameplay, a content module) seeds the investor demo through the other modules' content
  types, only with its `seed` setting on (`DEMO_WORLD=1`; the Dockerfile sets it, so the
  deployed link starts with it; tests and `pnpm db:seed` without it keep the starter field
  and their own sample content). It writes Brightwater (map 2, the B2.18 town square with a
  portal at the foot of the street; new players start and the dead wake there), Green Meadow
  (map 3: a path, a cliff plateau, a river; slimes level 1, watchers level 3) and the Old
  Ruins (map 4: bats level 3, the Bone King, a level 6 boss with a telegraphed slam and a
  thrown bone), their objects from the client's LPC object atlas (put in the asset store as
  the object set `demo-objects`, credits included), atmospheres, portals, spawners and map
  rules; the Warrior (job 0: sword or axe, STR and DEX growth) with the basic attack (J) and
  four skills on keys 1 to 4 (Power Strike 3 MP no cooldown, Slash Blast area, War Cry buff,
  Charge dash); eight items with grades and rolled stats (armour shows on the character);
  loot tables with gold for each monster; the EXP table (level 3 in the meadow, 4 or 5 by
  the boss); the `default` starting kit (town, Short Sword worn, potions); loading tips and
  nine first-time hints. Its only code learns the starter skills at creation and puts them
  on the skill bar (`starterSkills`, set by the seed). **hints** (gameplay, requires
  core-world): `hints.hint` content (shown on entering, a map, a level-up, a pickup, gear
  worn), `hints_seen` (once per character, marked as it is sent to a connected client, so a
  trigger while offline waits), `hints.show`, GM `hints.reset`; client-web shows them one at a
  time under the target panel (`ui/HintBox.tsx`). Engine fixes: a starting kit item can be
  marked `equip` (characters, optional field) and inventory wears it at creation; the SDK
  exports `BUILDING_TILES`. Tests: modules/demo-world/test (seed off by default, the first
  start builds and publishes it once, a new Warrior, the hints once, walkable lines, the EXP
  numbers), modules/hints/test, the kit test in inventory, and **tests/e2e/demo.test.ts, the
  bot**: it signs up, makes a Warrior, reads the hints, takes the portal, kills slimes with J
  and the four skills until it levels up, picks up the drops with Z, wears a hood and leather
  armour from the bag, goes down to the ruins, kills the bats and beats the Bone King (about
  two minutes; drops are fixed with loot's `rollWith`). Not built: potions cannot be drunk
  until B6.3 (the Blue Potion has no use yet: the seed's one publish warning), no skill
  window (skills cost no points), monsters are drawn with their art only once this block
  meets B5.9b's monster drawing (their `sprite` is set: `sheet:slime`, `sheet:eyeball`, `sheet:bat`, a skeleton
  paper doll). **Next:** B6.3 gives the potions their use (an MP effect for the Blue
  Potion); check the demo with B5.9b's monster art; RESET_DATABASE on the deploy to get the
  demo on an existing database.
- **5 November.** B5.7 loot and B5.7b kill rewards built (a new module, Review D41: requires
  items, inventory, characters and core-world; asks summons, by module id, who owns a living
  summon). `loot.table` content: lines with a chance, an amount, a grade (empty: rolled by
  drop weight) and monster levels, gold, `includes`, and shared tables that every kill of a
  family (mobs' `pack`) or level band rolls. mobs calls `killed` as a monster dies (optional
  loot; publish checks its `loot_table`): EXP split by damage share (monsters' damage counts
  in the total), the level gap (5 levels free, then 10 percent a level, at least 10 percent),
  the character's own rate, then characters' `progress.award` (server rate, distributors);
  drops roll with the server and the top damage dealer's drop and gold rates, land around the
  body, and the top damage dealer owns them for `ownerSeconds` (5), then anyone. Ground
  items are runtime only (a hot reload hands them, and the registries, to the new version);
  pickup checks map, range, life (`combat.dead`) and owner, adds through inventory
  (`pickup`, from `ground`) or gold through characters, one winner when two press at once.
  The drop handler places a bag item once inventory's transaction commits (Postgres
  `pg_xact_status`), so a rollback leaves nothing. Registries for parties (`ownership`,
  `goldShares`) and other rates (`rates.sources`); `pickup(…, { at })` for pets. Personal
  rates in `loot_rates` (effect `loot.rate` for coupons, GM `loot.rate`, `loot.rates`); a
  2x coupon doubles only its holder's share (tested). client-web draws ground items
  (`game/loot.ts`: the item's icon or LPC frame, gold as the LPC money bag, a hop as it
  lands, a plain ring under the player's own until free), the pick-up key Z (held, it takes
  one after another; `useLoot`'s `pick` for a touch button) with a hint in the world bar,
  and notices for EXP, gold and items. Tests: modules/loot/test (loot,
  client), tests/integration/loot-mobs.test.ts, tests/e2e/loot.test.ts. **Next:** B7.5
  registers the party's ownership and gold rules and its EXP distributor; B6.3 makes coupon
  items with the `loot.rate` effect; B7.9 pets call `pickup`; the demo world (B9.0) needs
  loot tables on its monsters.
- **5 November.** B5.9c touch controls built in client-web only (no server change): the
  stick, the attack button with a five-button skill ring (hotbar slots 1 to 5), two potion
  slots (6 and 7), a pick-up button (the `pickup` action B5.7's key uses), a Clear button
  for the target, and Bag and Gear menu buttons beside Settings; laid out as the owner's
  shot of 5 November. `game/touch.ts` makes the touch screen an input device
  (`TouchInput`, joined with the keys by `Inputs`), so the game reads the same actions.
  The attack button swings and sends `target.engage` (select the chosen enemy, or the
  nearest), and the server keeps hitting. Press and hold shows tooltips (`ui/HoldTips.tsx`);
  pinch zooms the camera; taps on the game follow each finger (a thumb on the stick does
  not spoil a tap; two fingers are a pinch). The Interface tab turns the controls on, off
  or automatic (`ui.touch`); the PC layout and keys stay as they were. Phone windows:
  `PHONE_WINDOW` in `ui/touch-layout.ts`, used by the bag and equipment. Potions: until
  B6.3 gives item use, `Hud.setItemUse` is empty and the test drinks a self-heal skill.
  Monsters can be tapped once B5.9b draws them. Not built: moving the controls or the
  stick's side (design 8.1 says editable; left for B6.12), chat. Pitfall: CDP's
  `touchEnd` lifts the points it names, so a test lifting one of two fingers names that
  one (`Fingers` in `tests/e2e/touch.test.ts`).
- **5 November.** B5.9b combat on screen built (owner's pick; client work plus small
  server messages). Server: mobs' `mobs.info` (which monster an entity is: id, name key,
  level, the `sprite` look, rank, size, HP; once per sight, in the replicate phase), and the
  `sprite` format (`sheet:<name>`, or paper-doll `layer=part@palette` words; publish refuses
  what it cannot read; the parser is shared's `parseMobLook`); summons' `summons.info` (the
  same for summons, with the owner; their `sprite` is written as a monster's); combat's
  `combat.swing` (every basic attack that goes off, with the weapon type's new `animation`,
  schema version 2), `combat.revived` (a revive stands the body up on every screen; the dead
  lie still until then, even while the snapshot moves them) and `DeathSight` (`combat.died`
  again, once per sight, to a client that sees a body only after the death);
  status-effects' `status-effects.looks` (how everyone's statuses look, to all who see the
  holder) and the status `look` (colour and looping effect, schema version 4); skills'
  `GET /api/skills/looks` (casting animation, effect sprites, shake). Each of these modules
  has a `./client` entry with message definitions only. render-core: sprite tint, character
  opacity and tint, `SheetLayer` (LPC monster sheets), `EffectLayer`, `Sparks` (particles and
  light), `TelegraphLayer`, `ScreenShake` and `P2DCamera.shake`, all allocation-free per
  frame (`test/fight.test.ts`). client-web: `game/fight.ts` draws the fight (swings, casts,
  sparks, flashes, blinks, flinches, deaths, projectiles, telegraphs, status looks, shake),
  `game/monsters.ts` the monsters, `game/overhead.ts` their name tags and HP bars; the
  comfort switches **Less screen shake** and **No flashes** are in the settings window. Art:
  LPC monster sheets (slime, bat, their deaths) in `public/assets/lpc-monsters/`, LPC effect
  art (Tuomo Untinen's effects, daneeklu's fire and ice) in `public/assets/lpc-effects/`,
  each folder with its CREDITS.md; publish warns about effect names the art lacks (shared's
  `EFFECT_ART`). Tests: modules/mobs/test/sight.test.ts and modules/summons/test/sight.test.ts
  (the messages and the route), client-web's test/fight-screen.test.ts (each message frame
  by frame, the comfort switches, no objects per frame), tests/e2e/combat-screen.test.ts
  (the done-when: one fight in the browser shows each item, within the frame budget). It
  sits beside B5.9's HUD (numbers, target panel). **Next:** more monster sheets and effect
  art are data in the two JSON files; hit-stop, the low-HP vignette and radial blur were
  left out (not in the row).

- **5 November.** B9.0b deploy built: one Docker image (`Dockerfile`, multi-stage: pnpm
  from the lockfile, the Vite production builds of the client and the editor, the server
  run with `node --import tsx`), `.dockerignore`, `railway.json` (Dockerfile build, the
  same start command, `/healthz` check, one replica, 30 s to stop) and
  [deploy.md](deploy.md) (the Railway clicks, the first staff account, a reset). The kernel
  serves the built apps on its own port (`CLIENT_DIR` at `/`, `EDITOR_DIR` at `/editor/`,
  `net/static.ts`; the bundles moved to `bundle/`, since `/assets/<name>` is the content
  assets' route; the editor builds with base `/editor/`). `SEED_EMPTY` seeds and publishes a
  database with nothing published, once (`Server.seedIfEmpty`: advisory lock, a failed seed
  takes back its drafts and stops the start); a demo world (B9.0) only needs a module seed.
  A seed killed part way leaves a note (`core_seeding`), so the next start takes back its
  drafts before seeding again. `main.ts` and `deploy.ts`: `PUBLIC_URL` from Railway's
  domain (accounts' `publicUrl` and the editor's `playUrl` default to it),
  `RESET_DATABASE` (a new word empties the database once; core migration `0004_deploy`),
  `STAFF_EMAIL` (admin role as the account signs in, `account.signed-in`), a stop asked
  for while booting waits for the boot, and any bad variable ends in a `boot failed` line
  with code 1. Every deployed server holds the live lock shared and listens for resets
  (`holdLive`); a reset asks them to stop, waits until it holds the lock alone (at most
  two minutes, else the start fails), then wipes and keeps its word in one transaction, so
  Railway's overlapping deployments never write the old game into the new one; a start
  that was waiting checks the word each second, so a twin start stops no one. The image sets `NODE_ENV=production`,
  `SERVER_ROLE=live`, `TRUST_PROXY=1`, `SEED_EMPTY=1` and `SECOND_PASSWORD=optional` (the
  accounts default can now come from the environment). Tests: packages/core/test
  (first-start, web-apps), tests/integration/deploy-files.test.ts, and
  tests/e2e/deploy.test.ts, which builds the apps and starts the server as the Dockerfile
  says (its ENV and CMD) with only `DATABASE_URL`, `SECRETS_KEY` and `PORT`; a player signs
  up, makes a character and walks (the production build has no debug handle, so the test
  reads the player's position from the page's WebSocket frames), and the stop a redeploy
  sends saves them where the server had them; each test starts from an empty database and covers one step of
  deploy.md (the first staff account through the editor's two-step sign-in; a reset with
  the old server still running). tests/integration/deploy-boot.test.ts checks the boot
  failures and a stop during the boot. With `IMAGE_TEST=1` and a Docker daemon it also
  builds the image and plays it (CI job `image`). Docker here: `dockerd` was not running but
  starts by hand; behind the agent proxy the build needs `--secret id=ca,src=$NODE_EXTRA_CA_CERTS`
  (the test passes it). **Next:** the owner follows deploy.md once the Railway account
  exists; B9.0's demo world arrives through module seeds (reset the demo to get it).
- **5 November.** B6.2 inventory built (a new module: requires items and characters,
  optional paperdoll, as the design graph has it). Content: bag tabs (`inventory.tab`: start
  slots, expansion step, maximum, the kinds that go there; a new game gets Equip, Use, Etc
  and Setup, 24 to 96 slots) and equipment slots (`inventory.slot`: what each accepts and
  what it blocks; a two-hander blocks the shield, an overall the bottom; six costume slots).
  Instances keep their rolled stats, grade, binding and scroll slots. Every operation is one
  transaction: the bag rows locked in character id order, then the item rows in instance
  order, a request id stored in the same transaction (a repeat applies once, also across two
  servers), the ledger written (stacks below rare summed up, Review D19). Racing moves leave
  one valid result (the done-when, modules/inventory/test/inventory.test.ts). Equip checks
  items' `requirementOf`, puts stats on as modifiers with source `item:<instanceId>`, emits
  the item events (items fills `equipment.weapon` from them) and the look source
  `inventory.equipment` (priority 100) shows gear on the character; the sword test hits
  harder. Ammo is the cost `ammo` (spent in memory, saved write-behind and inside every bag
  change's own transaction, so a split, sale or trade never counts arrows already shot).
  Mail, shops and trade pass `tx`: inventory's part runs in a savepoint, and they call
  `changed(characterId)` when their transaction ends, committed or rolled back. Drops go
  through the drop-handler registry (refused without loot), hand-ins through items'
  collection in the same transaction, storage is the account's by default with a 10-gold
  fee per deposit.
  client-web has the bag (I) and equipment (U) windows: they stay open, move by their title,
  the clicked one comes to the front, double-click or drag to wear and take off, grade
  colours on the slot frames, icons from the item's asset or a frame of its LPC sheet.
  **Next:** B6.3 item use and hotkeys; B5.7 loot registers its drop handler and calls
  `add` for pickups; the NPC block calls `storage.open` for storage keepers; no item icon
  set is in the repository yet (owner, icons: the 496-icon set).
- **5 November.** B5.9 death, respawn, EXP loss and the HUD built (Review D40; no
  dependency changes). characters owns the death flow (`deaths`): the penalty modifiers and
  the 10% EXP loss at once (`characters.died` tells the client what it cost), then the
  wake-up when the player asks (`characters.respawn`, the death box's button) or after
  `autoRespawnSeconds` (0: waits): in the nearest town by default (`respawnAt`: core-world's
  new `returnPoint`, the spawn point of the map's `return_map`, in the copy during a test
  play), with `respawnHpPercent` and the revive blink. combat registers the life provider
  that moves and revives (`deaths.life`); `deaths.revive`, the effect and GM command
  `characters.revive` are the one way back. The dead hold still (`combat.dead`: movement,
  portals, swings; casts were refused). A character saved dead comes back dead and wakes in
  town at once; a takeover shows the death box again. Level-ups: `give` now waits for every
  `character.leveled` listener (classes' growth, skills' points return their promise), then
  runs `progress.levelRewards` (the refill of HP, MP and the rest, `levelUpRefill`; the gift
  boxes' hook for B6.x). characters regenerates MP and other resources (`regenIntervalMs`,
  rest bonus out of combat). HUD messages: `characters.resources` and `characters.progress`
  (once a tick), `combat.health` on entering and stat changes, `combat.healed` (heal
  numbers; not regeneration or the refill), `combat.hit` gains `hit` (damage over time has
  its own style), `skills.bar` with every hotbar. Client: the PC bottom bar (level, HP, MP,
  EXP, the 12-slot skill bar with cooldown sweeps, charge counts and the MP shade, drag to
  swap or clear), a small bar panel on phones (no skill bar until B5.9c), damage numbers
  (font with an outline per style, a swappable `NumberFace`, stacked on the lowest free
  row), the death box, the target panel, and the keys `attack` (J) and `hotbar.1` to
  `hotbar.12` (game only, so the demos keep their keys). Held active skills repeat at the
  server's pace, never past `skills.cast`'s 10 a second. Review fixes: the drag is one
  `skills.hotbar-swap` (a form's slots wait for it to end, `form_slot`), the death box names
  where the player really wakes, and a regen never shows a heal number. Tests:
  modules/combat/test/death.test.ts (the done-when), packages/client-web/test/hud.test.ts
  and numbers.test.ts, tests/e2e/hud.test.ts.
  **Next:** monsters and fights on screen (B5.9b; the per-skill `damage_style` reaches the
  client then), touch controls (B5.9c), the charm and gift boxes (B6.x), monster names and
  faces on the target panel.

- **1 November.** B5.8 summons built (a new module, Review D39: requires characters,
  core-world and movement; status-effects optional; mobs not needed). `summons.summon`
  content: kind (turret, follower, decoy), lifespan, HP, a share of the owner's HP or
  invulnerable, inherited stats (a percent of the owner's, `primary` and `secondary`
  included, plus its own), weapon (the owner's by default), a target rule (nearest, near
  the owner, lowest HP) and range, follow distance and leash, taunt radius, interval and
  extra threat, a skill list cast through `castAs`, a cap, and cleanup flags. The effect
  `summons.summon` (count and level from `@column`), GM and event commands
  `summons.spawn` and `summons.clear`. Caps per summon, per kind and per owner: past one the
  oldest goes (a paid cast is never wasted); `mapCap` refuses. Decisions at 5 Hz
  (`summons.think`, shed under overload), walking, attacks and taunts every tick. Cleanup
  (the done-when, tested in modules/summons/test): logout after the combat-logout linger
  (a resume keeps them; real sessions in sessions.test.ts), owner death at once, a map
  change on the next tick (a GM refresh moves them along; a stale map retires), lifespan,
  own death, a closed space. combat's `add` takes an `owner` (relations decided for the
  owner, so pvp and battlefields need nothing more) and `invulnerable`; status-effects'
  auras and PvP crowd control ask combat's actors. Review fixes: a turret or decoy only
  targets what it can hit from where it stands, and drops a basic attack whose target
  stepped out of reach (so a ranged skill fires); one call makes no more than its caps
  allow; `mapCap` lets a re-summon take the owner's own place; a summon left alone
  summons nothing (`no_owner`); level-0 skill entries cast at the summoning skill's level
  (skills now gives `self` effects `skill`, `level` and a picked spot `at`, so a turret
  goes where the player picked), apart from the combat level; a monster's summon inherits
  every stat; an ended summon's damage shares pass to its owner (combat's `handOver`);
  publish checks `@column` summon ids; a refused effect tells the owner's client
  (`summons.refused`); every end emits `summons.ended` with its reason; mobs count their
  own attacks as fighting, so an invulnerable decoy holds a monster with a reset time.
  **Next:** clients learn summons with B5.9b; loot (B5.7), EXP (B5.7b) and PvP kill logs
  (B8.2) credit the owner through `summons.ownerOf` (shares of ended summons are already
  the owner's).
- **5 November.** B6.1 items built (a new module; Review D29 encoded: optional combat, to
  check weapon type names at publish, and classes, for each job's weapon types; optional
  paperdoll for costumes). Content: grades
  (colour, rank, drop weight, bonus line ranges for B6.5b; a new game gets Normal to
  Legendary), ammo types (arrow, bolt, throwing star; bullet off), item definitions
  (numeric ids; kind, tab, equip type, tier, grade, level, jobs and stat minimums, stats
  with a base and a variance, weapon type, ammo, flags, use, look), use definitions
  (conditions, cooldown group, consumed, effects), sets and collection categories. `roll`
  makes an item: each stat once, evenly from base minus variance to base plus variance,
  never below 0 (attack 17 with variance 5 gives 12 to 22; tested in
  modules/items/test/roll.test.ts). inventory (B6.2) reports what is worn (`wear`, the
  item events); items then fills `equipment.weapon`, puts set bonuses on (`set:<key>`) and
  draws costumes (look source at priority 200, above equipment). Requirements become one
  condition (`requirementOf`: `characters.level`, `classes.job`, `items.job-weapon` from
  classes' weapon lists, `items.stat`). The
  collection list (character or account scope, a setting) records hand-ins that inventory
  uses up in the same transaction, with bonuses per completed category; costumes go to the
  account's wardrobe, worn as looks by any of its characters (`items.wear-costume`).
  Publish checks every part (modules/items/test/items.test.ts). Review fixes: a hand-in
  with `tx` changes only the database until the caller calls `reload` after the commit (a
  rollback leaves no bonus and no message); `item.unequipped` empties a slot only while
  that item and instance are on it; a definition's grade beats one asked for; a weapon
  spends its weapon type's ammo (weapons name no `ammo_type`); equipment needs an
  `equip_type`; every condition in a tree is checked and an unknown one fails.
  **Next:** B6.2 inventory stores the rolled stats, calls `wear` on entering the world,
  `collect` in its hand-in transaction and `reload` after the commit, checks
  `requirementOf` at equip, and registers its equipment look source
  below 200; B5.7 loot calls `roll` (and may pass a grade).

- **1 November.** B5.6 mobs built (a new module, Review D38: optional status-effects for
  immunities). Monsters are `mobs.mob` content (level, HP, size, type, aggression, assist
  radius and pack, leash, `reset_ms`, wander radius, speed, a weapon type, touch damage,
  EXP and a loot table name, stat values on characters' stat definitions, resistances,
  immunities, a skill pool, behaviours per state); `mobs.spawner` rows (region or area,
  count, respawn time and window, region cap, aggression, a condition, a world map marker)
  and `mobs.map-rule` rows (owner: aggression and respawn set per map). A behaviour registry
  holds the built-in states (idle, wander, chase, attack, flee, return, heal); decisions run
  at 5 Hz staggered by entity (`mobs.think`, shed under overload), walking, attacks, touches
  and spawners every tick (`mobs.step`). A map with no player sleeps: no AI work at all
  (`aiWork`, the done-when, tested in modules/mobs/test/mobs.test.ts); monsters go home
  whole as it falls asleep, and respawns that came due are made at once when a player
  comes back. Steering turns and follows walls and cliffs (p2d) with a stuck fallback.
  Touch damage is a combat attack, so the player blinks. combat gained `reset(entity)`
  (a monster that gives up forgets its threat and damage shares); movement skips the hold
  conditions for movers with nothing queued. Tests fake `Date.now` and step 50 ms per
  tick. Review fixes: written derived stats keep their value (characters' `createBlock`
  `fixed`); time held (flinch, cast, stun) is not stuck time, pushing at a wall is, and
  only a stuck chase gives up (a cornered step back fights on); a player it could not
  reach is passed by (`unreachableMs`); sleeping clears statuses; hot reload hands over
  timers and the behaviour registry; steering sees object shapes (movement's
  `obstaclesOf`, `setFacing`); its own target is hit first (combat's `basicAttack` `focus`,
  skills' `castAs` `target`); ranged and caster types have rules; monsters resist crowd
  control (`status_resist` through combat's `statOf`); `search` for the world map; publish
  checks immunities and state names. **Next:** clients learn which monster an entity is with B5.9b; loot (B5.7) and
  EXP (B5.7b) read `loot_table` and `exp`; ask the owner whether the five-second reset
  means this (no fight for 5 s: home and heal).

- **1 November.** B5.5 targeting built (a new module, Review D37): each player's chosen
  target on the server, tap selection, the cycle and clear keys, auto-target (nearest enemy
  ahead first; heals party first, then friends, then the caster), the validity rules
  (death, map, despawn, stealth, a leash of twice `range`, a relation change) and the
  server's check of the target on every swing and cast. combat owns the aim registry
  (`combat.aims`) that targeting fills and `AttackSpec.focus`, so combat and skills never
  depend on it: with targeting disabled every attack goes along the facing (the done-when,
  tested in modules/targeting/test/targeting.test.ts). Only players are aimed. One tap on
  an enemy and the server keeps hitting it on combat's attack time while in reach, until it
  dies or the player walks away (owner, combat-targeting-input: its own walking, counted by
  movement's new `walks`, taking it more than 8 px farther; walking to it goes on); those
  swings are marked as the server's, so combat's early-attack count skips only a refusal in
  their wait. skills gains `skills.cast-at` (every skill faces the spot and nothing is
  aimed; a teleport goes there and a zone is placed there, within reach of where the caster
  stands as it lands). Dashes are never aimed. The client draws the selection oval
  (render-core's `TargetRing`, plain shapes) under the target where it is drawn, with the
  ring style switch in the settings window's Comfort group (`standard`, `patterns`,
  `high-contrast`); Tab (the cycle key) still moves the focus while a control has it.
  tests/e2e/targeting.test.ts clicks another player. **Next:** the target panel and an
  attack button come with B5.9 and B5.9c; party icons with B7.5 (they send a member's
  entity).

- **1 November.** B5.4c skill kinds built (owner's pick): every kind is `skills.skill`
  content (schema version 5) and `modules/skills/test/kinds.test.ts` makes one of each and
  plays it. Passives (`passive.modifiers`, source `skill:<id>`, weapon mastery through
  combat's `mastery` stat; walking speed follows through `character.stats-changed` and
  sessions); triggers on hit, critical, kill, low HP, being hit, block and dodge (chance,
  internal cooldown, a `when` condition, effects and a skill cast at once with
  `strikeNow`); dashes and teleports (combat's `dash` and `teleport`, a blink behind the
  nearest enemy); pulls and taunts (effects `combat.pull`, `combat.taunt`); chains
  (`AttackSpec.chain`); charged and channelled skills (`skills.release`, timed on the
  server); transformations (skills swapped at the cast and in the hotbar view); counters (a
  trigger with a stance condition; combat's new `entity.evaded`); stealth and invincible
  (status-effects `states`, asked by combat through `status-effects.state`, Review D36).
  Triggers never loop: hits a trigger makes are marked (`entity.damaged.triggered`), and
  damage that is not a hit (`hit` unset) sets off no hit trigger. The owner's fight rhythm
  is content: a main attack with no cooldown and an MP cost. Tests in kinds.test.ts call
  `settle()` after a real tick, since a real tick steps statuses to the wall clock. Review
  fixes: a hit that kills marks its target dead before `entity.damaged`, so listeners never
  save, answer from or kill it again (one `entity.killed`); passives go on as the stats load
  (characters' new `stats.onLoad`), so HP above the base maximum survives a logout; taunts
  can last (status-effects' `taunted` state; combat's `threat` puts the taunter first); an
  interrupted channel holds the caster only for its recovery.
  **Next:** PvP modifiers per skill wait for B8.2; monster skill pools (B5.6) can use
  triggers and forms through `castAs`.

- **1 November.** B5.4d master levels built in skills, the classic MapleStory way (Review
  D33): `max_level` is the true maximum and `master_level` the starting cap (unset: none; 0:
  locked until a book). Content schema version 4 reads version 3 rows (max 10 with 20 master
  levels becomes max 30, cap 10; a book skill gets no cap, so its book still teaches every
  level; a sheet row with only some of max_level, master_level and book is refused). Points stop at a character's cap (`master_level` refusal);
  `raiseMasterLevel(character, skill, { to, successPercent, requiredSkillLevel })` refuses
  before any roll (book kept) or rolls on the server, raised or failed (book used up), logs
  every roll in `character_skill_master_log` and emits `skill.master-rolled`. A raise takes
  the learn lock, so two books at once raise once. The cap is stored only once raised (NULL
  follows the content); an SP reset never lowers it, and stores a cap only the level held
  kept up. The effect `skills.raise-master-level` (items,
  quests), `skills.teach` (a skill book) and a GM command call it; `GET /api/skills/:id`
  gives `{ skill, level, master, max }` for every skill of the character's jobs. Tests:
  modules/skills/test/master.test.ts. **Next:** B6.3 makes the mastery book item.

- **31 October.** B5.1c hit reactions built in combat: a hit that did something (HP, a
  shield or MP) and did not kill pushes its target `knockback` pixels (or the attack's
  own, or its `combat.knockback` effect's distance; at most 512) through movement's
  `tryMove`, so walls, the map's edge and cliffs stop it; a projectile pushes along its
  flight, a zone or blast away from its middle. The `knockback_resist` stat (a stance, a
  buff, a monster's stats) is a percent chance to stop the push and the flinch (one roll).
  A flinch (`flinchMs`) holds a player's walking input (movement asks `combat.flinching`);
  monster AI will wait on it (B5.6). A push of `largeKnockback` or more cancels a cast;
  skills tells a smaller push from walking through combat's `knockbacks`. A player blinks
  after such a hit (`blinkMs`) and after `revive` (`reviveBlinkMs`): a hit inside does
  nothing at all (`Hit.invincible`), but the other hits of the attack that started it land
  (its `hits`, a projectile fan and its blasts); projectiles pass through, zones try again.
  Damage that is not a hit ignores the blink. Clients get `combat.reaction`. Review D35
  (the blink is combat state, not a status). Tests that are not about reactions turn them
  off (`NO_REACTIONS`); the reactions are tested in modules/combat/test/reactions.test.ts.

- **31 October.** B5.1b combat III built: MapleStory damage rules in `CombatService`, all
  settings, stats or content. A hit: miss, block (a fourth outcome: `Hit.blocked`, and
  `blocked` in `combat.hit`), damage, crit, boss damage (`boss` in `add` options), defense
  less defense ignore, resistance to the kind and element (`combat.element` content, monster
  `resistances`, resist stats), the damage cap. Damage taken: reduction, shields, mana
  shield (MP through characters), HP. Then lifesteal and reflect (never loops). Attack
  speed: `attackTime(entity)` (a formula setting over `attack_speed`, with `minAttackMs`);
  a swing waits the slower of the time fixed at the last swing and the time now, so a
  haste that ends mid-gap leaves no shorter wait; skills' cast scaling uses it. Buffs reach
  combat only as stats. Damage that is not a hit (`combat.damage` with an `element`,
  statuses' new `damage_element`) meets resistance too. Skills' `damage.ignore_defense`
  and `damage.bonuses` (a drain's lifesteal) are per skill. Nothing comes back (lifesteal,
  reflect) to an attacker on another map. The order of every step is in
  modules/combat/README.md. Tests: modules/combat/test/damage-rules.test.ts (time on a fake
  clock), plus buff tests in status-effects and skills.

- **31 October.** B4.8b test play and test server built: **Play from here** in the map
  editor (Start tool, then the button) runs the drafts in a private copy of the world
  (core-world copies, sessions' test plays) with a test character per tester (characters'
  `createTest`), for its maker and staff with the invite link; live players, the live
  version and live characters are untouched. `SERVER_ROLE` (test, live) shows in the editor
  and the game; the editor's **Transfer** tab exports the whole game as one file and
  imports it on another server, checked, then in one transaction (kernel `ctx.transfer`).
  Tests: modules/sessions/test/test-play.test.ts, modules/editor/test/transfer.test.ts (two
  databases), packages/core/test/game-transfer.test.ts, tests/e2e/test-play.test.ts.

- **30 October, 08:40 UTC.** B5.3 status-effects pushed: a new module (statuses as content,
  stacking rules, crowd control with resistance and diminishing returns, damage and healing
  over time through combat, stat modifiers on players, auras and party buffs, cleanse,
  dispel, cancel). Stuns block through the condition `status-effects.blocked`, which combat
  and movement ask (Review D31). Statuses run on tick time; tests call `step(time)`.
  50 of 92 blocks. **Next:** B5.4 skills (definitions, per-level tables, skill points per
  tier, cast pipeline, costs, cooldowns, charges, hotbar, toggles).

- **30 October, 08:20 UTC.** B5.2 combat II pushed: projectiles (pierce, bounce, homing,
  spreads, explosions, wall rules) and telegraphed ground zones, with hit rules; instant hits,
  projectiles and zones share `targetsIn` and `strike` in `CombatService`, and `Missiles`
  steps them each tick. 49 of 92 blocks. **Next:** B5.3 status-effects (a new module), then
  B5.4 skills.

- **30 October, 07:50 UTC.** B5.1 combat I pushed (`376dd2b`): weapon types with their own
  formulas, hit shapes, lag-compensated hits, HP owned by combat and saved by characters,
  death, threat, in-combat. 48 of 92 blocks done (52%; about 45% weighted). Art: 28 new
  credited packs from the owner's uploads (59 in all); 34 images wait in the inbox.
  LPC generator frame data written up in [art/lpc-frame-data.md](art/lpc-frame-data.md).
  **Next:** B5.2 combat II (projectiles and ground zones with telegraphs), then B5.3
  status-effects, B5.4 skills. The client has no attack button or HUD yet (B5.9).

- **8 November (B5.9d).** Phone HUD in TWOM's arrangement built (engine builder, own branch
  `claude/b5.9d-phone-hud`; for the admin to review and merge). On phones (the touch layout)
  only; the computer layout is unchanged. **One layout table**: `packages/shared/src/ui/layout.ts`
  (elements with `anchor`, `dx`, `dy`, `scale`, `opacity`, `visible`, `group`, plus their size;
  `place()` clamps inside the safe area; a smaller screen shrinks the whole table by `fit`;
  groups move together; overrides from `useUi().layoutOverrides`, empty until B4.11; format in
  packages/shared/README.md). The client reads it through `ui/layout.ts` (`useSlotProps(id)`:
  `data-slot` and the style; `hudBottom()` and `BESIDE_STICK` are gone). New: round Menu button
  with the character's face (`paintSelfHead`) and Settings as a menu entry on phones; level, HP
  and MP in a row; gold (money bag art of the loot, read every 2 s) and the round Chat button
  at the top right; Shop spot filled by `registerHudButton('shop', ...)` (`ui/hud-buttons.ts`,
  empty draws nothing; B7.11 will fill it); D-pad (`dpadVector`, eight ways) with the joystick
  as the setting "Movement control"; the chat's last lines (setting 0 to 8) with no box over
  the world's notices and the thin EXP bar on the bottom edge; the chat expands upward in the
  middle and lifts over the keyboard (`keyboardLift`); Action 72 px with the skill arc, Pick and
  the two potions inside it, and the page switch ("Slot 1" with arrows; pages through the first
  12 bar slots, the ones with key actions); no Party button unless "Show Party button on
  screen". **Server change** (the only one): `skills.hotbar` carries `size` (`hotbarSlots`), so
  the client knows how many pages there are. Decisions: the quest tracker sits under the
  top-left group beside the Shop and Party spots (the right column is the Chat button and the
  arc's top, the left bottom the D-pad); the world bar's notices and portal and talk buttons
  are above the chat lines (no room beside the Action button at the largest size); `#touch-clear`
  is beside the target frame; the skill buttons' `data-slot` attribute is now their place in the
  layout (`arc-0` ...), the bar slot is `data-index`. Shared tests: `packages/shared/test/layout.test.ts`.
  Browser tests: new `tests/e2e/phone-hud.test.ts` (places by `data-slot` at 844x390, 780x360
  and a notched 932x430, at 100 and 150%, no overlaps; D-pad; joystick setting; chat lines;
  keyboard lift; Pick and gold; pages; menu, Party and Settings; Shop spot);
  `tests/e2e/phone-hud-shot.test.ts` takes the screenshots (`HUD_SHOT=<file>`): before and after
  in `docs/art/phone-hud-before.png` and `phone-hud-after.png` (844x390 at scale 2, three chat
  lines, a target and a tracked quest). Old phone tests moved to the new places (touch, hud,
  menus, quests, parties, player-windows). Editor side: the client's HUD settings are
  per-device settings, not content, so there is nothing to add to the editor. Not done:
  portrait (the game asks phones to turn), the layout editor (B4.11), a real cash shop (B7.11).
  `pnpm typecheck` stops at `tests/e2e/bow.test.ts(193)` (`intervals` in a Playwright poll
  option), which is in HEAD and not touched here.

- **8 November (B9.3).** The game and the editor as apps a phone installs (engine builder, own
  branch `claude/b9.3-web-apps`, merged with the admin branch). **Server:** the editor module
  serves public manifests and icons under `/api/editor/app/` (`web-app.ts`, `web-app-routes.ts`;
  new editor settings `appName`, `appShortName`, `appIcon`, `appThemeColour`,
  `appBackgroundColour`; optional dependencies on accounts for the game name and themes for the
  colours, which D3 had removed, so Review D83 adds them to the design graph; `pngjs` added to the editor module). Icons 192, 512, maskable 512 (picture at 56% on
  the background colour) and apple 180 from the picked square PNG (at least 512 px), area
  averaged; the default is the red shield of the credited LPC item sheet on Classic's dark colour
  (`tools/pwa/default-icon.ts`, credited in `modules/editor/assets/CREDITS.md`). Icon addresses
  carry `?v=` and are cached for good only when current. **Service worker:** `tools/pwa`
  (`service-worker.js`, a Vite plugin writing `sw.js` and `offline.html` into each build): shell
  cache `<app>-shell-<build>` of `bundle/` and `fonts/`, cache-first; pages network-first with
  the offline page; the API, `/assets/*`, WebSocket, queries, tokens and cookie answers never
  touched; a new build waits until a page sends `skip-waiting`: at the start behind the loading screen, by
  itself for a page not in play, from the banner's Refresh for a page in play (B3.10c); the
  build before keeps its cache.
  Registered only in production builds on https or localhost (`?sw=off` skips it for a visit;
  a `VITE_SERVICE_WORKER=off` build ships none and unregisters an older one). **Install:** logic in `packages/shared/src/ui/pwa.ts`;
  game `src/pwa`, `ui/InstallOffer.tsx` (login screen, dismissable, and always in the settings
  window); editor `src/pwa/index.tsx` (top bar and update bar). **Editor settings:** the Phone
  app panel (`settings/AppLook.tsx`) with the asset picker, checks and the home-screen and splash
  preview. Decisions: theme colour is the chosen theme's dark title bar, background its dark
  panel; the iPhone card is for Safari and, from iOS 16.4, Chrome, Edge and Firefox on iPhone; the settings window shows the offer even after the
  login one was dismissed. Tests: `modules/editor/test/web-app.test.ts`,
  `tools/pwa/service-worker.test.ts`, `packages/shared/test/pwa.test.ts`, and
  `tests/e2e/web-apps.test.ts` (Chromium, production builds, Chrome's own installability check;
  `DOC_ART=1` writes `docs/art/install-card.png` and `app-icon-preview.png`). Review fixes:
  the default icon is copied into the server release (`modules/*/assets`) and read once at
  start; icon pictures are 512 to 2048 px (size read from the PNG header before decoding),
  renders in flight are shared, the default-icon route is rate limited; the icon address
  carries a render version; Refresh with no waiting worker looks for one first; the page's
  `theme-color` follows the manifest; the offer is shown once (a `<app>.installShown` mark) and
  sits in the corner on a short screen. Not done: no real phone was tried.
- **E11 Resizable panels (8 November, branch `claude/e11-resizable-panels`).** New shared
  `packages/editor/src/ui/Split.tsx` (drag with mouse or touch, arrow keys, Home/End, Enter or
  double-click to reset, a fold button) over `ui/splitSizes.ts` (pure store: clamps, reset, per
  account, takes the storage as an argument so tests need no browser) and `ui/sizes.ts` (the
  shared ranges). Used by the map list (Studio), the Database tab list, the Items, Monsters and
  Skills editors, the Content browser (types and row editor), the Assets library and the
  Sprites preview. Sizes are kept in the browser per editor account; the editor has no
  server-side preferences to hook into. Also fixed: the maps window had no page heading, so its
  work area sat in the short row (`.workspace > main { grid-row: 2 }`). Review fixes: the map editor palette and side panel now use `SplitHandle`/`useSplitState`
  (keys `mapEditor.tools`, `mapEditor.side`), the Quests, NPCs, Shops, Crafting, Tokens and
  Enhancement tabs got a `Split`, the Sprites handle is stretched, Enter on the fold button folds.
  Not done: Classes, Audio, Stats, Text, Themes, Sheets, Settings and the tileset editor still
  have fixed columns (one `Split` each), and the 3D split has no fold. Warnings, Publish and Events are
  single columns, so they have no side panel to resize. Tests:
  `packages/editor/test/split-sizes.test.ts`, `tests/e2e/editor-panels.test.ts` (1280x720 and
  1920x1080: map list, Items, Monsters, the tab list and Assets; screenshot
  `docs/art/editor-resizable-panels.png`). Pitfall: a handle must `preventDefault` on pointer
  down, or a text selection under the pointer cancels the drag.
- **8 November (E12).** The start-up publish takes only the update's own rows. The kernel's
  content service and the SDK gained `publishRows({ author, note, rows: [{ def, key }] })`
  (`packages/core/src/content/registry.ts`): under the publish lock the checks run over the
  published game with just the named drafts in place, then the new version is the active
  one's rows plus those drafts (`newVersion` takes `only`); every other draft stays a draft,
  untouched and not checked. A named row with no draft or a failing check refuses the whole
  call and changes nothing. `updateOpening` publishes the rows `addMissingParts` created or
  filled (`Added.touched`) with the note "Update: published N rows of the opening (new
  parts: ...)", author `seed`; if the new rows fail a check it undoes them and logs the
  issues, as before. A game with no published version yet still gets the full publish. The
  editor's Publish button is unchanged. Editor side: the Publish panel's version list and the
  Warnings tab read that note (`updateRows` in `packages/editor/src/api.ts`). One old test
  (seed-parts) had expected the owner's edit to go live with an update; it now expects it
  to stay a draft.
  Review fixes: (1) `publishRows` rows may carry `row`, which is checked and published
  instead of the draft; a filled or amended row publishes the addition on the live row
  (`Writer.filled[].published`), never the owner's unpublished draft, and a row never
  published stays a draft. (2) `Writer.keys` counts published rows as present, so a row whose
  draft the owner deleted is not re-created over their published edit. (3) `publishRows`
  reads the active version from `core_content_state` under the lock and builds on that.
  (4) The note is built and read by `updateNote`/`parseUpdateNote` in
  `packages/shared/src/update-note.ts` (editor and opening share it); the first publish has
  its own note and no notice. (5) No version when an update only wrote kept rows; the
  Warnings tab follows the active version. Not done: showing a refused update (a row that
  refers to a draft-only row) in the editor; it is pinned by a test and only in the server
  log. No e2e for the notice.
- **8 November (E15).** The content creator's art comes in as data and shows in the editor.
  (1) `pnpm monsters:build` also builds every JSON recipe in `game/monsters/*.json`
  (`tools/monsters/recipe.ts`: frame size, rows by direction, walk, attack, hurt and death runs,
  recolours as `variants`; format in `tools/monsters/README.md` and docs/content-creator.md); the
  build itself moved to `tools/monsters/run.ts` (`buildMonsters`), `cli.ts` only passes the real
  folders. A recipe may not reuse a name. Tests: `tools/monsters/recipe.test.ts` builds a recipe in
  a temporary folder, rebuilds, and checks every `monsters.json` entry has its image, frames inside
  it and a credit line. (2) `EFFECT_ART` in shared is read from `effects.json` (a JSON import, so
  the server, the editor and the client agree); a new entry there is a valid effect name and plays
  (`fight-art.test.ts`). `EffectName` is now plain `string`. (3) `AssetStore.put` takes an optional
  label `{ name, tags }` and `labelled()` lists labelled files (kernel migration `0005_asset_labels`:
  `core_assets.name`, `.tags`); the editor's `GET /assets` adds them (uploader `seed`, read only in
  the Assets panel). `Writer.putImage(data, name, tags)` in the opening is the way for a part; the
  Tidewick object sheet uses it. A game file import does not carry labels (the editor's own library
  rows do travel). (4) The icon picker reads `assets/icon-sheets.json` (`packages/editor/src/items/
icon-sheets.ts`) and offers every sheet with a "Icon sheet" choice; the sheets are measured when
  they load. Only the item sheet is listed so far. (5) The NPCs tab has the sheet pictures
  (`monsters/SheetPicker.tsx`, `loadManifest` is now exported from MonstersTab), and `npcs.npc` has
  `talk` (schema version 4, migration `0005_npc_talk`): `npcs.info` carries it, the server refuses a
  talk with `npcs.error.silent`, the client skips it for the context key and takes a tap on it
  without doing anything, and publish gives no "no greeting" warning. Tests:
  `tests/e2e/art-paths.test.ts` (editor) and `tests/e2e/npc-animals.test.ts` (game).
  Review fixes: the server app build copies `lpc-effects` (shared imports `effects.json`; a test
  in `tools/server-app/lib.test.ts` checks every public art folder the server code names is
  copied); a recipe may not take the name of a kept sheet (slime, bat, eyeball) or another
  sheet's image (`bat-death`), is refused for a pack without pack.json, a file outside the pack,
  fractional or negative numbers, or a frame off its image, and may give `dirs` (rectangles per
  facing, like a SheetSpec) and `death.frames` for packs the grid cannot express; `note` is the
  credit line of a pack with no title; every `effects.json` entry is checked for loop, frameMs,
  size, glow, cell, cells and image; the NPC editor has an "It talks" checkbox, publish warns when
  a `talk: false` NPC has a greeting or roles and refuses a quest whose giver, turn_in or talk
  step is one; assets carry `seeded` (the panel no longer reads the uploader name); a sheet that
  fails to load says so in the icon picker. Not done: a second icon sheet ships (needs credited
  art from the content creator, so the done-when "the icon picker shows a second shipped icon
  sheet" is met only by the e2e's added entry); a tap on an animal still takes the tap (it is
  the "not clickable" the PLAN asks for, and the e2e checks it landed); a game file import still
  loses seeded labels on a server with the opening seed off.
- **8 November (E14).** The terrain brush. `packages/shared/src/map/terrain.ts`: one pure
  function, `paintTerrain` / `paintTerrainBrush` (layer tile ids and the terrains in, the
  cells that change out), exported through `@mmorpg/sdk` with `applyTerrainChanges` and
  `terrainInSet`, so `modules/opening`'s map builders can paint the way the brush does. It
  paints the corner grid: a painted cell marks its four corners, every cell touching a changed
  corner takes the tile with that corner set (fill variants by position), erasing re-picks the
  neighbours, and a missing combination takes the stated fallback (the tile with the most
  corners among the wanted ones). The corners a terrain holds are read back from the tiles on
  the layer, so no extra map data. Also there: `readTiledTerrains` (`.tsx` `terrain=` and corner
  or mixed wangsets; tiles that draw two terrains are skipped) and `terrainFromBlock` (the 3 x 6
  LPC block, cell order in core-world's README, "Terrains"). core-world: a tileset's `terrains`
  (name, fill, tiles with a corner mask), migration `0009_tileset_terrains`, publish checks
  (tile inside the image, a fill, a name once; a warning for gaps other than the two diagonals).
  render-core: `Tileset.terrains` with map tile ids, `mergeTilesets` maps them. Editor: a
  Terrains list in the tileset editor (import a `.tsx` picked from the computer, add a block at
  the chosen tile, show corners on the sheet, rename, delete) and the Terrain tool (key X,
  Shift erases, ground layers, undo as one step; `MapDocument.terrain`).
  Tests: `packages/shared/test/terrain.test.ts` (corner cases, terrain-v7's 34 terrains, block
  against `.tsx`), `packages/editor/test/terrain-brush.test.ts` (document, tool, SDK gives
  the same cells), core-world `tilesets.test.ts`, render-core `tilesets.test.ts`, and
  `tests/e2e/terrain-brush.test.ts` (import, paint grass, sand over it and water over the sand,
  save, reload unchanged, the game's pixels). Pitfalls: Tiled ids count from 0 and tileset
  cells from 1; a cell where two terrains meet on one layer shows only one of them, so paint
  a terrain over another on the next layer up. Not done: the asset library takes only images
  and sounds, so the `.tsx` is picked from the computer, not from the library; other LPC sheets
  (terrain-extension, more-water-transitions) have their own layouts and were not read; the
  farming pack's tilesets were not looked at.
  Review fixes: no extra brush size; Ground keeps plain tiles (`keepPlain`, edges would leave
  holes); a tie keeps the shown terrain unless the stroke changed the cell; terrain rows keyed
  by index (typing kept focus), two-line rows; the cell size is locked while terrains exist;
  `terrainFromBlock` through the SDK. The worker's 4 failures: server-app app, app-signal and
  game-exit need `packages/client-web/dist` built (`pnpm --filter @mmorpg/client-web build`),
  not E14; the site one did not fail on the merged branch.

- **8 November (B5.9h).** The phone HUD as the owner's TWOM screenshot, and the Action button
  as the context button. (1) No round E button: `World.interact()` now asks `pickContext()`
  (node, NPC, event, portal); `publishContext()` writes the pick each frame to
  `game/context.ts` (`useContextPick`); `Action` in `ui/TouchControls.tsx` holds `interact`
  instead of attack/engage while the pick is not none (`data-context="1"`). The old text
  buttons (portal in `GameScreens.tsx`, Talk/event/Gather in `TalkHint.tsx`) draw on a PC only;
  a gather in progress still shows its Stop button. (2) The Party button, its layout spot, the
  `partyButton` setting (`ui.party_button`) and its strings are removed; the Party window is
  in the Menu. (3) Pick moved straight above Action; the potions took its old place. (4) The
  sweep `tests/e2e/hud-layout-sweep.test.ts` found real collisions, fixed in `ui/layout.ts`:
  the controls did not clear the EXP bar at large Controls sizes (the fit was applied twice to
  `floor`), the chat lines and notices sat over a large D-pad and under the arc, the tracker
  met the target frame, Clear met the arc. `Override` gained `w` (a narrower width). (5)
  `docs/art/phone-hud-twom.png` is made by `phone-hud.test.ts` (reference beside the phone,
  deviceScaleFactor 2). Tests changed: phone-hud (Pick, Party), parties, crafting and
  events-dialogue (Action button on a phone), new action-context. Not done / for the owner:
  the Shop round button under Menu draws only when a module registers one (the cash shop,
  B7.11; nothing registers it yet), so the phone shows no Shop button; the potions (skill bar
  slots 6 and 7) stay inside the arc, which the screenshot does not have; the Action button
  keeps its "Attack" label while it talks; windows float over the HUD by design, so the sweep
  only checks an open window stays on the screen; the layout editor (B4.11) does not place
  these yet.
  _Follow-up (8 November, admin's seven points)._ Matched to the reference element by element:
  (1) five skill circles only; the two potion circles are gone (a bar slot holds an item, and
  the potions are slots 6 and 7: the arc's second page, so nothing is lost; `potion-*` left
  the layout table); (2) Action shows the `Swords` icon over "Action", translucent like the
  others, no coloured ring; (3) Pick shows an `ArrowUp` over "Pick up"; (4) the page switch is
  "Slot" with the page in a small circle and the next page in a small circle above (it taps to
  the next, round to the first); the arrows and their strings are gone; (5) the D-pad is one
  disc with four rounded bumps (CSS only; the stick setting stays); (6) the top bar runs from
  Menu to 75% of the width (`stats` width in `phoneAdjusted`); (7) Menu shows the face over
  "Menu", Chat the icon over "Chat". The sweep then found the test server pill and the quest
  toast colliding with the wider bar: both now have layout slots (`banner`, `toast`: the toast
  takes the pill's row on a phone while it shows; on a PC the banner moved to the top right and
  the tracker and dungeon panel down), and the boss, target and Clear moved down one row.

- **8 November.** H7s signer built (`packages/signer`, branch `claude/h7s-signer`; no engine file
  touched, `packages/licence` unchanged). The signer signs licences, commands and ES256 ID tokens
  only within its own rules (hub.md 5.5), reached through key slots (test keys only; a KMS is a
  slot that calls out). Refuses a licence over 14 days or past the cover plus 3 days, features
  or limits beyond the plan, `hosted` for a machine not on its list, a command over 10 minutes or
  not issued now or not on the closed list, a destructive command past the hourly cap (fleet and
  customer), and a purge, bulk action or escrow opening without a second approval (a WebAuthn
  assertion over the hash, checked with a test authenticator; with no approver registered they
  answer `approvals-off`, as the design asks until H7g). Escrow opening reseals only to the
  X25519 key of one of our machines, for a move, rebuild or restore test tied to a command the
  signer itself signed. Own log: every signature and opening, each entry signed and holding the
  previous hash, written to disk before the signature is released and sent to object storage
  under a lock (test double); `checkLog` finds a changed, removed or cut-off entry. 120 tests in
  `packages/signer/test`; each guard was switched off in turn to see a test fail. **Decisions**
  (README, "Decisions"): the 14-day and cover rules apply to hosted licences too; plans come from
  signed events of a plan source, numbered per customer; adding our machines needs a second
  approval only once approvers exist (before H7g it is capped and logged so H7b can enrol);
  automatic purges only for an install the signer saw deleted 7 days ago; caps count the
  customer the API names (the fleet cap is the backstop); the OpenID Connect certificate is
  checked in the signer because `packages/licence` opens Ed25519 certificates only. **Next:** H7b
  (enrolment calls `addMachine`), H7c (plan events), H7g (real approvers), H7e (ID tokens, ties
  clients to installs); the process around the signer (HTTP, KMS slots, the minute timer for
  `shipLog`) comes with H7b and the deploy guide.
  **H7s review (8 November, second pass):** machines added with no approver are not trusted (no
  hosted licence, no escrow); `addMachine` refuses an id on the list; a batch's approver differs
  from every actor in it; a staff requester signs too; an automatic purge is keyed by install and
  machine and cleared by create, move-in or start; a licence holds every plan limit (own
  properties only); the billing webhook (Stripe scheme, HMAC) is checked by the signer with a
  catalogue of plans; installs are bound to the customer that first named them; limits can only
  be tightened (`open` throws); `checkLog` reads the disk; the signer ships its log itself
  (`shipEveryMs`, `close()`), 2-minute limit; accepted revocation lists are logged and replayed;
  one use per assertion hash (counter 0 passkeys work); a command id is signed once; requests over
  64 KB are refused. **Not done:** a signed checkpoint entry so a start does not replay the whole
  log, and pruning of the log in memory (needs a checkpoint entry kind and its check across the
  stored chain; do it with H7b before the log gets long).
  **H7s review (8 November, third pass):** billing secrets must be 32+ characters and the
  catalogue valid (`open` throws); the webhook parser reads a real Stripe subscription (lookup key
  on the item price, period end on the item); equal-second events replace each other; every
  approval takes two distinct staff whatever the actor label; any licence or non-delete command
  clears a deleted mark; a repeated revocation list writes nothing and a new one is taken while
  unshipped; signed command ids are never pruned; lone surrogates are refused, not thrown; the
  automatic restore test goes only to a spare machine once a week per install; `approveMachine`;
  log shipping writes first and reports errors (`onShipError`). **Not done:** the agent refusing a
  purge of an install it does not hold as deleted (agent is outside this block).
- **8 November (B9.3b).** Getting between the game and the editor in the installed apps. The
  game's settings window has **Open the editor** (`EditorLink` in
  `packages/client-web/src/ui/Settings.tsx`), shown when `GET /api/editor/access` says the
  account has view, edit, publish or settings; it assigns `/editor/` in the same window. The
  editor's menu bar has **Play the game** (`#play-game`, goes to `/`). The Install offer of
  the editor (`packages/editor/src/pwa/index.tsx`) is replaced by the note "The editor opens
  from the game app." on a phone where the game app is installed: `gameAppInstalled` in
  `packages/shared/src/ui/pwa.ts` (installed display mode, the `game.appRuns` mark the
  installed game writes via `markGameAppRuns`, or `getInstalledRelatedApps`). A PC is
  unchanged (both may be installed). The game's service worker already left `/editor/`
  alone (tools/pwa test); `tests/e2e/web-apps.test.ts` now checks that with a controlled page.
  Tests: standalone, fullscreen and iPhone flag in web-apps.test.ts. Not done: the
  `getInstalledRelatedApps` path needs `related_applications` in the manifest to answer on
  Android, which is not added; the storage mark covers the same browser.
- **8 November (E11b, after review).** Handles on the rest of the Database tabs. Classes (job
  list, and a nested split for the level preview), Audio, Stats, Text, UI theme, Sheets and
  Settings are wrapped in `Split` (ids `db.classes`, `db.classes.preview`, `db.audio`,
  `db.stats`, `db.text`, `db.themes`, `db.sheets`, `db.settings`), and the map editor's 3D split
  uses `SplitHandle` in pixels (`mapEditor.view3d`, `MAP_3D_SIZE`). With nothing saved the 3D
  view takes 58% of the map's centre (or the share the old `split3d` divider was left at):
  `useSplitState` takes a `firstSize` function for that, used also by reset. Folded, the 3D view
  is paused (`Preview3D` `paused`; `mapEditorDebug.frames` counts drawn frames). The tabs' own
  padding moved onto `.split-panel` (end of `styles.css`); sections inside keep their content
  height (`align-content: start`); Classes and Audio stack at 1100px, Stats, Text and UI theme at
  1000px, each panel at its content height. A folded panel's Show button sits inside the screen
  (`data-side` on the handle) and lower per nesting level, so no two fold buttons overlap.
  Long job, theme, group and key names have a hover title. Tests: `tests/e2e/editor-panels.test.ts`
  runs the E11 routine on the Classes list, the Text list, Settings (admin with two-step) and the
  3D view (real width, default share, no frames when folded), and checks fold buttons never
  overlap or leave the screen, sections are not stretched, and the stacked layout at 1024x768.
  `tests/e2e/map-3d-view.test.ts` was red on main (3D 365 at 1400, wanted 400); its width
  expectations now match the centre's real width. Not done: the tileset editor, which waits for
  E14.
  _Proportions (8 November, the owner's "sizes are way off")._ The reference's parts were
  measured as shares of its game view's height (see `REFERENCE` in `phone-hud.test.ts`) and the
  table redrawn for a 390-high screen: Action 73, D-pad 136, skill circles and Pick 55, Menu,
  Shop and Chat 53, the skill circles at TWOM's offsets from Action, Action inset from the
  edge as TWOM's, chat line 15, EXP bar 9, HP bar 18. `fitOf` now also grows (`MAX_FIT` 1.5,
  from `layout.design`, by the screen's own size via `Screen.base`, never by the Interface
  size), and `Screen.fitCap` caps one space: the controls stop under the Chat button and the
  Chat button shrinks over a big cluster. Controls at 200% on a 390-high phone are no bigger
  than at 100% (the cluster already fills the height under Chat, as TWOM's does); window-sizes
  no longer expects growth. The Menu grid now stacks above windows (it was under an open phone
  window). EXP bar: TWOM's is thinner than the 9 px I kept (its share is about 1.4 to 2.3%, a
  poor measure), so it is not in the proportions test.
  _Top row, EXP bar, chat lines (8 November, the admin's seven points)._ `PhoneBars`/`PhoneBar`
  (`ui/Hud.tsx`): label box, 61/62 px bar, numbers outside in the bar's colour (HP orange
  `#f08c1e`) with an outline, 49 px between HP and MP; the bars no longer stretch (the `stats`
  slot is 520 wide and only stops short of the gold). Gold has its icon first. `ExpBar compact`
  is ten segments with the percent in its left end; the `exp` slot is `bl`, from the chat's left
  edge to `ARC_LEFT` short of the arc, 2 px up (`LOW` parts, `expMargin` in `useSlot`; the
  controls' own 12 px margin now rules their bottom). Chat lines 13.5/14 px. The banner and toast
  moved 3 px down; the page switch, arcs and chat button as before. `phone-hud.test.ts`
  measures every one of them at 844x390 and 740x360 and takes the comparison picture with five
  chat lines. The EXP bar's width is not compared to the reference's 0.84h: it runs to the arc,
  so it is as wide as the phone is.
  _Map coordinates (8 November, owner)._ On a phone in play the test server pill is replaced by
  `#map-coords` (`MapCoords` in `ui/PhoneHud.tsx`; `game/coords.ts` is set from the world's frame
  loop in tiles). Layout: `coords` slot under the bars; the bars moved up to the safe edge
  (`stats` dy 0, h 16), so the coordinates' text top is 0.075h. Tests: `touch` and the sweep
  use `#map-coords`; "has TWOM's proportions" checks centring, top, cap height and that walking
  changes the numbers; the comparison picture shows it. PC unchanged.

- **9 November (B2.19c).** The settings window by tab (branch `claude/b2.19c-settings`). Six
  tabs in `ui/Settings.tsx` (store `SettingsTab`): Graphics (full screen, frame rate,
  resolution, frame-rate overlay, depth blur, less shake, no flashes, low-memory mode moved from
  Sound), Sound (All sound, Music, Effects, Interface; mute in the background), Controls (the
  Keyboard/Mouse and Controller pages, Touch controls, Movement control, Controls size),
  Interface (Interface size, colours, theme, language, chat lines, Reset window positions,
  Install the app, Open the editor), Gameplay (names, badges, target rings, share my gear, and
  five "Coming soon" boxes that are disabled and unticked: damage numbers, monster HP bars,
  block trades, party invites, whispers) and Account (Switch character, which replaces the
  window's Exit foot; Log out; second password; authenticator state; trusted devices).
  _Sliders._ `SizeSlider` keeps a draft while the thumb is down and applies on release, so the
  window never moves or resizes during a drag; arrows, Home/End and the -/+ buttons apply at
  once. Sizes are in steps of 5 (`UI_SIZES`, `CONTROLS_SIZES`), so 75 is exact; a stored
  value off the grid (105 before) still reads as a size now, one such as 107 as 100.
  _Quest tracker._ The switch is the first row of the quests window (`#quest-show-tracker`, a
  tick box); Settings and `core.settings.show_tracker` are gone.
  _Language._ Off by default. `StringTable.playerLocales()`/`setPlayerLocales()` (SDK, core
  `CoreStrings`): the editor setting `playerLocales` (Settings, editor) is applied on start and
  on every save; `/api/strings` answers with only the default and those (that have text), so a
  French browser gets English until French is on the list, and the Interface tab draws the
  language list only with two or more. `strings.locales()` for the Text panel is unchanged.
  _Sound._ A new `interface` volume category (`AudioCategory`); nothing plays under it yet
  (no interface sounds exist). Surroundings and voices lost their sliders (not in the owner's
  list); they keep their volume and follow All sound.
  _Tests._ New `tests/e2e/settings-tabs.test.ts` (every listed setting once, in its tab only,
  on a computer and an 844x390 phone; coming-soon boxes disabled; both sliders dragged with the
  window's box checked at every step; 75 from the keyboard; Account tab). `settings-window`
  (one-language game in English with no choice, two with the choice), `window-sizes` (the switch
  at the top of the quests window, none in Settings), server and editor strings tests, and the
  old tab ids in about ten other e2e files were updated.
  _Not done._ There is no authenticator set-up screen in the client, so the tab shows only
  whether it is on.
  _Review (9 November, before release -5)._ Fixed, each with a test that fails without it:
  (A) Log out in the world never left it (the socket stayed open and others still saw the
  character): `logout()` now leaves the world first, as Switch character does; new
  `tests/e2e/log-out.test.ts` (a second player stops seeing her, the socket closes, the login
  screen has no world, the server says 401). (B) The tab strip scrolled sideways and showed a
  6 px sliver of Account: two rows of three now (`#settings-tabs`, a grid); every tab's box is
  checked inside the strip at 1280x720, 1920x1080 and an 844x390 phone at Interface 50 and 150.
  (C) The Interface volume did nothing: it shows as coming soon (disabled at 0,
  `data-soon-setting="volume.interface"`). (D) Windows overlapped one another (settings and
  quests at 1280x720 from Interface 130%; on phones the quests window under settings) and the
  HUD: `ui/window-arrange.ts` (with `ui/window-place.ts`, pure, unit-tested) places every window
  on opening in its own place when free, else the nearest free place beside the others, clear
  of the HUD where there is room (height cut to the free height); with no room the others move
  beside it or close (one window at a time); a phone always has one window at a time, across
  the top below the Menu button (which stays in sight and in reach); after a resize or a size
  change the front one keeps a place and the others take one or close; a HUD part a window
  still covers is hidden (`data-covered`). The settings window is one of the
  windows now (`useWindows.order`, `arranged`). The sweep checks every pair, windows included,
  and which windows are open at each size. (E) A drag left the focus on a size slider, so the
  arrows changed the size: the slider lets go of the focus when the pointer is released
  anywhere; tested by walking with the arrows after a drag. (F) The account was copied, not
  moved: the character list's Account card, Trusted devices, Log out and Set a second password
  are gone; the Account tab holds the email, password, sign-ins, second password,
  authenticator and trusted devices (strings in `SETTINGS_STRINGS`, the window's style), and
  the list's Account button (`#open-account`) opens it; `unlinkProvider` refreshes the account
  without leaving the screen; Link from the world leaves it first. The terms (consent) and
  account-being-deleted screens keep their Log out: it is the other answer to their question.
  (G) On a phone the touch settings come first in the Controls tab. (H) No language from the
  browser: the client asks `/api/strings/default` until the player picks one. (I) No Account
  tab when signed out. Also: the controller test drags a tile with the real mouse again (the
  slot scrolled to the top of the panel) and checks where each Down lands.
  `hud.test.ts`'s phone case still expected the EXP bar across the whole width, which B5.9h
  changed (it runs between the D-pad and the arc, as in TWOM): it checks that now.
  _Quick tier._ `packages/server-app` passes. `tests/e2e/bow.test.ts` (Kichi's dialogue
  covers the Action button), `m3.test.ts` (waits for a confirmation message B3.1f no longer
  shows with mail in log mode) and `deploy.test.ts` (the editor's default icon PNG under
  `/api/` counted as a wrong type) fail on code B2.19c did not touch; the admin checkout could
  not run them (its dependencies are not installed: `@mmorpg/auth-kit` missing).
  Found on the way and fixed: on a computer on a test server the "Test server" pill
  (`banner`, top right) was under the Settings button (`#top-menu`, older than B2.19c; the
  sweep did not measure it): the computer layout's `banner` stands 130 left of the corner,
  the pill at its right end, and the sweep measures `#top-menu` now. A window the player put
  somewhere keeps that place (B5.9e) unless another window is there; the HUD under it is
  hidden.
- **9 November (E19).** Skill levels say what each level does (branch `review/e19`, on the -5
  release). _Editor._ The Skills tab has a **Levels** section (`packages/editor/src/skills/
LevelsTable.tsx`, its rules in `levels.ts`): a row per level, 1 to Skill levels (moved here from
  "Cost and timing"), and plain-named columns from the Text table (`skills.column.*`): always
  Damage (%), Hits, Monsters hit, Range, MP cost, Cooldown (s), Cast time (s); each status's
  length and (with stat bonuses) amount, each heal's or shield's amount, Revive HP (%) for a revive
  and any `@column` already named; **Add a column** for every other column `castValues` reads.
  An empty cell is "same as above", shown grey (level 1: the skill's own); **Fill** sets level 1 and
  a change per level (a number or a percent of the level above, with **Stop at**); only set cells
  are saved and the table is cut to the skill's levels on save. Times are typed in seconds and kept
  in milliseconds. A heal's amount and a status's length and amount have "Changes per level"; on
  save a column some level sets is bound (`@buff_ms`, `@buff_percent`, `@heal_amount`; level 1
  gets the grey number) and one no level sets goes back to its number, so nobody types `@`. The
  table scrolls inside its own box (`isolation: isolate`, so the sticky Save bar stays on top).
  The editor now depends on `@mmorpg/module-skills` (devDependency, its new `./columns` export).
  _Engine._ `modules/skills/src/columns.ts`: `CAST_COLUMNS` (what `castValues` reads; its `pick`
  is typed to them), `COLUMN_FIELDS`, `ALWAYS_SHOWN`, `effectColumn`, `columnNameKey`; strings for
  every column (`max_targets` is now "Monsters hit", `windup_ms` "Cast time", and `*_ms` names have
  no unit: the window shows seconds). status-effects: `potency` on `status-effects.apply` and
  `ApplyOptions` (percent of the status's stat modifiers for that copy, kept on it; a refresh
  takes the new one, `replace_stronger` compares potency then time; ticks unscaled;
  `modifierValue`). No content shape changed, so no migration; old rows read as before. _Game._
  The skill window names every column and shows milliseconds as seconds ("Cooldown 1.5 s").
  _Tests._ `modules/skills/test/levels.test.ts` (each column read over its field; levels 1, 5, 10
  with fill-down for damage, monsters hit, a buff's bonus and length and a heal; old skills
  unchanged; publish refusals), status-effects potency tests, `packages/editor/test/
skill-levels.test.ts` (the table's rules against the server's `castValues`), and
  `tests/e2e/skill-levels.test.ts` (made and published in the editor, fits the Database window at
  its sizes, then in the game the window at levels 1, 2 and 10 and the casts: 1 monster for 12
  against 6 for 21, +10 STR for 30 s against +19 for 48 s). _Note._ The e2e uses two skills: a
  skill's effects go on whoever it hits, so a buff on the caster is a self skill, which hits no
  monster.

Hub admin review fixes (12 November): a one-time link is opened by its token only (an invitation number opens only an invitation made for that account); a member's open invitations end when they leave or are lowered below inviting, and an invitation is refused if its maker may no longer invite; mail host, port, encryption and From address are checked when saved; the game process looks at the vault's mail settings every 30 seconds (`CoreMailer.watchVault`); the Admin page tells a held-back owner what the role waits for; an invite link opened signed out survives the sign-in.

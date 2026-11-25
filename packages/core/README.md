# @mmorpg/core

The game server's kernel: the HTTP and socket servers, the tick scheduler, the module loader, the
database, and the platform services modules use (settings, secrets, audit, sessions).

## The local admin door (H1, H2c)

`src/local-admin.ts` is how the server app (packages/server-app) talks to the running game. It
exists only when `ADMIN_TOKEN` is set (24 characters or more). Every route answers a plain
**404** unless all of this holds, checked before the body is read:

- the request comes from a loopback address;
- it carries no proxy header (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`, `True-Client-IP`, `X-Client-IP`, `Via`, `Cdn-Loop`, `Cf-*` and a few more), so a tunnel or a reverse proxy never gets in;
- its `Host` is `127.0.0.1`, `localhost` or `[::1]` (with the game's port): a tunnel passes the public name and a rebinding page sends its own, so both are refused. A raw TCP tunnel (`ssh -R`) adds nothing at all: there the door rests on the token alone;
- it has `Authorization: Bearer <ADMIN_TOKEN>` (compared in constant time).

| Route                                | What                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /local-admin/announce`         | `{ text }` (1 to 500 letters): a line to everyone online                                                                                                                                                                                                                                                                                                                                                        |
| `POST /local-admin/save-game`        | `{ message? }` (H4b): saves the published game to GitHub through the editor's own command; a refusal is `422` with a sentence                                                                                                                                                                                                                                                                                   |
| `POST /local-admin/game-zip`         | (H4b) the published game as readable files in a zip                                                                                                                                                                                                                                                                                                                                                             |
| `GET /local-admin/secrets`           | `{ available, fields: [{ group, path, description, set, updatedAt, readable }] }`: every `secret()` field of every settings group. Never a value                                                                                                                                                                                                                                                                |
| `POST /local-admin/secrets/set`      | `{ group, path, value }`: sets or replaces a secret; `value: null` removes it. Answers the field's state                                                                                                                                                                                                                                                                                                        |
| `POST /local-admin/secrets/test`     | `{ group, path }`: tries a secret where that is possible and answers `{ ok, message }`                                                                                                                                                                                                                                                                                                                          |
| `GET /local-admin/sign-in`           | The sign-in providers' plain settings (`enabled`, `clientId`, Apple's `teamId`, `keyId`), each one's redirect address, the secret's state, and the public address. `available: false` when the game has no accounts module                                                                                                                                                                                      |
| `POST /local-admin/sign-in/settings` | `{ publicUrl }` or `{ provider, enabled?, clientId?, teamId?, keyId? }` (nothing else is accepted): saved as `server app` through `ConfigAdmin.save`, so the group's own checks apply (400 with `issues`). `publicUrl` is an http(s) address, or empty for "back to the default". The answer lists `clearedSecrets`: the secrets removed because a field they are bound to changed (the client id, Apple's ids) |

The secret routes go through the same `CoreConfigAdmin` as the editor's Settings screen
(`src/local-secrets.ts`): the same encrypted store (`core_secrets`, `SECRETS_KEY`), the same checks
(a path must be a `secret()` field, 1 to 16,384 characters), and an audit entry
(`settings.secret.set`, `.replaced`, `.cleared`) whose author is `server app` and whose data names
the field, never the value. They take a body of at most 20 KB (413 beyond it) and a limited number
of calls (429): 20 writes in 10 seconds, 60 reads in 10 seconds, 10 tests in a minute. Errors are
codes (`not_found` 404, `secrets_unavailable` 409 when the game has no `SECRETS_KEY`, `invalid` 400).

**Test** (`src/platform/secret-tests.ts`) runs inside the game, so the value never leaves it. It
knows two shapes. A module can give its own through `SettingsInfo.testSecret` (the editor's Save
to GitHub token: GitHub must accept it, it must see the repository and may write to it, and the
branch is looked up; it goes only to the API address the token is bound to). Otherwise a sign-in
provider's `clientSecret` beside `clientId` and `endpoints.tokenUrl`: an OpenID provider's
discovery document must name its issuer; then a token request with a code that cannot be valid
is sent, with the game's real redirect address. `invalid_grant` means the provider knows the
client id and secret; `invalid_client` means it does not (`invalid_request` is not taken for
success). Twitch and Facebook answer in their own shapes, so they are asked for an app token
(client credentials). Apple's key must parse as an EC P-256 private key, the team and key ids
must be set, and the request is signed the way a sign-in signs it. The answer is a sentence;
nothing the provider sent is echoed except a code from a short list.

Tests: `test/local-admin.test.ts`, `test/local-secrets.test.ts` (a fake provider on a local port),
and `modules/editor/test/settings.test.ts` (the editor's Settings screen and the door show the same
state).

## The website at the front of the address (W0w)

The server setting `website` ("Website at the front of this address", env `WEBSITE`, off by default, applies after a
restart) puts the game's own website at `/` and the game at `/play/`.

`src/net/site.ts` (`registerSite`, owner, 14 November: "an all new website") serves `packages/site` (found from
`siteDir` / `SITE_DIR`, else the repository's `packages/site`): `/` is its page with a strict Content-Security-Policy,
its files are under `/site/web/`, `GET /api/site/info` (public: the game's name, the Website settings group's tagline,
description, social links, news and newsletter, the status) and `GET /api/site/tools` (signed in: Editor and Painter for
a role with `editor.view`, Server for `game.transfer`) go through the kernel's own routes (`http.forOwner('site')`), the
game is at `/play/` (`/Play`, `/PLAY` and every old `/client` link redirect there with 301; the game's files stay at the
paths its pages ask for), the old `/account/*` links go to `/play/account/*`, and the settings group `website`
(`siteSettingsSchema`) is registered so the editor's Settings tab shows it. With it off no website route exists.
`ModuleContext.website` tells modules (emailed links, the app manifest, Play from here). Tests: `test/site.test.ts`,
`tests/e2e/site.test.ts`; packages/site/README.md has the pages.

`src/net/painter.ts` serves Painter at `/painter/` (the vendored app's own files, a generated `pixel-studio.config.json`,
`/Painter` redirected), whether or not the website is on; the config setting `painter` (env `PAINTER`, default on)
switches it off. All of Painter's paths (`PAINTER_SOURCE`, `PAINTER_FILES`, `PAINTER_MARKER`, the folder search) are in
`painter.ts`. `WebApp.only` limits an app to named top-level files. `ModuleContext.painter` tells modules whether it is
served.

### The owner's Server page (owner, 15 November)

`src/net/site-server.ts` (`registerSiteServer`) is the website's Server page for the owner (permission `game.transfer`),
as kernel routes under `/api/site/server`: `GET` (state, uptime, version, the previous one, players online, last backup,
which controls work), `/players`, `/log?after=<id>` (the newest 100 lines, then only newer ones), `/backups`,
`/releases` (`?refresh=1` checks again; a list older than five minutes is checked again by itself) and `POST /command`
(`{ cmd, args }`: `install.start`, `install.stop` with `confirm: true` and an optional `message`, `install.restart`,
`install.update` to a newer release only, `install.rollback` to the previous one only, `backup.now`, `backup.restore`,
`game.announce`). It asks the server app's control panel (`server-control.ts`, `PANEL_URL` and `PANEL_TOKEN`: this
computer only, the token never logged or sent to a browser); without one it answers 409 `no-panel`. A command from another
origin is 403 `csrf`; Launch and Stop need the website apart from the game (mode `hub`), else 409; Restore and Go back
need a fresh code from the account's authenticator in `x-two-step-code` (checked by the accounts module's `/totp/verify`,
each code once). Every command, done or refused, is written to the audit log as `site.server.command` with the account
and the outcome. Tests: `test/site-server.test.ts`, `tests/e2e/site-server.test.ts`,
`tests/e2e/site-server-whole.test.ts`.

### The website apart from the game (W0s2)

`SERVER_MODE` (config `mode`, environment only, default `single`) picks the process. **`hub`** (the front): `main.ts`
loads only the accounts (`HUB_MODULES`), the server serves the website and its Server page, does not tick, seed or
accept game sockets, and `src/net/hub.ts` passes every request it has no route of its own for to the game
(`passesToGame`: the front's own are `/`, `/site/`, `/hub/`, the website's `/api` requests and a module's registered
routes; `NEVER_PASSED` is `/local-admin`, `/metrics` and `/hub-link`), streamed, with the client's address in
`X-Forwarded-For` taken from the connection (`trustProxy` hops believed), WebSocket upgrades piped, and, while the game
does not answer, `offlinePage()` for a page and 503 `{ error: "The game is offline." }` for a call. `/hub/game-state`
and `/hub/healthz` are the front's. The website's facts come from the game over the link (offline while it is stopped).
The game is found at `gameUrl` (`GAME_URL`, for tests) or at the port the server app's panel reports
(`PanelStatus.gamePort`). **`game`**: every module as in `single`, no website routes (the front has them), the client at
`/play/` when the website is on, and `/hub-link/facts` (players online, version, the players, maintenance), answered
only to `hubToken` (`HUB_TOKEN`, shared by the front and the game). The accounts module runs in the front and the
connections and the other modules in the game, so the front passes `account.signed-in` and `account.disconnect` (a
reset, a deletion request, an untrusted device) to the game over `POST /hub-link/event` (`HUB_EVENTS`, hub token only);
the game re-emits the first and closes the connections for the second. The module context's `serverMode` lets a module
leave work to the game: accounts does not run its `purge-deleted` job in the front. The offline page has no link back
when the website is off. Tests: `test/hub.test.ts`.

The Kichi hub (hosting other creators' games: licences, hosted games, the claim link, the hub team and keys vault, the
Kichi account and Sign in with Kichi) is not on this branch (owner, 14 November: "1 game- just mine"); its tables are
dropped by migration `0012_drop_hub`. It is kept on the hub timeline's branch for a different project.

# Handover: branch `own-game` (our own MMORPG only, no hub)

Written 14 November 2026 for whoever works on this branch next. Read this first, then `docs/timeline-own-game.md`.

## 0. Latest decision (owner, 14 November, after this handover was written): a new website from scratch

"pretty sure I'm just gonna take the client editor and painter and have a new session just make an all new website
not utilizing the prebuilt slop chopped up."

This replaces the careful hub removal in step 2 below. What that means in the code (checked 14 November):

- **Keep:** the game client (`packages/client-web`, `client-core`, `render-core`), the editor (`packages/editor`),
  Painter (`packages/painter`), and what they cannot run without: the game server (`packages/core` kernel, `sdk`,
  `shared`) and the game's modules (`modules/*`). The client and editor depend on those modules and talk to that
  server, so the server stays.
- **Replace with a new website:** `packages/website` (no workspace dependencies, so it can go whole) and the
  server's website and hub code in `packages/core/src/net/` (`website*.ts`, `hub*.ts`, `games-control.ts`) and
  `platform/hub-admin.ts`, with their wiring in `server.ts`, `main.ts` and `config.ts`. Deleting whole files and
  cutting their wiring is much quicker than keeping parts of them; the line counts in section 8 show where the
  wiring is.
- **The new website** signs players and the team in through the accounts module's own sign-in (`modules/accounts`,
  without the Kichi account in `kichi-account.ts`), and links to the game, the editor and Painter.
- **Check before deleting:** `packages/agent`, `server-app`, `licence`, `signer` and `auth-kit` (install, update,
  backups and release signing may still be needed by one game; the licence and hub parts are not).

### Done in this step (14 November): the new website

- **Built:** `packages/site` (`index.html`, `site.css`, `site.js`, `assets/` with the credited hero picture and pixel
  font, `README.md`): home (name, tagline, Play, status, description, news, community links, newsletter), news, sign in
  (two-step code, trust this device, Google and the other providers), sign up, forgot password, the account page
  (confirmed or not, resend, keep a deleting account, accept changed terms, Play, sign out, Team section with Editor and
  Painter for `editor.view`) and the four pages the account mails open. Strict CSP, no inline script, text only.
- **Server:** `packages/core/src/net/site.ts` (`registerSite`, `GET /api/site/info`, `GET /api/site/tools`, settings
  group `website` for the editor's Settings tab), wired in `server.ts` for `website` on, mode `single`, no licences
  (`SITE_DIR` / `siteDir` in `config.ts`). The release zip ships `packages/site` (`tools/server-app/build.mjs`).
- **Tests:** `packages/core/test/site.test.ts`, `tests/e2e/site.test.ts`, `tools/server-app/site-files.test.ts`; the
  old single-game website tests were updated or deleted (the commit message lists them).
- **Done 15 November:** the front process (server mode `hub`, what the server app and the VPS install run) serves the
  new website too, and the owner runs the live server from it: **Run the server** on the account page opens the Server
  page (`packages/core/src/net/site-server.ts`; owner, 15 November: "On the new website"). The old Server tab, Admin and
  Machine tests went with the old pages; `tests/e2e/site-server-whole.test.ts` proves Launch, Stop, Restart, announce,
  backups, log and restore with the real server app.
- **Done 15 November (step 2, PLAN OG2):** the old website (`packages/website`, `net/website*.ts`), the hub's hosting
  (`hub-games`, `hub-licences`, `hub-capacity`, `hub-claim`, `hub-front`, `hub-oidc`, `hub-roles`, `games-control`,
  `launch-check`, `platform/hub-admin.ts`), the Kichi account and Sign in with Kichi (accounts module), the server app's
  hosted games and claim link, the agent's hub options and the installer's `--hub` are gone; the hub's tables are dropped
  by core migration `0012_drop_hub`. `net/hub.ts` stays: it is the front process that keeps the website up while the game
  is stopped (server mode `hub`). The mail server is set in the editor's Settings (Server, Mail) now that the keys vault
  is gone. The installer refuses `--hub` and stops on a machine still set up as the hub (docs/vps.md "From the hub to
  your own game").
- **Left:** the dead Kichi buttons and branches in the game client (`GameScreens.tsx`, `Settings.tsx`) and the editor
  (`App.tsx`): the server never offers them now; removing them is a UI change and needs the layout sweep. Then step 3,
  the switch of the live server (PLAN OG3).

## 1. What this branch is

The owner, 14 November:

- "let's say we stop hosting others. We focus only on our own game, keeps our suite for me to use. No longer have
  hub- only game website . Only players- no creators other than team members for my game."
- "Basically simply it all, 1 game- just mine. No one else. Making our own mmorpg"
- "I want it cleaned up. So much of the current ia broken it doesnt make sense tonme"
- "Make all new branch- dont make this the main"

So:

- **This branch, `own-game`**: one game, the owner's own. The hub code is removed, not kept switched off.
- **Update (owner, 14 November: "Own game- the other is to be saved for a different project"): `own-game` is now the
  main line.** All new work, content creators' and workers' included, starts from it. `claude/new-session-wqq51f` is
  saved, untouched, for a different project. The owner's admin account changed the same day (`tools/content-guard.mjs`): only the new account is admin
  (owner, 14 November: "Only you").
- **The main branch, `claude/new-session-wqq51f`**: stays the hub timeline, untouched. Never push this work there
  and never merge this branch into it unless the owner says so.
- Branched from main at commit 6a74c6c.

## 2. The design (the whole of it)

- **One game: ours.** No other creators, no hub, no hosting, no licences, no plans.
- **One address.** The game's website at `/`, the game at `/play`, the editor at `/editor/` and Painter at
  `/painter/` for the team.
- **One account system: the game's own.** Players and the team sign up on the game's website: e-mail and password,
  two-step, Google and the other sign-in providers. No Kichi hub account.
- **The team, by role.** The owner names the team's roles and ticks what each may do (edit, paint, website,
  server, GM tools, moderation, players).
- **One server, one database, one engine version.** Updated from the admin panel; players get a countdown and are
  sent out before an update (game maintenance, PLAN H4d).
- The website stays up while the game is stopped (as W0s2 already does).

**The address: kichicreator.com** (owner, 14 November: "Yes, use kichi creator."): the game's website at
`https://kichicreator.com/`, the game at `/play`, the editor at `/editor/`, Painter at `/painter/`. No subdomains.

## 3. What already works for this

Before the hub, the engine ran exactly this way, released in server-2026.11.11-3 (`docs/server-app.md`):

- the website at the front of the address, with the game's own sign-in (W0w);
- Your games for the game's own team, with Editor and Painter links by role (W0x);
- the Server tool: Launch, Stop, Restart, Announce, backups, players, log (W0s1, W0s2);
- the website staying up while the game is stopped (W0s2);
- the game's own accounts, two-step, Google and other providers (B3.1c).

`tools/vps/install.sh` without `--hub` installs this on a VPS (`docs/vps.md`).

## 4. The work, in order

### Step 1: docs on this branch

- `CLAUDE.md`: replace the rule that points at `docs/rules-hub-and-games.md` with one that points at
  `docs/timeline-own-game.md` (rewritten as this branch's rules: section 2 above).
- `docs/rules-hub-and-games.md`, `docs/infrastructure.md`, `HANDOFF.md`: remove, or mark "hub timeline, not this
  branch".
- `docs/PLAN.md`: mark the hub rows dropped (`[-]`, which the percentage does not count): H4f to H4h, H5 to H8,
  H9, H10a, H10b (keep its roles part as a new row), H10d, H10e, H10g to H10j, H10l to H10n, K-hub rows, W0n, W0s.
  Keep: W0y (the game's own website), H10c (editor fixes), H10f (website stays up, maintenance notice), H10k
  (newsletter link), H4d (game maintenance), B and E rows (engine, editor). Add rows for steps 2 to 7 below.

### Step 2: remove the hub code (the big one)

Measured on 14 November. **The hub code is tangled into the single-game website code**, so map every import
before deleting anything, and keep each piece the single game still uses.

| Area                 | Files                                                                                                                                                                                                                                                                               | Size                        | Notes                                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hub server           | `packages/core/src/net/hub.ts`, `hub-front.ts`, `hub-oidc.ts`, `hub-games.ts`, `hub-licences.ts`, `hub-claim.ts`, `hub-capacity.ts`, `hub-roles.ts`, `hub-admin-strings.ts`, `games-control.ts`, `website-games.ts`, `website-hosted.ts`, `packages/core/src/platform/hub-admin.ts` | about 4,950 lines           | Imported by `server.ts`, `main.ts`, `website.ts`, `website-server.ts`, `website-creator.ts`, `website-accounts.ts`, `website-admin.ts` (see the import map below) |
| One Kichi account    | `modules/accounts/src/kichi-account.ts`, the Kichi provider in `sign-in.ts` and `sign-in-routes.ts`, `index.ts` wiring                                                                                                                                                              | about 700 lines plus wiring | The game's own sign-in stays                                                                                                                                      |
| Server app and agent | `packages/agent/src/*` (5,271 lines in all; only the multi-game and hub parts go), `packages/server-app/src/panel.ts` hub routes                                                                                                                                                    | to measure                  | The single game still needs the agent for install, update, backups and Launch/Stop                                                                                |
| Installer            | `tools/vps/install.sh` `--hub` path, `tools/vps/install-hub.test.ts`                                                                                                                                                                                                                | to measure                  | Keep the single-game install                                                                                                                                      |
| Website (hub pages)  | `packages/website/src/pages/hub-admin.js`, `staff-hub.js`, `staff-tools.js`, `join.js`, `showcase.js`, `players.js`, and the hub parts of `panel.js` and `game.js`                                                                                                                  | about 1,900 lines           | `panel.js` and `game.js` also serve the own game's Your games and Server tool: keep those parts                                                                   |
| Tests                | e2e `hub-*.test.ts` (10), `login-kichi-layout.test.ts`; unit `packages/core/test/hub-*.test.ts` (9), `website-games.test.ts`                                                                                                                                                        |                             | Keep `creator-hub.test.ts`, `server-tab`, `website`, `web-apps` and the other single-game e2e files, updated                                                      |

Import map (who imports each hub file, outside tests):

- `hub`: `server.ts`, `main.ts`
- `hub-front`: `hub.ts`, `website-games.ts`, `hub-games.ts`
- `hub-oidc`: `website.ts`, `website-hosted.ts`, `server.ts`
- `hub-games`: `website-creator.ts`, `website.ts`, `website-hosted.ts`, `hub-claim.ts`, `website-games.ts`,
  `website-server.ts`, `games-control.ts`, `server.ts`
- `hub-licences`: `hub-capacity.ts`, `website-games.ts`, `hub-games.ts`
- `hub-claim`: `website.ts`, `server.ts`
- `hub-capacity`: `games-control.ts`, `hub-games.ts`
- `hub-roles`: `website-creator.ts`, `website-admin.ts`, `website-games.ts`, `platform/hub-admin.ts`
- `hub-admin-strings`: `website-accounts.ts`, `website-admin.ts`
- `website-games`: `website-accounts.ts`, `website-creator.ts`, `website.ts`
- `website-hosted`: `website.ts`, `website-games.ts`
- `website-creator`: `website.ts`
- `games-control`: `server.ts`
- `kichi-account`: `modules/accounts/src/index.ts`, `sign-in-routes.ts`
- `server.ts` reads `config.hubFront` (lines around 588 to 750) and `config.ts` has the `HUB_*` settings.

How to do it safely:

1. Remove one area at a time, from the outside in: hub website pages and hub e2e tests first, then the hub routes
   in `website.ts` and friends, then `hub-*.ts`, then the Kichi account, then the agent's multi-game parts and the
   installer's `--hub`.
2. After each area: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and the unit tests of what changed
   (`pnpm vitest run <paths>`). Commit each area on its own.
3. At the end: the single-game e2e files (`creator-hub`, `server-tab`, `website`, `web-apps`, `login-*`, the
   play tests) and the HUD layout sweep, built first
   (`NODE_ENV=production pnpm --filter @mmorpg/client-web build`, then the editor's).
4. Keep `docs/server-app.md` and `docs/vps.md` true as code goes.

### Step 3: switch the live server

The VPS (kichicreator.com, Contabo, 85.239.245.137) runs as a hub with one hosted game, AoK, made on 14 November
(no players yet). Once this branch is released: back up, run the installer without `--hub` (a fresh install is
simplest), and the owner signs up on the game's website as its admin.

### Step 4 onward

1. The game's own website at `/` (the game website app, `packages/website/game.html` and `src/gamesite/`; the
   unreviewed `worker/gsite` branch has a start, made for the hub: take only what fits one game).
2. Team roles: the owner names roles and ticks permissions.
3. The editor: fits a phone in landscape; account and server settings only for the roles that should see them.
4. Game maintenance with a countdown before updates (H4d).
5. The game's own forum and community on its website.
6. Then the game itself: the engine and content rows of `docs/PLAN.md`.

## 5. Rules that still hold here

From `CLAUDE.md`, unchanged:

- spend as little of the owner's money as the work allows; no extra sessions or agents beyond the work in hand;
- run the checks before pushing (typecheck, lint, format, the tests of what changed);
- nothing ships without being checked like a release; the layout sweep for any UI change;
- never draw art in code; never commit secrets;
- every report to the owner gives percentages.

## 6. Money and access (14 November)

- The owner's Claude plan was at 94% until Wednesday 8 pm PST.
- The owner's Anthropic API credit is used up, so the GitHub builder (`worker-builder.yml`) cannot run.
- The session that wrote this handover lost its admin rights earlier that day; it only wrote docs and created
  this branch.

## 7. Progress

With the hub rows marked dropped in docs/PLAN.md, 158 of 280 engine rows were done on 14 November: about 56%.

## 8. Measured before step 2 (14 November, last minutes of the session)

Lines that mention the hub, Kichi or licences in the files the single game shares with the hub (each needs
reading, not blind deletion):

| File                                        | Lines                                                     |
| ------------------------------------------- | --------------------------------------------------------- |
| `packages/core/src/server.ts`               | 130 (first at 45; the hub front wiring around 588 to 750) |
| `packages/core/src/net/website.ts`          | 115                                                       |
| `packages/core/src/config.ts`               | 63 (the `HUB_*` settings, 44 to 135 and 372 onward)       |
| `modules/accounts/src/index.ts`             | 60                                                        |
| `packages/agent/src/game.ts`                | 58 (the hub and Kichi environment, 26 to 160)             |
| `packages/core/src/net/website-admin.ts`    | 49                                                        |
| `packages/core/src/net/website-server.ts`   | 46                                                        |
| `packages/core/src/net/website-creator.ts`  | 31                                                        |
| `packages/core/src/net/website-accounts.ts` | 30                                                        |
| `packages/server-app/src/panel.ts`          | 30                                                        |
| `modules/accounts/src/sign-in.ts`           | 30                                                        |
| `modules/accounts/src/sign-in-routes.ts`    | 29                                                        |
| `packages/agent/src/agent.ts`               | 4                                                         |
| `packages/core/src/main.ts`                 | 3                                                         |

Some of these words are the single game's own (its website's "licence" text, its own sign-in providers): keep
those.

Switching the live server (step 3), with the installer's own options (`tools/vps/install.sh --help`): back up,
then on a fresh Ubuntu 24.04 VPS, or after clearing `/var/lib/kichicreator` and the `kc-*` accounts as on 14
November, run as root `bash install.sh --domain kichicreator.com --email <the owner's email>` with no `--hub`.
`--dry-run` first prints every step and changes nothing. The owner types the e-mail in themselves; it never goes in
the repository.

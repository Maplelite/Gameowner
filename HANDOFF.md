# KichiCreator: handoff

> **Two timelines (owner, 14 November).** The plan in force is the hub (`docs/rules-hub-and-games.md`). A separate
> scenario, our own game only with no hub, is written in `docs/timeline-own-game.md`; nothing changes until the owner
> picks it.

Written 14 November 2026 for whoever takes over: a developer or another AI tool. It is self-contained; you
do not need the previous session's history. Everything here was checked in the code or on the live server
on 14 November, unless it says "not checked".

**Read `docs/rules-hub-and-games.md` and `docs/infrastructure.md` (every address, screen, data store and flow, with what is built) before changing anything.** It is the owner's rules for how the hub,
the accounts and the games fit together. Most of the past week's breakage came from code that broke those
rules while its own tests passed.

---

## 1. What this is

KichiCreator is an engine for making browser MMORPGs (pixel art, phone and PC). It has:

- a game server;
- a web game client;
- an editor for game content;
- Painter, a pixel-art tool;
- a hosting **hub** where creators make and run games under one domain (kichicreator.com).

It is a TypeScript monorepo (Node 22, pnpm 10, PostgreSQL 16).

The owner's goal is the engine and the hub. The test game in `modules/opening/` only exists to prove that
the engine works.

## 2. How the pieces fit (the model the code must follow)

```
kichicreator.com            -> the HUB process (hub front, port 8080 on 127.0.0.1, behind Caddy)
                               hub website + Kichi accounts + creator console (#/app) + Admin
<slug>.kichicreator.com     -> proxied by the hub front to THAT GAME's own process (its own port);
                               owner, 14 November: each game is its own server that connects to the hub,
                               so a game must answer while the hub is down (fault 11)
                               the game's website at /, client at /play (today also editor and Painter;
                               owner, 14 November: they move to the hub, see below)
```

- **Owner's decision, 14 November: one editor and one Painter, at the hub** (`kichicreator.com/editor/` and
  `/painter/`), each opening the game picked in Your games and saving through that game's server into its
  own database; Your games shows on each game only the options the person's role allows (Server, Edit,
  Paint, Website, Admin, Play). Today they are served from each game's address: moving them is open work.
- **Each game its own engine version (owner, 14 November: "Each game uses their own engine- they dont have to be up to date with hub version or latest version").** Not built: today the
  hub and every hosted game run the machine's one release, and Admin, Machine updates them all at once
  (fault 3).
- **Every game is hosted on the hub; none runs outside it** (owner, 14 November: "No games are run outaide of hub"). Self-host licences
  and builds (PLAN H7q, H8d) are dropped; the published app still offers a game on its own (PLAN H10h).
- **Each game has its own database and its own process.** A game edits only its own tables; what it has of the
  hub's activities (friends, guilds, news) is its own copy in its own tables (owner, 14 November:
  "1 account- for everything. Games only edit tables for their specific games. Tables for games and actions fir games are cleaned and repeated from kichi hub activities.").
  The hub's forum lists every hosted game's subforum, kept in the hub's forum and tables, where the game's
  moderators have privileges in their own subforum only; a game's website opens on its own subforum, with
  a way back up to the hub's (owner, 14 November; `docs/rules-hub-and-games.md` section 3).
  - The process is started by `packages/agent` under `systemd-run --scope`, with its own system account
    `kc-<install id>`.
  - Everything is kept under `/var/lib/kichicreator` on the server.
- **One Kichi account (built 14 November, "KACC").** Accounts live only at the hub.
  - On sign-in the hub sets a shared cookie for the games domain: `__Secure-kichi_sso`, with
    `Domain=kichicreator.com`.
  - A game asks the hub who that is, server to server: `POST /hub/kichi/session`, authenticated with the
    game's client id and secret.
  - The game then keeps only a thin row of its own for that person: characters, items, role. No password,
    and no two-step of its own.
  - Code: `modules/accounts/src/kichi-account.ts`, `modules/accounts/src/http.ts`,
    `packages/core/src/net/hub-oidc.ts`.
  - Design notes: `modules/accounts/README.md`, section "One Kichi account".
- **Caddy** gives certificates on demand. It first asks the hub (`/hub/tls-ask`), which says yes only for the
  apex, `www`, and live games.

## 3. Repository map

| Path                                                      | What                                                                                                                                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core`                                           | The server: kernel, HTTP, websocket, settings, the hub (`src/net/hub*.ts`), the websites (`src/net/website*.ts`)                                                                     |
| `packages/website`                                        | Browser apps: `index.html` (the hub's site and creator console) and `game.html` with `src/gamesite/` (a game's own website)                                                          |
| `packages/client-web`, `client-core`, `render-core`       | The game client                                                                                                                                                                      |
| `packages/editor`, `packages/painter`                     | The editor and Painter web apps                                                                                                                                                      |
| `packages/agent`, `packages/server-app`                   | The server app: installs, games, updates, backups, its control panel                                                                                                                 |
| `packages/sdk`, `shared`, `auth-kit`, `licence`, `signer` | Module SDK and shared libraries                                                                                                                                                      |
| `modules/*`                                               | Game-engine modules (accounts, combat, skills, items, ...); `modules/opening` is the test game                                                                                       |
| `tests/e2e`, `tests/integration`                          | Chromium end-to-end tests and integration tests (vitest)                                                                                                                             |
| `tools/`                                                  | CLIs: db, release tests, module lint, LPC art import, server-app build                                                                                                               |
| `.github/workflows`                                       | `ci.yml`, `release-check.yml` (full test run), `server-app-release.yml` (publishes a release), `worker-builder.yml` (AI builder on an Anthropic API key; see 8), `content-guard.yml` |
| `docs/`                                                   | `PLAN.md` (all work rows), `rules-hub-and-games.md`, `vps.md` (server guide), `developer-quickstart.md`, `architecture.md`                                                           |

## 4. Run and test locally

- **Set up:** `pnpm install`, then `pnpm dev`. That starts Postgres in Docker, the server, the client and the
  editor. Details: `docs/developer-quickstart.md`.
- **Checks before any push:** `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and the unit tests of what
  changed (`pnpm vitest run <paths>`).
- **Test database:** set `TEST_DATABASE_URL`, or write a URL into `.test-database-url` at the repository
  root. Never run unit tests and e2e tests at the same time against one database: the unit run drops the
  e2e's tables.
- **End-to-end tests:**
  1. Build first:
     `NODE_ENV=production pnpm --filter @mmorpg/client-web build && NODE_ENV=production pnpm --filter @mmorpg/editor build`.
  2. Then run them:
     `TEST_RELEASE_BUILT=1 TEST_SCOPE=e2e TEST_PART=parallel|serial pnpm vitest run tests/e2e/<file>`.
- **`*.kichi.localhost` names:** the hub tests use them. Some Linux containers cannot resolve them from Node;
  add them to `/etc/hosts` there (for example
  `127.0.0.1 kichi.localhost alpha.kichi.localhost beta.kichi.localhost mossgate-realm.kichi.localhost`).
  GitHub's runners resolve them.
- **Known slow-runner failures on GitHub, which pass locally:**
  - CPU frame-time budgets: frame-rate, combat-screen, atmosphere;
  - 10 s browser-close hook timeouts;
  - 30 s page loads in hub-launch-stop;
  - controller double cast;
  - test-characters at 20 s;
  - story-play.

  Every other failure is real.

## 5. Release and deploy

1. **Full test run:** `release-check.yml`, with input `ref` set to the commit or branch.
2. **Publish:** `server-app-release.yml`, with inputs `version` (for example `server-2026.11.14`) and
   `notes`. It publishes to the public repository `maplelite/kichicreator-releases`.
3. **First install on a fresh Ubuntu 24.04 VPS:**
   `curl -fsSL https://github.com/maplelite/kichicreator-releases/releases/latest/download/install.sh | bash -s -- --hub --domain kichicreator.com --email <email>`.
   It prints a hub claim link.
4. **Run again:** running the installer again only updates the install; data stays. `--reinstall` also keeps
   data.
5. **Update:** the hub, Admin, Machine, Update. It asks for a two-step code.
6. **Wipe** (no option for it in the installer):

   ```
   systemctl stop kichicreator; pkill -f /var/lib/kichicreator; rm -rf /var/lib/kichicreator
   ```

   Then remove the `kc-*` accounts (`userdel`) and install again.

## 6. What is live (14 November)

- **Server:** kichicreator.com on a Contabo VPS (`vmi3751790`, IP 85.239.245.137). Version server-2026.11.14,
  installed fresh at about 6:15 am PST after a wipe.
- **Hub:** claimed by the owner. Two-step is on. Brevo SMTP is in Admin, Keys and secrets.
- **Games:** one, AoK, at aok.kichicreator.com.
- **Leftover:** a hand-made systemd drop-in, `/etc/systemd/system/kichicreator.service.d/hub.conf`, may still
  be there from 13 November. It is not needed. Check it before changing the service. (Not checked after the
  wipe.)

## 7. Open faults, in order of priority

### Fault 1. A game's address shows the hub (blocker)

**What happens:**

- aok.kichicreator.com shows the hub's front page ("Play games made by players", "Browse all games", "Make a
  game", Spotlight).
- aok.kichicreator.com/#/app/... shows the owner's whole creator console.

**What the owner wants:** every game gets its own customizable website, with nothing of the hub on it except
the Kichi sign-in.

**Cause:** `registerWebsite()` in `packages/core/src/net/website.ts` serves `packages/website/index.html` (the
hub's app) at `/` on every server with a website. The game website app (`packages/website/game.html`,
`src/gamesite/`) exists, but no server serves it, and it reads `/api/sites/current`, which game servers do
not have.

**Work in progress:** branch `worker/gsite`, built by an AI builder from the brief
`docs/admin/worker/gsite.md`.

- 10 commits, 23 files, about +2,060 lines.
- The commits say: a game's address serves the game's own website; its data and Website tab come from the
  game's own server and database; the console is only at the hub; new e2e tests.
- **Unreviewed, not merged, not run by anyone but the builder.** Review it line by line against the rules
  file, then run the e2e files it touches, before merging. Do not merge it unread.
- It was built before most of the rules in `docs/rules-hub-and-games.md`. Known so far: its game-website
  Account page (`packages/website/src/gamesite/account.js` on that branch) shows the player's e-mail, which a
  game may no longer keep (fault 10).

### Fault 2. New game showed a game password (fixed, not released)

The hub's "Make your game" result showed "Your account in the game" with a made-up password. It is removed
in commit `26eff16` on `claude/new-session-wqq51f`. The unit tests and the hub-licences e2e pass. It goes
out with the next release.

### Fault 3. A hosted game stays offline after an engine update; every game shares the hub's engine

**The rule now (owner, 14 November): "Each game uses their own engine- they dont have to be up to date with hub version or latest version".** A hub update must leave every game as it is, on
its own version, running. A game is updated only from Your games, the game, Server. Today every hosted game
runs from the machine's one app folder (`appDir`, `packages/agent/src/agent.ts`, given to every install), and
the update at Admin, Machine swaps that folder for all of them (`packages/agent/src/update.ts`). The fix
keeps every version's app folder side by side (owner, 14 November: "We create LTS versions- however once we move on we no longer update previous. For latest features and fixes must update. It can keep all versions."; today only `app` and
`app.previous`), gives each game its own version, adds a per-game Update, and
keeps the hub working with older games (the Kichi sign-in API, Server controls, and the editor and
Painter of each version: `docs/infrastructure.md` section 8).

What the owner saw: after server-2026.11.14 was installed over 2026.11.13-3, the game showed "This game is offline right now"
for more than 20 minutes, and its card kept the old version. **Not diagnosed.** Start at:

- `packages/agent/src/install.ts` and `game.ts`: how games are started, and `ENGINE_VERSION`;
- the hub's restart of hosted games after an update.

### Fault 4. The hub's game page has no Launch, Stop or Restart

Games, the game, Overview says "Server controls work when the game runs from KichiCreator Server." for a
game the hub itself runs (seen on a freshly made game, AoK, too). The page shows that text when the
game's `control.available` is false (`packages/website/src/pages/game.js`, `unavailable`). Two paths in
the code lead there; which one happens live is **not checked**:

- **`control` is null.** `controlOf` in `packages/core/src/net/hub-games.ts` returns null when the host has
  no `control` for the install or the install is `main`. The host's `control` comes from `panelGames` in
  `packages/core/src/net/games-control.ts`, built only when the hub process has the server app's panel
  address and token (`panelAddress(config.panelUrl) && config.panelToken` in `packages/core/src/server.ts`).
- **The server app did not answer the status call.** `website-server.ts` (around line 263) sets
  `available: false` when the status request is `silent`; the server app's route is
  `GET /api/games/status` in `packages/server-app/src/panel.ts`.

On the server, check which one it is: the hub process's environment for the panel address and token, and
`journalctl -u kichicreator` around a load of the game page. Then fix it, with an e2e on a hub with a real
hosted game.

Faults 3 and 4 have a brief, `docs/admin/worker/h4f.md`, which also asks for
`tests/e2e/rules-hub-and-games.test.ts`: one e2e that walks every rule of the rules file on a real hub with
two games. Nothing is built for it yet.

**Done means:**

- all four faults fixed;
- the rules e2e and the hub e2e files (`tests/e2e/hub-*.test.ts`, `website`, `web-apps`, `server-tab`,
  `login-kichi-layout`) pass;
- one release;
- then, on the live site with a newly made game:
  - its address shows only its own website;
  - `#/app` there shows no console;
  - signed in from the hub with no second sign-in on its site, `/play`, editor and Painter;
  - Launch, Stop and Restart work on the hub's page for it;
  - after an engine update the game comes back by itself.

## 8. Money and access

- **The owner's Anthropic API credit is used up**, so `worker-builder.yml` (an AI builder that uses the key
  in the GitHub environment "Builder") fails with "Credit balance is too low". Do not re-run it without the
  owner's say-so.
- **No secrets are in the repository.** Keep it that way.
- The owner's e-mail must not appear in the repository.

### Fault 5. The editor on a phone in landscape cannot be used

Owner's screenshot, 14 November, aok's editor on a phone held sideways:

- the top bar says "The editor opens from the game app." (an install hint shown when the game is installed
  as an app: `InstallApp` in `packages/editor/src/pwa/index.tsx`; it should not show in the top bar);
- the top bar, tabs, map list, map toolbar, the "3D view" row and the tool row fill the whole screen, so the
  map canvas is not visible at all;
- two publish buttons ("Publish to live game" and the map's "Publish") with no difference explained;
- the owner's e-mail in the top bar, cut off.

Fix so the map is the main thing on every supported screen size, with the layout sweep test extended to the
editor at phone sizes.

### Fault 6. A game's editor shows account settings

Owner's screenshot, 14 November, aok's editor, More, Settings, Accounts: "Min password length", "Require
verified email" and more. Owner: "Why does the editor have account info? Password length? They're just a
game". Under one Kichi account a hosted game has no passwords, sign-up or e-mail checks of its own; those
belong to the Kichi account at the hub. The editor's Settings page lists every module's registered settings
(the accounts module's group is still registered for every game, from before one account). Leave the
Accounts group, and any other account or sign-in setting, out of a hosted game's editor; they exist only at
the hub. Check every other settings group in a hosted game's editor against `docs/rules-hub-and-games.md`
the same way.

## 7b. Code audit of the current build against the rules (14 November)

Read-only audit of `claude/new-session-wqq51f`, with no test runs. Each item names its evidence.

### Fault 7. Much of the hub's console and website answers "not yet" (501)

`NOT_YET_NAMES` in `packages/core/src/net/website.ts` (line 128 on) lists about 60 requests of the hub's
website app that the server answers with 501 `not_yet`. The app still shows the screens that use them.

| Area                      | Requests that answer 501 `not_yet`                                                                                                                                    | What fails on screen                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| A game's Website tab      | `siteDraft`, `saveSiteDraft`, `publishSite`, `discardSiteDraft`, `siteNewsAdmin`, `saveSitePost`, `deleteSitePost`, `setSiteImports`, `decideNews`, `siteSubscribers` | Nothing in it saves or publishes                                                          |
| A game's public site data | `site`, `siteNews`, `siteNewsItem`, `siteWiki`, `siteWikiPage`, `saveWikiPage`, `siteRankings`, `subscribe`, `siteSignIn`, `returnUrl`                                | The game website app (`game.html`) has no data                                            |
| Game page                 | `gameProfile`, `saveProfile`                                                                                                                                          | The "Game page" tab; the "listed on the hub" switch on a game's tile (`panel.js` line 39) |
| Team                      | `members`, `invite`, `updateMember`, `removeMember`                                                                                                                   | The creator Team page; no way to give anyone a role in a game                             |
| Domains                   | `domains`, `addDomain`, `checkDomain`, `removeDomain`                                                                                                                 | The Domains tab                                                                           |
| GM tools and moderation   | `gmState`, `gmAction`, `modReports`, `modAction`, `modPlayer`                                                                                                         | The GM tools and Moderation tabs                                                          |
| Players' side of the hub  | `myProfile`, `saveMyProfile`, `publicPlayer`, `myGames`, `favouriteGame`, `rateGame`, `lumens`                                                                        | Profiles, favourites, ratings, Lumens                                                     |
| Plans and payments        | `subscription`, `setExtraSeats`, `previewChange`, `changePlan`, `cancelPlan`, `redeemGift`, `invoices`                                                                | Plans and payments (parked by the owner)                                                  |
| Other                     | `machines`, `enrolmentCode`, `removeMachine`, `confirmMachine`, `licences`, `downloads`, `download`, `activity`                                                       | Machines, the licences list, downloads, activity                                          |

Each screen should either be hidden until it is built or be built (`docs/PLAN.md` has rows for most). Never
show a control that cannot work. The `worker/gsite` branch may answer some of the site requests: check it.

### Fault 8. A hosted game's editor shows the machine's server settings

The editor's Settings page lists every registered group plus the "Server" group (`groups()` in
`packages/core/src/platform/config-admin.ts`). The Server group is `serverSettingsSchema` in
`packages/core/src/config.ts`. Its fields: `minClientBuild`, `maintenance`, `hub`, `mail` (with a mail
server password secret), connection and rate limits, `trustProxy`, `maxPayloadBytes`, `tickRate`,
`overload`, `interest`, `writeBehindMs`, `resetClock`, the session heartbeat, `logLevel` and
`defaultLocale`.

For a game the hub hosts, the hub's config, the mail server, `trustProxy`, the rate limits and the engine's
tuning are the machine's, set at the hub, and should not be in a creator's editor. Changing `trustProxy` or
the rate limits from a game's editor is also a security risk: review it with the strongest care. Decide with
the owner which settings, if any, a creator may change for their own game (for example `maintenance` or
`defaultLocale`). Same family as fault 6.

### Fault 9. Only the creator has a role in their game

On a Kichi sign-in the hub tells the game only `admin: caller.game.ownerAccountId === person.id`
(`packages/core/src/net/hub-oidc.ts`, the `/hub/kichi/session` answer), and the game makes that one person
admin (`accountFor` in `modules/accounts/src/kichi-account.ts`). With the Team requests at 501 (fault 7),
there is no working way to give another person a role (designer, GM, moderator) in a game. The rules say a
game keeps "the account's role in that game". Where those roles are set, at the hub's console, is for the
owner to confirm.

### Fault 10. A game keeps a copy of each player's e-mail

Owner, 14 November: "Why does the game ever need someone's email? All hub activities like editi g are done from kichi hub account per game." A game must keep no e-mail: it knows a player by the Kichi id, and the name,
"e-mail confirmed" and every account mail come from the hub (`docs/rules-hub-and-games.md` section 2). Today
the game copies the hub's e-mail into its own row at every sign-in, because:

1. The game's accounts table still comes from when each game had its own sign-up: every row must hold an
   e-mail, unique per game (`accounts_accounts.email NOT NULL`, `modules/accounts/src/migrations.ts`). The
   game's row for a Kichi account fills it with the hub's e-mail (`accountFor` and `thinRow`,
   `modules/accounts/src/kichi-account.ts`).
2. The creator's own game account is found by e-mail the first time they open their game (`accountFor`).
   The Kichi id is enough.
3. The signed-in person's name in the game is their e-mail (`name: session.email`,
   `modules/accounts/src/service.ts`). It should be their Kichi name.
4. The game's own account mails are still in the code: forgot password, confirm e-mail, the second
   password's reset link, the deletion link (`modules/accounts/src/service.ts`, `sign-in.ts`). Under one
   account, account mail comes only from the hub.
5. "E-mail confirmed" (needed for trading, mail, the auction house, the cash shop) is read from the date
   the game copied. The hub already answers "confirmed" each time the game asks who is signed in
   (`/hub/kichi/session`), so the game needs no copy.

The fix: the game's row for a Kichi account holds the Kichi id and no e-mail; it finds the creator by Kichi id;
it shows the Kichi name; it takes "confirmed" from the hub's answer; it sends no account mail.

### Fault 11. A game's address depends on the hub's process; no "Kichi hub maintenance"

Owner, 14 November: "Each game is its own server- that server just connects to hub server." Then: "When hub update is necessary and goes offline it displaying kichi hub maintenance for all games" and "That is primarily for when tables and etc need to update- when a game cant reach the hub server".

Today:

- Every request for `<slug>.kichicreator.com` reaches the hub's process first, which passes it to the game
  (`packages/core/src/net/hub-front.ts`, `answerFor`; the passing is in `packages/core/src/net/hub.ts`). While
  the hub's process is down (its update, a crash), every game's address is down too, with no message.
- A game that cannot reach the hub (`/hub/kichi/session` failing: `hub_unavailable` in
  `modules/accounts/src/kichi-account.ts`) keeps a player's last good sign-in for `KICHI_KEEP_MS` (60 seconds),
  then treats them as signed out. Nothing shows "Kichi hub maintenance".

What it must do: a game's address reaches the game's own server without passing through the hub's process
(for example, Caddy sends each game's name to that game's port); while a game cannot reach the hub server it
shows "Kichi hub maintenance" on its website and in /play, and returns to normal by itself when the hub answers.
Players already in the world: for the owner to decide (`docs/infrastructure.md` section 8).

### Fault 12. Suspending or stopping a hosted game takes down its website

Owner, 14 November: "A suspended game doesnt lost website and etc- just the game itself". Today `suspend` in `packages/core/src/net/hub-games.ts` stops the game's
server, and the hub answers the whole address with the plain suspended page (`answerFor` in
`packages/core/src/net/hub-front.ts`, `SUSPENDED_PAGE`). What it must do: the game's server keeps running for
its website, news, community and subforum; only /play and joining the world are closed, with a notice; its
makers still reach it from Your games so they can update it (a game suspended for a version with a known
security problem comes back when it updates).

The same for a stopped game (its makers pressed Stop, or it crashed; while it updates, its main page shows a
maintenance notice instead, owner, 14 November): today, while a hosted game
is not up, `answerFor` answers its whole address with the plain offline page. Its website must stay up and only
/play and the world close ("The game is offline"), as the server app already does (`docs/server-app.md`, "Two
programs", W0s2).

### Checked and fine

- A game's editor and `/play` hide their own password sign-in under one Kichi account: `/oauth/providers`
  answers `passwordSignIn: false` (`modules/accounts/src/sign-in-routes.ts`), and the editor's sign-in form
  follows it (`packages/editor/src/App.tsx`).
- A game account made before one account is linked to the creator's Kichi account at the first sign-in, and
  its own password is dropped (`accountFor`).

## 9. Lower-priority open items

- On the hub, the account purge job does not run by itself (hub mode skips it).
- The hub-machine e2e can still pick a colliding code (`nextCode`).
- Self-hosted games (a creator's own server) and Kichi sign-in there: not decided; ask the owner.
- Everything else planned is in `docs/PLAN.md` ("The list" at the top, then the rows).

## 10. How the owner wants to work

- **Ask when anything is unclear.** Never guess at the design.
- **Build only what was asked:** no extras, no shortcuts that break a rule.
- **"Done" means checked on the live site with a new game,** not "the tests pass".
- **Never state a guess as a fact:** addresses, versions, causes.
- **Watch spending** (plan usage and API credit), and say before starting anything that costs.
- **Every report gives percentages:** each task in progress with its % done, and the total. The total is
  engine rows done of all engine rows in `docs/PLAN.md`; on 14 November it was 73.4% (83.1% without the
  hub).
- **Times in PST.** Be short and plain.

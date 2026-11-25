# Block kacc: one Kichi account for the hub and every hosted game

Owner, 14 November, at 91% of the week's allowance: "Its all 1 account" ... "This NEEDS TO BE DONE.
YOU HAVE TO PASS THE MAJORITY OF THIS TO BUILDER". Accounts and security code: the admin gives it the
strongest review before it merges. Work in steps; each run says which steps (the task input). Commit
after each step with its tests passing. Never commit pnpm-lock.yaml or the root package.json.

Checks before every commit: pnpm typecheck, pnpm lint, pnpm format:check, and the tests of what changed
(pnpm vitest run <paths>). End-to-end: build first
(NODE_ENV=production pnpm --filter @mmorpg/client-web build && NODE_ENV=production pnpm --filter @mmorpg/editor build),
then TEST_RELEASE_BUILT=1 TEST_SCOPE=e2e TEST_PART=serial pnpm vitest run <file> for files in SERIAL_FILES
(vitest.config.ts), TEST_PART=parallel otherwise. Website tests: cd packages/website && node --test test/*.test.js.
The owner's e-mail address never goes in the repository.

Steps:

1. The design, written at the top of modules/accounts/README.md ("One Kichi account" section): how a hosted
   game knows who the player is (shared hub session, game-to-hub check), what each database keeps.
2. Points 1, 2 and 3 below (hub session for every subdomain; the hosted game resolves it; thin per-game
   player row; the game's sign-in, sign-up and account screens become the hub's), with server and
   integration tests.
3. Point 4 (two-step is the Kichi account's everywhere), with tests.
4. Point 5 (nothing to build: no migration, no wipe).
5. Point 6 (the editor), the client-web and website screens, and the e2e tests in
   tests/e2e/hub-kichi-sign-in.test.ts at PC and phone size; run hub-beta-path, web-update, website,
   creator-hub and hub-launch-stop too.
6. READMEs, docs/legal/play-data-safety.md, docs/design/hub-plans.md.

THE OWNER'S WORDS (14 November, with a phone screenshot of https://ventures-of-kichi.kichicreator.com, a
hosted game's website, whose Account tab showed the game's own account with "Two-step sign-in: Off — Turn
it on" although the owner has two-step on the Kichi account):
"If I go to any subdomain I should remain logged in. I already have 2fa setup on my kichi account???"
"That is not how it should work at all. The subdomain just saves stuff specific to the game in its own set
of tables - every game has its own database."
"But that database is contained within kichi account - therefore having 2fa enabled anywhere has it
enabled everywhere."
Standing rules: one Kichi account for the hub (kichicreator.com) and every game it hosts; every game lives
at <title>.kichicreator.com with its website there and the game at /play; the hub has no special game.

THE MODEL TO BUILD (for games hosted on a Kichi hub; a game run on someone's own machine with no hub keeps
today's own accounts, unchanged):

1. One account, at the hub. E-mail, password, two-step (TOTP and recovery codes), trusted devices, sign-in,
   sign-up, password reset, e-mail confirmation, account deletion and sessions exist only in the hub's
   database. A hosted game never asks for or stores a password or a two-step secret, never shows its own
   sign-up, sign-in, Account security or two-step screens: those are the hub's pages (the game's Sign in /
   Sign up / Account links go to the hub's pages and come back to where the player was).
2. One sign-in for every address. A player signed in at the hub is signed in on every hosted game's website
   and /play the moment they open it, with no button and no redirect dance they can see; signed out at the
   hub = signed out everywhere at once; signing out on a game's page signs out of the hub (everywhere).
   Suggested mechanism (choose the safest that meets this; write the choice and the reasons in the READMEs):
   the hub's session cookie is set for the hub's parent domain (HttpOnly, Secure, SameSite=Lax) so every
   hosted subdomain receives it, and a hosted game resolves it by asking the hub server-to-server (all
   hosted games run on the hub's machine; authenticate the game to the hub as K6 does with its client
   secret, kichiClientSecret in packages/core/src/net/hub-oidc.ts), with a cache of at most a few seconds
   so a sign-out is felt at once. The hub's session check must refuse a game that is not one of its live
   hosted games. Keep CSRF protection for writes on every origin.
3. A game's database keeps only the game's own data for a Kichi account: characters, items, progress,
   friends, the game's roles (moderator, banned...), its settings. Keep a thin per-game player row keyed to
   the Kichi account id so every module's account_id keeps working (no password hash, no TOTP, no e-mail
   confirmation state of its own; name and e-mail mirrored from the hub, read-only).
4. Two-step is the Kichi account's, everywhere. Wherever a hosted game needs a fresh second step (its Admin
   writes, step-ups, deleting a character with a second password if that applies, anything that today
   checks the game's own TOTP), it is checked by the hub against the Kichi account's two-step (with the
   hub's replay protection) - e.g. the game forwards the code to a hub endpoint server-to-server, or sends
   the player to a hub step-up page and back. If the Kichi account has no two-step, the game says so and
   links to the hub's account page to turn it on.
5. NO MIGRATION AND NO WIPE ACTION (owner, 14 November: "Start fresh on a new website / I can import game
   data"). The hub is reinstalled fresh after this update and the owner imports the game's data into a New
   game. Build no migration of old game accounts and no wipe button; remove either if an earlier run built
   it. The owner scraps the current game and makes a new one (owner, 14 November): nothing old is carried.
6. The editor (/editor/) and the painter (packages/painter, packages/core/src/net/painter.ts) of a hosted game sign in the same way (the hub itself has no editor or painter and no game: it is the website and the accounts only): signed in at the hub = signed in there, no second sign-in, two-step from Kichi (owner, 14 November: "It also works on their editors and painters?") (the game's team roles stay per game).
   Read first: packages/core/src/net/hub-oidc.ts (K6), packages/core/src/net/website-accounts.ts,
   website-admin.ts (step-up, FRESH_MS), website.ts, website-hosted.ts, server.ts; modules/accounts/src
   (providers.ts, sign-in.ts, sign-in-routes.ts, the session/ticket code the game client uses for its
   WebSocket); packages/auth-kit; packages/website/src (main.js, pages/account-pages.js, panel.js, play.js,
   gamesite/main.js); packages/client-web sign-in screens; packages/server-app and packages/agent (how hosted
   games are started and get GAME_URL and their link to the hub); tests/e2e/hub-kichi-sign-in.test.ts and
   hub-beta-path.test.ts (a hub with hosted games A and B). Security is the point: no open redirects, no
   session or secret leaking to another origin, no account takeover through migration or merging, the hub
   trusts only its own hosted games, rate limits and audit entries kept.

TESTS (each must fail on the old code; show it):

- server/integration: a hosted game resolves a hub session and refuses a forged or ended one and a request
  from a game that is not the hub's; the game stores no password or TOTP for hosted accounts; a game step-up
  is checked against the hub account's two-step and refuses a reused code; the migration (linked, creator,
  game-only new, game-only clashing with a confirmed and an unconfirmed hub e-mail), run twice.
- e2e in tests/e2e/hub-kichi-sign-in.test.ts at PC and phone size: sign in at the hub; open game A's website
  and game B's /play: already signed in, no password, no button; game A's Account tab is the Kichi account
  (two-step shown on, no separate "Turn it on"); a step-up in game A's Admin asks for the Kichi two-step
  code; sign out at game A: signed out at the hub and at game B; a player who signed up inside a game before
  the change signs in after Update with the same password and has their character.
  Update the READMEs (modules/accounts, packages/core, packages/website), docs/legal/play-data-safety.md if
  what is stored where changes, and docs/design/hub-plans.md with a short "One Kichi account" section.

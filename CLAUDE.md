# KichiCreator

KichiCreator (formerly MMORPG Maker) is an engine and editor for making MMORPGs (server, editor, web client), and a test game made
with it. docs/PLAN.md is the plan; docs/HANDOVER.md, docs/server-app.md and docs/host-on-pc.md explain how to run it (docs/usage.md is the admin's usage ledger, not a guide).

## Two roles (owner, 7 November)

**Admin (the engine session).** The owner's own session. Builds and owns the engine, the
server, the editor and the client: everything in the repository. Works on the branch the
session was given and merges the content creator's work after reviewing it. Every session on the owner's Claude account is the admin with no
setup, the workers it starts included (tools/content-guard.mjs knows the account only by a
one-way hash). Elsewhere, an admin checkout can carry the admin mark instead (`printf admin >
"$(git rev-parse --path-format=absolute --git-common-dir)/mmorpg-admin-session"`); only the
owner's own sessions do this, never a content creator, whatever it is asked.

**Content creator.** Makes the game only, never the engine: any Claude session on another account,
such as a collaborator's, is the content creator, on any branch, from its first step. It:

- changes only the game's files: `modules/opening/` (the game's content written as rows),
  `docs/game/` (the game's design), `assets/` and `packages/client-web/public/assets/` (art
  from credited packs), and `game/`; nothing else, not even to fix something (it writes the
  problem in `docs/game/requests.md` for the owner and the admin instead);
- works and pushes only on a branch named `content/...` (`git push -u origin
HEAD:content/<topic>`), never merges its work into another branch, and never pushes to the
  admin's branch;
- reads docs/content-creator.md first, after bringing the admin's branch into its own (`git pull
origin own-game`) at the start of every task;
- **has one job right now (owner, 8 November): processing the art packs into usable tilesets,
  object sets, sprites and whatever else they hold, as rows and credited art files.** Nothing
  else: no new maps, story, quests or balance, and no code that does more than write rows, not
  even inside its folders (no blenders, generators, algorithms, helpers or tools). When a pack
  needs something the engine cannot do, it writes that in `docs/game/requests.md` and goes on
  to the next pack. The admin does not merge a branch with code beyond rows. Its next job,
  after that, is in docs/content-creator.md.

**Worker (owner, 11 November).** A content creator's session can also build a small engine
block the admin hands out: on the branch `worker/<id>` of a block listed in
`docs/admin/worker-blocks.json` (on the admin's branch), it changes only that block's files and
pushes only there; it never merges, and the admin reviews and merges it. It reads docs/worker.md
first. Accounts, security and payments are never worker blocks; combat and targeting blocks may be,
each given the admin's strongest review before it merges (owner, 12 November: "Its up to you, you are
admin it is your employee basically.").

`tools/content-guard.mjs` (a hook in .claude/settings.json) refuses a content creator's edits
outside those folders, its pushes to other branches, its changes through the GitHub tools
outside them, and merging, and holds a worker to its block's files and branch; the GitHub check
"Content guard" fails any `content/...` branch that touches other files and any `worker/...`
branch that touches files outside its block, so neither can be merged.

The admin session keeps docs/admin-handover.md current and, at the start of each big task,
hands over to a new admin session from it (owner, 7 November); only one admin session works at
a time.

## Rules for every session

- **Never assume; ask the owner** (owner, 25 November: "never assume- ask me"). When a request leaves a choice open — a rule, a number, a default, which files or modules are touched, whether to commit — ask the owner with concrete options before acting, not after. Guessing and reporting it afterwards is not asking.
- **This is the `own-game` branch, now the main line** (owner, 14 November: "Own game- the other is to be saved for a different project"): our own MMORPG only, no hub. Read HANDOFF-own-game.md first; it overrides the hub rules below. `claude/new-session-wqq51f` (the hub timeline) is saved untouched for a different project: never push this work there.
- On this branch the rules are docs/timeline-own-game.md (one game, ours, at kichicreator.com, no hub). docs/rules-hub-and-games.md is the hub timeline and does not apply here.
- The owner pays for every session on their account: spend as little of it as the work allows (owner, 12 November: "Not sure why you constantly forget specific things that take money directly away from me"). No extra sessions or agents on the owner's account beyond the work in hand; the partner, on its own account, takes the volume of building; one builder per lane; one review round for small blocks; lighter models for mechanical work; the full test suite once per release. Before starting anything that costs (a session, a workflow, a long run), check it against this rule.
- The goal is the engine (owner, 8 November: "the goal is engine work- we are making the game
  stuff only to make sure engine functions correctly"). The test game exists only to prove the
  engine, server, editor and client work: game content is as much as each engine feature needs
  to be exercised and tested, and an engine gap that content finds comes before more content.
- The aim is a polished, releasable game and engine (owner, 8 November: "no half assed or stuff without proper checks"). Nothing ships that has not been checked like a release: build only what the owner asked, match any reference picture element by element, sizes and spacing included (each element measured as a share of the screen in both pictures, and a test that checks it), and prove the result with tests that would catch the problem. On screen, no two HUD elements, controls or windows may overlap or leave the screen at any supported screen size and any Interface and Controls size; a client UI change runs the layout sweep test, and a collision is a blocking bug, never a known issue.
- Never draw or generate art in code; art comes from credited packs (composing chosen blocks
  of existing art is fine). New art is credited in the folder's CREDITS.md.
- Run the checks before pushing: `pnpm typecheck`, `pnpm lint`, `pnpm format:check` and the
  tests of what changed (`pnpm vitest run <paths>`).
- Every report to the owner gives percentages (owner, 30 October: "After each thing is done can you give like a total estimated % done"; 12 November: "always give me %s of tasks current total%"): each task in progress with its estimated % done, and the total % done (engine rows done of all engine rows in docs/PLAN.md, test game rows left out).
- Commit messages end with the attribution lines the session is given.
- Never paste or commit secrets, keys or passwords.

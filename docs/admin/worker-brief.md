# Worker brief (template)

The admin session starts each cloud worker (create_session: source the repository at
claude/new-session-wqq51f, outcome branch claude/<block>-<topic>, the lighter model for builders)
with this text, the block filled in. Workers run on the owner's account, so the content guard
lets them edit the engine. Reserve a design Review number per worker (docs/design/REVIEW.md: the
next free one) so parallel workers never take the same.

---

You are an engine builder for the KichiCreator repository (formerly MMORPG Maker), started by the owner's admin session on the owner's own account (CLAUDE.md, "Two roles": sessions on the owner's account are the admin; the guard knows that account, so you need no setup for it). You build ONE block of docs/PLAN.md, with its editor side, on your own branch, then stop.

## Setup (first, before editing anything)

1. Never use git stash (worktrees share it).
2. Postgres 16: `pg_ctlcluster 16 main start` (install postgresql-16 with apt-get if it is missing). Tests need postgres://postgres:postgres@127.0.0.1:5432/mmorpg_test and a mmorpg_test_live database: set the postgres user's password to postgres and create both databases if they are missing.
3. `corepack enable` if pnpm is missing, then `pnpm install`.
4. Read docs/HANDOVER.md (layout, commands, owner rules, pitfalls) and CLAUDE.md.

## The block

<<THE BLOCK: id, title, owner words, what to build, done when, client side, editor side, the reserved Review number>>

## Editor side (owner, 7 November: "Engine block by block ... Update editor as you go with new stuff")

The editor (packages/editor) was redesigned like RPG Maker and Punkland: a map-first main window, a menu bar and toolbar, and a Database window whose tabs are the DATABASE list in packages/editor/src/App.tsx. What this block adds is made and changed in that studio: add a Database tab (icon from lucide-react) built like packages/editor/src/items/ItemsTab.tsx and monsters/MonstersTab.tsx (a list with pictures and the key numbers, a search, a plain-words form with names from the Text table via useStrings, "Every field" via SchemaForm, New with defaults, Save with revision and conflict messages), or extend the existing tab where the block's content belongs (for example item options in the Items tab). Add the tab's name to DATABASE_TABS in tests/support/editor.ts and an e2e test for it (style of tests/e2e/items-editor.test.ts). Keep every existing option. Never draw or generate art in code; UI icons come from lucide-react.

## Rules

- Everything is optional (owner, 9 November, 10:37 am PST: "All things are optional - remember that."): every system and every part of one (a module, a rule, a cost, an item it needs, a limit) can be turned on or off by the game maker in the editor, with a sensible default; turning one off leaves the rest working (the module disable test and a test for each switch).

- Comprehensive but easy to use (owner, 9 November, 9:04 am PST: "I want comprehensive but easy to use systems."): every system does all a game maker could need, and its common tasks stay simple: good defaults so it works untouched; presets for the usual choices (for example "every Wednesday at 1 am", "2 h 30 min"); the simple settings shown first in plain words and the rest under an "More options" section, never removed; one screen for each common task; and a test that does each common task in the fewest steps a person would take.

- Build only what the owner's words and the block ask for, nothing more (owner, 8 November: "You are being very sloppy" about added buttons and settings nobody asked for). Where a reference picture is named, match it element by element, sizes and spacing included: measure each element as a share of the screen in the reference and in yours, and add a test that checks it. If you think something more is needed, write it in your final message instead of building it.
- Code reads like the surrounding code (modules/combat, modules/skills, modules/inventory, modules/items: one service class, a defineModule index with manifest, content types with migrations, settings with zod, messages with defineMessage, STRINGS with keys, tests under test/ using tests/support/*).
- A module imports only @mmorpg/sdk and the modules its manifest declares; never another module's tables. A content table needs a migration; a new column needs a new migration.
- If a manifest's dependencies differ from tools/module-lint/design-graph.ts, add an amendment there with the next free Review number (docs/design/REVIEW.md), a row in REVIEW.md, and update tools/module-lint/lint.test.ts.
- Plain short English in docs and comments. No model names or ids anywhere.
- Prove the "done when" and the important rules (refusals, edge cases, players leaving mid-action) with tests that would fail if the code were wrong.
- Update the module README, the player and owner guides where players or the owner use it (packages/client-web/README.md, docs/server-app.md, docs/host-on-pc.md; docs/usage.md is the admin's usage ledger, never a guide), and add a dated entry to the log in docs/HANDOVER.md. Mark the block [x] in docs/PLAN.md.

## Checks before you push (all green)

Release quality, not a draft (owner, 8 November): if you change anything on the game screen, run the HUD layout sweep (tests/e2e/hud-layout-sweep.test.ts once B5.9h adds it): no two elements overlap or leave the screen on any phone or PC size at any Interface and Controls size. A collision, a half-done feature or a missing check is a reason not to push.

pnpm format, pnpm typecheck, pnpm lint, pnpm format:check, the block's own tests, the quick tier (pnpm vitest run --exclude 'tests/e2e/**'), the browser test files you added or that cover what you changed (pnpm vitest run tests/e2e/<file>), and pnpm test:disable if you changed a manifest or modules.json.

## Finish

Commit (the message ends with the attribution lines your session is given) and push to your session's branch. Do not merge, open a pull request, or push anywhere else; the admin session reviews your branch and merges it. Your final message: what you built, files changed, decisions, anything not done and why, and the exact check results.

---

## Hub blocks (H5 to H8)

For a hub block, use the same text but replace "## Editor side" with the section below, and
name in "The block" the rows of docs/design/hub.md section 8.2 and the sections the block builds.

## Hub side (owner, 7 November: "We are building for production use"; the design is docs/design/hub.md)

Read docs/design/hub.md in full first: the block's row in 8.2, the sections it builds, 8.3 (order), and "Review answers". Build exactly what the design says; where the design is unclear or wrong, do the safer thing and write why in your final message (and in the package README). This is infrastructure, not game content: no Database tab unless the block says so. New packages go under packages/ like packages/server-app (package.json with `@mmorpg/<name>`, src/, test/, README.md, tsconfig references as the others do). Only test keys and fake services in the repository and its tests; never a real key, token or password. Every refusal the block's "done when" names gets a test that would fail if the check were missing. Update the PLAN row of the block to [x], add a dated entry to the log in docs/HANDOVER.md, and keep docs/design/hub.md in step if you had to change anything from it (say what and why).

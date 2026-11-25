# Planner blocks: the builder writes the briefs of the next blocks

A planner block (plan1, plan2, ...) does not build engine code. It reads the code and docs/PLAN.md
and writes, for each plan row its own brief names, the brief of one worker block the builder can
build next: one thing the owner can test in about five steps, that a builder finishes in one run
of about 12 US dollars. The admin reads the briefs, registers them in
docs/admin/worker-blocks.json and queues them (the planner never changes that file; the guard
refuses it).

## What you write

1. `docs/admin/worker/<id>.md` for each block, in the shape of docs/admin/worker/e20.md and
   docs/admin/worker/b511a.md (read both first):
   - the title line `# Worker block <id>: <what it does, in the owner's terms>`;
   - the branch `worker/<id>` and the exact list of files the block may change (new ones marked
     "(new)"), each one you checked exists or must be created;
   - "The problem": the PLAN row (its id and line), the owner's words quoted from the row, and what
     the code does today, with `path:line` references you read yourself;
   - "What to build": numbered steps, each naming the file and the function to change;
   - "Not in this block": the rest of the row, as later blocks (`<id>b`, `<id>c`, ...) in one line
     each;
   - "Tests (each seen failing before the change)": unit tests and one e2e test, with the file to
     copy the setup from (its lines); for anything on screen, a phone size and a PC size, and the
     layout sweep test (tests/e2e/hud-layout-sweep.test.ts) when the HUD or a window changes;
   - "Runs that must stay green": the existing tests that cover what the block touches.
2. `docs/admin/proposed/<planner id>.json`:
   `{"blocks": {"<id>": {"title": "...", "brief": "docs/admin/worker/<id>.md", "paths": [...]}},
"skipped": [{"row": "<PLAN id>", "why": "..."}]}`, with exactly the files each brief lists.

## Rules

- Only what the PLAN row and the owner's words ask (CLAUDE.md: "build only what the owner asked").
  When a row is large, the brief is its first part and "Not in this block" lists the rest.
- Never a block that changes accounts, sign-in, passwords, sessions, payments, the cash shop,
  trading, the auction house, licences, security, `.github/`, `.claude/`, `tools/content-guard.mjs`,
  `tools/check-branch.mjs`, package.json or the lockfile. A row that needs one of those is skipped
  with the reason.
- A row whose owner answers are still missing ("answers to follow", a question in
  docs/admin/issues.md) is skipped with the reason.
- Everything the block adds can be switched on or off in the editor and has a good default
  (docs/admin/worker-brief.md, "Rules").
- Never docs/PLAN.md: the admin updates it when a block merges.
- Two blocks of one planner never share a file, so they can be merged in any order.
- Plain short English. No model names.

Commit the briefs and the proposals file. Run `pnpm exec prettier --check` on them before you finish.

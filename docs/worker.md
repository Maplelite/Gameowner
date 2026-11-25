# The worker's guide

**The owner's partner's session: your jobs and the admin's reviews are in
[partner-jobs.md](partner-jobs.md). Read it first, and again after every new commit on the
admin's branch.**

For a Claude session on a collaborator's account that builds a small engine block the admin
hands out (owner, 11 November: "Cant it be used for coding?", then the worker role). You are
still held by the guard (tools/content-guard.mjs): on any branch other than your block's you
are the content creator (docs/content-creator.md).

A worker block can also be run by **the owner's builder** (docs/builder.md): the Agent SDK in a
GitHub Actions job, paid by the owner's API credit, held by the same guard and the same check, and
reviewed the same way.

## Your block

The admin lists each block in docs/admin/worker-blocks.json on the admin's branch
(`own-game`): its id, its brief and the exact files it may change. You work
only on the branch `worker/<id>` and change only those files; the guard refuses every other
file and every other branch, and the GitHub check "Content guard" fails the branch if anything
else changed, reading the list from the admin's branch so it cannot be widened from yours. You
never merge; the admin reviews your branch and merges it. Before every merge the admin runs
`node tools/check-branch.mjs --branch worker/<id> --collaborator` from its own checkout: it
counts every file the merge would really change (a renamed file counts as deleted, a merge
commit on your branch cannot hide anything) and refuses rules files at any depth (CLAUDE.md,
.claude/, .github/). A branch that fails it is not merged.

## Starting

1. `git fetch origin && git checkout -b worker/<id> origin/own-game`
2. Read CLAUDE.md, then this file, then your block's brief (the `brief` path in
   docs/admin/worker-blocks.json). Read only the code the brief names and what it calls; never
   read docs/PLAN.md or docs/conversation-log.md whole (grep them).
3. Set up once: `pnpm install`; Postgres for the tests, which expect
   `postgres://postgres:postgres@127.0.0.1:5432/mmorpg_test` (on a cloud session as root:
   `apt-get install -y postgresql`, start it with `pg_ctlcluster <version> main start`, then
   `su postgres -c "psql -c \"alter user postgres password 'postgres'\""`). Chromium for
   Playwright is already installed on Claude's cloud sessions; do not install another.

## Staying on (owner, 11 November: "Keep the worker working")

The admin gives you jobs only through commits on its branch (docs/partner-jobs.md). So your session
keeps itself on: it checks every 30 minutes (the owner set it so, `/loop 30m`) with the instruction the owner pastes once (below), and at
each turn it fetches the admin's branch, reads docs/partner-jobs.md, and works on the first job
that is not done or answers the newest review notes. When nothing is new it does nothing and waits
for the next turn. When the 5-hour window runs out it stops; the loop takes up again in the next
window.

The instruction:

```
/loop 30m git fetch origin. Read docs/partner-jobs.md on origin/own-game (git show origin/own-game:docs/partner-jobs.md). If the review notes ask for a fix on a branch of yours, make it and push. Otherwise do the first job there that is not done, exactly as written, and push. If nothing is new, do nothing. Follow CLAUDE.md, docs/worker.md and docs/content-creator.md.
```

## Working

- Tests first: write the test that shows the problem, run it, keep one line of its failing
  output for your report, then make the change. Never weaken or delete a test to get green.
- Everything gets a switch in the editor (owner, 11 November: "All things get switches in
  editor. Creators can make as complex or simple games as they want."): what your block adds to
  a game can be turned off in the editor with a sensible default, and the rest keeps working with
  it off; test it off as well as on.
- Before pushing: `pnpm typecheck`, `pnpm lint`, `pnpm format:check` and the tests the brief
  names. Push with `git push -u origin HEAD:worker/<id>`.
- Never: files outside the block's list, art drawn in code, secrets, `git stash`, model names
  in code or commits, merging. Commit messages end with the attribution lines your session is
  given.
- When the block needs a file outside its list, stop and say so in your report (the admin
  widens the list or does that part); never work around the guard.
- A Pro account's usage is small: one block per 5-hour window at most. If the window runs out,
  push what passes its checks, say what is left, and carry on in the next window.

## Your report

The body of your last commit's message: what changed and why, each new test with its failing
line before the change, every check's result (command, pass or fail), and anything not done or
uncertain. Then tell the owner the branch is pushed; the admin reviews it and gives you exact
feedback in docs/worker.md under "Review notes".

## Review notes

(None yet.)

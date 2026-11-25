# Review blocks (rv-<id>): the builder reviews and finishes a block someone else built

The owner (13 November 2026): "Everything that is built goes into next update." A review block
takes a finished worker branch, merges it onto the admin's branch and makes it ready to merge, so
the admin's own review is short. It runs on the builder's credit.

1. Merge the block's branch into yours: `git fetch origin worker/<id>` then
   `git merge --no-ff FETCH_HEAD` (your branch starts from the admin's branch). Resolve conflicts
   so both sides keep what they intend.
2. Read the block's brief (named in your own brief) and review the merged work adversarially: what
   the brief asks that is missing or wrong, bugs (wrong results, crashes, races, players leaving
   mid-action, refusals, exploits), tests that would not catch the problem they name, UI that
   overlaps or leaves the screen at a phone or a PC size.
3. Fix every real problem, each with a test that fails before the fix, only in the block's files.
4. Never commit `pnpm-lock.yaml` or `package.json` at the repository root (the guard refuses the
   push): when `pnpm install` changes the lock file (a new module), run the checks with it, then
   `git checkout pnpm-lock.yaml` before each commit; the admin regenerates it at the merge.
5. Run `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the unit tests of the changed packages
   and the block's e2e files. Everything must pass on top of the admin's branch.
6. End with a report: what the block gives the owner in one line, each finding and its fix, and the
   checks with their results.

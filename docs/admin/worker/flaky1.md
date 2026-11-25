# Worker block flaky1: two flaky server app tests made reliable

Branch `worker/flaky1`. You may change only the files listed for `flaky1` in
docs/admin/worker-blocks.json: the two test files, `packages/server-app/test/support/`, and, if
the cause is in the code rather than the test, `packages/agent/src/releases.ts` and
`packages/agent/src/update.ts`.

## The problem (you found it on worker/h4g; docs/admin/issues.md, 36)

- packages/server-app/test/releases.test.ts, "stops a download that grows past its limit and
  deletes the file" (line 145): it failed 2 of 3 runs alone ("expected [ 'z.zip' ] to not
  include 'z.zip'").
- packages/server-app/test/update-flow.test.ts, "refuses a version that needs a newer program
  file (.exe)" (line 346): it failed once with a checksum mismatch.

## What to do

1. Find the real cause of each, not a longer wait. For the first, the likely question is
   whether the file is deleted after the test looks, or not at all on one path (an aborted
   stream whose cleanup runs later, a write still open). If the code can leave a partial
   download on disk, that is a real bug: fix it in releases.ts so the file is always gone when
   the download is refused, and the test waits for that refusal itself, not for time. For the
   second, find what makes the checksum differ on some runs (a file written twice, a shared
   temporary folder between tests, the order of tests).
2. Prove it: run each test file alone at least 20 times in a row (`for i in $(seq 20); do pnpm
vitest run <file> || break; done`) before and after; say the counts in your report. No
   retries, no longer timeouts, no skipped tests.

## Done

`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the 20-run counts, pushed to
`worker/flaky1` with your report in the last commit's message body.

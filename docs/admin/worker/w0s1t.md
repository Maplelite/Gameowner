**Changed by the admin (12 November, 10:00 am PST): this block is the partner's job 24. Accounts code is never a worker's, so `modules/accounts/test/server-tab.test.ts` is NOT in your files: skip the two unit cases there (the admin writes them); do everything else.**

# Worker block w0s1t: the Server tab's Go back with no list or no earlier version, and the late W0s1 tests shown failing on the code before them

Branch `worker/w0s1t`. You may change only the files listed for `w0s1t` in
docs/admin/worker-blocks.json (the guard refuses anything else):

- `tests/e2e/server-tab.test.ts`, `modules/accounts/test/server-tab.test.ts`;
- only for the smallest fix of a real bug that one of the new tests finds (then say so in the
  report), and for the two temporary breaks in "Tests" below: `packages/website/src/pages/game.js`,
  `packages/website/hub.css`.

This block is tests. It adds no game feature, so there is no editor switch to add.

## The problem (W0s1, released in server-2026.11.11-3)

Two gaps the creator hub's Server tab left.

### 1. Go back with an empty release list, or with no earlier version

Checked in the code:

- The Versions tab (`versions`, packages/website/src/pages/game.js:332) shows Go back in two
  places. The toolbar (line 359) has "Go back to <previous>" when the install has a `previous`
  and no `cannotUpdate`. Line 345 says it is its own button "so it works when the release list
  is empty". In the table (lines 366-384), a row older than the running one gets a "Go back"
  button only when it is the previous version (`noButton`, line 369). Its click calls the same
  `goBack` (line 373).
- `goBack` (lines 346-352): two-step first, the confirm "Go back to <version>", the code dialog
  (`withCode`, packages/website/src/ui.js:113), then `install.rollback` with `{ release }`. A
  refusal is a toast (line 350, `toast(e.message, 'bad')`) and starts nothing. An accepted one
  starts the come-back watch (line 351). When the server app then reports an error, the watch
  shows "Going back failed. <the app's reason>" in `[data-restart-failed]` (lines 94, 121, 126).
- The server: `install.rollback` (packages/core/src/net/website-server.ts:443-455) reads
  `status.versions.previous` from the server app, not the release list. With none it answers
  409 "There is no earlier version to go back to." (line 447; the words are
  packages/core/src/net/website-accounts.ts:86). Before that come the cannot-update refusal
  (website-server.ts:301-305) and the code (line 306 on).
- The server app (packages/agent/src/install.ts): the status's `previous` is what it read at
  start (lines 318, 428); `cannotUpdate` is `cannotSwap()` (lines 1014-1021). Its own Go back
  (lines 1112-1121) reads the previous version's folder again (`previousVersion`,
  packages/agent/src/update.ts:323; the folder is `<home>/app.previous`, update.ts:78) and,
  when it is not there, stops with "There is no previous version to go back to." (install.ts:1117)
  before it changes anything. The panel reports that failure (`reportFailure`, install.ts:912;
  packages/server-app/src/panel.ts:158-159 and 195-196).
- No test reaches any of this:
  - The e2e has no fake release list. Its Manager (tests/e2e/server-tab.test.ts:99-104) has no
    `launcherProtocol`, `exit` or `releaseApi`. So `cannotUpdate` is always "This copy was not
    started from the program file (the .exe), so it cannot change its own program folders."
    (install.ts:1016-1018), no Go back is ever drawn, and the list is whatever GitHub answers.
  - The unit test's fake panel (modules/accounts/test/server-tab.test.ts:37-75) always answers
    `previous: 'server-2026.11.09'` (line 63) and three releases (line 68). Neither the empty
    list nor the message at website-server.ts:447 is tested.

### 2. The late W0s1 tests were never shown failing on the code before them

The last W0s1 commits are ef95d8b and 95ede53 (each added tests with its fixes) and 5e78f9d
(game.js only, no test). Nobody ran those tests against the code before the fix, so a test that
passes either way is not known. These are the tests they added (`git log` on the two test
files; "Place at HEAD" is the line at the head of the admin's branch):

| #   | Commit  | File | Test (name at the commit)                                                                          | Place at HEAD           |
| --- | ------- | ---- | -------------------------------------------------------------------------------------------------- | ----------------------- |
| 1   | ef95d8b | unit | asks the release source again when its answer is old, failed, or the owner asks                    | :359                    |
| 2   | ef95d8b | unit | says how each release stands to the running one                                                    | :387                    |
| 3   | ef95d8b | unit | never goes to an older or the running version by Update (that is Go back, with a code)             | :476                    |
| 4   | ef95d8b | unit | refuses Update and Go back up front, with the reason, when the app cannot update itself            | :484                    |
| 5   | ef95d8b | unit | takes a code once: the same one again is refused, though it is still in its window                 | :768                    |
| 6   | ef95d8b | unit | (new checks) refuses a command without the page token, or from another address: `code: 'csrf'`     | :783                    |
| 7   | ef95d8b | unit | (new checks) writes every command ... in the audit log: `accepted`, `code-reused`, `cannot-update` | :800                    |
| 8   | ef95d8b | e2e  | asks an owner without two-step to set it up, never for a password, before a restore (pc, phone)    | :290                    |
| 9   | ef95d8b | e2e  | checks for updates from the Versions tab and shows why Update is not offered, or its result        | :303                    |
| 10  | ef95d8b | e2e  | keeps the game token out of every log line and file of the app, and makes a new one at each start  | :420, rewritten by W0s2 |
| 11  | 95ede53 | unit | sends only the newer lines when the browser reconnects with the last line it had                   | :398                    |
| 12  | 95ede53 | unit | (new check) streams the live log and heartbeats: `id: 7`                                           | :416                    |
| 13  | 95ede53 | e2e  | the describe "a restore with a two-step code": turns on two-step (set-up only)                     | :481                    |
| 14  | 95ede53 | e2e  | restores a backup through the dialogs and the page comes back with the game running                | :520                    |
| 15  | 95ede53 | e2e  | a restore of a backup that is gone says why, never that the server is back                         | :548                    |
| 16  | 95ede53 | e2e  | left no page error behind                                                                          | :562                    |

"unit" is modules/accounts/test/server-tab.test.ts, "e2e" is tests/e2e/server-tab.test.ts.

5e78f9d added no test, and none can fail on its parent, because neither line it changed can
run:

- game.js:158 gives `install.rollback` and `backup.restore` their own kind in `send()`, but
  `send()` is never called with them: both go through `sendWithCode` (lines 312, 350, 379). For
  `install.restart` and `install.update` the kind is the same as before.
- game.js:381 runs only when `i.control` is set and the release is not newer, but line 373
  returns first in exactly that case.

## What to build

### 1. Go back in the browser (tests/e2e/server-tab.test.ts)

Put the new tests in the describe "a restore with a two-step code" (line 444), after "a restore
of a backup that is gone ..." (line 548) and before "left no page error behind" (line 562). They
need the owner's two-step, turned on there (line 481), its `code()` (line 449) and `signInAgain`
(line 470). Keep the describe's name (the runs below pick it by name). Add one sentence about Go
back to its comment (lines 437-443).

**The server app as if it could go back.** Set these on the real manager through
`inside(manager)` (line 47), in memory only, never on disk. Put every one back as it was after
the new tests (a `finally` in each test, or an `afterAll` in the describe), and set `error` back
to null:

- `o.launcherProtocol = LAUNCHER_PROTOCOL` (2, packages/agent/src/update.ts:38; import it with
  `Manager` from `'../../packages/server-app/src/manager.js'`) and
  `o.exit = (c: number) => void exits.push(c)`, with `const exits: number[] = []`. Then
  `cannotUpdate` is null.
- `previous = { tag: 'server-2026.11.09' }`.
- `checked = { at: new Date().toISOString(), releases, error: null }`, set fresh in each test.
  The website asks the release source again when the list failed or is over 5 minutes old
  (website-server.ts:94 and 541). Never press Check for updates in these tests.
- `error = null`.

Each test first checks that `existsSync(join(home, 'app.previous'))` is false. So the server
app's own Go back stops at install.ts:1117 and never stops the game or calls `exit`.

A release in `releases` has the shape of `ReleaseView` (install.ts:123):
`{ tag, name: tag, notes: 'Notes of ' + tag, publishedAt: '2026-11-09T00:00:00.000Z', relation, problem: null }`.

**A page per test.** One browser context per size (`SIZES[size]`, pushed to `contexts`), made on
first use and signed in once with `signInAgain(context)`. For each test a new page in it, with
`pageerror` pushed to `errors`, opened at `${base}/#/app/games/${await slugOf(page)}/versions`,
then wait for `[data-do="check-updates"]`. A new page has an empty command tray.

**Test A**, `it.each(['pc', 'phone'] as const)`: "goes back from its own button when the
release list is empty, and shows why the server app could not, at %s size".

1. `releases` is `[]`. Open the Versions tab.
2. There is no `tr[data-release]` and no `[data-cannot-update]`. `[data-do="go-back"]` reads
   "Go back to 2026.11.09". `layoutIsClean(page, size)` (line 193) passes.
3. Count the lines of `manager.logsSince(0)` that contain "Going back failed:".
4. Click `[data-do="go-back"]`. The dialog `.dlg[aria-label="Go back to 2026.11.09"]` is wholly
   inside the viewport. Click its submit button. Fill "Six-digit code" with `await code()` and
   click submit, while waiting for the response of the POST to `/api/installs/server/commands`
   (`page.waitForResponse`): its request body is
   `{ cmd: 'install.rollback', args: { release: '2026.11.09' } }` and its status is 202.
5. `[data-restarting]` shows, its text contains "Going back", and its box is within the
   viewport's width.
6. Within 120 seconds the text of `[data-restart-failed]` is exactly "Going back failed. There
   is no previous version to go back to."
7. The server app was asked once: there is exactly one more "Going back failed: There is no
   previous version to go back to." log line. Nothing else happened: `exits` is empty,
   `(await manager.info()).status` is 'running', `${base}/healthz` answers ok, and the page has
   neither "The server is back." nor "The game is back.".

**Test B**, `it.each(['pc', 'phone'] as const)`: "offers Go back only for the previous version,
and says why when that version is gone before the click, at %s size".

1. `releases` is server-2026.11.09 and server-2026.11.08, in that order, both
   `relation: 'older'`. Open the Versions tab.
2. `tr[data-release="2026.11.09"] [data-release-action="2026.11.09"]` reads "Go back".
   `tr[data-release="2026.11.08"]` has no `[data-release-action]`. The toolbar's
   `[data-do="go-back"]` reads "Go back to 2026.11.09". `layoutIsClean(page, size)` passes.
   (That checks the table's Go back at the phone's width as well: no test has drawn a table
   button on a phone yet.)
3. The earlier version goes before the click: `inside(manager).previous = null`. Count the
   "Going back failed:" log lines.
4. Click the table's Go back. The confirm dialog is wholly inside the viewport; click its
   submit, fill the code, click submit. The command answers 409 with
   `{ error: 'There is no earlier version to go back to.' }`.
5. `#toast` reads exactly "There is no earlier version to go back to.", has the class `bad`,
   and its box is wholly inside the viewport. There is no `[data-restarting]` and no `.dlg`.
   There is no new "Going back failed:" line, `exits` is empty and the game is running.
6. `page.reload()`, then wait for `[data-do="check-updates"]`: both rows are still listed,
   `[data-release-action]` count is 0, `[data-do="go-back"]` count is 0, and `layoutIsClean`
   passes.

### 2. The server half (modules/accounts/test/server-tab.test.ts)

- `fake` (line 37) gets `previous: 'server-2026.11.09' as string | null` and `releases: true`.
  `answer()` uses them: `previous: fake.previous` (line 63), and no releases at all when
  `fake.releases` is false (line 68).
- `beforeAll` keeps the spare owner's code (line 205): `const spare = await
signUpWithTwoStep(ts, 'spare@example.com')`, `cookies.spare = spare.cookie`,
  `spareCode = spare.code` (declared next to `ownerCode`, line 34). The owner's codes of this
  30-second step are used by the tests before (lines 733-780), and the spare is used nowhere yet.
- Two tests after "takes a code once" (line 768), in the same describe:
  - **U1** "refuses Go back when the server app has no earlier version, says so, and asks it
    nothing": `fake.previous = null` (back in a `finally`). The install from
    `GET /api/games/mossgate-test-realm` has `previous: null`. `install.rollback` with
    `{ release: '2026.11.09' }` as the spare, code `spareCode()`: 409, `error` exactly "There is
    no earlier version to go back to.", `asked('POST', '/api/go-back')` has the same length as
    before, and the last audit row with target `install.rollback` has `data.outcome` 'failed'
    and `data.why` that sentence.
  - **U2** "goes back when the server app found no released versions: Go back does not need the
    list": `fake.releases = false` (back in a `finally`). `GET /api/releases` answers `[]`.
    `install.rollback` with `{ release: '2026.11.09' }` as the spare, code `spareCode(30_000)`:
    202, and `/api/go-back` is asked once more.

### 3. The late W0s1 tests against the code before them

For each commit C of ef95d8b and 95ede53, in a temporary worktree outside your checkout:

```
git worktree add --detach /tmp/w0s1t-C C
cd /tmp/w0s1t-C && pnpm install --frozen-lockfile --prefer-offline
# C's own source: every listed test of C must pass (if one does not, note it and go on)
pnpm vitest run modules/accounts/test/server-tab.test.ts
<the e2e run of C, below>
# the parent's source, C's tests
git checkout C^ -- <C's source files, below>
pnpm vitest run modules/accounts/test/server-tab.test.ts
<the e2e run of C, below>
cd <your checkout> && git worktree remove --force /tmp/w0s1t-C
```

Change files in a temporary worktree only with git (`git checkout`, `git apply`). It is never
committed and is removed at the end; for this block that is allowed. Run one test file at a
time: they share the test database.

- **ef95d8b** (parent da74024). Source files from the parent:
  `packages/core/src/net/website-server.ts`, `packages/core/src/net/website-accounts.ts`,
  `packages/website/src/api/http.js`, `packages/website/src/pages/game.js`. Leave
  `packages/server-app/src/panel.ts` and `main.ts` as at C: they only add `startPanelForGame`,
  which C's e2e imports, so with the parent's copies the file does not load and says nothing.
  `tests/support/accounts.ts` also stays as at C (test support). The e2e run is the whole file
  (`pnpm vitest run tests/e2e/server-tab.test.ts`): test 10 needs the restarts of the tests
  before it.
- **95ede53** (parent ef95d8b). Source files from the parent:
  `packages/core/src/net/server-control.ts`, `packages/core/src/net/website-server.ts`,
  `packages/website/src/pages/game.js`. The e2e run is
  `pnpm vitest run tests/e2e/server-tab.test.ts -t "a restore with a two-step code"`.

For each test of the table, record its result with C's source and with the parent's: for a
failure, its first failing line. A test that passes with the parent's source:

- If what it checks did not change in C (it pins older behaviour), it is not weak. Say so, and
  why.
- If it was written for C's change and still passes, it is weak. Write the check that would
  catch that change being undone. Put it in the worktree's copy of the test with `git apply` (a
  patch kept in your scratch folder), see it fail with the parent's source and pass with C's.
  Then put the same check in the test at HEAD on your branch and see it pass there.
- Test 10 was rewritten since by W0s2 (the hub's panel token): report its result and leave the
  HEAD test as it is.
- A likely case is test 9: it checks only `if (cannot)` (HEAD lines 314-315). In this e2e the
  server app always has a `cannotUpdate` (see above), so the check can be unconditional:
  `[data-cannot-update]` shows the text of install.ts:1016-1018, and there is no
  `[data-release-action]`.

Also write in the report:

- 5e78f9d: no test, and why none can fail on its parent (the two points above, confirmed by
  reading game.js). Do not change those lines; the admin decides.
- The changes of 95ede53 that no test covers: the "Sign in again" line of the come-back watch
  (game.js:102) and Back up now's 10-minute wait (packages/core/src/net/server-control.ts:141).
  Go back's own button (also 95ede53) is covered by test A now.

## Not in this block

Any change to website-server.ts, website-accounts.ts, server-control.ts, packages/agent or
packages/server-app: if a test finds a bug there, stop and say so in the report (the two-step
code and the server app's paths are the admin's). Removing the two lines of 5e78f9d that cannot
run. New tests for the "Sign in again" line or Back up now's wait. Update in the browser. A real
Go back that swaps the program folders: the e2e never lets the server app reach its hand-over.
packages/server-app/test/game-control.test.ts (also changed in ef95d8b).

## Tests (each seen failing before the change)

The new tests guard code that is already there. So "before the change" means with that code
broken on purpose for one run, then put back. Keep the first failing line of each for the report:

- **Test A**, break M1: game.js:359, the toolbar's Go back replaced by `null`. A fails waiting for
  `[data-do="go-back"]`.
- **Test B**, break M2: game.js:350, `.catch((e) => { toast(e.message, 'bad'); return null; })`
  replaced by `.catch(() => null)`. B fails waiting for the toast.
- **U1**, break M3: website-server.ts:447 deleted. U1 gets 500, not 409.
- **U2**, break M4: website-server.ts:445 replaced by `const previous =
status.versions.checked?.releases.find((r) => r.relation === 'older')?.tag ?? null;`. U2 gets
  409, not 202.

M1 and M2 are in your checkout (game.js is in your list): run
`pnpm vitest run tests/e2e/server-tab.test.ts -t "a restore with a two-step code"`, then
`git checkout -- packages/website/src/pages/game.js`. M3 and M4 change a file outside your list:
commit your tests locally, make a temporary worktree of that commit (as in part 3), apply the
break there with `git apply`, run `pnpm vitest run modules/accounts/test/server-tab.test.ts`, and
remove the worktree.

Then, with nothing broken: `pnpm vitest run modules/accounts/test/server-tab.test.ts` and, once
at the end, the whole `pnpm vitest run tests/e2e/server-tab.test.ts`. The e2e files are vitest
files that drive Playwright, with Postgres running (docs/worker.md); there is no Playwright test
runner here, and the `flock /home/user/wt/.e2e.lock` wrapper is only for the admin's machine.

## Done

`git fetch origin && git merge origin/claude/new-session-wqq51f` first (fix any conflict in your
own files); `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the unit file and the whole e2e
file passing; `git worktree list` shows no temporary worktree left; `git diff
origin/claude/new-session-wqq51f --stat` shows only your files (game.js and hub.css only with a
real fix the report names). Push to `worker/w0s1t` with your report in the last commit's message
body: for each test of the table, its result with C's source and with the parent's (the failing
line, or why it passes and what you strengthened); the 5e78f9d finding; the 95ede53 changes no
test covers; each new test's failing line under its break; every check's result; any real bug
found and its fix.

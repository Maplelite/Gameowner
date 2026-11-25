# Worker block flakyws: the quest tracker test on a phone, and a HUD part that shows up under a window

Branch `worker/flakyws`. You may change only the files listed for `flakyws` in
docs/admin/worker-blocks.json (the guard refuses anything else):

- `packages/client-web/src/ui/window-arrange.ts` (the cause in the client);
- `tests/e2e/window-sizes.test.ts` (the cause in the test);
- `packages/client-web/README.md` (one phrase).

Read, but do not change: `packages/client-web/src/ui/QuestWindow.tsx`,
`packages/client-web/src/ui/GameWindow.tsx` and `packages/client-web/src/ui/touch-layout.ts`.

## The problem (The list, A59a in docs/PLAN.md)

tests/e2e/window-sizes.test.ts, "phone: the X closes it, a reload keeps it closed, and the
setting, the quests window and pinning bring it back", fails about 1 run in 3, on the old code
too. It stops at line 311, `await page.locator('#quest-tracker').waitFor()`: the tracker is on
the page but hidden (`data-covered`) under the quests window. Checked in the code:

**What the test does there.** Lines 299 to 311: it shuts the quests window, closes the tracker
with its X, opens the quests window again (305), taps Untrack (308-309), taps Track (310) and
then waits for the tracker to be **visible** (311: `waitFor()` with no state waits for
visible) while the quests window is still open. Lines 292-293 and 297-298 do the same with
the "Show quest tracker" switch, also with the quests window open.

**On a phone the quests window covers the tracker, and a covered part is hidden on purpose.**
A phone window spans the screen's width (`PHONE_WINDOW`, ui/touch-layout.ts lines 46-53) and
opens just below the Menu button (ui/window-arrange.ts lines 141-152); the tracker sits right
of the Menu button at the top (`BESIDE_MENU`, ui/layout.ts line 155) and reaches below it.
Measured on 12 November at 844x390: the tracker 150x81 at (72, 70), the quests window 820x305
at (12, 72). The test says so itself (line 299: "on a phone it covers the tracker"). `cover()`
(window-arrange.ts lines 231-243) marks every HUD part under an open window with
`data-covered`, and the style at lines 61-68 makes it `visibility: hidden`, which Playwright
counts as not visible. So on a phone, line 311 asks for something the design forbids.

**Why it passes 2 runs in 3.** Nothing runs `cover()` when a HUD part appears. It runs on the
frame after a window opens (line 153 on a phone, 227 on a computer), when a window's own frame
changes size (the ResizeObserver, lines 262-269, watches window frames only, line 278), on the
frame after a window closes (289), and otherwise only from the quarter-second look,
`setInterval(cover, 250)` (line 280). A part that shows up while a window is open is drawn,
uncovered, until that look comes round: 0 to 250 ms. The test passes only when one of
Playwright's checks falls inside that time.

At line 311 the tracker shows up only when the server answers: Track calls `client.track`
(QuestWindow.tsx lines 297-303), the server saves the row and only then sends the log
(modules/quests/src/service.ts lines 1001-1021), and `QuestTracker` renders nothing until the
log lists a tracked quest (QuestWindow.tsx lines 497-501). Playwright 1.63 checks a `waitFor`
at once, then after 20, 50, 100 and 100 ms, then every 500 ms. With the round trip in front,
often no check lands inside the uncovered moment, and the wait times out on "locator resolved
to hidden <div id="quest-tracker" data-covered ...>". Lines 293 and 298 have the same fault but
rarely fail: the switch shows the tracker in the same tap, so Playwright's first check almost
always lands before the next look.

Measured on 12 November (six Track taps with the quests window open, 844x390, a busy machine):
the tracker came 383 to 1105 ms after the tap, and in 3 of the 6 it was drawn uncovered for one
or two frames (up to about 200 ms) before the look hid it. A MutationObserver made in the page
(the probe of part 2 below) found it on the page without `data-covered` at the moment it was
added in 6 of 6 taps.

**That moment is a client bug, not only a test bug.** packages/client-web/README.md (lines
412-415) and window-arrange.ts (lines 20-22) promise that whatever part of the HUD a window
covers, "a target frame or notice that showed up later" included, "is hidden while it does
(`data-covered`), never drawn under it". Today such a part is drawn first, for up to a quarter
of a second, on every phone. The test only passed when it caught that flash.

## What to build

### 1. The client hides a HUD part the moment it shows up under a window

In `packages/client-web/src/ui/window-arrange.ts`:

- One `MutationObserver`, made when the module loads, beside `resized` (lines 262-269), and
  like it none when `typeof MutationObserver === 'undefined'`. (Made at load, it is called
  before any observer a test makes later: a page calls its observers in the order they were
  made. The test below relies on that.)
- It watches `document.getElementById('ui')` with `{ childList: true, subtree: true }` from
  the moment the first window opens (in `opened`, where `watching` starts, line 280) until the
  last one closes (where `watching` is cleared, lines 284-287: `disconnect()` there). The
  windows' layer `#windows` is inside `#ui` (ui/App.tsx line 161), so their own rows change
  under it too.
- Its callback calls `cover()` once, and only when some added node is an element that is
  outside every window (not inside `[role="dialog"]:not([data-slot])`, the rule `hudParts`
  uses at lines 83 and 87) and is a HUD part or holds one (it matches, or contains, the
  `HUD_PARTS` selector or `[data-slot]`). Anything else (a window's list growing, a chat line)
  does nothing, so this stays cheap while a window is open.
- A MutationObserver's callback runs right after React has put the element on the page and
  before the browser draws the next frame, so the part is hidden from its first frame.
  `cover()` only sets or removes an attribute, which the observer does not watch: no loop.
- Keep the quarter-second look: it still finds a part that was already on the page and moves,
  grows or is shown again (a style change) under a window (not this block).
- Say it in the comments: lines 20-22 (a HUD part that shows up under an open window is hidden
  at once, before it is drawn) and lines 271-275 (what the observer is for; the look four times
  a second is for parts that move or grow).

No new timer, no change to how windows are placed, and nothing changes on a computer where
nothing is covered.

### 2. The test asks each device for what it should see

In `tests/e2e/window-sizes.test.ts`, a helper after `startQuest` (lines 220-224):

```ts
/**
 * Does `act`, after which the tracker comes back. On a phone the quests window covers it, so
 * it is on the page but hidden (`data-covered`) from the moment it is added; on a computer it
 * is in sight beside the window.
 */
async function trackerBack(page: Page, act: () => Promise<void>): Promise<void>;
```

It does, in this order:

1. Checks the tracker is not on the page (`count()` is 0): each call follows a close or an
   untrack.
2. Starts a probe in the page (`page.evaluate`): a `MutationObserver` on `#ui` with
   `{ childList: true, subtree: true }`, kept on a page global, whose callback pushes onto a
   page global array `'covered'` when `#quest-tracker` is on the page with `data-covered`,
   `'drawn'` when it is on the page without it, and nothing when it is not on the page. Made
   after the page loaded, it runs after the client's own observer for the same change.
3. `await act()`.
4. Phone (`isTouch(page)`): waits for `#quest-tracker[data-covered]` with
   `{ state: 'attached' }`. Computer: waits for `#quest-tracker` visible.
5. Disconnects the probe and reads the array.
6. Phone: the array is not empty and every entry is `'covered'` (the tracker was never on the
   page uncovered under the quests window), and `isVisible()` is false. Computer: the array is
   not empty and every entry is `'drawn'`, and the tracker has no `data-covered`. Each `expect`
   carries a message with the array, so a failure shows what the probe saw.

Then:

- Lines 292-293 become `await trackerBack(page, () => press(page, box));` (line 294,
  `isChecked()` true, stays). Lines 297-298 the same.
- Lines 310-311 become `await trackerBack(page, () => press(page, track));`.
- After it, on both devices: shut the quests window (`#quest-log-close`, then wait for
  `#quest-log` detached) and wait for `#quest-tracker:not([data-covered])` visible: pinning
  brought it back, and it is in sight once nothing covers it. Then `page.context().close()` as
  now.
- One comment line above the helper's first use: why a phone waits for `data-covered` and not
  for visible.

No retries, no longer timeouts, no `waitForTimeout` added, no test skipped. Leave the
`waitForTimeout(1500)` at line 270 (it checks that nothing comes back after a reload; not this
block). Nothing else in the file changes.

### 3. The README

In packages/client-web/README.md, "Windows never overlap" (from line 403), after "is hidden
while it does (`data-covered`)" (line 414) add "from the moment it shows up". Nothing else.

Nothing here is a game feature, so there is no new editor switch.

## Not in this block

The server's track round trip (it is correct); how windows are placed; a HUD part that was
already on the page and moves, grows or is shown again by a style change under a window (still
the quarter-second look); the other `waitForTimeout` calls in window-sizes.test.ts; other test
files. If the fix needs a file outside your list, stop and say so in your report.

## Tests (each seen failing before the change)

Before you change anything, run the unchanged file 5 times
(`for i in $(seq 5); do pnpm vitest run tests/e2e/window-sizes.test.ts -t "the X closes it"; done`)
and note how many failed at line 311 and with what message.

Then write the test change (part 2) and run it against the old window-arrange.ts:
`pnpm vitest run tests/e2e/window-sizes.test.ts -t "the X closes it"` (both devices). The
phone case must fail at its first `trackerBack` with a `'drawn'` entry: today nothing covers
the tracker until the next quarter-second look, so the probe records `'drawn'` every time, on
a quiet machine or a busy one. Keep that failing line for your report. The computer case
passes before and after (nothing covers its tracker).

After the change (parts 1 to 3):

- The test that was flaky, ten times in a row, all passing:
  `for i in $(seq 10); do pnpm vitest run tests/e2e/window-sizes.test.ts || break; done`, the
  whole file each time. Report the count. The file writes `docs/art/interface-size-50.png` and
  `docs/art/controls-size-200.png`; they are not yours:
  `git checkout -- docs/art/interface-size-50.png docs/art/controls-size-200.png` before you
  commit.
- Once each, unchanged, since they open windows over the HUD:
  `tests/e2e/hud-layout-sweep.test.ts` (several minutes), `tests/e2e/window-places.test.ts`,
  `tests/e2e/settings-small-screens.test.ts`, `tests/e2e/quests.test.ts` and
  `tests/e2e/phone-hud.test.ts`. If one fails because of the change, stop and say which test
  and line.
- `pnpm vitest run packages/client-web`.

The e2e tests are vitest files that drive Playwright: run each with
`pnpm vitest run tests/e2e/<file>`, one file at a time, with Postgres running (docs/worker.md).
The lock some notes mention is only the admin's machine; do not use it.

## Done

`git fetch origin && git merge origin/claude/new-session-wqq51f` first (fix any conflict in
your own files); `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the tests above; push to
`worker/flakyws` with your report in the last commit's message body: the cause in your own
words, the failing lines from before (line 311's and the probe's), the 5-run count before and
the 10-run count after, every check's result, and anything not done.

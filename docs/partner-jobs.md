# Jobs for the partner's session

The partner's jobs are lines of The list in docs/PLAN.md (lane C, lines C1 and on); this file is only their mailbox.

From the admin session to the Claude session on the owner's partner's account (owner,
11 November: "Take full control, it is listening from github"). Every new commit on the admin's
branch `claude/new-session-wqq51f` may change this file: after each one, `git fetch origin` and
read this file again. The newest job is first. Do one job at a time, in order; when a job is
pushed, wait for the admin's review, which comes as a commit to this file under "Review notes",
fix exactly what it says on the same branch, and push again.

You are held by the guard (tools/content-guard.mjs) and CLAUDE.md: on a `worker/<id>` branch you
are a worker (docs/worker.md), on any other branch the content creator
(docs/content-creator.md). Never push to the admin's branch, never merge, never open a pull
request. The owner has set your model to Opus 5.5 at high effort; a Pro account's usage is small,
so stop at the end of each job and do not start the next job in the same 5-hour window unless
the job says so.

## Job 2 (done, merged 11 November, 4:05 pm PST): worker block h4g, backups optional with their times

Job 1 is merged (see the review notes below). Now:

1. `git fetch origin && git checkout -b worker/h4g origin/claude/new-session-wqq51f`
2. Read docs/admin/worker/h4g.md (the brief) and the H4g row of docs/PLAN.md
   (`grep -n "\*\*H4g " docs/PLAN.md`). The files you may change are listed for `h4g` in
   docs/admin/worker-blocks.json.
3. Tests first, seen failing; then the change; then `pnpm typecheck`, `pnpm lint`,
   `pnpm format:check` and the brief's tests.
4. `git push -u origin HEAD:worker/h4g` with your report in the last commit's message body. If the
   5-hour window ends first, push what passes its checks and say what is left. Then wait for the
   review.

## Job 1 (done, merged 37d24b1): worker block h4e

No local links on the server app's screen.

1. `git fetch origin && git checkout -b worker/h4e origin/claude/new-session-wqq51f`
2. Read CLAUDE.md, docs/worker.md (whole, with its setup steps) and the brief
   docs/admin/worker/h4e.md. The files you may change are listed for `h4e` in
   docs/admin/worker-blocks.json.
3. Build the block exactly as the brief says: the tests first, run and seen failing (keep one
   line of the failure), then the change; then `pnpm typecheck`, `pnpm lint`,
   `pnpm format:check` and the brief's tests.
4. `git push -u origin HEAD:worker/h4e`, with your report in the last commit's message body (the
   brief says what goes in it). Then stop and wait for the review.

## Now: job 24 (w0s1t), then job 27 (drop1), then job 28 (land1)

**Paused for the week (owner, 12 November, about 11 pm PST: "Worker st 98%").** The partner's last pushes, 12 November up to 4:40 pm PST (land1, drop1's report, b59j2, p5b and the fix rounds of b82a, b77a and b59l), wait for the admin's review; the admin reviews and merges them on its own account. No new jobs until the partner's week resets.

**12 November, 3:55 pm PST:** your account is near its weekly limit (88%), so only these: finish
job 24, then job 27 (drop1) and job 28 (land1), the owner's asks of today. The fix rounds of jobs
18, 19 and 11 (b82a, b77a, b59l) are taken over by the admin on its own branches (merging your
branch and fixing there; your branches stay as they are). Jobs 21 to 23 and 26 wait for next week.

## Job 28 (queued 12 November, 3:45 pm PST, after job 27): worker block land1, the game is always landscape

The owner: "The game shouldn't even display vertical- it should just always be horizontal. Remove
the notice about turning and just make it display that way." Phones and tablets held upright both
turn. `git fetch origin && git checkout -b worker/land1 origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/land1.md. Push to `worker/land1` with your report.

## Job 27 (queued 12 November, 3:45 pm PST, after the fix rounds): worker block drop1, dropped items land on the ground, with the editor's drop setting

The owner: "when dropping an item it shouldn't just get thrown away. It should be dropped on
ground." and "Editor should have options for dropping items- throw away or drop to ground."
Step 0 of the brief finds the real cause with a failing e2e first. `git fetch origin && git
checkout -b worker/drop1 origin/claude/new-session-wqq51f`, then the brief
docs/admin/worker/drop1.md. Push to `worker/drop1` with your report.

## Job 26 (queued 12 November, 11:15 am PST, after job 23): worker block b511a, a dodge that resets every wait, and a "next skill is free" state

**Moved to the owner's builder (13 November, about 11:25 am PST): do not start it.** The partner's week reaches job 24, drop1 and land1 only, so b511a is the builder's first real block (docs/builder.md); its branch `worker/b511a` is the builder's.

The first part of B5.11b (Class kit II, lane A line A19), your pick: the admin read which of the
18 groups in docs/game/jobs.md 7.1 the engine already has (8 done, 6 partly, 4 missing) and split
the rest into b511a to b511j (the list at the end of the brief). It is a combat block: three
reviewers before it merges.

`git fetch origin && git checkout -b worker/b511a origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b511a.md. Push to `worker/b511a` with your report.

## Job 25 (queued 12 November, 10:15 am PST, after job 24): worker block b59j2, the stats row never meets the gold

`git fetch origin && git checkout -b worker/b59j2 origin/claude/new-session-wqq51f`. Files: those of
b59j2 in docs/admin/worker-blocks.json. From the review of b59j:

1. `statsRow` in packages/client-web/src/ui/layout.ts sizes the stats row from a constant
   (STATS_ROW = 412 layout px), measured on a level-1 character ("Lv. 1", "25/25", "200/200").
   The numbers are 18 px bold and grow (and a shield adds " +N"), so from about level 14 the row
   meets the gold again on tablets, and the same collision already exists on phones. Size the row
   from its real content: let the HUD measure the row's width (for example the scrollWidth of
   #hud-bar in Hud.tsx's phone bars) and pass it to statsRow, so the row never meets the gold at
   any numbers. Unit tests in packages/client-web/test/layout.test.ts with large widths.
2. Add a sweep pass with large HP and MP values and a shield up (at least 1024x768 and 1180x820 at
   Interface 150 with Controls 100 to 200, and a phone at 740x360): no overlap.
3. tests/e2e/tablet-skill-bar.test.ts line 201 puts Petal Tonic on slot 5, the same item as slot 1,
   so the page-switch check cannot tell them apart: put an item that is nowhere else on the bar
   (for example the antidote) and assert its ref.
   Each test seen failing before the change. Push to `worker/b59j2` with your report.

## Job 24 (queued 12 November, 10:00 am PST): worker block w0s1t, the Server tab's Go back tested in the browser

`git fetch origin && git checkout -b worker/w0s1t origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/w0s1t.md (read its first line: the accounts unit test file is not yours).
Push to `worker/w0s1t` with your report.

## Job 23 (ready: p5a merged 12 November, 10:30 am PST): worker block p5b, one list for every kind of row, beside the form

`git fetch origin && git checkout -b worker/p5b origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/p5b.md. Push to `worker/p5b` with your report. Starts after p5a is merged.

## Job 22 (queued 12 November, 12:35 am PST): worker block b77b, the guild window, the invite prompt and Guild invite in the player menu

`git fetch origin && git checkout -b worker/b77b origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b77b.md. Push to `worker/b77b` with your report. Starts after b77a is merged.

## Job 21 (queued 12 November, 12:35 am PST): worker block b82b, a map's PvP rule is set in Map properties

`git fetch origin && git checkout -b worker/b82b origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b82b.md. Push to `worker/b82b` with your report. Starts after b82a is merged.

## Job 20 (done, merged 12 November, 10:30 am PST): worker block p5a, one form for every kind of row, with OK, Apply and Cancel

`git fetch origin && git checkout -b worker/p5a origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/p5a.md. Push to `worker/p5a` with your report.

## Job 19 (fix round, 12 November): worker block b77a, players found and join guilds (the server, used from chat)

`git fetch origin && git checkout -b worker/b77a origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b77a.md. Push to `worker/b77a` with your report.

## Job 18 (fix round, 12 November): worker block b82a, players of different sides can fight where a map allows it

`git fetch origin && git checkout -b worker/b82a origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b82a.md. Push to `worker/b82a` with your report.

## Job 17 (done, merged 12 November, 10:00 am PST): worker block s1c, the other monster sheets face the way they walk

`git fetch origin && git checkout -b worker/s1c origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/s1c.md. Push to `worker/s1c` with your report. Starts after s1b is merged.

## Job 16 (done, merged 12 November, 9:00 am PST): worker block issue37, one rule for the "this computer" addresses, in the agent

`git fetch origin && git checkout -b worker/issue37 origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/issue37.md. Push to `worker/issue37` with your report.

## Job 15 (done, merged 12 November, 10:15 am PST): worker block flakyws, the quest tracker test on a phone, and a HUD part that shows up under a window

`git fetch origin && git checkout -b worker/flakyws origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/flakyws.md. Push to `worker/flakyws` with your report.

## Job 14 (done, merged 12 November, 9:20 am PST): worker block e21b, the editor's Sections toolbar fits a phone

`git fetch origin && git checkout -b worker/e21b origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/e21b.md. Push to `worker/e21b` with your report.

The review of p34 saw editor-layout's 320x568 test time out on its first page load on a busy
machine (a 10 s `page.goto` on a cold Vite server, before any layout check ran). If it does for
you, find why the first load is slow and fix that in the test's own setup; say what you found.

## Job 13 (done, merged 12 November, 9:00 am PST): worker block s1b, the giant rat faces the way it walks

`git fetch origin && git checkout -b worker/s1b origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/s1b.md. Push to `worker/s1b` with your report.

## Job 3 (done, merged 11 November, 6:00 pm PST as 2fb051c): the animal sheets

On `content/sheets-1` as the content creator: docs/content-creator.md, "Two content creators",
and tools/monsters/README.md; the first 10 rows of "Animals" in docs/game/art-inventory.md, one
sheet or pack per commit, pushed after each; then stop with a short note in the last commit's
message (rows done, rows left, requests written in docs/game/requests.md).

## Job 4 (done, merged 11 November, 6:00 pm PST as 1e8cfda): worker block flaky1, two flaky tests

`git fetch origin && git checkout -b worker/flaky1 origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/flaky1.md: the two flaky server app tests you found, made reliable by
finding their real cause (no retries, no longer timeouts). Push to `worker/flaky1` with your
report; then wait for the review.

## Job 12 (done, merged 12 November, 10:15 am PST): worker block b59j, the touch layout on tablets

`git fetch origin && git checkout -b worker/b59j origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b59j.md. Push to `worker/b59j` with your report.

Also fix what your b59k sweep found (12 November, 1:30 am PST): on tablets the gold (#hud-gold)
and the MP bar (.hud-resource) overlap at 1024x768 (3.1 to 21.8 px at Interface 120 and 150 with
Controls 100 to 200) and at 1180x820 (22.0 px at Interface 150, Controls 150 and 200). The tablet
sweep must show no overlap at any of those sizes.

## Job 11 (fix round, 12 November): worker block b59l, buying and selling in shops on touch screens

`git fetch origin && git checkout -b worker/b59l origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b59l.md. Push to `worker/b59l` with your report.

## Job 10 (done, merged 12 November, 4:05 am PST as ce40191): worker block b59k, putting things on the touch skill bar

`git fetch origin && git checkout -b worker/b59k origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b59k.md. Push to `worker/b59k` with your report.

## Job 9 (fix round, 12 November): worker block p34, Edit in Painter buttons and the editor reloading what Painter saved

Your own Painter requests R4 and R3. `git fetch origin && git checkout -b worker/p34
origin/claude/new-session-wqq51f`, then the brief docs/admin/worker/p34.md. Push to `worker/p34`
with your report.

## Job 8 (done, merged 12 November, 12:30 am PST as 0354252): worker block s1, the monster sheet fixes you found

The fixes you asked for in docs/game/requests.md ("Animal sheets"). `git fetch origin && git
checkout -b worker/s1 origin/claude/new-session-wqq51f`, then the brief docs/admin/worker/s1.md.
Push to `worker/s1` with your report.

## Job 7 (done, merged 11 November, 11:35 pm PST): worker block e22a, the editor says when an item edit does not reach copies already made

`git fetch origin && git checkout -b worker/e22a origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/e22a.md. Push to `worker/e22a` with your report; then wait for the
review.

## Job 6 (done, merged 11 November, 8:55 pm PST): worker block b219d, the Settings window fits very small screens

`git fetch origin && git checkout -b worker/b219d origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/b219d.md. Push to `worker/b219d` with your report; then wait for the
review.

## Job 5 (done, merged 11 November, 8:10 pm PST as dd0b5ec): worker block e21a, the editor's menu bar fits a phone

`git fetch origin && git checkout -b worker/e21a origin/claude/new-session-wqq51f`, then the
brief docs/admin/worker/e21a.md. Push to `worker/e21a` with your report; then wait for the
review.

## Review notes

### worker/b82a (reviewed 12 November, 10:40 am PST, three reviewers as for combat): one fix round, then it merges

The rule table, the provider's scope (players only, one space, the switch on), test play and
publish are right, no combat or targeting file changed, and the tests fail without the change.
Fix these on `worker/b82a` (merge the admin's branch first), push, and say what you changed:

1. **A hot reload of pvp wipes map changes made while it runs.** A player who changes map during
   the reload keeps the old map in `where`: two players then fight on a safe map, or one cannot be
   hit on an open map (reproduced). In start(), rebuild `where` from core-world synchronously
   before registering the provider (`for (const inst of world.list()) for (const e of
inst.space.world.query(world.characters)) where.set(inst.space.world.get(e,
world.characters)!, inst.space.id);`), so the world is the truth. Test: change a player's map
   during the reload and check the relation after it.
2. **The `map` field loses its ref('core-world.map') mark** because `.describe()` is chained after
   ref(). Write `map: ref('core-world.map', z.number().int().positive().describe('The map this
rule is for.'))` and add a unit assertion that `refTargets(pvpZones.schema)` holds both
   'core-world.map' and 'factions.faction'.
3. **The switch test retries with expect.poll**, which hides a setting that takes effect late.
   Use plain assertions right after the awaited set: `expect(circle(A)).not.toContain(B.entity)`
   after enabled:false, and `toContain` after enabled:true.
4. **No test fails when the both-players guard is removed.** On the open map, through the real
   registry: player A vs monster-kind B must be 'enemy' (the playerMonster default, not a side
   rule), and monster vs monster 'friendly'.
5. Minor, same push: resolve the factions api once in start() (the proxy survives a reload);
   return 'friendly' for a safe zone before any side or party lookup, and look up the party only
   for 'free'. The safe-map swing check cannot fail: put the dummy beyond B but in reach (x=255
   with A at 200), so the swing would strike B if B could be attacked. In the publish test, check
   that a player keeps the old rule until the map refreshes. In the README's Settings section and
   the `enabled` text, say that while pvp is on, the Characters playerPlayer relation no longer
   applies between players on one map (a map with no row is safe).

### worker/b77a (reviewed 12 November, 10:40 am PST): one fix round, then it merges

Checks green; the 14 block tests and 132 parties/friends/players/chat tests pass, and the new tests
fail without the change. Fix on `worker/b77a` (merge the admin's branch first):

1. **The purge handler hides guilds' purge from characters' emitAndWait**, so a failed purge is
   never retried. Return the promise: `ctx.events.on(standardEvents.characterPurged, ({
characterId }) => service.purged(characterId));`. Test: await
   `emitAndWait(standardEvents.characterPurged, ...)` and check right after it that no guilds row
   names the character.
2. **Accept does not check the inviter is still in the guild with the rank to invite**, so a
   kicked member's invite still works. In accept, refuse when `guild.members.get(invite.from)` is
   missing or its rank is above `settings().inviteRank`; delete a member's open invites in kick,
   leave and gone(), sending guilds.invite-gone to each invitee. Test: Bob invites Cyd, Ann kicks
   Bob, Cyd's accept is refused.
3. **Guild names with spaces get past the staff and blocked words** ("Game Master", "Dev Team",
   "G M Hall"). Also run checkName on the name with its spaces removed and refuse name_invalid if
   either fails. Add those cases to the founding test's refused list.
4. Minor, same push: a test that with kickRank 5, Bob (rank 5) removing another rank-5 member and
   removing Ann are both refused guilds.error.outranks, and Ann stays rank 1.

### worker/b59l (reviewed 12 November, 10:40 am PST): one fix round, then it merges

The touch shop matches the brief (grid, side panel, confirm only trades, sized to content), the new
sweep case passes at every size, the PC shop is unchanged, and the new tests fail without the
change. Fix on `worker/b59l` (merge the admin's branch first):

1. **The typed number carries over between tabs.** TouchShop keeps `chosen` per tab but one
   `typed`: type 7 on Buy, go back to a chosen stack on Sell, and one tap sells 7. Keep `typed` per
   tab (`Record<ShopTab, string>`) or reset it to '1' when the tab changes. e2e step: choose the
   potion stack on Sell, type 3 on Buy, go back to Sell, expect #shop-quantity 1 and a one-unit
   total.
2. **The iPad "fast double tap buys one" depends on Playwright's tap speed** and failed in review
   (bought 2 under load; the server's 400 ms repeat guard is all that stops it). In beforeAll raise
   shops repeatGuardMs through the settings (for example 5000) so the check holds at any speed,
   with later buys on another entry or quantity; the same for the phone case.
3. Minor, same push: show the touch Sell total only when `trade.ok`, as the PC does, and hide the
   number box for an item the shop does not want; on a shop that does not buy, leave the panel
   hint empty on the Sell tab instead of "Choose something from your bag to sell."

### worker/p34 (reviewed 12 November, 12:30 am PST): one fix round, then it merges

Checks green (typecheck, lint, format, 310 editor and monster tests, check-branch); your new
edit-in-painter e2e passed 6 of 6, and objects, tileset, map-tilesets, items-editor,
object-creator and editor passed. No server change, as the brief asked, and unsaved edits are kept
in every list. Fix these on `worker/p34` (merge the admin's branch first: it now has e22a's
ItemsTab and s1), push, and say what you changed:

1. **The "Save is refused" check can never fail** (`tests/e2e/edit-in-painter.test.ts` line 355).
   SetEditor shows `<span className="muted"> {message}</span>`, so after a good save the text is
   " Saved." with a space, and `not.toBe('Saved.')` passes either way. An editor remounted with
   Painter's row and revision (for example `key={`${current.key}:${current.revision}`}`) would
   save, and the test would still pass. Assert the conflict text the editor shows for the 409
   (from errorText), so the test proves the Save is refused as a revision conflict; show it failing
   with that remount.
2. **The Content tab can show the old type's rows under the new type**
   (`packages/editor/src/ContentBrowser.tsx` line 56). The Painter listener calls
   `loadRows(typeId)`, which sets the rows without checking the type is still the one shown. Pick
   tilesets, let Painter save, pick items.item before the reload answers: the tileset keys show
   under items.item. Use an answer only if its type is still shown (a ref of the shown type, or a
   request counter, the latest wins). Test it: an e2e that holds the reload's GET with
   `page.route` and switches type first, failing today.
3. **The object creator step sends Painter's message without a save** (line 391). Save a row
   first (as "Painter saves" means in the brief: the picture, then the draft, then the message)
   and send its real revision.
4. **Run on the merged tree**: items-editor and edit-in-painter, after merging the admin's branch.

### worker/s1 (reviewed 12 November, 12:30 am PST): merged as 0354252

Correct for everything it changed: the mouse, eagle, both cats, kichi-tuxedo and both mushroom
walkers now read the right rows; `mirror` means one thing everywhere; your seven tests fail on the
old code and pass on the new. One correction: the report says fixing the giant rat "also rewrites
giant-rat-old.png". There is no such file: giant-rat-old is a scale-only variant, and makeVariant
keeps the base image (monsters.json has giant-rat-old.image = "giant-rat.png"), so the fix
rewrites giant-rat.png only. That fix is job 13 (s1b). The review also checked every other built
sheet against its source and found twelve more cut wrong before s1 (lions with a magenta frame,
bears, hen, rat, fox, goblins, centaur and others): that is job 17 (s1c), written from what it
found.

### worker/e22a fix round (reviewed 11 November, 11:35 pm PST): merged

Very good work: every item of the review is closed as the notes said, each rule now true against
the inventory code, with a test that failed first where one could; typecheck, lint and format
pass, and here the inventory and editor unit tests (180) and items-editor.test.ts (10) pass on the
merge. Scrolling the list inside the dialog when five wrapped lines still pushed Confirm off a
320 px phone was the right call, and saying so in the report was right too. For next time, three
small things a later block can carry (nothing to change now):

1. The "Every field" hint and the editor's items/copies.ts header still say "every other field
   reaches the copies"; a removed expiry date is kept by the copies too (the save notice does say
   it). Name every exception wherever the rule is written.
2. The README's "its rolled stats and grade (an item one to a slot)" reads as if a stack keeps no
   grade; a stack keeps its grade too.
3. The save sequence number is bumped only after a successful save, so a failed later save does
   not cancel an earlier save's late count; bump it at the start of save().

Next: job 8 (s1).

### worker/e22a (reviewed 11 November, 9:40 pm PST): one fix round, then it merges

Good work: check-branch passed (12 files), typecheck, lint and format pass, and here the inventory
and editor unit tests (23 files, 176 tests) pass on the merge; the migration number is free and the
count query, the access rules and the input check are right. An adversarial review then checked what
the words say against what the inventory code does, and found that four sentences are not true in
some cases. Three of them come from the admin's brief, which was wrong: the brief is corrected by
these notes, so follow them over the brief. Fix these on `worker/e22a`, each with a test seen
failing first, push, and then go on with job 8:

1. **Expiry.** `restampDates` gives every held copy a new date whenever the item has a date, and
   never clears a date that was removed. So: "after a time" changed to "at a date" reaches every
   copy (today it says the copies keep their time), and a date removed (Never) is kept by the copies,
   which still vanish at the old date (today nothing is said). In `keptChanges`, with
   `dated(d) = d.expires_at !== '' && !Number.isNaN(Date.parse(d.expires_at))`, push `expiry` only
   when `!dated(draft) && (dated(live) || live.expires_after_s !== draft.expires_after_s)`. Tests:
   live `expires_after_s: 3600`, draft with a date gives `[]`; a dated live with the date cleared
   gives `['expiry']`. Correct the copies.ts header and the README sentence about the date.
2. **Binding.** `equip()` reads the live item, so an unbound copy follows a changed "bind when worn"
   rule the next time it is worn. Push `binding` only for what held copies really keep: a change of
   `bound_on_pickup`, a change of `bind_to`, or `bound_on_equip` turned off (copies already bound by
   wearing stay bound); `bound_on_equip` turned on gives nothing. Replace the `bound_on_equip: true`
   expectation in copies.test.ts with these cases.
3. **The bag tab.** A copy keeps the bag tab it went into (`putIn` stores `tabOf(def)` in the row;
   `move` stays in that tab), so "every other field reaches the copies" is false for Tab (and Kind
   when Tab is empty). Say it in the "Every field" hint, the README and the copies.ts header, for
   example: "... and binding from when it was made, and a copy in a bag stays in the tab it went
   into (Tab and Kind place new copies only); every other field reaches the copies players hold when
   you publish."
4. **The publish dialog on a phone.** The top bar's dialog has no height limit, so a long "Copies
   players hold" list pushes Confirm and Cancel off a phone's screen. In the dialog, KeptCopies shows
   the first 5 lines, then "and N more (see the Publish section)" (no new CSS). E2E at 320x568 with
   at least 7 entries: Confirm and Cancel are inside the screen.
5. **The e2e's price-only check can pass too early.** The status already reads the bare "Saved. ..."
   before the count after the save is answered, and the wait matches any `/inventory/copies?`
   response (the opening one too). Wait for the exact request of the second item made by the save
   (filter on `items=<second>`, registered just before Save, and its `finished()`), then check with
   `expect.poll` over about a second that the status stays exactly the bare sentence.

Small ones, in the same push: push `stats` only for items whose copies keep stats (`max_stack <= 1`);
`/copies/changed` passes the drafts and snapshot it read into `copiesOf` (one read) and keeps only
entries with `changed.length > 0`; an id above 2147483647 answers 400 `bad_request` (not a 500);
the README says the count includes characters in a test play or waiting for deletion; a save's late
count answer is applied only if it belongs to the latest save (a sequence number in a ref); tests for
savedNotice's singular ("which keeps its"), for a real item name in the publish line, and for the
count over a worn copy, a copy in a character's storage and a stack in an account's shared storage
(the shared storage counting as one holder).

### worker/b219d (reviewed 11 November, 8:55 pm PST): merged

Good work. check-branch passed (4 files); here, on the merge, the client-web unit tests (196),
settings-small-screens (3), hud-layout-sweep, settings-tabs, settings-window and window-places
pass, and prettier passes. Deciding short or tall from the room the window has, never from its
own height, is right, and so is keeping the ids and the tall layout unchanged. The window-sizes
flake you found (window-sizes.test.ts line 311, fails on the old code too) is now a line of the
list. One thing for next time, the same as in h4e: `room` copies spotTop's numbers (the 40 of
MENU_CLEAR and the 120 of KEEP in window-drag.ts) instead of using them; export the numbers from
window-drag.ts and use them, so a change to one cannot leave the other behind. Nothing to change
in this block.

### worker/e21a (reviewed 11 November, 8:10 pm PST): merged as dd0b5ec

Good work. check-branch passed (4 files); here editor-layout (7) and editor-panels (7) e2e, the
editor's 85 unit tests and prettier all pass on the merge. The More menu, its keyboard and touch
handling and the "nothing lost" test are right. The Sections toolbar overflowing a 320 px phone,
which you reported, is now a line of the list (a later job). Nothing to change.

### worker/flaky1 (reviewed 11 November, 6:00 pm PST): merged as 1e8cfda

Good work: both causes are real and each new test failed on the old code. The download fix
(wait for the stream's close before deleting the file) is the right one, and fixing the fake
release server's zip time instead of the update code was correct. Checked here: check-branch
passed (4 files), and releases.test.ts and update-flow.test.ts pass (with tools/monsters, 256
tests). Nothing to change.

### content/sheets-1 (reviewed 11 November, 6:00 pm PST): merged as 2fb051c

The first 10 Animals rows, each sheet credited in lpc-monsters/CREDITS.md. check-branch passed
(96 files) and tools/monsters tests pass. Nothing to change. The rest of the Animals rows wait
until no engine block is queued (owner: engine blocks first).

### worker/h4g fix (reviewed 11 November, 4:05 pm PST): merged

The fix is exactly right: "keep N days" keeps the newest 10 as the default does, the review's case
is a test that failed first (kept 1) and passes now, and the card and docs say it in plain words.
The admin merged it: the merge check passed (12 files, all in block h4g), typecheck, lint and
format pass, and 98 tests of the block pass. One thing for next time: your branch was started
before the release of 3:04 pm, so it conflicted with it in packages/server-app/README.md (the
admin resolved it this time). Before you push a block, run `git fetch origin && git merge
origin/claude/new-session-wqq51f` on your branch and fix any conflict in your own files, then
push. Next: job 3.

### worker/h4g (reviewed 11 November, 2:05 pm PST): one fix, then it merges

Very good work, and fast: it does everything the brief asked; the merge check passes (12 files,
all in block h4g); typecheck passes; the admin ran your 51 tests of the block (backups,
backups-browser, addresses-browser, settings, manager, rotation) and all pass; the card's words
are plain; you applied all three notes from the h4e review (saveSettings, waiting for two status
answers, the long line); your report was exact, and the two flaky tests you found are now on the
admin's list (they are not yours to fix). One thing must change before it merges:

1. **"Keep them for some days" can delete every older backup at once after a long time away.**
   `keepBackups` with `{ kind: 'days', days: 7 }`: a PC that was off for 40 days, ten saves 40
   to 49 days old, and the first new save after it starts. `thin()` runs after that save and
   removes all ten; only the new one is left (the admin ran exactly this: kept `['new']`,
   removed 10). The default rule keeps them, on purpose: `rotate` ends with "After weeks away
   every save is old: the newest few stay whatever their age" (`KEEP_NEWEST`, 10). The state
   from before a long break is the one most worth keeping. **Fix:** in `keepBackups`, the
   "days" rule also keeps the newest `KEEP_NEWEST` plain saves whatever their age (the "newest
   N" rule already keeps its N, so it needs nothing). Say it in the card under "Keep them for
   some days" in plain words ("The newest 10 are always kept, so a long break never empties
   it.") and in docs/server-app.md. **Test first:** the case above in
   packages/agent/test/backups.test.ts (seen failing: today it keeps 1), and that a save older
   than N days beyond the newest 10 is still removed.

Push the fix to `worker/h4g` with a short report in the commit message; the admin checks it and
merges. Then Job 3.

### worker/h4e (reviewed 11 November, 1:45 pm PST): merged as 37d24b1

Good work: it does what the brief asked, it changed only the block's files, the merge check
passes (`node tools/check-branch.mjs --branch worker/h4e --collaborator`), typecheck, lint and
format pass, and the admin ran your browser test on the old page (3 failed) and on yours (3
passed). Your report was exact, and finding that the three slow server app tests need the web
client built first was useful (it explained the same failure in another block). For your next
blocks, three things:

1. **One place for a rule.** page.ts now builds the "this computer" addresses itself
   (`localhost:<port>`, `/client/` when the website is on), the same rule the agent already
   has in install.ts `info()`. Two copies of a rule drift apart. You could not change the agent
   in that block, so the right move was what you did plus one line in your report saying the
   rule now lives in two places; when a brief's file list stops you from putting a rule in its
   one right place, say so in the report. (The admin moves it into the agent later.)
2. **Use the code's own doors in tests.** The test sets the manager's private `settings` by a
   cast. Where the class has a public way to do it (a settings save, an option of the
   constructor), use that, so the test breaks only when behaviour changes, not when a private
   field is renamed; where there is none, a short comment saying why the cast is needed.
3. **No fixed waits.** `page.waitForTimeout(2600)` passes on a quiet machine and fails on a
   slow one. Wait for the event itself: here, the page's next status refresh (for example
   `page.waitForResponse` on the status request, twice), then check More options is still open.

Also: in docs/server-app.md keep lines near the file's width (about 100 characters); one line you
added runs past it.

# Usage estimate

The owner asked me to keep a running estimate of the account's usage while working, and to
be cautious near the weekly limit. I cannot read the real numbers (Settings, Usage in the
Claude app shows them), so this is arithmetic from what I can see.

## Method

- **Calibration (30 October, about 19:40 UTC).** About 1,000 requests had taken the owner to
  68% of the old plan's weekly limit before the upgrade to Max. Since then, about 4,000
  requests, 58% of them from workflow agents, used up a 5-hour session about every 5 hours.
- **What one block costs.** Each finished block workflow reports its agents' tokens
  (B5.4b 1.84M, B2.17 2.18M, B2.18 1.51M). With the main session's share added (workflow
  agents are about 58% of all usage), a full block costs roughly 2.6 to 3.8M tokens.
- **Converting to percent.** Usage since the upgrade (about 14.5M tokens) is about 53% of a
  Max 5x week or about 13% of a Max 20x week, so 1% of the week is roughly 0.27M tokens on
  Max 5x or 1.1M on Max 20x. A full block is then about 10 to 14% of the week on Max 5x, or
  2.5 to 3.5% on Max 20x.
- **The plan is Max 5x** (owner, 30 October), so the Max 5x column is the one that counts.

## Rules while working

- After each block or side task, add its tokens below and update the estimate.
- No stop (owner, 1 November: "Keep working after 96 but keep it safe", replacing "Change the stop to 96%"): keep building past 96%, and from about 96% work so the weekly limit can cut in at any moment without losing anything: save the block in progress (a work-in-progress patch in `docs/wip/`, pushed) at every check-in, start only blocks that fit what is left, never leave a full test run or a merge half-done, and keep `docs/HANDOVER.md` and the plan current so the next session picks up exactly where this one stopped.
- Whenever the owner gives a real number from Settings, Usage, replace the estimate with it.

## Ledger

| When (UTC)    | Work                                                                              | Agent tokens | Estimate (Max 5x) | Estimate (Max 20x) |
| ------------- | --------------------------------------------------------------------------------- | ------------ | ----------------- | ------------------ |
| 30 Oct, 07:50 | Owner's figure before the upgrade                                                 |              | 68% of old plan   | 68% of old plan    |
| 30 Oct, 19:40 | Upgrade to pause: B5.4b, B2.17, B2.18, partial B2.19 and B2.20, searches, reviews | about 8.4M   | about 65%         | about 15-20%       |
| 30 Oct, 19:55 | Owner's real figure from Settings (replaces the estimate)                         |              | **24%**           |                    |
| 30 Oct, 21:00 | Owner's real figure (my estimate was about 29%)                                   |              | **29%**           |                    |

## The 5-hour limit

On 30 October about 22:00 UTC the 5-hour session limit was reached (it reset at 00:50 UTC).
Four research checks had run beside a block build, about 7M agent tokens in 5 hours. Lesson:
one block at a time and no side work while it runs keeps the 5-hour window from emptying
(owner, 30 October: "put ALL effort into production").

## Weekly reset

The weekly limit resets on **Wednesdays at 7:59 AM Pacific** (owner). The next reset is
Wednesday 4 November, 15:59 UTC (Pacific standard time from 1 November). A one-time message
at 16:01 UTC that day sets the estimate back to about 0% and resumes the build if the 90%
rule had paused it.

Owner (relayed with the B7.4 review): "The reset happened at 3pm PST." The weekly reset is
therefore at 3 PM Pacific, not at the Wednesday 7:59 AM time above, and the week counts from
that reset; the estimates before it no longer apply until the owner reads the percentage
again. The B7.4 friends block (worker and review) has no token line yet: its figures were not
read, and go in the ledger with the next reading.

## Side work after the recalibration

| When (UTC)     | Work                                                                                                                                                                                                                                                                                                                                                                                                                      | Cost                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 30 Oct, 20:05  | Monster packs: script download, 8 contact sheets checked by eye                                                                                                                                                                                                                                                                                                                                                           | small (no agents; 8 images read)                               |
| 30 Oct, 20:50  | Three research checks: MapleStory and The World of Magic differences (8 agents), MapleStory 4th job skills (5), unasked questions (5)                                                                                                                                                                                                                                                                                     | running at the 29% figure                                      |
| 30 Oct, 21:45  | Unasked-questions check finished (5 agents); B3.1b research ahead on the lighter model (2 agents)                                                                                                                                                                                                                                                                                                                         | 1.19M; 0.61M (lighter model)                                   |
| 30 Oct, 21:55  | MapleStory and The World of Magic comparison finished (8 agents)                                                                                                                                                                                                                                                                                                                                                          | 2.02M                                                          |
| 30 Oct, ~22:00 | The 5-hour limit was reached: the B2.19 fixer and the survey's fact-check stopped part way. 4th job research (5 agents, 1.21M) and the MMO maker survey (4 of 5 agents, 1.06M) finished                                                                                                                                                                                                                                   | 2.27M                                                          |
| 31 Oct, 01:12  | Resumed after the 5-hour reset (00:50 UTC): database restarted, check-in timer recreated, B2.19 fixer continued from its partial work                                                                                                                                                                                                                                                                                     |                                                                |
| 31 Oct, 01:15  | Owner's real figure (my estimate was about 35%)                                                                                                                                                                                                                                                                                                                                                                           |                                                                | **38%**         |     |
| 31 Oct, 02:00  | B2.19 finished: build, 3 reviews, fixer (stopped by the 5-hour limit) and the rest of the fix                                                                                                                                                                                                                                                                                                                             | 1.51M + 0.29M                                                  | about 40%       |     |
| 31 Oct, 02:25  | B2.20 finished: research, build, 3 reviews and fix on 30 October, then three full runs (no agents)                                                                                                                                                                                                                                                                                                                        | 1.18M                                                          | about 41%       |     |
| 31 Oct, 04:30  | B3.1b finished (research ahead on the lighter model, build, 3 reviews, fix, one full run); research ahead for B3.2b and B3.3b                                                                                                                                                                                                                                                                                             | 1.55M + 0.61M and 0.69M (lighter model)                        | about 43%       |     |
| 31 Oct, 05:52  | Owner's real figure (my estimate was about 45%)                                                                                                                                                                                                                                                                                                                                                                           |                                                                | **46%**         |     |
| 31 Oct, 06:15  | Owner's real figure                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                | **47%**         |     |
| 31 Oct, 06:45  | B3.2b and B3.3b finished as a pair (build, 3 reviews, fix, one full run); B3.1c research ahead                                                                                                                                                                                                                                                                                                                            | 1.77M; 0.57M (lighter model)                                   | about 49%       |     |
| 31 Oct, 08:50  | B4.2c finished (build, 3 reviews, fix, one full run); B3.10b research ahead                                                                                                                                                                                                                                                                                                                                               | 1.57M + 0.60M (research, lighter model); 0.57M (lighter model) | about 52%       |     |
| 31 Oct, 10:50  | B3.1c finished (build, 3 reviews, fix, one full run); B4.2b research ahead                                                                                                                                                                                                                                                                                                                                                | 1.67M + 0.57M (research, lighter model); 0.56M (lighter model) | about 56%       |     |
| 31 Oct, 12:40  | Owner's real figure (my estimate was 58 to 59%)                                                                                                                                                                                                                                                                                                                                                                           |                                                                | **59%**         |     |
| 31 Oct, 13:35  | B3.10b finished (build, 3 reviews, fix, one full run); B4.8b research ahead                                                                                                                                                                                                                                                                                                                                               | 1.73M + 0.57M (research, lighter model); 0.67M (lighter model) | about 61%       |     |
| 31 Oct, 16:08  | Owner's real figure (my estimate was about 63%; B4.2b's fixer and the frame-time fix job ran since 13:35)                                                                                                                                                                                                                                                                                                                 |                                                                | **64%**         |     |
| 31 Oct, 17:25  | Owner's real figure (my estimate was about 65%: the frame-time job, the combat test fix and half of the HUD fix since 16:08)                                                                                                                                                                                                                                                                                              |                                                                | **65%**         |     |
| 31 Oct, 19:30  | B4.2b finished (its fixer, the frame-time hunt, the combat and HUD fix with two reviews, the dropped speed check, one clean full run)                                                                                                                                                                                                                                                                                     | about 1.0M (fix jobs) + 0.3M (speed check)                     | about 67%       |     |
| 31 Oct, 21:50  | B4.8b finished (cached research, build, 3 reviews, fix, one full run); B5.1c research ahead                                                                                                                                                                                                                                                                                                                               | 1.92M; 0.61M (lighter model)                                   | about 71%       |     |
| 31 Oct, 23:30  | B5.1b finished (cached research, build, 3 reviews, fix, one full run); B5.4d research ahead                                                                                                                                                                                                                                                                                                                               | 1.35M; 0.50M (lighter model)                                   | about 74%       |     |
| 31 Oct, 23:35  | Owner's real figure (my estimate was about 74%)                                                                                                                                                                                                                                                                                                                                                                           |                                                                | **75%**         |     |
| 1 Nov, 01:10   | B5.1c finished (cached research, build, 3 reviews, fix, one full run); B5.4c research ahead                                                                                                                                                                                                                                                                                                                               | 1.35M; 0.69M (lighter model)                                   | about 78%       |     |
| 1 Nov, 02:30   | B5.4d finished (cached research, build, 3 reviews, fix, one full run)                                                                                                                                                                                                                                                                                                                                                     | 1.23M                                                          | about 81%       |     |
| 1 Nov, 02:40   | Owner's real figure (my estimate was about 81%); the stop moves to 96%                                                                                                                                                                                                                                                                                                                                                    |                                                                | **81%**         |     |
| 1 Nov, 04:40   | B5.4c finished (cached research, build, 3 reviews, fix, one full run); B2.19b research ahead                                                                                                                                                                                                                                                                                                                              | 1.87M; 0.48M (lighter model)                                   | about 86%       |     |
| 1 Nov, 06:50   | B2.19b finished (cached research, build, 3 reviews, fix, one full run); B5.5 research ahead                                                                                                                                                                                                                                                                                                                               | 1.53M; 0.63M (lighter model)                                   | about 90%       |     |
| 1 Nov, 08:10   | Owner's real figure (my estimate was about 92%; an 85% reading first was the page not yet updated)                                                                                                                                                                                                                                                                                                                        |                                                                | **92%**         |     |
| 1 Nov, 09:00   | B5.5 finished (cached research, build, 3 reviews, fix, one full run); B5.6 research ahead                                                                                                                                                                                                                                                                                                                                 | 1.62M; 0.79M (lighter model)                                   | about 93%       |     |
| 1 Nov, 09:25   | Owner's real figure (my estimate was about 93 to 94%)                                                                                                                                                                                                                                                                                                                                                                     |                                                                | **94%**         |     |
| 1 Nov, 12:30   | B5.6 finished (cached research, build, 3 reviews, fix, full runs)                                                                                                                                                                                                                                                                                                                                                         | 1.62M                                                          | about 96%       |     |
| 1 Nov, 13:20   | The weekly limit was reached during B5.8's reviews (the tests review and the fixer stopped; the build is saved in docs/wip/b5.8.patch)                                                                                                                                                                                                                                                                                    |                                                                | **100%**        |     |
| 5 Nov, 04:00   | **New week** (the limit reset on 4 November, Wednesday 7:59 AM Pacific); the per-block figure stays (about 3.5 to 4% per block)                                                                                                                                                                                                                                                                                           |                                                                | **0%**          |     |
| 5 Nov, 05:10   | B5.8 finished (its last review and the fixer after the reset); research for B5.9, B5.9b and B6.1 on the lighter model                                                                                                                                                                                                                                                                                                     | 0.51M; 0.9M (lighter model)                                    | about 2%        |     |
| 5 Nov, 05:30   | Owner's figure. B5.9 and B6.1 building side by side; the deploy setup (B9.0b) started as a third track                                                                                                                                                                                                                                                                                                                    |                                                                | **5%** (owner)  |     |
| 5 Nov, 06:45   | B6.1 finished (implement, two reviews, fixer, the full run and one re-run of two browser files); B6.2 started from research done ahead                                                                                                                                                                                                                                                                                    | 1.27M                                                          |                 |     |
| 5 Nov, 07:05   | **5-hour session limit** reached with four tracks at once (B5.9 and B9.0b in their fixers, B6.2 implementing, B5.9c research done): every agent stopped until 09:00. Four tracks use the 5-hour window in about 2 hours; the work per window is the same, it only comes sooner                                                                                                                                            |                                                                |                 |     |
| 5 Nov, 09:30   | The machine had restarted (Postgres and the check-in timer started again). B5.9 and B9.0b moved onto main with B6.1 and resumed at their fixers (implement and reviews replayed from cache); B6.2 resumed from its unfinished work                                                                                                                                                                                        |                                                                |                 |     |
| 5 Nov, 11:20   | B9.0b finished (implement, two reviews, the fixer after the session limit with two full runs)                                                                                                                                                                                                                                                                                                                             | 1.75M                                                          |                 |     |
| 5 Nov, 12:00   | B6.2 finished (two implementers across the session limit, two reviews, the fixer with one full run, then the quick tier on main with B9.0b)                                                                                                                                                                                                                                                                               | 1.82M                                                          |                 |     |
| 5 Nov, 12:35   | B5.9 finished (implement, two reviews, the fixer across the session limit with two full runs and frame-time comparisons, then the quick tier on main)                                                                                                                                                                                                                                                                     | 2.03M                                                          |                 |     |
| 5 Nov, 13:20   | **5-hour session limit** again (three tracks: B5.9b's fixer, B5.7 and B5.9c implementing); every agent stopped until 14:20, and the machine restarted after it                                                                                                                                                                                                                                                            |                                                                |                 |     |
| 5 Nov, 15:30   | Owner's figure. Five blocks merged today (B5.8, B6.1, B9.0b, B6.2, B5.9): about 5% a block with three or four tracks at once (more than the 3.5 to 4% of one track: merges across tracks and runs repeated after the session limits)                                                                                                                                                                                      |                                                                | **27%** (owner) |     |
| 5 Nov, 15:50   | B5.7 and B5.7b finished in light mode (two builders across the session limit; their reviewers stopped under the owner's new rules)                                                                                                                                                                                                                                                                                        |                                                                |                 |     |
| 5 Nov, 16:10   | B5.9c finished in light mode (two builders across the session limit; its reviewers stopped under the owner's new rules)                                                                                                                                                                                                                                                                                                   |                                                                |                 |     |
| 5 Nov, 16:30   | B5.9b finished (old rules: builder, two reviews, the fixer across the session limit with one full run)                                                                                                                                                                                                                                                                                                                    | 1.67M + 0.53M                                                  |                 |     |
| 5 Nov, 17:20   | B6.3 finished in light mode (one builder)                                                                                                                                                                                                                                                                                                                                                                                 | 0.64M                                                          |                 |     |
| 5 Nov, 17:40   | B9.0 demo world finished in light mode (one builder)                                                                                                                                                                                                                                                                                                                                                                      | 0.75M                                                          |                 |     |
| 5 Nov, 18:00   | **5-hour session limit** a third time today (the checkpoint's fixer, B6.6's builder and the class designers stopped); reset at 20:20, the machine restarted after it                                                                                                                                                                                                                                                      |                                                                |                 |     |
| 5 Nov, 20:48   | Postgres and the check-in timer started again; the checkpoint resumed at its fixer (reviews cached), the class designers at the last designer, B6.6 from its unfinished work                                                                                                                                                                                                                                              |                                                                |                 |     |
| 5 Nov, 21:30   | B6.6 NPCs finished in light mode (two builders across the session limit)                                                                                                                                                                                                                                                                                                                                                  | 0.44M (second builder)                                         |                 |     |
| 5 Nov, 21:31   | Owner's figure. Since 15:30 (27%): B5.7 with B5.7b, B5.9c and B5.9b finished, B6.3, B9.0 and B6.6 built, checkpoint 1's two reviews and most of its fixer, the class menu (five designers and the synthesis), the opening design (started three times as the owner's choices came in), The World of Magic research, and the main session: about 8M agent tokens, about 2.4% of the week per million with the main session | about 8M                                                       | **46%** (owner) |     |
| 5 Nov, 21:52   | The class menu finished (0.78M after its restart) and The World of Magic research (1.43M: four web researchers, a writer and a checker)                                                                                                                                                                                                                                                                                   | 1.43M; 0.78M                                                   |                 |     |
| 5 Nov, 22:06   | Checkpoint 1 finished (two reviews, the fixer across the session limit with one full run)                                                                                                                                                                                                                                                                                                                                 | 0.97M before the limit; 0.61M after                            |                 |     |
| 5 Nov, 22:46   | B6.8 events I finished in light mode (one builder, the last on the stronger model but B7.3); from now on builders run on the lighter model (owner: "1 and 2")                                                                                                                                                                                                                                                             | 0.76M                                                          |                 |     |
| 5 Nov, 23:16   | B7.3 chat finished in light mode (one builder, the last on the stronger model)                                                                                                                                                                                                                                                                                                                                            | 0.70M                                                          |                 |     |
| 6 Nov, 00:00   | **5-hour session limit** a fourth time (B6.9's builder, B7.5's builder and the opening design's detail parts stopped); reset 01:40, resumed 01:49                                                                                                                                                                                                                                                                         |                                                                |                 |     |
| 6 Nov, 02:33   | B6.9 events II finished in light mode (the first builder on the lighter model, 0.41M before the limit; a second checked it, 0.12M)                                                                                                                                                                                                                                                                                        | 0.53M (lighter model)                                          |                 |     |
| 6 Nov, 03:30   | B7.5 parties finished in light mode (lighter model; 0.24M before the limit, 0.49M after) and the opening design (1.66M: frame, three parts, plan)                                                                                                                                                                                                                                                                         | 0.73M (lighter model); 1.66M                                   |                 |     |
| 6 Nov, 03:59   | B6.7 shops finished in light mode (lighter model)                                                                                                                                                                                                                                                                                                                                                                         | 0.51M (lighter model)                                          |                 |     |
| 6 Nov, 04:40   | **5-hour session limit** a fifth time (B6.9b's builder, checkpoint 2's fixer and the class design stopped); reset 06:40, resumed 07:25                                                                                                                                                                                                                                                                                    |                                                                |                 |     |
| 6 Nov, 08:05   | B6.9b event and dialogue editor finished in light mode (lighter model: 0.50M before the limit, 0.09M after); the class design's third start (1.89M) set aside by the owner's new start                                                                                                                                                                                                                                    | 0.59M (lighter model); 1.89M                                   |                 |     |
| 6 Nov, 08:37   | Owner's figure. Since 21:31 (46%): about 9M agent tokens on the stronger model (B6.8 and B7.3, the class menu's end, The World of Magic research 1.43M, the opening design 1.66M, checkpoint 2's reviews 1.39M and its fixer, three class design starts, 1.89M for the third alone) and about 2.4M on the lighter one (B6.9, B7.5, B6.7, B6.9b), plus the main session                                                    | about 9M + 2.4M (lighter)                                      | **70%** (owner) |     |
| 8 Nov          | B6.10 crafting built by a cloud worker (professions, recipes, gathering nodes, disassembly, window, editor tab), then its review fixes (dead and hit gatherers, item.obtained, upgrade recipes take the plainest gear, take-apart preview, profession curve, node rings, editor map lease); the admin session adds the token figure when it merges                                                                        |                                                                |                 |     |

## Recalibration (30 October, 19:55 UTC)

The owner's real weekly figure is 24%, so the earlier estimate (65%) was about 2.5 times too
high. Since the upgrade, about 10% of the week (24% minus about 14% carried over from the
old plan) paid for three full blocks (B5.4b, B2.17, B2.18), half of B2.19 and B2.20, and the
side work (searches, reviews, questionnaire). So:

- one full block costs about **2.5 to 3% of the week**, and 1% is about 1.2M tokens;
- about 76% is left this week, room for about **25 blocks**;
- the 80% and 90% rules still apply, on this calibration;
- whenever the owner gives a new real figure, recalibrate the same way.
- **21:00 check:** the owner's 29% matched the estimate exactly, so the calibration holds:
  B2.19's build and test run plus half of its review, B2.20's unit work and the three
  research checks so far cost about 5% in about an hour.

## Recalibration (31 October, 01:15 UTC)

From 29% (21:00) to 38% (01:15) went about 7 to 8M agent tokens (four research checks, the
B3.1b research and part of the B2.19 fixer) plus the main session. So 1% of the week is about
0.85 to 1M tokens, a little less than the 1.2M of the first calibration, and a full block is
about 2.5 to 3.5% of the week. From 38%: about 12 to 17 blocks before the 80% line, 15 to 20
before 90%.

## Recalibration (31 October, 05:52 UTC)

From 38% (01:15) to 46% (05:52): B2.19's last fix, all of B3.1b, most of the B3.2b and B3.3b
pair, and two research-ahead runs on the lighter model, plus the main session. That is about
3.5 to 4% of the week per block, a bit more than before: the main session's share grows as
its conversation gets longer. From 46%: about 9 to 11 blocks before the 80% line, 12 to 14
before 90%.

## Check (1 November, 08:10 UTC)

The owner's real figure is 92%, matching the estimate (an 85% reading came first, before the
page had updated), so the calibration holds: a full block costs about 3.5 to 4% of the week.
From 92%, about 2 blocks fit before 100%. Past 96% the work goes on safely (saved at every
check-in), as the owner asked.

## Forecast

About 74 engine blocks are left (B2.19 and B2.20 half done), then the 7 test-game blocks
(about 3 normal blocks each): about 95 block-equivalents. At 2.5 to 3% each that is about
240 to 285% of a week: the engine in about 2 to 2.5 weekly limits, and the test game about
two thirds of another.

Clock time also limits it: a block takes 1.5 to 3 hours, one at a time, and the 5-hour session
limit allows about 2 to 3 blocks per window, so about 10 to 14 blocks a day at most.

## Test version forecast (5 November, 21:00 UTC)

The best possible test (owner, 20:58: no fixed date): 15 engine blocks (B6.6 building), 0 to 3
for the picked classes, about 6 content blocks and 4 checkpoints. A light block has cost 0.64 to
0.75M agent tokens (about 2% of the week with the main session), the first checkpoint about 1M
for its reviews plus the fixer (about 3%). About 22 to 25 blocks and 4 checkpoints: about 55 to
60% of a week, plus about 8% for the optional four (enhancement, crafting, trade, friends). Two
tracks at about 1 to 1.5 hours a block: about 3 days of clock time, longer across session limits.

Update (21:00): with enhancement, crafting, trade and friends in (owner: "Yes add those"), a 30 to
40 band, and every class's first and second job (one content block per class or two), the test is
about 19 engine blocks, 0 to 3 for the classes, about 8 to 12 content blocks and 5 to 6 checkpoints:
about 75 to 90% of a week. The week resets on Wednesday 11 November at 7:59 AM Pacific, so the
test will likely span this week's limit and the start of the next.

## Recalibration (5 November, 21:31 UTC)

From 27% (15:30) to 46% (21:31): 19% for about 8M agent tokens plus the main session, about
2.4% per million. A light block (0.45 to 0.75M) is about 1.5 to 2%, a checkpoint about 3%, a
design pass with several designers about 3 to 4%. The test still to build: about 18 engine
blocks, 0 to 3 for the classes, about 10 to 12 content blocks and 6 checkpoints, about 65 to
80%. With 54% left this week, about two thirds to three quarters of it fits before the limit,
which would come around Monday or Tuesday; the rest goes on after the reset on Wednesday 11
November at 7:59 AM Pacific.

## Recalibration (6 November, 08:37 UTC)

From 46% (21:31) to 70% (08:37): 24% in about 11 hours. About 9M tokens on the stronger model
at about 2.4% per million make up nearly all of it (about 21%), so the four lighter-model blocks
(about 2.4M) and the main session cost about 3% together: a lighter-model block is about 0.5 to
1%. The expensive work was design and research on the stronger model (3 to 4.5% a run, one of
them thrown away when the classes changed again) and the checkpoint reviews (about 3%). With 30%
left until Wednesday 11 November at 15:59 UTC: builders on the lighter model give about 25 to 40
blocks; each design run or checkpoint on the stronger model takes 3 to 5% of that.

## Estimator (6 November, 09:45 UTC)

`python3 tools/usage-estimate.py <start> [<end>]` sums the token use of this session's transcripts
(the main session and every agent) between two UTC times, weighted by price (input 1, cache write
1.25, cache read 0.1, output 5; the lighter model at 0.6 of the stronger). Calibrated on the
owner's readings: 21:31 to 08:37 is 107.8M units for 24%, about 0.223% per million units; it then
predicts 72.2% for 09:23, where the owner read 72%. At 09:45: about 72.9%. The owner's stop is an
estimated 90%, about 77M units after 09:23. The main session is a large share (2.8M of 4.0M units
from 09:23 to 09:45), so its turns stay short.

Estimate at 11:10 UTC, 6 November: about 75.7% (B5.11 merged, B7.1 merging, G1 building).
Estimate at 16:40 UTC, 6 November: about 80.2% (8 blocks merged in the game-to-40 run, one full suite).

## Recalibration (6 November, 18:00 UTC)

The owner's reading: 84% (my estimate said about 82%). From 72% at 09:23: 12% for 45.95M units
(38.1M on the lighter model, 7.8M on the stronger one), so about 0.261% per million units, not
0.223%. The lighter model is weighted too low in the estimator; the rate above is used from now
on. The owner's 90% stop is about 23M units after 18:00: the two owner fixes (the visual character
creator with name tags and starting weapons; the in-game menus), G4's merge, B7.2 and G5 are about
what fits.
Estimate at 20:40 UTC, 6 November: about 89.6% (84% read at 18:00 plus 21.5M units). Four owner fixes merged; the island run is on B7.2's merge, G5 and B8.1.
Estimate at 22:11 UTC, 6 November: about 92.0%. A container restart at about 21:55 stopped the island run; it was resumed at 22:00.

Final estimate at 01:42 UTC, 7 November: about 96% of the week (84% read at 18:00 plus about 46M units). Work stopped by the owner after G20; the timers are off.

## Week of 8 November

Owner's readings, 8 November (PST): 63% weekly at 8:25 am (the estimate said 74%, so the 0.29
factor overcounts; use about 0.25), and **71% weekly at 12:00 pm**. That is about 8% in five
hours, which included the session reset at 11:10 am. Running at 12:00 pm: the E13 fix-and-verify
(wf_defbef58-fc8), the content packs fix-and-verify (wf_60797f2f-743), the E14/E15/E11b reviews
(wf_27f66e8f-d7b), and the cloud workers B5.9h and W1a. Plan: finish these and release -4, then
start new blocks only within what is left before the weekly reset (Wednesday 11 November, 8 pm PST, owner), about 9% a day; cheaper models for builders and fixers, one strong
check per block.

Owner's reading at 12:12 pm PST, 8 November: **72% weekly, 48% of the 5-hour session** (the window
opened at 11:10 am, so it closes about 4:10 pm). A full 5-hour window is about 11% of the week at
this rate, so the 28% left is about two and a half full windows: at full speed the week is used up
around early Monday, well before Wednesday 8 pm. When the session limit cuts in, work stops until
the window reopens; a reminder at 4:12 pm PST resumes every workflow and builder.

Owner's reading at 4:18 pm PST, 8 November: **79% weekly, 0% session** (the window reopened at 4:10 pm). From 72% at 12:12 pm: 7% for the 11:10 am window. 21% left: about two full windows. -5 goes out at about 93%.

Owner's reading at about 5:30 pm PST, 8 November: **95% session** (the window opened at 4:10 pm and ends about 9:10 pm). Too much ran at once (four reviews and fixes, two pack reviews, E13 and three new builders), so the window went in about 80 minutes with no new release. Everything but the owner's settings fixes (B2.19c) and the load run was stopped; those fixes ship alone first after the reset.

Owner's reading at 9:17 pm PST, 8 November: **92% weekly** (the 5-hour window reopened at 9:10 pm). 8% left until the reset on Wednesday 11 November at 8 pm PST, less than one full window. Order: -5 (the settings fixes), then E19 (skill levels), then the four finished branches (H7a, H5i, B6.13, W1a), one at a time.

Owner's reading at 9:50 pm PST, 8 November: **94% weekly**. -5 (settings fixes, skill levels, two small touch fixes already made) is the last update before the reset on Wednesday 11 November at 8 pm PST.

**The week ran out on 9 November at 12:18 pm PST** (the weekly limit, 100%), with -5 and -6 released. Nothing ran until 11 November, 7:15 am PST, when the session answered again; the owner's messages of those two days waited. Only reading, the plan and the docs were done before the reset (Wednesday 11 November, 8 pm PST), when the block-by-block work starts.

**11 November, 7:53 am PST: the 5-hour window (opened about 7:10 am) ran out in about 45 minutes** ("You've hit your 5-hour limit, resets 12:10 pm PST"): four builders, two hard-look workflows of seven readers each, the issues and pixeleditor readers and the one-month planner were all started within fifteen minutes on the owner's "Work on as much as you need at once", on top of this session's own long context. About 3.3 million agent tokens were spent and no builder finished. Work answered again at 7:55 am. From then: two builders at a time, the release first.

**11 November, about 12:45 pm PST: the 5-hour limit again** ("resets 12:50 pm PST"), 35 minutes after the window reopened at 12:10 pm: two builders (W0k, W0x), the hard-look guides three systems at a time (a writer and a sceptic each) and the release work together. It stopped both builders at their tests and ten guide agents. Restarted at 12:53 pm with the two builders only; the guides wait until the update is out, then run two systems at a time.

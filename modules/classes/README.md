# classes

Job tiers, advancement, level-up growth, AP gains and the EXP table (design 6, 5.1, 5.2.3).
Foundation layer; requires `characters`. classes owns no character rows: it writes through
the characters API and never calls skills.

## Content

Editor (B5.10): the Classes tab lists the skills of the selected job (the skills whose `job`
is it) with **Take out of this job** and **Add a skill to this job**; it only sets the skill's
`job` field. A job made in the editor needs `sp_on_advance` for its tier's skill points to
exist the moment a player takes it (`setJob` and `advance` both grant them).

| Type              | Table              | Rows                                                                                                         |
| ----------------- | ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `classes.job`     | `classes_jobs`     | One per job: tier, parent job, advance level and mode, requirement, stat minimums, stats, weapons, AP and SP |
| `classes.growth`  | `classes_growth`   | Per job and base stat: the range rolled each level                                                           |
| `classes.ap-gain` | `classes_ap_gains` | Per job and allocatable stat: the range one AP adds (a job without a row uses its parent's)                  |
| `classes.exp`     | `classes_exp`      | EXP from each level to the next; levels without a row use the characters `expFormula` setting                |

- Job 0 is the base class every character starts as; publish refuses a job set without it.
- A job names its parent; its tier is the parent's plus one, so tiers can branch.
- A job's advance level is its own, or the tier's default from the `tierLevels` setting
  (10, 30, 70, 120).
- `advance_mode` is `auto`, `quest` or `trial`. Quest and trial jobs need a `requirement`, a
  condition tree such as a completed quest (quests and dungeons register those conditions).
- `stat_minimums` (schema version 2, B3.3b): the base stats a character needs to take the job,
  such as `{ str: 35 }`. Gear and buffs do not count. Publish checks they are base stats.
- Publish also checks that growth and AP gain rows name known jobs and stats, and that
  requirements are valid condition trees.

## Level-up and advancement

- On `character.leveled`, classes rolls the job's growth for each stat (`stats.raiseBase`) and
  grants the job's `ap_per_level` (`progress.grantAp`). Level-ups for one character run one at
  a time, in order.
- When exactly one job branches from the current one, it is automatic, its level is reached
  and its stat minimums are met, the character advances on the level-up.
- Otherwise the player picks: `GET /api/classes/:id/advancement` lists the next jobs, their
  `statMinimums` and what blocks each (`level_too_low`, `requirement_unmet`,
  `stats_too_low`); `POST /api/classes/:id/advance` `{ jobId }` advances (a burst of 5, then
  1 a second, per account). Errors: `not_next_tier`, `level_too_low`, `requirement_unmet`,
  `stats_too_low` (with the first stat short and its minimum).
- The class pick (owner, 30 October: "Original MapleStory: rolled stats, pick at 10"):
  characters start classless (job 0) with rolled stats, and at level 10 the player picks a
  first job whose stat minimums they meet. The job teacher NPC (B6.6, B7.1) and the quests
  and tests of each advancement (B7.2, B6.9b, B9.1f) call `service.advance`. The choice is
  permanent (owner, job-change-later: never): only jobs that branch from the current one are
  offered, nothing changes a job back, and the minimums are not checked again, so an AP
  reset (B3.3b) leaves the job.
- Advancing sets the character's job through `progress.setJob` and emits `class.advanced`;
  skills grants its skill points from that event.
- While enabled, classes provides the EXP table (`progress.setCurve`) and the AP gains
  (`stats.overrideApGain`); disabling it falls back to the characters settings.

## Preview

`POST /api/classes/preview { job, toLevel }` (`editor.view`, the editor's Classes tab) lives
a job from the drafts as a character would: it starts as the base class with each stat at
its default, rolls the current job's growth at each level-up (as the lowest, average and
highest), adds the job's AP, and advances along the job's lineage at each job's level. Each
level lists the job, the EXP to the next (the draft EXP table, else the formula) and the
EXP gathered since level 1.

## Lineage for class bars (B5.12)

`service.lineageIds(jobId)` gives a job and the jobs it grew from, nearest first. classes
hands it to characters (`stats.overrideLineage`) so a class bar of a base job is also the
bar of every branch of it.

## Conditions

| Condition      | Params                   | True when                                                        |
| -------------- | ------------------------ | ---------------------------------------------------------------- |
| `classes.job`  | `{ jobs, descendants? }` | The character's job is listed, or branches from one (by default) |
| `classes.tier` | `{ min }`                | The character's job tier is at least `min`                       |

characters adds `characters.level { min?, max? }`. Conditions read the character from
`context.data.characterId`.

## Setting a job by decree (B7.1)

`ClassesService.setJob(characterId, jobId)`, the effect `classes.set-job` and the command
`classes.set-job` (GM, console and events) put a character in a job with none of the
advancement checks: the content that names it (a quest's reward, an event) decides. A job
that does not exist is refused; the same job again changes nothing and emits no event. It
emits `class.advanced` like an advancement.

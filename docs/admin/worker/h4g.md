# Worker block h4g: backups optional, with their times set

Branch `worker/h4g`. You may change only the files listed for `h4g` in
docs/admin/worker-blocks.json: `packages/agent/src/install.ts`, `rotation.ts` and `settings.ts`,
tests under `packages/agent/test/` and `packages/server-app/test/`,
`packages/server-app/src/page.ts` and `panel.ts`, `packages/server-app/README.md` and
`docs/server-app.md`. If you need another file, stop and say so in your report.

## What the owner asked

PLAN row H4g (owner, 11 November, 12:36 pm PST): "Make backups optional and be able to set
time". Read the whole row: `grep -n "\*\*H4g " docs/PLAN.md`.

## Today

The server app backs up every 15 minutes on the quarter hour while the game runs
(`backupEveryMs` in packages/agent/src/install.ts, fixed; the timer near the line with
`Date.now() % this.backupEveryMs`), keeps every backup 24 hours, then hourly for 7 days, then
daily for 30 days (`rotate` in packages/agent/src/rotation.ts, with `KEEP_NEWEST`), and also
backs up before an update, a restore and a shutdown. None of it can be turned off or timed. The
settings live in packages/agent/src/settings.ts (`AppSettings`, `EditableSettings`,
`checkEditable`, saved by `POST /api/settings` in packages/server-app/src/panel.ts); the page's
Backups card is in packages/server-app/src/page.ts (`backup-summary`).

## What to build

In the server app's Backups card, in plain words, simple first:

1. **Scheduled backups** on or off (on by default, today's behaviour).
2. **When**: every 15 or 30 minutes, every hour, every N hours (N from 2 to 24); or at set times:
   daily at a time, or weekly on chosen days at a time. Times are the PC's own local time. The
   card shows the next backup's time, or "Scheduled backups are off".
3. **How long to keep them**: today's rule (the default, described as it works), or keep the
   newest N (N from 1 to 1000), or keep N days (1 to 365). Backups made before an update or a
   restore are never removed by the rule (they are pinned today; keep that).
4. **Before an update**, **before a restore** and **before a shutdown**: each on or off, on by
   default; turning one off shows a plain warning beside it ("Without it, a failed update cannot
   be undone from a backup." and the like), and an update or restore with it off says in the log
   that no backup was made.
5. Saved with the server app's settings (`checkEditable` refuses bad values with a plain
   message), kept across updates and restarts; a settings file from before this block loads
   with today's behaviour.

## Tests (each seen failing before the change)

- packages/agent/test: with a fake clock, each kind of schedule picks the right next time
  (every 15 minutes, every 3 hours, daily at 03:30, weekly on Monday and Thursday at 22:00,
  across midnight and a month end), a schedule turned off makes no backup, each keep rule keeps
  and removes the right backups (pinned ones stay), the before-update backup turned off (the
  update still runs and the log says no backup was made), an old settings file loads with
  today's defaults, bad values are refused.
- packages/server-app/test: in a real browser, as addresses-browser.test.ts does, changing the
  schedule in the Backups card saves it and the next time shown changes; turning a
  before-update backup off shows its warning.
- `pnpm vitest run packages/agent packages/server-app` green (the three slow tests need
  `pnpm --filter @mmorpg/client-web build` and the editor's build first, as you found).

## Done

`pnpm typecheck`, `pnpm lint`, `pnpm format:check` and the tests above green; pushed to
`worker/h4g` with your report in the last commit's message body. A Pro window may not hold the
whole block: then push what passes its checks, say exactly what is left, and carry on in the
next window.

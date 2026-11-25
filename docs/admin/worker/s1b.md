# Worker block s1b: the giant rat faces the way it walks

Branch `worker/s1b`. You may change only the files listed for `s1b` in
docs/admin/worker-blocks.json: `tools/monsters/specs.ts`, `tools/monsters/specs.test.ts`, and the
one sheet the build rewrites, `packages/client-web/public/assets/lpc-monsters/giant-rat.png`.

This block finishes what s1 found and left (commit 81b591f on `worker/s1`). It uses s1's
`ANIMAL_FRONT` and adds to s1's `tools/monsters/specs.test.ts`, so start it only once s1 is merged
into the admin's branch: after `git checkout -b worker/s1b origin/claude/new-session-wqq51f`,
`grep -n "const ANIMAL_FRONT" tools/monsters/specs.ts` must show line 30 and
`tools/monsters/specs.test.ts` must exist. If not, stop and say so. The line numbers below are of
the files as s1 left them (81b591f). On the admin's branch today (436d942, before s1), specs.ts has
the giant rat at lines 327 to 329 and no `ANIMAL_FRONT`.

## The problem (s1's report, commit 81b591f; docs/admin/worker/s1.md, "Added by the admin")

s1's report says: "The giant rat has the same fault (row 0 its face and front, row 3 its back:
looked at), but NOT fixed here: its fix also rewrites giant-rat-old.png (a 1.5x variant), which is
not in the block's list". The admin checked both halves on 12 November. The fault is real. The
giant-rat-old.png part is not: there is no such file.

- **The source.** `giant rat (Sevarihk).png`, in the folder that `ANIMALS` names (specs.ts line
  280, under `assets/`), is 960x256: 80x64 cells, 12 across, 4 rows. Row 0 is the front (its face
  and teeth, the tail curled up behind it). Row 1 faces left, row 2 faces right. Row 3 is the back
  (the tail hangs towards the viewer). Rows 0 and 3 have 11 frames and a magenta filler cell in
  column 11; rows 1 and 2 have 12.
- **The cut.** tools/monsters/specs.ts lines 342 to 344 cut it with `order: ANIMAL` (line 23: up
  0, left 1, right 2, down 3) and six walk columns. The builder puts the facings in the rows up,
  left, down, right (tools/monsters/build.ts line 208). So the built `giant-rat.png` (560x320, 80 px
  frames) walks up showing its face and walks down showing its back. Left and right are right. The
  mushroom walker had the same fault, and s1 fixed it with `ANIMAL_FRONT` (specs.ts line 30: down
  0, left 1, right 2, up 3; used at line 352).
- **Who draws it.** Only the bigger drawing `giant-rat-old` (specs.ts line 755, `scale: 1.5`): Old
  Gnawtooth, modules/opening/src/fields/monsters.ts lines 240 to 244, and
  packages/shared/src/art/monster-art.ts line 58. No game row names `giant-rat` itself.
- **There is no giant-rat-old.png.** A variant with only `scale` keeps its base's image
  (`makeVariant`, build.ts line 371: `files.set(name, png)`) and only sets `size` (line 376). The
  CREDITS.md text says so ("Bigger drawings ... share their source's image", tools/monsters/run.ts
  line 113). In monsters.json, `giant-rat-old` is the `giant-rat` entry with
  `"image": "giant-rat.png"` and `"size": 120`. So fixing `giant-rat.png` fixes Old Gnawtooth.
- **What the build changes.** Measured on 12 November in a scratch copy of the admin's branch
  (436d942) with s1 merged: `pnpm monsters:build` with no change writes the same bytes as the
  shipped folder. With only the fix below it changes exactly one file, `giant-rat.png` (the same
  size, 560x320, with new rows). `monsters.json`, `CREDITS.md` and every other sheet stay byte for
  byte the same: the entry's rows, frame, foot and animations do not depend on which source row a
  facing is cut from.
- **Why no test saw it.** s1's specs.test.ts covers the mouse, the eagle, the cats and the mushroom
  walker (`CUTS`, lines 28 to 60), and reads 32x32 cells only: `cell` (line 61), `pixels` (at
  line 91) and `expect(e.frame, key).toBe(32)` (line 111). The rat's cells are 80x64, in 80 px
  frames.

## What to build

1. **The cut, in tools/monsters/specs.ts.** Line 343: `order: ANIMAL` becomes
   `order: ANIMAL_FRONT`, as the mushroom walker has (line 352). Nothing else in the file changes:
   the 80x64 cells, the six walk columns 0 to 5 (so the magenta cell in column 11 is never cut),
   idle the first walk column, the `giant-rat-old` line (755), and the `ANIMAL` constant (line 23:
   the deer, the lion and the lioness use it, and their back is in row 0).
2. **The rebuilt sheet.** Run `pnpm monsters:build`. Then `git status` must show exactly
   `tools/monsters/specs.ts`, `tools/monsters/specs.test.ts` and
   `packages/client-web/public/assets/lpc-monsters/giant-rat.png` changed. If any other file
   changed (`monsters.json`, `CREDITS.md`, another PNG), do not commit it: stop and say which in
   your report. Open the rebuilt `giant-rat.png` and look: row 0 its back (the tail towards you),
   row 1 faces left, row 2 its front (its face), row 3 faces right; seven frames a row (idle and six
   walk), one rat in each, no magenta. Say in your report that you did.

This fixes art cut from a credited pack. It adds no game feature, so there is nothing to switch in
the editor, and no pixel is drawn in code. Nothing else changes: no change to build.ts, run.ts,
recipe.ts or tools/monsters/README.md, nor to game/monsters/, modules/opening/, monsters.json or
docs/game/ (the admin notes the fix there after merging).

## Not in this block

- **The lion and the lioness.** specs.ts lines 493 and 494 cut them with `ANIMAL` and five walk
  columns. Their rows are right (the back in row 0, the front in row 3). But in the pack, rows 0
  and 3 of `lion.png` and `lioness.png` have four frames and a magenta filler cell in column 4, and
  the fifth walk column cuts it: the built `lion.png` and `lioness.png` (and `lioness-queen`, which
  shares `lioness.png`) end the walk up and the walk down with a whole magenta frame (row 0 and row
  2, column 5). That is a later block. Do not fix it here, and do not add them to the test.
- The rat's frames past column 5 (the walk keeps six).
- Any other sheet.

## Tests (each seen failing before the change)

In s1's tools/monsters/specs.test.ts, changed only as below. Write it first and run it on the
unchanged specs.ts: two tests fail. Keep one failing line of each for your report.

- `Cut` (line 20) gets `w?: number; h?: number;`: the cell's width and height (default 32).
  `cell` (line 61) uses them: `[c.x0 + col * w, row * h, w, h]`.
- A new `CUTS` entry after `mushroom-walker`, with a comment that says what each row shows. The
  cut test (`the cuts`, line 63) then covers it with no other change:

  ```ts
  // Row 0 the front (its face, the tail curled up behind), 1 faces left, 2 faces right, 3 the
  // back (the tail towards the viewer); 80x64 cells, six walk frames.
  'giant-rat': {
    file: `${ANIMALS}giant rat (Sevarihk).png`,
    x0: 0,
    w: 80,
    h: 64,
    cols: 6,
    rows: { down: 0, left: 1, right: 2, up: 3 },
  },
  ```

- `pixels` (line 91) becomes `pixels(png, x, y, w, h, flip = false)` and reads w x h pixels (the
  flipped column is `x + w - 1 - i`).
- In "every idle and walk frame is its source cell, pixel for pixel" (line 106), the built frame is
  the cell padded to a square, as build.ts does it (lines 202 to 223). `e.frame` is
  `Math.max(w, h)` (in place of `toBe(32)` at line 111; 80 for the rat). The cell sits in its frame
  at `ox = Math.floor((e.frame - w) / 2)` across and `oy = e.frame - h` down. So `at(col)` reads
  `pixels(built, col * e.frame + ox, e.rows[d] * e.frame + oy, w, h)` and `want(col)` reads
  `pixels(source, x, y, w, h, flip)`. The 32x32 sheets read as before (ox and oy are 0).
- The sheet the game draws, in the same test: a `SHARED` record,
  `{ 'giant-rat-old': 'giant-rat' }` (a bigger drawing, and the sheet whose image it shares). Each
  `SHARED` entry equals its sheet's entry with `size: 120`
  (`expect(all[key], key).toEqual({ ...all[from]!, size: 120 })`), and its frames are checked like
  the others, through its own entry, with its sheet's cut.

The failing lines before the change:

- "the cuts > giant-rat: each facing reads its own row and walk columns":
  `giant-rat up: expected { …(2) } to match object { walk: [ …(6) ], …(1) }`.
- "the built sheets > every idle and walk frame is its source cell, pixel for pixel":
  `expected [ 'giant-rat up idle', …(27) ] to deeply equal []` (the up and down idle and six walk
  frames of `giant-rat` and of `giant-rat-old`).

After the fix in specs.ts but before the rebuild, the cut test passes and the pixel test still
fails: it reads the built sheet. After the rebuild all eight tests of the file pass. A prototype of
exactly these changes, run by the admin on 12 November in a scratch copy with s1 merged, did that,
and passed tsc, eslint and prettier.

Run these before and after: `pnpm vitest run tools/monsters
packages/client-web/test/monster-art.test.ts packages/client-web/test/fight-art.test.ts` (with the
new test: 226 passed and 2 failed before, 228 passed after; a few seconds, no Postgres needed).

## Done

`git fetch origin && git merge origin/claude/new-session-wqq51f` first (fix any conflict in your own
files). If the merge brought changes to tools/monsters/, game/monsters/ or lpc-monsters/, run
`pnpm monsters:build` again and check `git status` as in step 2. Then `pnpm typecheck`,
`pnpm lint`, `pnpm format:check` and the tests above; push to `worker/s1b` with your report in the
last commit's message body: the failing line of each test from before, every check's result, the
`git status` after the build, that you looked at the rebuilt sheet, and anything not done.

# Worker block s1c: the other monster sheets face the way they walk

Branch `worker/s1c`. You may change only the files listed for `s1c` in
docs/admin/worker-blocks.json: `tools/monsters/specs.ts`, `tools/monsters/specs.test.ts`,
`tools/monsters/README.md`, and the sheets the build rewrites, in the folder
`packages/client-web/public/assets/lpc-monsters/` (never its CREDITS.md: no new art comes in).

Start it only once s1b is merged into the admin's branch (it builds on s1's `ANIMAL_FRONT` and on
the cell-size helpers s1b adds to `tools/monsters/specs.test.ts`): after `git checkout -b
worker/s1c origin/claude/new-session-wqq51f`, `git log --oneline -20` must show the s1b merge. If
not, stop and say so.

## The problem

The admin's review of s1 (12 November) checked every built sheet in `lpc-monsters/` against its
source and found twelve more that were cut wrong before s1. Each is below as the review wrote it,
with what the review's second reader confirmed. The line numbers are of `tools/monsters/specs.ts`
as s1 left it (81b591f); find each by its name if they moved.

What a sheet must be (the same rule as s1): rows in the order the build writes (up, left, down,
right, as `tools/monsters/README.md` says), each row showing the creature facing that way, one
whole creature per frame, no slivers of the next cell, no portrait, no attack frame in the walk,
and none of the pack's magenta filler (255,0,220).

### 1. Lion and lioness walk up/down through a solid magenta cell

`tools/monsters/specs.ts` line 493 (as s1 left it).

lion and lioness are cut with 5 walk columns in every row. In the source sheets, rows 0 and 3 have only 4 frames, and column 4 is the pack's magenta filler (255,0,220). The shipped lion.png and lioness.png have 8192 magenta pixels each: walk frame 4 of the up and down rows is a full 64x64 magenta square. These are the only built sheets with filler magenta in them. Used by 'Maned Lion' (monster-art.ts line 109), sheet:lioness and lioness-queen. Not touched by s1 and outside its files.

Checked by the admin's review: Confirmed. specs.ts:493 is `grid('lion', ..., 64, 64, 5, { order: ANIMAL })`. The source lion.png has the pack's magenta filler in column 4 of rows 0 and 3. A scan of every built PNG in lpc-monsters finds (255,0,220) only in lion.png and lioness.png, 8192 pixels each. In the rendered lion.png, column 5 of rows 0 and 2 (the fifth walk frame of up and down) is a full magenta square. monsters.json walk frames is 5 for lion, lioness and lioness-queen. This was there before s1 and the PNGs are not in s1's paths, so it is a note for next time.

Fix: Cut 4 walk columns for lion and lioness (or per-row columns), rebuild, and widen the block's list to lion.png and lioness.png. Add a test that scans every built PNG in lpc-monsters for (255,0,220) pixels; it would have caught this and the old mouse.

### 2. Bears face right when walking left and left when walking right

`tools/monsters/specs.ts` line 403 (as s1 left it).

bear-black, bear-grizzly and bear-polar use { up: 0, left: 1, right: 2, down: 3 }. In the source sheets ('bear, black.png' and the others), row 1 faces right and row 2 faces left. The built sheets' left row faces right and their right row faces left (checked on the built bear-black.png and on the grizzly and polar montages). The variants grizzly-ironhide and bear-polar-whitecoat share these images.

Checked by the admin's review: Confirmed. In 'bear, black.png', 'bear, grizzly.png' and 'bear, polar.png', row 1 faces right and row 2 faces left. specs.ts:403 and the lines after it use ANIMAL (left 1, right 2). The built bear-black.png's left row (row 1) faces right and its right row (row 3) faces left; I rendered it. This was there before s1 and is outside its files.

Fix: Use { up: 0, right: 1, left: 2, down: 3 } for the three bears and rebuild (bear-*.png).

### 3. hen, rat, fox and fox-bright have left and right swapped

`tools/monsters/specs.ts` line 307 (as s1 left it).

std() defaults to the 'lpc' order (left row 1, right row 3). chicken_6.png, rat_1.png and fox_3.png all run back, faces right, front, faces left (the 'nesw' order). The built hen, rat, fox and fox-bright sheets show the creature facing right on their left row and facing left on their right row. The same applies to specs.ts lines 341 (rat) and 371-372 (fox, fox-bright).

Checked by the admin's review: Confirmed. chicken_6.png, rat_1.png, fox_3.png and fox-bright.png all run back, faces right, front, faces left: row 1 has the head on the right and row 3 on the left. specs.ts:307, 341, 371 and 372 call std() with the default 'lpc' order (left 1, right 3), so left shows the creature facing right. This was there before s1 and is outside its files.

Fix: Pass 'nesw' to std() for hen, rat, fox and fox-bright, and rebuild.

### 4. treant, raven, gull, spiderling, ectoplasm and ray read front-first art in the LPC order

`tools/monsters/specs.ts` line 354 (as s1 left it).

These sources run front, faces left, faces right, back: treant.png, birds_0.png (raven at x 96 and gull), giant-spider spider_3.png, ghost_3.png and rochen.png (the ray, judged from which way its tail trails). The specs use the default 'lpc' order. In every built sheet, walking up shows the front, walking down shows the right-facing row, and walking right shows the back; only left is right. The fault is also at lines 373 (raven), 382 (gull), 458 (ray), 558 (ectoplasm) and 692 (spiderling). The variants treant-hollowbough, treant-withered and ray-flatback share it.

Checked by the admin's review: Confirmed on each source. treant.png: row 0 has the face, row 1 the hollow on the left, row 2 on the right, row 3 no face. birds_0.png (gull and raven): row 0 the beak at the bottom, row 1 the head left, row 2 the head right, row 3 the back. spider_3.png: row 0 the red eyes at the front, 1 left, 2 right, 3 the abdomen. ghost_3.png: row 0 the face, 1 left, 2 right, 3 the back. rochen.png: the tail points up in row 0, trails right in row 1, trails left in row 2 and points down in row 3. The dumped specs (lines 354, 373, 382, 458, 558, 692) all use lpc (up 0, left 1, down 2, right 3), so up shows the front, down faces right and right shows the back. This was there before s1 and is outside its files.

Fix: Use the 'swen' order (down 0, left 1, right 2, up 3) for these six sheets and rebuild.

### 5. Goblins: all four facings are reversed, and the walk includes an attack frame

`tools/monsters/specs.ts` line 400 (as s1 left it).

goblinsword.png and goblin_0.png run front, faces right, back, faces left (row 4 is the death). The spec uses 'lpc', so up shows the face, left faces right, down shows the back and right faces left. The walk also takes 9 columns, and column 8 is the sword-thrust frame (arm out with the blade), so every walk cycle shows an attack pose. goblin-foreman shares the image.

Checked by the admin's review: Confirmed. goblinsword.png and goblin_0.png: row 0 the front, row 1 faces right, row 2 the back, row 3 faces left, row 4 the death. specs.ts:400-402 use grid(..., 64, 64, 9) with lpc, so every facing reads the opposite one. The 9 walk columns include column 8; in goblinsword row 1, column 8 has the arm out with the blade (the thrust). This was there before s1 and is outside its files.

Fix: Use { down: 0, right: 1, up: 2, left: 3 } with walk columns 0-7 (attack 8-10 if wanted), and rebuild goblin.png and goblin-slinger.png.

### 6. Centaur: all four facings wrong

`tools/monsters/specs.ts` line 441 (as s1 left it).

Centaur.png is in the plain LPC order: row 0 the back, row 1 faces left, row 2 the front, row 3 faces right. The spec says { down: 0, right: 1, up: 2, left: 3 }, so each facing reads the opposite one: walking up shows the face, and walking left shows the torso leading to the right.

Checked by the admin's review: Confirmed. Centaur.png (896x512, 128 cells): row 0 the back (tail visible), row 1 faces left, row 2 the front (face), row 3 faces right; that is the LPC order. specs.ts:441-451 uses { down: 0, right: 1, up: 2, left: 3 }, so every facing is its opposite. This was there before s1 and is outside its files.

Fix: Drop the custom order (use the default 'lpc') and rebuild centaur.png.

### 7. Axe minotaurs face right on their left row

`tools/monsters/specs.ts` line 289 (as s1 left it).

minotaurus_spritesheet_frost.png and the lava sheet are drawn facing right. axeMinotaur() calls side() with facesRight=false, which treats the art as facing left. Left (and up/down) show it facing right, and right shows the mirror facing left. This affects minotaur-frost, minotaur-lava, minotaur-frost-cairnbreaker and minotaur-lava-cinderhorn.

Checked by the admin's review: Confirmed. In minotaurus_spritesheet_frost.png (480x288, 96 cells) the snout and eye point right and the attack row swings the axe to the right. axeMinotaur (specs.ts:289-298) calls side() without facesRight, which defaults to false (specs.ts:132). So left is the right-facing art (specs.ts:135, 144) and right is that art flipped to face left. This was there before s1 and is outside its files.

Fix: Pass facesRight=true (the 8th argument of side()) in axeMinotaur and rebuild.

### 8. Frogman up and down swapped

`tools/monsters/specs.ts` line 658 (as s1 left it).

In frogman_1.png and frogman_crown.png, the walk rows 4-7 are the back, faces left, the front, faces right. The spec uses { down: 4, left: 5, up: 6, right: 7 }, so walking down shows the frog's back and walking up shows its face. frogman-king shares the image.

Checked by the admin's review: Confirmed. In frogman_1.png, row 4 is the smooth back with no eyes and row 6 is the front with eyes; I enlarged both. specs.ts:658-663 uses { down: 4, left: 5, up: 6, right: 7 }, so down shows the back. There is a second fault the finding missed: the sheet's cells are 80 px wide, 6 per row (ink runs in row 4 at x 20-49, 102-129, 182-209, 262-290, ...). The spec cuts 96 px cells, so walk frame 2 (x 192-287) holds parts of two frogs. This was there before s1 and is outside its files.

Fix: Use { up: 4, left: 5, down: 6, right: 7 } for frogman and frogman-crown and rebuild.

### 9. Wartotaur: left, up and down read the wrong rows

`tools/monsters/specs.ts` line 718 (as s1 left it).

taur_walk_1.png: row 0 faces right, row 1 is the front holding the axe, row 2 the back, row 4 the front with its arms raised. The spec takes left from row 1 (a front view), down from row 2 (the back) and up from row 4 (a front view). Only right is correct. wartotaur-boss shares the image.

Checked by the admin's review: Confirmed. taur_walk_1.png (896x896, 128 cells): row 0 faces right, row 1 the front with the axe (eyes visible), row 2 the back, row 3 an attack to the right, row 4 the front with its arms raised. specs.ts:718-728 uses { right: 0, left: 1, down: 2, up: 4 }, so left is a front view, down is the back and up is a front view. Only right is correct. This was there before s1 and is outside its files.

Fix: Take down from row 1 and up from row 2, make left the mirror of right, and rebuild.

### 10. viking, hulk and ogre: wrong cell width puts slivers and the face portrait into frames, and the rows are front-first

`tools/monsters/specs.ts` line 524 (as s1 left it).

viking_0.png (144x256) has three 32 px frames per row, then a 48 px face portrait at x 96. std() is given cellW 36, so every built frame carries a strip of the next frame. The walk's third column (x 72-108) includes part of the portrait; the shipped viking.png row 0, column 3 shows the face picture. The rows run front, faces left, faces right, back, but 'lpc' is used, so up shows the face, down faces right and right shows the back. The same applies to lines 533 (hulk) and 542 (ogre) and their variants viking-warlord and hulk-cinder.

Checked by the admin's review: Confirmed on viking_0.png (144x256): three 32 px frames per row, then a 48 px portrait at x 96. The rows are front, faces left, faces right, back. specs.ts:524-550 calls std(..., 'lpc', {}, 3, 36). So each 36 px frame takes 4 px of the next one, and the frame at x 72-108 takes 12 px of the portrait. The rendered built viking.png row 0, column 3 shows the portrait's edge and the other frames show slivers. The lpc order makes up the front, down the right-facing row and right the back. bigzombie.png and minotaur.png are also 144x256 and use the same call; I did not render them. This was there before s1 and is outside its files.

Fix: Use cellW 32 (across 3) and the 'swen' order for the three sheets, and rebuild.

### 11. zombie-old: walk frames cut across two creatures, one of them the skeleton

`tools/monsters/specs.ts` line 563 (as s1 left it).

zombie_n_skeleton2.png (288x256) holds the zombie in 32 px columns 0-2 and a skeleton in columns 3-8, with 64 px rows. The grid cuts 48 px cells, so frame 1 is half of zombie frame 1 plus half of frame 2. Frame 2 (x 96-144) is the skeleton. The rows are also front, left, right, back, read in the 'lpc' order (up shows the face).

Checked by the admin's review: Confirmed. zombie_n_skeleton2.png (288x256) has the zombie in 32 px columns 0-2 and the skeleton in columns 3-8, with rows front, left, right, back. specs.ts:563-570 cuts 48x64 cells. In the rendered zombie-old.png row 0, the idle and first two walk frames each show one and a half zombies, and walk frame 2 (x 96-144) is the skeleton. This was there before s1 and is outside its files.

Fix: grid('zombie-old', ..., 32, 64, 3, { order: 'swen' }) and rebuild.

### 12. Centipede: every frame is a quarter of the creature

`tools/monsters/specs.ts` line 481 (as s1 left it).

lpc_centipede.png is 640x640 with 128x128 cells, 5 by 5. The spec cuts run(64, 64, ...), so each built 64 px frame of centipede.png is a quarter-cell fragment (a head corner, a cut-off segment run). No frame shows a whole centipede, and the facings are meaningless.

Checked by the admin's review: Confirmed. lpc_centipede.png is 640x640 with 128x128 cells. specs.ts:481-491 cuts run(64, 64, ...). In the rendered centipede.png every 64 px frame is a fragment (pincers, a cut-off run of segments), and none shows a whole centipede. One caution on the suggested fix: in the source, row 0 has the pincers at the bottom (it faces down) and row 1 from column 1 has them at the top (it faces up). So the fix's 'up from row 0, down from row 1' is backwards; down should stay on row 0. This was there before s1 and is outside its files.

Fix: Cut 128x128 cells. The rows are: up from row 0 (frames 0-4), down from row 1 col 1 onward and row 2 cols 0-1, then the side rows 2-4. Map left and right from the side rows (which way they face needs checking), then rebuild.

## What to build

1. Each fix above in `specs.ts` (an order, a cell size, a column count, a per-row column count),
   then `pnpm monsters:build`. Look at each rebuilt sheet yourself (a montage of its four rows)
   before you commit it; say in your report which ones you looked at.
2. `monsters.json` changes only where a frame count or a size really changes; say which in your
   report and why.
3. Where the source art cannot give a right sheet (a facing the pack never drew), leave that
   creature as it is and write it in docs/game/requests.md for the owner instead of guessing.

## Not in this block

- The giant rat (s1b), and the sheets s1 already fixed.
- Any new monster, new art or credit change; any change to how the game draws sheets
  (render-core, client-web): the build's output is the only fix.

## Tests (each seen failing before the change)

In `tools/monsters/specs.test.ts`, using s1's and s1b's helpers:

- every creature above in `CUTS`, with its facings checked the way s1's test checks them;
- one new test that scans every built PNG in `lpc-monsters/` for the filler (255,0,220) and fails
  on any pixel of it (today it finds lion.png and lioness.png);
- `pnpm vitest run tools/monsters` passes whole.

## Done

`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm vitest run tools/monsters`, then
`node tools/check-branch.mjs --branch worker/s1c --head HEAD --collaborator` clean. Push to
`worker/s1c` with your report in the last commit's message body: each creature fixed, each left
(and why), each sheet you looked at.

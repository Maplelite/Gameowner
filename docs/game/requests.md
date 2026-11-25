# Requests from the content creators

What a pack needs that the engine cannot do yet (CLAUDE.md, "Content creator"), for the owner and
the admin. Newest last.

## Animal sheets (content/sheets-1)

- **Animal rest poses (sit, lie down).** Several animal sheets have a sit or lie-down run beside
  the walk (the shiba dog, `dog, shiba (Sevarihk).png`, columns 4 to 7 of each facing). A
  monster sheet recipe has walk, idle, attack, hurt and death only, and idle loops, so a pose
  that plays once and holds has no place. Built without it for now: `sheet:dog-shiba` walks and
  stands.
- **The game's gray mouse (`sheet:mouse`) has its facings wrong.** `tools/monsters/specs.ts`
  cuts `mouse, gray.png` as rows up, left, right, down, but the sheet is: row 0 rest poses (lie,
  sit), row 1 the walk to the right in three frames and a magenta filler cell, row 2 the back
  (up), row 3 the front (down). So the built mouse walks up in rest poses, left shows it walking
  right with the magenta cell, and right shows its back. The white mouse
  (`game/monsters/mouse-white.json`) is cut the right way: right from row 1, left as its
  mirror, up row 2, down row 3, walk columns 0 to 2. The gray one needs the same in
  `specs.ts` (engine, not mine to change).
- **`mirror` in tools/monsters/README.md is described backwards.** The README says
  `"mirror": "left"` means left is the mirror and has no row; the build
  (`tools/monsters/recipe.ts`) takes `mirror` as the side that has the art: `"mirror": "right"`
  gives left as the flipped right.
- **The game's eagle (`sheet:eagle`) has two birds in each frame.** `tools/monsters/specs.ts`
  cuts `lpc-birds/bird_2_eagle.png` with 32x64 cells, but every bird sheet of the pack is 32x32
  cells in eight rows: flying left, up, down, right (rows 0 to 3), then perched left, up, down,
  right (rows 4 to 7). So each eagle frame holds a flying and a perched eagle, and its facings
  are mixed up. The other birds (`game/monsters/bird-*.json`) are cut as 32x32; the eagle needs
  the same in `specs.ts` (engine).
- **A bird that lands and takes off.** Each bird is two sheets, `bird-<name>` (perched, hopping)
  and `bird-<name>-flying`, because a sheet cannot switch between perched and flying. An NPC
  that flies, lands and walks would need a sheet with a flying run, or a look that changes with
  what it is doing.
- **The game's white and black cats walk backwards.** `tools/monsters/specs.ts` cuts
  `lpc-cats-and-dogs/cat_0.png` with left from row 0, right from row 3 and down from row 4. In
  the sheet row 0 faces right, row 3 faces left, row 2 is the walk towards the viewer and row 4
  sits down. So `sheet:cat-white` and `sheet:cat-black` (and `kichi-tuxedo`, made from them)
  face away from where they walk sideways, and their walk down crouches. The ginger and brown
  cats (`game/monsters/cat-*.json`) use right 0, up 1, down 2, left 3 (engine fix in `specs.ts`).

## Painter (the owner, 11 November, 10:50 pm PST)

- **An item creator layout in Painter, over an LPC character.** The owner: "also make an item
  creator layout in pixel painter that let's you paint over an lpc character you create using a
  generator like (lpc char creator) so people can easily trace something like a sword or shirt
  for each frame." In Painter, an item creator layout where the person builds an LPC character
  with a generator (like the LPC character creator), sees it under the canvas in each frame of
  the LPC sheet, and paints a sword, a shirt or another item over it frame by frame, then saves
  it as an item's look part. It needs Painter's side and the paperdoll part request R2
  (`packages/painter/docs/kichicreator-integration.md`). For the admin to place in The list
  (`docs/PLAN.md`); not built.

## The partner's next block (12 November, 9:55 am PST)

- **The partner takes A19, B5.11b (Class kit II with the B5.13 healer kit).** Its queue is empty:
  jobs 21 (b82b), 22 (b77b) and 23 (p5b) wait for b82a, b77a and p5a to merge, and p5a, flakyws,
  b82a and b77a are in review. Under the queue-empty rule in docs/partner-jobs.md, B5.11b is the
  first wave block of A15 on that a worker may build with its "after" blocks done (B5.11 is
  done). A16 needs B8.9, A17 comes after B8.2, A18 after B8.8, A20 needs B7.6; A21 and A22 are
  already jobs. It is a combat block, so it takes the admin's strongest review. The partner waits
  for the admin to register its files in docs/admin/worker-blocks.json (and a brief) before
  changing anything.

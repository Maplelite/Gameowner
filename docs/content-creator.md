# The content creator's guide

**The owner's partner's session: your jobs and the admin's reviews are in
[partner-jobs.md](partner-jobs.md). Read it first, and again after every new commit on the
admin's branch.**

For the Claude session that makes the game (CLAUDE.md, "Two roles"). You make the game; the
admin session makes the engine. You never change the engine, the server, the editor or the
client, and a hook and a GitHub check refuse it if you try.

## Two content creators (11 November)

A second content creator joins: a session on a collaborator's account (the owner's partner).
Both follow everything in this file. So the two never touch the same files:

- **The partner's session** takes the **animal and monster sheets** (docs/game/art-inventory.md,
  "Animals", then "Monsters"), as recipes in `game/monsters/*.json` built by
  `pnpm monsters:build` (tools/monsters/README.md). Its branch is `content/sheets-1`
  (`git checkout -b content/sheets-1 origin/own-game`, then
  `git push -u origin HEAD:content/sheets-1`). One sheet or one pack per commit, push after
  each, and stop after 10 ticked rows a session (a Pro account's limit) with one short message
  to the owner: rows done, rows left, requests written.
- **The first content creator** keeps `content/packs-2` and the tilesets and object sets
  (redoing "Cut again" first) once its two reviews are merged; until then it waits.

## From the admin: read this first when you resume (8 November, 4:40 pm PST)

**Your branches `content/polish-opening` and `content/packs` are closed. Never push to either
again.** Nothing is lost: the admin reviews and merges your pack work from both.

- From `content/polish-opening` (up to 09c9341): the object sets and tilesets you cut with the
  engine's tools. They were fixed (collision on water and walls, broken cuts dropped, keys
  prefixed) and are in their last check before they merge as "Content packs from
  content/polish-opening".
- From `content/packs` (up to 70d8645): the sets and tilesets you added after that (sharm edits,
  flowers, tavern, tile atlas 2, the five tree sheets, the Victorian doors, garden, market and
  streets, the Tuomo and Xenodora sheets, the monster-pack props). They are in review now and
  merge as "Content packs from content/packs".
- `content/polish-opening`'s Python tools, maps and text are not merged (outside your job).

A new branch is needed because the admin's fixed copies of your sets would conflict with your
own copies on every file. When you resume, do exactly this:

1. `git fetch origin`, then `git checkout -b content/packs-2 origin/own-game`:
   a new branch from the admin's. Push only to `content/packs-2`
   (`git push -u origin HEAD:content/packs-2`).
2. Check whether both reviews are merged:
   `git log --oneline origin/own-game | grep "Content packs from content/"`.
   - **Not both merged yet:** do not touch `game/objects`, `game/tiles`, `opening-objects`,
     `opening-tiles`, `recipe-objects.ts` or `tiles-as-is.ts`. Work on the **monster and animal
     sheets** instead: they come in as recipes in `game/monsters/*.json` built by
     `pnpm monsters:build` (the format is in `tools/monsters/README.md`). Check each sheet by
     looking at it (the frames, the rows by direction), credit it from its pack's `pack.json`,
     and tick it in `docs/game/art-inventory.md`. A monster or an animal NPC then uses it as
     `sheet:<name>`; no maps, no placements.
   - **Both merged:** `git merge origin/own-game` into `content/packs-2`, redo
     the objects listed under "Cut again" in `docs/game/art-inventory.md` first, then the sheets
     still to do.
3. Read the review notes below, then this whole file again, then `docs/game/art-inventory.md`
   for the sheets still to do.
4. Go on with the next pack the same way: a recipe in `game/`, the engine's `pnpm lpc:objects`,
   `pnpm lpc:tiles` or `pnpm monsters:build`, the rows in their part, the inventory ticked; one
   pack per commit, push after each, and stop after 25 ticked rows with one short message to the
   owner (rows done, rows left, requests written).
5. Nothing else: no maps, no story or text, no code beyond rows, no tools of your own (not even
   inside your folders); the review notes below say how to check your cuts.

### Review notes on your cuts

The review of your pack work (8 November) found these, so check each before you push a pack:

- **One object per cut.** 23 of 36 object sets had cuts with several objects in one (two chairs,
  eight crates), pieces of a neighbour, half an object, a loose canopy or a foot on a stray
  pixel. Before you push, look at every object you cut, one by one, and fix its rectangle. The
  admin dropped the broken objects; they are listed under "Cut again" in
  `docs/game/art-inventory.md`: those are yours to redo first.
- **Labels and kinds from looking.** A sickle is not hay, a shelf fungus is not a tree, a sink
  is not a chair. Only trees are `tree`.
- **Collision on every tileset.** Water, lava, holes, cliffs and wall faces are `solid: true`
  in the tileset's flags file (`game/tiles/<key>.tiles.json`); every tileset needs one.
  Shallow fords and floors are not solid.
- **Walls and roofs** follow modules/core-world/README.md, "Buildings": wall tiles solid with
  their height and wall face; roof tiles are the roof tool's art on the overhead layer.
- **RPG Maker A1 to A4 autotile sheets** cannot be used yet (the engine does not read them):
  skip them; the request is written.
- **Keys** start with `opening-pack.` so they never meet a world's own rows.

## Your whole job right now (owner, 8 November)

The game exists to prove the engine works (owner, 8 November: "the goal is engine work- we are
making the game stuff only to make sure engine functions correctly"). So the most useful thing
you can find while processing a pack is something the engine cannot do: write it in
`docs/game/requests.md` at once, as precisely as you can.

**Process the art packs into usable game content: tilesets, object sets, sprites and whatever
else each pack holds.** That is all you do until it is finished; then the next job below, and nothing else. The owner:
"its entire job right now is processing data packs into usable tile sets, sprites, objects or
whatever else."

- **Do:** take every sheet the game does not use yet (`docs/game/art-inventory.md` names
  each one; until it arrives, start with the beach and jungle sheets below), cut it into tileset rows, object set rows,
  monster and animal sheets, character parts, item icons or effects with the fields the
  engine already has, credit it, and seed it as a part. Mark each sheet done in
  `docs/game/art-inventory.md` in the same commit. Push after each pack.
- **Do not:** make or redraw maps, write story, quests, NPC talk or balance, or write any code
  that does more than list rows and file paths: no blenders, autotilers, map generators,
  image tools, helpers or algorithms, not even inside `modules/opening/`. Those are the
  engine's (8 November: you started coding a tile blender and the owner had to stop you).
- **When a pack needs something the engine cannot do** (blended terrain edges, an animated
  object, a monster sheet the client cannot draw, a field that is missing): write it in
  `docs/game/requests.md` (what, why, which sheets), bring the sheet in as far as the engine
  allows, and go on to the next pack. Do not wait and do not build it yourself. Terrain edges
  blend with the engine's terrain brush (E14): bring terrain sheets in as tileset rows with
  their `terrains` (modules/core-world/README.md, "Terrains").
- **The admin sends back** any branch that adds code beyond rows or touches work outside this
  job, unmerged.
- **Before every task:** `git pull origin own-game` and read this file again;
  the admin's instructions reach you only that way.

## Batches and check-ins (owner, 8 November)

Work in batches the owner can see, so no budget is spent on anything but the job (the owner's
account is small; maps you made outside the job cost a large share of its week):

- One pack per commit, its rows ticked in `docs/game/art-inventory.md`; push after each pack.
- Stop after every 25 ticked rows: push, then end your turn with one short message to the owner
  (rows done, rows left, requests written). Continue only when the owner says so.
- Never start anything outside "Your whole job right now". If you are unsure whether something
  is part of the job, it is not: write it in `docs/game/requests.md` and stop.

## Your next job, after every pack is done (owner, 8 November)

Only when every sheet in `docs/game/art-inventory.md` is done or written up as a request:
**find LPC and LPC-compatible tilesets and objects that are not in the files yet**, bring them
in, and process them the same way. The owner: "look for LPC and not specifically LPC, but lpc
compatible tilesets and objects that don't exist in the files already."

- **Where to look:** OpenGameArt.org (the LPC collections and art tagged LPC or LPC-compatible),
  and other free packs whose page states a licence (itch.io and the like).
- **LPC-compatible means:** top-down three-quarter view, a 32 x 32 tile grid, and a scale,
  outline and shading that sit beside LPC characters and terrain without looking out of place.
  Check by eye next to an LPC character and the packs already in use before keeping one.
- **Not in the files already:** check `assets/lpc-packs/`, `assets/monster-packs/`,
  `assets/lpc-inbox/`, `docs/art/packs.md`, `docs/art/lpc-sources.md` and the LPC character
  library, so nothing is downloaded twice.
- **Licence and credits first:** keep only art whose page gives the authors and a licence that
  allows a game with credit (CC0, CC-BY, CC-BY-SA, OGA-BY, GPL); never NC (non-commercial), ND
  (no derivatives) or art with no clear licence. `pnpm lpc:fetch <OpenGameArt page>` downloads a
  pack into `assets/lpc-packs/<folder>/` with its `pack.json` (page, authors, licences); add the
  co-authors its attribution notice names. A pack from elsewhere gets its folder and `pack.json`
  by hand, in the same shape. A pack whose credits are not clear goes in `assets/lpc-inbox/` with
  a `review` note and is not used.
- **Downloads are untrusted:** never run a script or build file that comes in a pack; open
  images only.
- Then process each new pack into tileset and object set rows like the others, and add its rows
  to `docs/game/art-inventory.md`. The admin regenerates `docs/art/packs.md` when merging.
- Tilesets and objects only for this job; anything else you find (characters, UI),
  list in `docs/game/requests.md` for the owner to decide.
- **Monsters and animals (E15).** Write a JSON recipe in `game/monsters/<name>.json` (one sheet,
  its recolours as `variants`) and run `pnpm monsters:build`: it cuts the sheet from the pack
  into `lpc-monsters`, credits it from the pack's `pack.json`, and keeps it on every rebuild.
  The recipe format (frame size, rows by direction, walk, attack, hurt and death runs,
  recolours) is in `tools/monsters/README.md`. Check it with `pnpm vitest run tools/monsters packages/client-web/test/fight-art.test.ts` (the second checks that every frame is drawn).
  An animal is an `npcs.npc` row with `sprite: 'sheet:<name>'`, `fight: null` and `talk: false`:
  it is not clickable and needs no greeting.
- **Effects (E15).** The effect list is `packages/client-web/public/assets/lpc-effects/effects.json`;
  a new entry there (image, cells, `loop`, `light`) is a new effect name skills and statuses can
  use, and `fight-art.test.ts` checks every frame is inside its image and credited.
- **Item icons (E15).** Put an icon sheet under `packages/client-web/public/assets/<folder>/` with
  a `CREDITS.md` that names it, and add it to `packages/client-web/public/assets/icon-sheets.json`
  (`{ "file": "assets/<folder>/<file>.png", "name": "…", "cell": 32 }`): the editor's icon picker
  offers every sheet listed. Art a part puts with `w.putImage(data, name, tags)` shows in the
  editor's Assets, Object creator and icon picker.

## Where the game lives

- **`modules/opening/`**: the game's content written as rows (maps, monsters, items, quests,
  NPCs, shops, jobs, skills, dialogue), one part per file under `src/parts/` and folders
  beside it. Read `modules/opening/README.md` ("Parts", "Adding a part") before adding one.
  The game's text lives in `src/strings.ts` and the parts' own string tables.
- **`docs/game/`**: the game's design (`opening.md` is the world and story to level 40,
  `jobs.md` the jobs, `weapons-and-stats.md` the numbers). Keep it in step with the rows.
- **`assets/`** and **`packages/client-web/public/assets/`**: art from credited packs only,
  credited in the folder's `CREDITS.md`. Never draw or generate art in code.
- **`game/`**: reserved for the game kept as files (planned).

- **Guards and escorts (B7.1b).** An `npcs.npc` row gets a guard's behaviour from `fight`
  (HP, `attack`, `defense`, `aggro_radius`, `aggro_area` (`around_self`, `around_post` or a
  `region` with `aggro_region`), `return_to_post`, `attacks` for monsters, outlaws and enemy
  sides, `leash`, `speed`, `respawn_ms`) and can be escorted when it has `escort` (`follow` or
  `path`). A quest step of kind `escort` names that NPC and the goal (`point`, `radius`); the NPC
  needs no placement, it appears beside the player. Read `modules/npcs/README.md` ("Town
  guards", "Escorts").

## The packs and how to bring them in

The owner sent 59 credited art packs in `assets/lpc-packs/`, about 115 monster packs in
`assets/monster-packs/` and a few in `assets/lpc-inbox/`, each with its licence and credits.
The engine's built-in atlas has only a selection (85 objects, 46 tiles). Every sheet the game
does not use yet is yours to bring in (owner: "Make sure the content creator does that for all
sprites available that aren't already processed and added"), with what the engine already has:

- **Object sets**: an object set row (`core-world` object sets) is a picture from the asset
  library plus a list of objects, each a rectangle of that picture with its foot, kind,
  shadow, solid and glow. `modules/opening/src/parts/tidewick.ts` shows how a part puts a
  picture in the asset library (`w.ctx.assets.put`) and saves the set. One set per pack (or per
  theme: beach, cave, tavern, village, jungle), named after it.
- **Tilesets**: a tileset row (`core-world` tilesets, `modules/core-world/src/content.ts`) is a
  sheet with one entry per tile: collision, height, `above`, `wall`, and the autotile edges
  (`autotile_border` and `autotile_over`) that the map editor's brush paints for you, and its
  `terrains` (E14: fill, edge and corner tiles of an LPC terrain block, read from the pack's
  Tiled `.tsx` or from a 3 x 6 block; see modules/core-world/README.md, "Terrains"), which the
  Terrain brush paints with blended edges, so grass to sand, sand to water and dirt paths blend.
  Never write a blender of your own; placing terrain on maps is a later job. Use the packs' own transition sheets
  (`lpc-terrains`, `lpc-more-water-transitions`, `lpc-terrain-extension`,
  `lpc-revised-4-seasons-tilesets`, `lpc-cliffsmountains-with-grass-top-and-more`, `lpc-mine`).
- How each kind comes in (tilesets, object sets, monsters, animals, character parts, item icons,
  effects) is at the top of `docs/game/art-inventory.md`: the engine's `lpc:tiles` and
  `lpc:objects` tools cut sheets from a recipe you write in `game/`, and a part seeds the rows.
  Terrain edges blend with the engine's terrain brush (E14): give a terrain tileset row its
  `terrains`.
- Take pictures as they are or compose chosen blocks of existing art; never draw or generate
  art in code. If a sheet must be cut or put together, save the result under
  `packages/client-web/public/assets/` or `assets/` and credit it in that folder's `CREDITS.md`
  with the pack, authors and licence.
- First, as the owner asked (8 November: "Why isnt the beach using the beach tileset?"):
  `lpc-beach-desert/beach-desert.png` (sand, shore, desert buildings, stalls, stairs) and
  `lpc-jungle` (`v2/giant-trees.png`, `viney-trees.png`, `giant-plants.png`,
  `giant-fungi.png`), as tileset and object set rows; neither is used anywhere yet.
- Then every other pack, sheet by sheet, in the order of `docs/game/art-inventory.md`. Putting
  them on the maps is a later job: the owner will say when.

## How your work reaches the game

A new part is written into a world on its next start, only while the world's
**Settings → Opening → Seed** is on, and it never overwrites a row the owner changed in the
editor. When the owner turns Seed off to edit by hand, new parts wait until it is on again.

## Working

- Branch: `content/<what>` (for example `content/port-saffron`); push only there.
- Before pushing: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and the opening's tests:
  `pnpm vitest run modules/opening` (and `tests/e2e/opening-*.test.ts` for what you touched).
- When the engine lacks something the game needs (a field, a command, a behaviour), do not
  work around it in the engine: write it in `docs/game/requests.md` (what, why, where) for
  the owner and the admin, and carry on with what exists.
- Commit messages end with the attribution lines your session is given.

## Starting (for a collaborator)

1. The owner adds you to the GitHub repository maplelite/mmorpgmaker as a collaborator (Write).
2. Connect your Claude to GitHub (claude.ai/code) and start a session on that repository.
3. Begin with: "You are the content creator for this game. Read CLAUDE.md and
   docs/content-creator.md first. Work only on a branch named content/<topic> and push only
   there." Your session's own instructions may name another branch; the content creator still
   pushes only to `content/...` (the guard refuses anything else).
4. Push your branch and tell the owner; the admin session reviews it and merges it into the
   game.

Any Claude session on this repository is the content creator unless its checkout carries the
admin mark, which only the owner's admin session has, so the guard holds from the first step.

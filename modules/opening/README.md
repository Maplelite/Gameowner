# opening

The real game's content (levels 1 to 40; docs/game/opening.md, jobs.md and
weapons-and-stats.md): a content module like `demo-world`, but it grows one block at a time.
Its seed writes the game through the other modules' content types, so the editor can change
every part of it afterwards. Gameplay layer; requires `core-world` and `characters`, and has
`classes`, `combat`, `status-effects`, `skills`, `items`, `inventory`, `npcs`, `shops`, `mobs` and
`loot` as optional dependencies (Review D50, D51, D52): the rows of a module that is off are left out, so the seed never
breaks. It owns no tables and no content types.

## What is playable now, and what comes next

**Playable now (the island, levels 1 to 10).** Create a character (the visual creator, five
rolled stats, a first weapon), wake in Tidewick and play the island story MS-01 to MS-14 with
Kichi's walk, the postcard by mail and the quest arrow. The five fields (beach, meadow, marsh,
cave, orchard) have 16 monsters with parts, gold and potions; Tidewick has its shops, gear,
storage and post office. At level 10 a teacher offers the job pick: a trial for each of the
five bases (Tollbearer, Whetborn, Longhand, Tracer, Sparkbound) that sets the job, and the
job's skills open. The Orchard Heart is an instance with Hollowbough in three phases.
Everything is editable in the editor, and `tests/e2e/opening-run.test.ts` plays levels 1 to 10
with a bot at an EXP rate of 1 (G20). For the show there are test characters (below) and
`docs/demo-script.md`.

**Comes next.** Port Saffron's rooms (G8), then the next bands of the world (levels 10 to 40, the kingdoms,
the branches at 30).

## When it seeds

The deploy image sets `GAME_WORLD=opening` (and `DEMO_WORLD=0`), so a new database gets the
opening; `GAME_WORLD=demo` builds the demo world instead (modules/demo-world) and an empty
value builds neither (tests keep core-world's starter field). Locally:
`GAME_WORLD=opening pnpm db:seed`. The seed works by part (see "Adding a part"): it writes
each part it has not written before and records the part ids in its own `seededParts`
setting, so running it twice adds nothing. A part's settings (the characters `rollTotal` 25
and `expFormula`, core-world's `titleMap`, inventory's level gifts and charms, the starter
skills and items) are written only when the part is first added, so the owner's changes to
them stay through updates.

**Each start** (also on a game made earlier) the module adds the parts that are not recorded
yet, then publishes just the rows it wrote (`content.publishRows`, E12: the rows it created or
filled; a filled row goes live as the addition on the published row, never with the
owner's unpublished edits of it), so a world on the owner's PC gets new maps and content from an update with no reset
while the owner's other drafts, finished or not, stay drafts and are not checked. The version
is signed `seed` and its note reads "Update: published N rows of the opening"; the editor's
Publish panel and Warnings tab show it. Rows already in the database are never overwritten (the editor may have
changed them). A row is there when it is a draft or published, so a row whose draft the owner
deleted (to drop it at the next publish) is not brought back over their published edit. A part
that wrote nothing new makes no version. If the publish
is refused because the new rows themselves fail a check, they are taken back, the log names
the rows, and the next start tries again. A game that has published nothing yet gets the
full publish, which puts every draft live (its note reads "Starter content plus the opening"). An update
refused because a new row refers to a row that exists only as the owner's draft shows
only in the server log. A world made before the record existed (Tidewick there, nothing
recorded) counts a part as done when any row of it is in the database.

| Setting         | Default                    | What it does                                                        |
| --------------- | -------------------------- | ------------------------------------------------------------------- |
| `seed`          | `GAME_WORLD` is `opening`  | A new database gets the opening (server-local: never moves with it) |
| `starterSkills` | empty; the seed sets Swing | Skills every new character knows, on its skill bar from key 1       |
| `starterItems`  | empty                      | Items on a new character's skill bar: `{ slot, item }`              |
| `seededParts`   | empty; the seed fills it   | The part ids already written. Leave it alone                        |

Its API has one call, `starting(characterId)`: it resolves once a new character's starter
skills are on its skill bar (tests wait on it).

## Parts

`src/parts/index.ts` lists the parts in the order they are written. Each block of the game
adds its own file under `src/parts/` (and its own folders) and one line there, and never
rewrites another block's files beyond the ids or links it needs. A part is `{ id, write(w) }`;
`w.save(def, row)` writes one draft and skips it when the content type's module is off, and
`w.saveAll(rows)` writes a list. Ids are in `src/ids.ts` (maps from 10, jobs 0 and 99, player
skills 1 to 99, the monster kit from 9000, items from 1001); a block takes its own range.
Strings are in `src/strings.ts` under `opening.*`.

| Part            | Block | What it writes                                                                    |
| --------------- | ----- | --------------------------------------------------------------------------------- |
| `foundations`   | G1    | Stats, the Beginner, EXP, weapon types, grades, ammo, slots, the monster kit, kit |
| `island-items`  | G3    | Island gear, potions, food, tonics, ammo, Tidewick's shops, the kit, level gifts  |
| `tidewick`      | G3    | The town, its eight rooms and doors, the objects, the people, Kichi               |
| `jobs-base`     | J1    | The five base jobs at 10, their skills, statuses, growth and three kit stats      |
| `island-fields` | G4    | The five fields, the portals, 16 monsters, spawners, parts, drops and gold        |
| `island-story`  | G5    | MS-01 to MS-14, the scripts E1, E2 and E5, Kichi's walk, the postcard, Gus        |
| `orchard-heart` | G6    | The Orchard Heart instance, Hollowbough, the ending event, the trial foes         |
| `trials`        | G6    | Five level-10 trial maps, kits, the CL quests and the job pick                    |

G20 adds no part: it tunes the pace and adds test characters (below).

### Adding a part

1. Write `src/parts/<name>.ts` exporting a `Part` (`{ id, write(w) }`) and add it to the end of
   `PARTS` in `src/parts/index.ts`. Never rename an `id` or reuse one: it is the record that
   the part was written.
2. In `write`, save rows only with `w.save` and `w.saveAll`. They skip a row whose key is in
   the database already, so write only rows that belong to this part.
3. If the part needs a setting, add a `settings(ctx, own)` hook to the part. It runs once,
   when the part is first added, and changes only the keys it gives: other modules through
   their `seedSettings(...)`, this module's own through `own({ ... })`.
4. Put an id range in `src/ids.ts` and strings in `src/strings.ts` as before. Strings come
   with the code, so they need no seeding.

That is all: on the next start, a new game gets the part with the rest, and an existing world
gets it written and published.

## G1: the foundations

- **Five stats.** Might, Finesse, Arcana, Spirit, Vigor (base, one AP a point, rolled 4 to 9
  at creation adding up to 25, never below 4). Derived: max HP and MP, their regeneration,
  defense, magic defense, accuracy, avoid, crit rate and block rate. Gear stats: attack,
  magic attack, boss damage and steadiness (knockback resist).
- **The Beginner** (levels 1 to 9): job 0, 5 AP a level, a driftwood club (club weapon type;
  LPC has no club sheet, so it is drawn with the mace) and **Swing**, a one MP attack on key
  1. `BASE_MINIMUMS` holds the ten stat minimums of the five bases (20 in the main stat, 10
     in the second); G2 puts them on the base jobs.
- **Practice weapons and creation.** The kit also holds a practice sword, mace, spear, bow and wand (one of each base; the Beginner's job takes all five, no stat minimum). The creation screen's weapon row picks which one is worn at the start (kit items with `when`); the club is the default and the rest stay in the bag. The sailcloth set has no look: the clothes chosen at creation show.
- **EXP.** `EXP_TABLE` is levels 1 to 40 (4,657,410 EXP to reach 40); past it the characters
  `expFormula` (`round(37 * level^2 * 1.06^level)`) carries on until chapter two writes rows.
  The rate is the owner's setting (characters `expRate`); no preset.
- **Weapon types.** One for every weapon of the five bases (Blade: sword, dagger, axe; Heavy:
  mace, flail, club, with shields; Reach: spear, halberd, scythe, trident; Ranged: bow,
  crossbow, slingshot; Arcane: staff, wand, crystal, cane), with the reach, speed, shape and
  animations the LPC art has; damage is (main stat x k + second stat) x attack / 100 (magic
  attack for magic weapons), where main and second are the weapon type's own Main stat and
  Second stat (B5.1e): those of the base job that carries it (`jobs/`, read, not copied), so
  a Beginner's hits with any practice weapon follow the formula (from level 2 or so, once
  AP is on the weapon's stats, above 1; a brand new level-1 Beginner's hits show 1 to 3,
  the formula giving about 1.5 to 3 at most: the owner settles that). A world seeded before this gets the
  two stats on its weapon type rows at the next start (blank fields only; an edited stat
  stays). The club takes the best of four stats. Monsters have `monster_melee`,
  `monster_ranged` and `monster_magic`.
- **Equip types.** `weapon`, `two_handed`, `shield` and the new `magic_weapon` (staves,
  wands, crystals, canes), so a Weapon Magic Attack scroll fits them and a Weapon Attack
  scroll does not. The weapon slot and its costume slot take all three.
- **Ammo.** Arrows, bolts, throwing stars, the new `engine_part`, and bullets (off).
- **Grades.** Normal, Magic, Rare, Epic and Legendary, with colours, drop weights and bonus
  lines.
- **The monster kit** (`src/monster-kit.ts`). Shared `skills` rows under job 99, tagged
  `m.lunge`, `m.charge`, `m.slam`, `m.cleave`, `m.throw`, `m.spit`, `m.bolt`, `m.beam`,
  `m.ring` (root; `m.ring_sleep`, `m.ring_burn`), `m.boulder` and `m.call`. A row exists for
  every kind, band and damage tier: `monsterSkillId(kind, band, tier)`. Warned skills are
  ground zones whose delay is the band's warning time (1.4, 1.2, 1.0 and 0.8 s); the tiers
  are light 0.6, normal 1, heavy 1.8 and boss heavy 2.5 of the monster's basic hit.
  Knockback comes from combat's hit reactions on the heavy tiers. `m.call` is only the
  shout until the boss block (B8.4) gives monsters an add effect.
- **A new character** starts as a Beginner at Tidewick's spawn (`TIDEWICK_SPAWN`, the square
  by the well) with the club in hand and Swing on key 1.

## G3: Tidewick

Code in `src/tidewick/` (maps, rooms, people), parts `tidewick` and `island-items`.

- **The town** (`isle.tidewick`, map 10, 56 x 48): the sea to the south and west with a
  harbour bay, a ferry pier and a jetty (LPC plank floor over the water), an avenue from the
  north gate to the beach gate, a paved square with the well, a road east to the orchard, the
  lighthouse on the north rise, the forge, a herb garden and a columned shrine. Seven houses
  have a door; the others (forge, shrine, garden) are open. Anyone who dies wakes at the
  shrine. Trees, lamps, stalls, crates and beds are placed from the LPC object atlas; the
  seed puts the atlas in the asset store as the object set `opening-objects`.
- **Rooms** (maps 11 to 18, sizes from the design): Pier Guardhouse, Star-gazer's Loft (the
  lighthouse's top floor), Dune Hut, The Bent Anchor (tavern) with a door to its Cellar, General
  Store, Inn (with storage) and Post Office. A street door is a portal in front of the
  building; the room's doorway is a portal back out. The shared builder is `roomMap`.
- **People** (`PEOPLE`, ids 100 to 117): the 17 people of the design and Kichi, each with an
  LPC look, a short talk in pages, and the role their job needs: Marta, Dorran and Wenna
  `shop`, Oona `mail`, Teague `storage`. The design names no inn keeper, so the
  harbourmaster keeps the Inn's strongroom. Their quests come with G5; the teachers only say
  to come back at level 10 until the class pick (G2) gives them more.
- **Kichi** stands at the harbour crates (her K6 spot) with a fixed line. Her other spots
  need the story variable `kichi_step` and the quests (G5).
- **Shops**: the General Store (tonics, Fish Skewer, Lamplight Scroll, Glass Vial, and from
  level 10 Wooden Arrows, Bolts and Iron Stars in packs of 100), the smithy (the island gear)
  and the herb garden (Glass Vial).
- **Items**: island gear (`ITEMS`, 1002 to 1012), nine potions, ten foods, thirteen tonics
  (each a 10 minute status), Antidote, Thawing Salve, Lamplight Scroll, Warding Charm, three
  Satchel Patches, Glass Vial, Blank Parchment and the first ammo. Potions share the
  `potion` group (0.15 s), food the `food` group (10 s). A `move_speed` stat (150) lets
  Swiftfoot work.
- **The start**: Driftwood Club, the sailcloth set, 10 Petal and 5 Dewdrop Tonics, 50 gold; the
  tonics are on keys 2 and 3.
- **Gifts**: the seed stores inventory's `levelGifts` (levels 5, 10, 20 and 30 of the design)
  and `deathCharms` (Warding Charm), and core-world's `titleMap` (the login view shows
  Tidewick), through `seedSettings` on those modules' APIs. Not yet: the Landing gift (the
  ferry), the scrolls of levels 15 and 25 (enhancement), the Mortar and island recipes
  (crafting), the Fair Wind Coupon (the smaller side's bonus).
- **Not here**: the gates to the beach, meadow and orchard (their blocks add the portals, ids
  from 1300), the envoys' ships, Gus, Tilly, Elsabet, Idris and Tam (other maps and quests).

Tests: `test/tidewick.test.ts` (walkable doors and people, ways back, looks, strings, prices),
`tests/e2e/opening-tidewick.test.ts` (a browser walks, talks, buys, uses storage).

## J1: the five base jobs

Whetborn (1, Blade), Tollbearer (2, Heavy), Longhand (3, Reach), Tracer (4, Ranged) and
Sparkbound (5, Arcane): jobs of tier 1 from the Beginner, level 10 (`advance_level`), 5 AP a
level, 3 skill points a level and 3 on the advance, so levels 10 to 29 give 60 points.
`classes.set-job` decrees one (the class pick calls `classes.advance`; the five ways on mean
nothing advances by itself). Each has the weapons of its base, the stat minimums of
`BASE_MINIMUMS`, growth rows (main stat 1 to 2 a level, second stat and Vigor 0 to 1) and its
main stat and second stat for the damage formulas. The numbers are in `src/jobs/` (one file a
job, `kit.ts` for the level-table helper); `parts/jobs-base.ts` writes them. Skill ids are 10
to 60 (helpers 95 to 97), status keys are plain (`edge`, `heft`, `measure`, `line`, `marked`,
`mote`...), text is under `opening.skill.*`, `opening.status.*` and `opening.job.*`.

Every skill of jobs.md 2.1, 3.1, 4.1, 5.1 and 6.1 is a row with a level table (damage percent,
MP, cooldown, range, charges, effect numbers), a point a level, a level to learn it, its
prerequisites, effect art from the client's list and its weapon animation with the fallback
(`weapon_animations`). Main attacks only work with the base's weapons. Helpers (Counter Cut,
Toll Stroke, Full Draw) are locked book skills that other skills cast; nobody learns them.
At least 8 skills a job, and with 60 points at least 4 stay short of the maximum.

None of the five has a class bar (the owner, 6 November): the core mechanic of each is a
stack on the buff row, gained by the main attack's trigger (one stack a swing) and by a few
skills.

| Job        | Stack   | Gained by                             | Each stack gives                    |
| ---------- | ------- | ------------------------------------- | ----------------------------------- |
| Whetborn   | Edge    | Whetstroke hits, kills, guard, pauses | crit rate +3, attack +2% (up to 5)  |
| Tollbearer | Heft    | Heftstrike hits, blocks while braced  | attack +3%, steadiness +4 (up to 5) |
| Longhand   | Measure | Tip Strike hits                       | attack +3%, crit rate +2 (up to 5)  |
| Tracer     | Line    | Quick Loose hits, crits               | attack +2%, accuracy +2 (up to 5)   |
| Sparkbound | Motes   | Mote hits, Kindle                     | spell power +8% (up to 5)           |

### Stand-ins (the engine lacks the exact mechanic)

- **Spending a stack.** No status can be a cost, so no skill spends Edge, Heft, Measure, Line
  or Motes. The bonus jobs.md gives a spender is in the stack (Honed, Toll Stroke's power, the
  free skill at full Measure, +12% a Mote) or in the skill's own numbers.
- **Honed (Whetborn)** is a stat bonus that lasts 6 s, not "the next skill, then gone".
- **Toll Stroke (Tollbearer)** is a form you cast with Sounding Release (5 to 8 s), not one
  that starts by itself at full Heft. Dent ignores defense and does not lower the target's.
- **Tip hits (Longhand)** hit harder through `damage.tip`, but a tip hit does not give more
  Measure than a close one. Skip Step is a jab that shoves the target away (no hop back).
  Gauge Eye widens basic attacks' reach and raises crit rate; the tip ring stays as it is.
  Shaft Block cuts damage and raises block, and does not stop projectiles.
- **Marks (Tracer)** burn 4 damage a second a stack (up to 5) instead of adding 3% to your
  damage. Spread is a fixed fan of three. Snare Shot and Tether root for a moment: a monster
  cannot be slowed. Stake Post is a ground zone for 8 s, not a turret. Steady Aim gives
  accuracy and attack, not Line for standing still.
- **Sparkbound** big keys do not spend Motes; each Mote adds spell power to everything.
  Soft Shove is a circle, and Drift Step has no lingering trail.
- **Weapon variants.** One main attack row serves every weapon of a base: the shape is the
  same, only the animation changes (`weapon_animations`). The club plays its slash (no
  reverse slash yet). The shape and hit count of the dagger, axe, flail and the rest of
  jobs.md's per-weapon lists are not told apart.
- **Stats.** The foundations lacked `move_speed` (150), `damage_reduction` and `attack_range`,
  which the statuses use; the part writes them.

## Art

`tools/lpc/starter.json` now also imports the wand, rapier, katana, saber, flail, halberd,
scythe, trident, cane, crossbow, slingshot, gloves and seven helmets (morion, kettle,
bascinet, armet, norman, viking and spangenhelm). Not imported: the club (the generator
draws it only as a reverse slash, which the engine does not play) and the crystal (no
paper-doll slot for its type). The 496-icon item set is not in the repository yet.

## Tests

`test/seed-parts.test.ts` (the seed twice adds nothing; a new part is written into an existing
world and published while an editor change stays; an old world with Tidewick and no record
counts its parts as done), `tests/e2e/pc-admin.test.ts` (the owner's PC: STAFF_EMAIL, sign-up,
confirm, two-step sign-in, admin in the editor), `test/opening.test.ts` (the seed on an empty database and again, publishing clean, the
stats, AP, EXP table, weapon types and monster kit, a new Beginner) and
`tests/e2e/opening-foundations.test.ts` (a browser signs up in the opening world and plays).
`test/trials.test.ts` (the Orchard Heart and the trials publish clean and hold what the design says) and `tests/e2e/opening-trials.test.ts` (bots play every trial and Hollowbough).
`test/jobs-base.test.ts` (the numbers of the five bases; a Beginner takes each by `set-job`,
gets 60 points and learns a build; every skill cast at its first and last level; the stacks)
and `tests/e2e/opening-jobs-base.test.ts` (a Tollbearer fights in a browser).

## Monster art

A mob's `sprite` is the text in the second column. `sheet:<name>` is a sheet in
`packages/client-web/public/assets/lpc-monsters/monsters.json`; a paper-doll look is written
as LPC parts. The list is data too: `MONSTER_ART` in `packages/shared/src/art/monster-art.ts`
(`monsterArt(name).sprite` gives the text), and `packages/client-web/test/monster-art.test.ts`
checks this table against it.

- A bigger boss, a recolour or a boss's second form is a sheet of its own (`goat-old` is the goat
  drawn 1.5x, `slime-grey` the Ash Slime). A mob needs no scale or tint field.
- A sheet with no death frames fades out and sinks when its monster dies (engine gap 6). Sheets
  with a death strip (the slimes, the wolves, the skeletons and other LPC characters, the golem,
  the treant, the wild boar and the imps) play it.
- `pnpm monsters:build` writes the sheets from `tools/monsters/specs.ts` and from the JSON recipes
  in `game/monsters/` (format in `tools/monsters/README.md`); every image is cut or recoloured from
  a credited pack, and credited in `lpc-monsters/CREDITS.md`.
- A part that puts an image in the asset store uses `Writer.putImage(data, name, tags)`, which also
  lists it in the editor's asset library (Assets, the Object creator and the icon picker). Tidewick's
  object sheet does.

### Firstlight Isle (A4)

| Monster          | Sprite                       | Note                                                                        |
| ---------------- | ---------------------------- | --------------------------------------------------------------------------- |
| Driftshell Snail | `sheet:snail`                |                                                                             |
| Runaway Hen      | `sheet:hen`                  |                                                                             |
| Tide Slime       | `sheet:slime-blue`           |                                                                             |
| Meadow Bunny     | `sheet:rabbit`               |                                                                             |
| Petal Slime      | `sheet:slime-green`          |                                                                             |
| Dew Beetle       | `sheet:beetle`               |                                                                             |
| Big Bun          | `sheet:rabbit-big`           |                                                                             |
| Reed Mouse       | `sheet:mouse`                |                                                                             |
| Reed Bee         | `sheet:bee`                  |                                                                             |
| Capling          | `sheet:capling`              |                                                                             |
| Old Capling      | `sheet:capling-old`          |                                                                             |
| Cave Rat         | `sheet:rat`                  |                                                                             |
| Cave Bat         | `sheet:bat`                  | the lpc-monsters bat sheet (the combined bat sheet is not laid out in rows) |
| Old Gnawtooth    | `sheet:giant-rat-old`        |                                                                             |
| Ash Slime        | `sheet:slime-grey`           |                                                                             |
| Ashcap Walker    | `sheet:mushroom-walker-grey` |                                                                             |

### Aurenhold (A5)

| Monster              | Sprite                              | Note |
| -------------------- | ----------------------------------- | ---- |
| Russet Fox           | `sheet:fox`                         |      |
| Lake Raven           | `sheet:raven`                       |      |
| Highland Goat        | `sheet:goat`                        |      |
| Old Shagmane         | `sheet:goat-old`                    |      |
| Downs Ram            | `sheet:ram`                         |      |
| Silver Fox           | `sheet:fox-bright`                  |      |
| Heather Stag         | `sheet:deer`                        |      |
| Old Greyhorn         | `sheet:ram-old`                     |      |
| Pine Boar            | `sheet:boar`                        |      |
| Lake Beaver          | `sheet:beaver`                      |      |
| Whisperpine Wolf     | `sheet:wolf-grey`                   |      |
| Timber Wolf          | `sheet:wolf-brown`                  |      |
| Packmother Frost     | `sheet:wolf-packmother`             |      |
| Ridge Goblin         | `sheet:goblin`                      |      |
| Goblin Slinger       | `sheet:goblin-slinger`              |      |
| Ridge Bear           | `sheet:bear-black`                  |      |
| Scrapjaw the Foreman | `sheet:goblin-foreman`              |      |
| Seedspitter Ent      | `sheet:ent-plant`                   |      |
| Faun Piper           | `sheet:faun`                        |      |
| Mossback Ent         | `sheet:ent-tree`                    |      |
| Elder Rootwarden     | `sheet:ent-tree-elder`              |      |
| Hornfell Minotaur    | `sheet:minotaur`                    |      |
| Pass Grizzly         | `sheet:bear-grizzly`                |      |
| Ironbrow Minotaur    | `sheet:minotaur-muscular`           |      |
| Bullhorn the Elder   | `sheet:minotaur-muscular-elder`     |      |
| Greyfen Wolfman      | `sheet:wolfman-gray`                |      |
| Moor Outrider        | `sheet:centaur`                     |      |
| Bog Watcher          | `sheet:observer-young`              |      |
| Fenhowl              | `sheet:wolfman-white-fenhowl`       |      |
| Black Wolfman        | `sheet:wolfman-black`               |      |
| Rimehorn Minotaur    | `sheet:minotaur-frost`              |      |
| Elder Watcher        | `sheet:observer-elder`              |      |
| The Cairnbreaker     | `sheet:minotaur-frost-cairnbreaker` |      |

### Solmara (A6)

| Monster              | Sprite                           | Note                                                                       |
| -------------------- | -------------------------------- | -------------------------------------------------------------------------- |
| Strand Adder         | `sheet:snake`                    |                                                                            |
| Harbour Gull         | `sheet:gull`                     |                                                                            |
| Strand Ray           | `sheet:ray`                      |                                                                            |
| Old Flatback         | `sheet:ray-flatback`             |                                                                            |
| Palm Monkey          | `sheet:monkey`                   |                                                                            |
| Sand Burrower        | `sheet:worm`                     |                                                                            |
| Sea Eagle            | `sheet:eagle`                    |                                                                            |
| Old Coconut          | `sheet:monkey-old`               |                                                                            |
| Sunhood Cobra        | `sheet:cobra-red`                |                                                                            |
| Ochre Centipede      | `sheet:centipede`                |                                                                            |
| Savanna Bull         | `sheet:bull`                     |                                                                            |
| Maned Lion           | `sheet:lion`                     | the lioness of the pack is sheet:lioness                                   |
| Queen of the Kopjes  | `sheet:lioness-queen`            |                                                                            |
| Boarman Raider       | `sheet:boarman`                  |                                                                            |
| Boarman Hurler       | `sheet:boarman`                  |                                                                            |
| Wild Tusker          | `sheet:wild-boar`                |                                                                            |
| Ironback             | `sheet:wild-boar-ironback`       | the boar with a metal-grey recolour (the armour layers are separate parts) |
| Man-eater Bloom      | `sheet:flower`                   |                                                                            |
| Naga Seer            | `sheet:naga-high`                |                                                                            |
| Armed Naga           | `sheet:naga-armed`               |                                                                            |
| The Coiled Matron    | `sheet:naga-matron`              |                                                                            |
| Reed Tiger           | `sheet:tiger`                    |                                                                            |
| Delta Crocodile      | `sheet:crocodile`                |                                                                            |
| Delta Tusker         | `sheet:elephant`                 |                                                                            |
| Grey Tusker          | `sheet:elephant-grey`            |                                                                            |
| Ruin Brute           | `sheet:viking`                   |                                                                            |
| Ember Imp            | `sheet:imp-red`                  |                                                                            |
| Imp Hexer            | `sheet:imp-blue`                 |                                                                            |
| The Aqueduct Warlord | `sheet:viking-warlord`           |                                                                            |
| Glass Imp            | `sheet:imp-green`                |                                                                            |
| Lava Minotaur        | `sheet:minotaur-lava`            |                                                                            |
| Boulder Ogre         | `sheet:ogre`                     |                                                                            |
| Cinderhorn           | `sheet:minotaur-lava-cinderhorn` |                                                                            |

### The Ashfen (A7)

| Monster              | Sprite                                                                                                                                                                                                                                        | Note                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Ash Skeleton (blade) | `sheet:skeleton-blade`                                                                                                                                                                                                                        |                                                                                                                |
| Ash Skeleton (bow)   | `sheet:skeleton-bow`                                                                                                                                                                                                                          |                                                                                                                |
| Ash Skeleton (mage)  | `sheet:skeleton-mage`                                                                                                                                                                                                                         |                                                                                                                |
| Bog Ectoplasm        | `sheet:ectoplasm`                                                                                                                                                                                                                             |                                                                                                                |
| Ashbound Zombie      | `sheet:zombie-old`                                                                                                                                                                                                                            |                                                                                                                |
| Mire Hulk            | `sheet:hulk`                                                                                                                                                                                                                                  |                                                                                                                |
| Cinder Hulk          | `sheet:hulk-cinder`                                                                                                                                                                                                                           |                                                                                                                |
| The Gravewarden      | `sheet:skeleton-gravewarden`                                                                                                                                                                                                                  |                                                                                                                |
| Horned Skeleton      | `sheet:skeleton-horned`                                                                                                                                                                                                                       |                                                                                                                |
| Ash Shade            | `sheet:ghost`                                                                                                                                                                                                                                 |                                                                                                                |
| Barrow Caller        | `sheet:necromancer`                                                                                                                                                                                                                           |                                                                                                                |
| Fallen Fencer        | `sheet:fallen-warrior`                                                                                                                                                                                                                        |                                                                                                                |
| Lurking Grue         | `sheet:grue`                                                                                                                                                                                                                                  |                                                                                                                |
| Ashen Courier        | `sheet:ghost-courier`                                                                                                                                                                                                                         |                                                                                                                |
| Ash Revenant         | `sheet:skeleton-revenant`                                                                                                                                                                                                                     |                                                                                                                |
| Phantom Fencer       | paper doll: `body=lpc.male.body@body.lavender head=lpc.male.heads_human_male@body.lavender torso=lpc.male.torso_clothes_longsleeve@cloth.bluegray legs=lpc.male.legs_pants@cloth.slate weapon_main=lpc.male.weapon_sword_longsword.longsword` | the Fencing Yard trial: paper-doll fencers (the longsword stands in for a rapier until the rapier is imported) |

### Bosses (A9)

| Monster                | Sprite                     | Note |
| ---------------------- | -------------------------- | ---- |
| Hollowbough            | `sheet:treant-hollowbough` |      |
| Hollowbough (withered) | `sheet:treant-withered`    |      |
| Old Ironhide           | `sheet:grizzly-ironhide`   |      |
| Mother Scute           | `sheet:crocodile-scute`    |      |
| The Wartotaur          | `sheet:wartotaur-boss`     |      |
| The Twinhead Wyrm      | `sheet:dragon-twinhead`    |      |

### Dungeons (A10)

| Monster                  | Sprite                                                                                                                                                                                                                                                                                                        | Note                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Mine Rat                 | `sheet:rat`                                                                                                                                                                                                                                                                                                   |                                                                           |
| Blood Bat                | `sheet:bat-red`                                                                                                                                                                                                                                                                                               |                                                                           |
| Lampwick Thief           | `sheet:bandit`                                                                                                                                                                                                                                                                                                |                                                                           |
| Lakestone Golem          | `sheet:golem`                                                                                                                                                                                                                                                                                                 |                                                                           |
| Grotto Jelly             | `sheet:jellyfish`                                                                                                                                                                                                                                                                                             |                                                                           |
| Grotto Frogman           | `sheet:frogman`                                                                                                                                                                                                                                                                                               |                                                                           |
| Grotto Smuggler          | paper doll: `body=lpc.male.body@body.olive head=lpc.male.heads_human_male@body.olive torso=lpc.male.torso_clothes_longsleeve@cloth.maroon legs=lpc.male.legs_pants@cloth.charcoal feet=lpc.male.feet_boots_basic hat=lpc.male.hat_hood_cloth@cloth.red weapon_main=lpc.male.weapon_sword_longsword.longsword` | paper doll: a hood for the bandana and a longsword for the cutlass        |
| Pearl Mimic              | `sheet:mimic`                                                                                                                                                                                                                                                                                                 |                                                                           |
| Icicle Bat               | `sheet:bat-blue`                                                                                                                                                                                                                                                                                              |                                                                           |
| Rime Sprite              | `sheet:ice-elemental`                                                                                                                                                                                                                                                                                         |                                                                           |
| Rimefur Bear             | `sheet:bear-polar`                                                                                                                                                                                                                                                                                            |                                                                           |
| Rimebound Miner          | `sheet:zombie-miner`                                                                                                                                                                                                                                                                                          |                                                                           |
| Temple Bat               | `sheet:bat`                                                                                                                                                                                                                                                                                                   |                                                                           |
| Temple Cobra             | `sheet:cobra-blue`                                                                                                                                                                                                                                                                                            |                                                                           |
| Sandstone Sentry         | `sheet:statue`                                                                                                                                                                                                                                                                                                |                                                                           |
| Temple Mummy             | `sheet:mummy`                                                                                                                                                                                                                                                                                                 |                                                                           |
| Barrow Ghoul             | `sheet:zombie`                                                                                                                                                                                                                                                                                                |                                                                           |
| Barrow Skeleton (blade)  | `sheet:skeleton-blade`                                                                                                                                                                                                                                                                                        |                                                                           |
| Barrow Skeleton (bow)    | `sheet:skeleton-bow`                                                                                                                                                                                                                                                                                          |                                                                           |
| Barrow Skeleton (mage)   | `sheet:skeleton-mage`                                                                                                                                                                                                                                                                                         |                                                                           |
| Filth Wisp               | `sheet:ectoplasm`                                                                                                                                                                                                                                                                                             |                                                                           |
| Fallen Warrior           | `sheet:fallen-warrior`                                                                                                                                                                                                                                                                                        |                                                                           |
| Barrow Lich              | `sheet:lich`                                                                                                                                                                                                                                                                                                  |                                                                           |
| Maddoc the Lampwick      | `sheet:bandit-maddoc`                                                                                                                                                                                                                                                                                         |                                                                           |
| the Seam Guardian        | `sheet:golem-seam`                                                                                                                                                                                                                                                                                            |                                                                           |
| Quartermaster Hesk       | paper doll: `body=lpc.male.body@body.olive head=lpc.male.heads_human_male@body.olive torso=lpc.male.torso_clothes_longsleeve@cloth.maroon legs=lpc.male.legs_pants@cloth.charcoal feet=lpc.male.feet_boots_basic hat=lpc.male.hat_hood_cloth@cloth.red weapon_main=lpc.male.weapon_sword_longsword.longsword` | the smuggler look; the paper doll has no size, so he is not drawn bigger  |
| Pearlmaw                 | `sheet:mimic-pearlmaw`                                                                                                                                                                                                                                                                                        |                                                                           |
| Old Whitecoat            | `sheet:bear-polar-whitecoat`                                                                                                                                                                                                                                                                                  |                                                                           |
| the Shard Warden         | `sheet:ice-elemental-warden`                                                                                                                                                                                                                                                                                  |                                                                           |
| the Sunstone Guardian    | `sheet:statue-sunstone`                                                                                                                                                                                                                                                                                       |                                                                           |
| the Veiled Queen         | `sheet:mummy-queen-veiled`                                                                                                                                                                                                                                                                                    |                                                                           |
| the Grey Herald          | `sheet:death-knight-herald`                                                                                                                                                                                                                                                                                   |                                                                           |
| Old Grin                 | `sheet:grue-old-grin`                                                                                                                                                                                                                                                                                         | the sheet swaps to grue-grin when it attacks and to grue-bloody below 30% |
| The Webmother            | `sheet:spider-webmother`                                                                                                                                                                                                                                                                                      |                                                                           |
| Spiderling               | `sheet:spiderling`                                                                                                                                                                                                                                                                                            |                                                                           |
| King Brackwater          | `sheet:frogman-king`                                                                                                                                                                                                                                                                                          |                                                                           |
| The Rime Colossus        | `sheet:golem-colossus`                                                                                                                                                                                                                                                                                        |                                                                           |
| The Rime Colossus (half) | `sheet:golem-colossus-half`                                                                                                                                                                                                                                                                                   |                                                                           |
| The Sand Djinn           | `sheet:djinn-sand`                                                                                                                                                                                                                                                                                            |                                                                           |
| The Ash-Crowned King     | paper doll: `body=lpc.male.body_skeleton head=lpc.male.heads_skeleton cape_back=lpc.male.cape_solid@cloth.maroon torso=lpc.male.torso_armour_plate hat=lpc.male.hat_helmet_nasal@metal.gold weapon_main=lpc.male.weapon_sword_longsword.longsword`                                                            | question 5: the paper-doll skeleton king, about 1.6x                      |

## G5: the island story

Code in `src/story/` (ids, quests, events, strings, the people who give quests), part
`island-story` (plus the quest roles, the teachers' tips and Gus in `tidewick/people.ts`, and
Kichi's K6 condition in `parts/tidewick.ts`). Requires nothing new at run time; the seed writes
through quests, events and mail when they are on (Review D53).

- **Quests** (`quests.quest`, ids 101 to 114, `MS(n)` in `story/ids.ts`): MS-01 to MS-14 with
  the design's givers, turn-ins, prerequisites (MS-14 needs level 10 and a base job), steps and
  rewards. EXP is the design's share of the quest level's EXP (`EXP_TABLE`). A kill or collect
  objective without an NPC gets a `point`: the middle of its hunting spot (`huntPoint`), so the
  arrow aims at the next target. Quest givers get the `quests` role (`story/npcs.ts`).
- **E1** (map event 7001, Tidewick's spawn): once, when MS-01 has not started, it narrates,
  sets `kichi_step` to 1 and starts MS-01. The waking happens at the Tidewick spawn, not on the
  beach: new characters start there (G1), and Nell's beach gate is the gate of the walk.
- **Kichi's walk**: placements K1 (`kichi_step` 0), K2 (1), K3 (2), K4 (3) and K5 (4, until MS-01
  is done) on the path to the gate; three touch events (7002 to 7004) move her on one step each.
  K6 (the harbour crates, `tidewick.ts`) shows once MS-01 is done. K7 is at the cave's glowpool
  while MS-11 is going or done. K9 is at the well, shown for a base job while `kichi_spoke` is
  off, and runs E5.
- **E2** (common events 7101 to 7105): each teacher gives a tip and a two-choice question
  (`events.choices`, the branches closed by `events.end`). A teacher's talk runs the event in
  place of its greeting, so the teachers have no quest role; MS-06 counts the five talks.
- **E5** (common event 7106, run by K9): Kichi speaks (`events.wait` 1 s), sets `kichi_spoke`,
  starts MS-14 and completes its event step, which gives Kichi's Bell.
- **Postcard**: MS-08 done, then a visit to the post office (map event 7005) mails the
  "Paw Print Postcard" (item 3018, template `opening.postcard`) once (self switch A). MS-09 is
  a `collect` of it and a hand-in to Hobb, and the postcard is taken away when the quest ends.
- **Switches and variables**: `kichi_spoke` (switch 1) and `kichi_step` (variable 1), player scope.

Stand-ins (the features they need are not built; each is one line in the quest's row):

- MS-08 says hello to Saro by a talk (no chat objective yet).
- MS-10 collects 6 Honeycomb from the meadow bees for the Sunpetal, and talks to Wenna for the
  craft (no gathering or crafting yet). Its reward is gold and EXP only.
- MS-13 kills 14 Ashcap Walkers in the Hollow for Hollowbough and the Orchard Heart instance
  (boss block). Its reward is gold and EXP only.
- MS-07's "drink a potion" is a `use` of a Petal Tonic, and MS-05 buys a Fish Skewer (no sell step).
- Not in the rewards: the Shell Earring (MS-02) and the Heartwood Ring (MS-13), which are not
  items yet. MS-12's "deliver the ash" is a talk to Aldo, and MS-12 ends by itself.
- K8 (the Orchard Heart), E3, E4, E6 to E11 belong to later blocks (the envoys, the instances,
  the ferry and chapter two).

Engine change (G5): events registers its interpreter commands (`events.wait`, the messages, the
flow, `events.script`) in its `register` hook, not its `start`, so the seed's publish check (which
runs before the modules start) knows them. The scripts also need quests and mail on, so the seed
writes a script only when the modules it names are loaded (`story/events.ts` takes `has`).

Tests: `test/story.test.ts` (the quests' chain and names, every text key, the scripts' branches,
the touch steps, the postcard and Kichi's and the touch events' walkable reach from the spawn),
`test/story-play.test.ts` (a bot on a real server: a quest out of order and MS-14 before level 10
are refused; MS-01 to MS-03 by talks and six kills, with the state, the markers over the NPCs
and the pointer checked at each step). Run it with a test database of its own when another
checkout uses the one in `.test-database-url`: two runs on one database reset each other.

## G4: the island fields

Maps 20 to 24 (opening.md A4), built in `src/fields/maps.ts` from the LPC tiles and objects:
Driftwood Beach (80 x 56), Petal Meadow (96 x 72, the cave mouth in its north cliff), Saltreed
Marsh (96 x 72, boardwalks and pools), Mossy Cave (72 x 64, dark with light shafts) and Old
Orchard (104 x 80, fruit trees that turn bare and grey). A map is a layout: a ground, lanes
(paths from each portal to each hunting spot, kept clear), solid pools and walls, and
trees, rocks and bushes scattered with a fixed seed so they stay off the lanes. Layout is data;
no art is drawn. Tests walk each map (a flood fill over the collision cells) from the arrival to
every portal and every hunting spot.

- **Portals** (ids 2000 on, both ways): Tidewick's south gate to the beach, its north gate to
  the meadow, its east road to the orchard's south-west corner; the meadow's east edge to the
  marsh, its cave mouth to the cave; the marsh's east edge to the orchard. You arrive three
  tiles inside the edge. Tidewick's gates are in `src/tidewick/gates.ts`. Every field's return
  map is Tidewick, so a death or a Lamplight Scroll wakes you there.
- **Monsters** (`src/fields/monsters.ts`, ids 101 to 116): the 13 kinds and 3 mini-bosses of A4,
  all passive (the maps' rule keeps each monster's own aggression; the sides exist now (B8.1)
  but PvP waits for B8.2). HP, EXP, gold, attack, defence, accuracy and avoid come from the A2
  formulas and multipliers (sturdy, swarm, field and party mini-boss). The art is the LPC
  monster sheets the client already draws. Spots have a spawner each (id = monster id + 100),
  respawn 8 s; mini-bosses 20 minutes (Old Gnawtooth 15) plus a window of 5 minutes, with a
  map marker. Pool skills come from the G1 kit: Big Bun slams, Old Capling puts you to sleep, Old
  Gnawtooth lunges, charges and, under half HP, calls (the add effect comes with the boss block).
- **Parts and drops** (C9): 17 items from id 3001 (parts, the two quest items Shiny Pebble and
  Grey Ash, Tide Copper). Each monster's table drops gold 70 percent of the time (80 to 120
  percent of the pile) and its part 50 percent; a mini-boss always drops 3 to 5 parts, and
  Gnawtooth three Tide Copper. Two shared tables for levels 1 to 9: the island's (the five
  tonics 0.6 percent each, each island gear row 0.5, Tide Copper 1) and the potions (Petal and
  Dewdrop Tonics, 3 each). The rest of the shared tables come with the bands that need them.
- **Left for later blocks:** gathering spots (C7), the Orchard Heart door in the Hollow, the
  login view of the beach at dawn, and the quests that use the parts.
- **EXP:** the EXP rate is the owner's setting (`expRate`); the tests raise it so a bot can go
  from level 1 to 10 in a few dozen kills.

Tests: `test/fields.test.ts` (maps, portals, numbers, tables, strings, no server),
`test/fields-play.test.ts` (a bot on a real server: each field, a kill, a drop, gold, refusals,
level 1 to 10) and `tests/e2e/opening-fields.test.ts` (a browser bot on foot).

## The two sides (B8.1)

`src/parts/factions.ts` writes the two `factions.faction` rows: Aurenhold (id 1, teal, the
Lantern) and Solmara (id 2, gold, the Sun-lamp), named by `opening.faction.*` strings. Their
capitals and the marks on the kingdoms' maps are set by the parts of G7 (below). The choice is the `faction.choose` event
command in FQ-06 (its confirm screen is event dialogue). Written only when `factions` is loaded
(Review D57).

## G6: the Orchard Heart and the level-10 trials (O11, O13)

Code in `src/trials/` and `src/parts/orchard-heart.ts`, `src/parts/trials.ts`; ids in
`src/ids.ts` (maps 30 to 35, dungeons 1 and 11 to 15, quests CL 201 to 205, trial skills 8001
on, Hollowbough's skills 8201 on, events 7201 to 7353, portals 2100 on, region ids are
`map * 100 + n`). Both parts need `dungeons` (Review D58) and write nothing without it.

**The Orchard Heart** (`dgn.orchardheart`, dungeon 1). A 24 x 24 instance behind the door in
the Hollow of the Old Orchard (portal 2100). Solo or a party of up to six, 20 minutes, no
entry limit, level 9 on. Hollowbough (monster 117, level 10, 5,200 HP, passive until hit) has a
`mobs.boss` row with three phases: (1) the Branch Sweep (a 120 degree cone with a push) and the
Root Snare (a root ring); (2) at 60 percent a shout, four Ash Slimes at once and four more at
40, the Ash Cloud (three burn circles); (3) at 25 percent the `withered` status (a grey tint,
attack +30 percent) and the sweep again and again. His attacks are the monster kit's cleave,
root ring and burn ring tuned in `trials/foes.ts`. He drops the Hollow Heartwood, island gear
at 10 percent each and gold. The run is cleared when he falls (chest: 200 gold). The ending is
an event: a hidden watcher marks that he was seen and, once he is gone, sets the counter `ended`,
turns the fog green (`dungeons.set-fog`) and says that Kichi sneezes; twelve tree events show
a bare tree until `ended` and a fruit tree after, so each player gets the green-again ending in
their own copy. Once MS-13 is done a sleeping Hollowbough NPC (119) stands in the Hollow.
MS-13 now asks for his kill (it was a stand-in with Ashcap Walkers).

**The trials** (maps 31 to 35, 28 x 22, dungeons 11 to 15, max one player, entry only while
the CL quest is going). A teacher's talk at level 10 with no job runs the class pick in place
of the tip (`trials/offer.ts`, common events 7201 to 7205): the quest going gives a hint,
short stats say "come back when", otherwise the question "I'm sure." or "Not yet." and
`quests.start`. The condition `opening.job-ready` (registered by the opening) checks the
base job's stat minimums; the quest also needs level 10 and no job. A door in the teacher's
room (portals 2110 to 2114) leads into the trial; the way out is portal door + 10. A loss
(`dungeons.fail`, the clock) sends the player out and keeps the quest, so a retry is free.
A win runs `classes.set-job`, counts the quest's one step (`trial-passed`), which completes
it by itself and pays EXP 20 percent of the level, 1,000 gold (and 1,000 Wooden Arrows for the
Tracer), and clears the run. The player then has the job's skill window and its 3 points.

| Teacher | Job        | Trial map            | What happens                                                                                  |
| ------- | ---------- | -------------------- | --------------------------------------------------------------------------------------------- |
| Corwin  | Tollbearer | Pier Gate (31)       | 3 waves (6 slimes, 4 caplings, a Pier Brute and 4 slimes); foes at the gate cost its 10 marks |
| Mags    | Whetborn   | Rat Cellar (32)      | The bell is in 1 of 6 crates (random); rats in threes; the hatch needs the bell; the clock    |
| Ione    | Sparkbound | Star Lamp Loft (33)  | Bats snuff the lamps they come near; relight with the action key with no bat near; all 5 lit  |
| Rusk    | Tracer     | Fish Rack Dunes (34) | Gulls land on racks; the 3rd landing spoils one; 3 spoiled racks lose; free arrows in the kit |
| Aldo    | Longhand   | Shrine Yard (35)     | 3 waves of ash slimes; foes in the flame's ring cost its 5 marks                              |

The design's families map to the new bases by theme (the Reach base has no old family): Corwin
holds the line (Tollbearer), Mags is the dagger and quiet step (Whetborn), Aldo's shrine yard
fits the long arm (Longhand). Each trial is one hidden `parallel` event that runs for its
player about once a second: it counts foes with `dungeons.count-mobs` into instance
counters, moves the `phase` counter on, and ends in a win or a loss. A message box waits for
the player, so a script changes state first and talks after. Foes never attack objects:
gates, lamps, racks and the flame are regions the events count foes in.

**The trial kit.** Two skills for each job (`trials/kit.ts`, Beginner `book` skills nobody can
learn or buy, ids 8001 on). They are lent with `skills.lend` (see the skills README) when a
character arrives on a trial map and taken back by `skills.unlend` when it arrives on any other
(`opening` listens to `map.changed`), so a win, a loss, the clock or a dropped signal all give
the kit back. The lent skills take the first keys of the bar for their owner only.

### Stand-ins (G6)

- Acolyte Tam (the Shrine Yard) is not an NPC with HP (escorts are not built): the flame has 5
  marks instead. The lamps' and racks' "within 2:00" is the dungeon clock; a trial is won as
  soon as its last foe falls instead of at the clock.
- Foes come for the player, not for the objects (A4): marks are lost for foes standing in
  the gate's or the flame's ring each second.
- The "re-form" of the cellar's candle is the dungeon clock and dark fog; the green ending
  changes the fog and the trees, not the ground tiles.
- The step-10 family weapons (Iron Sword and the others) wait for the gear block; the
  Tracer gets the 1,000 arrows. The Heartwood Ring is left out of Hollowbough's drops.

## G7: the faction line, the ferry and Candlemere

Parts `faction-line`, `candlemere` and `saffron-landing` (after `factions`).

**The questline** (opening.md B5, owner W4). Quests FQ-01 to FQ-07 are `quests.quest` 211 to
217 (`src/line/quests.ts`): Two Sails (Saro to Teague, talk to both recruiters), Keep the Watch
(10 Cave Bats, then 30 seconds at the lighthouse lamp), A Light for Every Door (four Little
Sun-lamps to Odo, Abel, Oona and Liesl), the Knight's and the Captain's Story, Two Roads and
Across the Water. Dame Elsabet (north pier) and Captain Idris (south pier) show from FQ-01 or
from level 10. A talk with either runs a script (common events 7411 and 7412, E3 and E4 inside)
that offers, reminds, hands in and tells the story; so FQ-02 to FQ-05 are started and handed in
by the scripts, not by the quests window. **Skip (W4):** at level 10 the recruiters tell their
story at once, and the gangway needs only level 10 and a family (`classes.job` of a base, with
descendants).

**The choice (E6).** A map event, the gangway at the end of the ferry pier (7401), runs common
event 7413. It turns away a player under level 10 or with no family, shows the island-work
warning, answers "tell me about them again", shows the confirm screen (home, enemy, colour and
emblem, what stays within a side, no return, the cost of switching) and then runs
`faction.choose`, advances FQ-06 and transfers to the ferry. A player who chose and was cut off
goes straight to their ferry. Teague offers FQ-06 by his quests role.

**The ferry (E7).** One map for each side (38 Lake Ferry, 39 Saffron Ferry), marked as that side's
land. An autorun event on it (7403, 7404) runs the crossing (skippable after the first line),
starts and completes FQ-07, mails the patron's welcome letter, turns on `left_island` and
transfers to the capital's docks. The switch goes on last, so a ride that was cut off starts
again. Nothing leads back: the sides' maps refuse the other side, and no portal leaves the
capitals for the island.

**Candlemere** (map 40, 64 x 56) and its ten rooms (41 to 50): the Shard Cathedral (40 x 48, the
showcase: pews, pillars, lamps, light shafts), the Lantern Order Keep, the five family halls, the
Great Forge, the Inn and the Auction and Guild Hall; 24 people (storage, mail and the rest from
B2) and eight Lantern Guards on posts. Built by `src/capitals/` from one layout and a `Kingdom`
record (`kingdom.ts`): Port Saffron (map 60) is the same layout in Solmara's style. The capital's
map spawn is the cathedral steps (respawn); `setCapital` names it as the side's capital in the
factions rows (a side that has one is left alone).

**Stand-ins and gaps.** Port Saffron has only its outside (G8 adds its rooms, doors, people and
guards on top of the rows of `saffron-landing`); Candlemere's East Gate and the taxi lead
nowhere yet (Shorelight is G9); the guards stand and talk, since a fighting guard needs an
engine feature; shops and the family halls' mentors come with G9 and G15. The smaller side's
satchel is not sent: factions gives its 2,000 gold at the choice, but cannot tell an event whether
it did, so the coupon, the draughts and the cape wait for that hook. The island's mist on the
world map waits for B8.8, and E7's mist is the ferry map's own fog (no atmosphere change by event).

## G20: the pace and the test characters

**The bot run** (`tests/e2e/opening-run.test.ts`) plays a new character from level 1 to 10 at
the default EXP rate of 1 through the server's own calls: the waking scene, MS-01 to MS-13 (talks,
kills, drops, a purchase at the store, a tonic, the postcard mail, the Orchard Heart with
Hollowbough), the grind for levels, the Tollbearer trial and MS-14 with Kichi. It found no
stuck step. It reads where it stood if it ever gets stuck (the portal, the talk or the quest).
It asserts about 100 to 260 kills for the band and some gold from drops. At the end it uses the
gangway, picks Aurenhold, rides the ferry and lands at Candlemere (G7).

**Pace** (opening.md C11, C8). With the design's quest numbers, quests paid 72 percent of the
EXP of levels 1 to 10 (C11 says about half) and Hollowbough paid 3,090 EXP, so a player needed
only about 100 kills. Changes: MS-13 pays 30 percent of a level in EXP (the design said 100),
Hollowbough pays 1,030 EXP (not three times that), and MS-13 pays 500 gold (the design said
1,000). A run now takes about 140 kills, the quests and the Heart about 55 percent of the
EXP, and about 4,200 gold in all before selling parts (C8: 3,200 an hour for 1.3 hours). HP and
the monster EXP and gold follow the design's formulas and were left as they are. Existing
worlds keep the old numbers (rows already in the database are never overwritten); the
editor's Content tab, Quests, changes MS-13 by hand.

**Test characters.** The console command `opening.test-character` takes a new character
(level 1, no job) by name or id and makes it level 10, 20 or 30 in a base job
(`whetborn`, `tollbearer`, `longhand`, `tracer`, `sparkbound`) or, with job `none`, a level-10
Beginner with its AP free for a trial. The levels come from real EXP (so AP and skill points
are real), the stats go to the job's two stats three to one, the skills are learned one level
at a time round and round until the points are gone, and the island gear is worn: the job's
weapon (the Tollbearer's Orchard Cudgel, the practice weapon of the other four), the cap,
gloves, vest, trousers, and the Tollbearer's buckler; a Tracer also gets 1,000 arrows. The
game has no gear above level 10 yet, so levels 20 and 30 wear the same. A played character is
refused. The same call is `OpeningApi.testCharacter(characterId, job, level)`; permission
`gm.opening`. Tested for all five bases at 10, 20 and 30 in `test/test-characters.test.ts`.

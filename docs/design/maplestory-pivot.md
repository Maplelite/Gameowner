# The MapleStory pivot: what changes, in what order

Owner's decision (24 November, notes and v83 reference): the game becomes a side-scroller with
gravity and weight, an offset camera much lower than today, a walkable lane about 2 x 32 px, and
MapleStory's rules underneath: four stats, its damage formulas, its mob stats and skills, the
same class branches, plus our races and PvP. PvP is a per-map flag (owner, 24 November): a map is a
PvP map or it is not, so a dedicated PvP map is one marked for it, and red names keep their name
effects while village guards hunt them. Factions are dropped (owner, 24 November: "we dont need
factions"); the module stays in the tree but no game content or map plan uses it. The editor stops
publishing straight to live: a creator submits, an admin sees the diff and applies or denies it. The Android app must be
a real app, not a shell. Art comes from the owner's packs (Hippo games, Hero Pixel editor
megapack).

This is the list of systems to change and the order to do them in. It is a plan, not a promise of
dates; sizes are rough and marked S/M/L. Numbers marked "from the v83 reference" are the only ones
sourced so far; everything else needs the owner's v62/v83 server data.

## 1. What MapleStory v83 does (what we copy)

From the attached v83 reference (classes, rules, EXP tabs):

| Rule                           | v83 value                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stats                          | STR, DEX, INT, LUK                                                                                                                                                                                                                                                                                                                                                                    |
| AP per level                   | 5                                                                                                                                                                                                                                                                                                                                                                                     |
| SP per level after the 1st job | 3                                                                                                                                                                                                                                                                                                                                                                                     |
| Beginner SP                    | 1 per level, levels 2 to 7                                                                                                                                                                                                                                                                                                                                                            |
| SP on job advancement          | 1 (one source says 5 for the 1st job)                                                                                                                                                                                                                                                                                                                                                 |
| Unspent SP                     | must be spent before the next advancement                                                                                                                                                                                                                                                                                                                                             |
| Max level                      | 200                                                                                                                                                                                                                                                                                                                                                                                   |
| Job levels                     | 1st at 10 (Magician 8 in one private-server source), 2nd at 30, 3rd at 70, 4th at 120                                                                                                                                                                                                                                                                                                 |
| Job requirements               | Warrior 35 STR; Bowman 25 DEX; Thief 25 DEX; Pirate 20 DEX; Magician 20 INT                                                                                                                                                                                                                                                                                                           |
| Branches                       | Warrior (Fighter/Crusader/Hero, Page/White Knight/Paladin, Spearman/Dragon Knight/Dark Knight); Bowman (Hunter/Ranger/Bowmaster, Crossbowman/Sniper/Marksman); Thief (Assassin/Hermit/Night Lord, Bandit/Chief Bandit/Shadower); Pirate (Brawler/Marauder/Buccaneer, Gunslinger/Outlaw/Corsair); Magician (Cleric/Priest/Bishop, Fire/Poison and Ice/Lightning names not sourced yet) |
| Max damage                     | `(primary x weapon multiplier + secondary) x weapon attack / 100`                                                                                                                                                                                                                                                                                                                     |
| Min damage                     | `(primary x 0.9 x mastery x weapon multiplier + secondary) x weapon attack / 100`                                                                                                                                                                                                                                                                                                     |
| Weapon multipliers (sourced)   | 1H sword STR x 4.0; 1H axe STR x 4.4; spear stab STR x 5.0; spear swing STR x 3.0; secondary DEX                                                                                                                                                                                                                                                                                      |
| EXP                            | v83 table, levels 1 to 200 (the source repeats levels 163 and 164; needs checking against the server)                                                                                                                                                                                                                                                                                 |

Still missing and needed from the server files: every other weapon multiplier, magic damage,
accuracy, avoidability, defense, HP/MP growth per job and level, starting stats, crit, mob stats
(HP, MP, EXP, attack, defense, accuracy, avoidability, element, boss), skill data (MP cost, damage,
range, mob count, duration), item stats and prices, drop tables and quest data.

**Decision to lock:** which version is the target. The reference is v83; the notes say v62/v83.
One version, written down, or numbers will drift between systems.

## 2. Where the code already stands

The pivot is not from zero. Already in the tree, from the last weeks of work:

- **Side view and gravity:** `modules/movement` defaults to `mode: 'platformer'`; the lane is
  `LANE_DEPTH = 64` (2 x 32 px); footholds, one-way plates, walls, ropes and ladders are in
  `packages/shared/src/map/foothold.ts`; the starter map is a real painted lane
  (`packages/shared/src/map/starter-level.ts`); the HUD has a jump button.
- **Camera:** `packages/render-core/src/platformer-camera.ts` and `side-map-view.ts`; the hero rig
  is drawn at tile size with a zoomed view.
- **Map editor lane:** `packages/editor/src/map/LaneEditor.tsx` paints floor/plate/wall/rope/ladder
  with half-tile snapping; `packages/render-core/src/tileset.ts` already carries autotile rules.
- **Skills engine:** full cast pipeline, kinds, class kits, healer kit, master levels, books, SP
  reset, hotbar/touch bar; 143 tests, all green.
- **Storage and bank:** built in `modules/inventory` (owner, 18 November): a character's storage and
  the account's shared bank. A game uses it by making an NPC with the `storage` role and placing it
  in the editor; the role button opens both boxes. No code work.
- **NPC shops:** `modules/shops` is built and the editor has the shop screen, so a game sets a
  shop's stock and prices as content (the starter trader uses it).
- **Auction house:** `modules/auction` is built (owner, 18 November) and enabled: an NPC with the
  `auction` role, buyout-only listings, escrow, fees, 10 slots, delivery and payout by mail, and
  price history (last, lowest, average of the last 50). One market for everyone.
- **Trade:** `modules/trade` (the player-to-player window) exists. The Free Market is content: five
  rooms where players meet and trade, with no player shops (owner, 24 November).
- **PvP:** `modules/pvp` exists and is enabled: a per-map zone row (`safe`, `home`, `normal`,
  `contested`, `lawless`), pink and red name colours (`src/colours.ts`), honour. The NPC module
  already lets a guard attack outlaws (`fighting.outlaws`); what is missing is the player-killing
  side registering a red name, and the zone rules still speak in factions.
- **Guards:** NPCs can be combatants and attack outlaws on sight (`modules/npcs` `Fights` section).
  Villages keep their guards; that is content, not code.
- **Factions:** `modules/factions` is dropped from the design (24 November) but still enabled. It is
  woven into about ten modules, so it is left dormant rather than cut out in this pass.
- **Android:** a real APK with the client's files inside it and the server for sign-in/API/ws
  (`android/game`, `android/editor`), not a URL-only shell, but still a WebView.

What is still top-down or old: stats and damage, job data (none seeded), EXP curve, item/mob data,
the editor's publish flow, menu/UI authoring, and the camera/lane feel.

## 3. Systems to change, in order

Each phase ends with tests that would fail today; nothing moves on until the phase's play-through
works with keyboard, touch and the Android build.

### Phase 0 — Data bible and decisions (S, blocks everything)

Collect the v62/v83 server data (WZ or database extracts) and turn every number in section 1 into
one checked table: stats, formulas, weapon multipliers, mobs, skills, items, drops, quests, maps,
quests. Pick the target version. Record the race list and their stat deltas, and what PvP allows.
Nothing else starts until this exists, because every later phase reads it.

### Phase 1 — Side-scroller foundation (M, mostly exists)

Finish and prove the movement: lane 64 px, gravity, weight (fall speed, knockback), jump, drop
through one-way plates, ropes/ladders, walls and slopes; camera offset low with the lane in view;
monsters and NPCs stand on the lane; portals and spawns carry a z; map edges and cliffs stop
bodies. Port the movement, skills and combat tests to the lane where they still assume the 2D grid
(the skills cliff test was the first). Done when a character walks, jumps, climbs and fights across
the starter map on PC and touch, and the server and client agree to the pixel.

### Phase 2 — Map format and map editor (M)

The lane is the map now: floors, walls, ropes, portals and spawn points painted in the side view;
auto-tiling for ground and walls (rules exist in `tileset.ts`) with a brush that just works;
parallax background layers for depth; map tree (village → field → dungeon); large maps without
frame drops. Migrate the old top-down maps or retire them. Done when a four-village world can be
laid out in the editor by a person who has not read the code, and it plays.

### Phase 3 — Stats, AP and races (M)

Four stats: STR, DEX, INT, LUK as content rows (the stat system is already content-driven), 5 AP
per level and an AP allocation window, classic 4-to-13 rolls at creation summing to 25, job
requirements checked against stats. HP/MP growth per job and level from the data bible. Races as a
new content type: base stat deltas (orc +2 STR −2 INT, elf +2 DEX −2 STR, and the rest), sprite
set, maybe start map; chosen at creation. Done when a new character picks a race, rolls stats,
spends AP, meets a Warrior's 35 STR and the numbers match the table.

### Phase 4 — Combat, damage and monsters (L)

Replace the current damage with v83's min/max formulas per weapon type (content rows for weapon
attack and multiplier), mastery, accuracy/avoidability, defense, crit, damage ranges shown on the
HUD, knockback and hit stun. Import mob stats and spawns; monsters patrol, jump platforms, chase,
attack with touch damage and skills; bosses. Death, respawn and EXP loss. Done when a level-1
Beginner and a level-10 Warrior hit the same mob for the ranges the formulas predict, on PC and
touch.

### Phase 5 — Classes and skills (L)

Five branches with advancements at 10/30/70/120, job requirements, SP per level and advancement,
skill trees and prerequisites, skill books and master levels (already built). Import v83 skill
data and retune the existing kinds (MP costs, ranges, mob counts, durations) to it. Begin with
Beginner + Warrior so the loop is playable, then the other four branches. Done when one branch per
job is playable from level 1 to 30 with its skills learned and cast.

### Phase 6 — EXP and progression (S/M)

The v83 EXP table to 200 as content, level-up rewards, unspent SP blocking advancement, party EXP
split, death penalty. Done when 1 to 30 takes the expected number of mobs and the table is checked
against the server.

### Phase 7 — Items, economy and drops (L)

Equipment slots, weapon attack/defense, scrolls, potions, mesos, inventory tabs, drop tables and
upgrade chances, plus the post-v83 gear kept by the owner (bonus stat lines, equipment sets and
elemental gear). NPC shops, storage, the account bank, player-to-player trade and the auction
house are built; import item data and prices, and place the keepers (an NPC with the `storage`
role), the shops and the auction NPC with the editor. The Free Market itself is Phase 8's map. Done when a character buys, equips,
scrolls, drops and trades gear, stores and withdraws it, and sells and buys through the auction
house, and the numbers match the table.

### Phase 8 — World, NPCs and quests (L)

The four villages (Henesys, Ellinia, Kerning, Perion) connected to a central dungeon, with the
small maps between them; NPCs, shops, quests and rewards in MapleStory's shape. The **Free Market**
is a meeting map of five rooms where players trade with each other, with no player-run shops; the
aution house is an NPC service (Phase 7), not a Free Market stall. No faction variants: one world
for everyone. Done when a new character walks village to dungeon, trades in the Free Market, takes
and finishes the first quests.

### Phase 9 — PvP: maps marked for it, names, guards (M)

The rule is a map flag (owner, 24 November): **a map is a PvP map or it is not.** A PvP map is the
open world's fight; a dedicated PvP map is simply one marked for it (arenas can be marked too). No
factions and no contested zones. Keep the name effects: attacking turns a name pink, killing a
player who was not fighting turns it red, and the colour wears off over time. Keep guards in the
villages: villages are not PvP maps, and a guard attacks a red name on sight. Simplify
`modules/pvp`'s five zone rules to two (safe and PvP), drop the faction side, wire the red name into
`fighting.outlaws`, and apply the four-stat and v83 formulas so fights are not one-shot. Done when a
player can be attacked on a marked map and not in a village, a killer turns red, a village guard
attacks the red name, and no UI asks for a faction or a contested zone.

### Phase 10 — Editor simplification and the review gate (M)

The editor stops publishing live. **Submit for review** creates a proposed patch of row changes;
the admin panel shows what changed (row by row, with validation results) and applies the patch or
denies it with a reason. Remove options we do not use, keep the modular content browser. Menu
editor for the title/menu screen. Done when a creator submits a change, the admin applies it, and
the game shows it without the creator ever touching live content; a denied patch changes nothing.

### Phase 11 — Android, assets and nostalgia pass (L)

Decide native rendering versus a hardened WebView; the current APK already ships the client inside
itself, so the gap is feel (input latency, safe areas, performance, offline start), not packaging.
Import the Hippo games and Hero Pixel megapack assets into the tileset/object/sprite libraries with
credits; build the MapleStory-feeling HUD, fonts and sounds from them. Done when the game installs
from the store build, plays on a phone without a browser, and a newcomer recognises the look.

## 4. What matters most, in order

The phases above are the build order; this is the ladder that proves the game works. Each step is
one vertical slice through server, client and editor, playable before the next starts.

| Step | What it proves        | Done when                                                                                        |
| ---- | --------------------- | ------------------------------------------------------------------------------------------------ |
| P0   | The numbers exist     | Data bible from the server files; version, races and PvP rules written down                      |
| P1   | A body on a lane      | Walk, jump, climb, fall, collide on a painted map; camera feels right on PC and phone            |
| P2   | A fight with v83 math | One mob on one field: damage ranges, hits, death, EXP, level up, four stats and AP               |
| P3   | A character builds    | Race chosen, Warrior to level 10, skills learned and cast, weapon and potion bought and equipped |
| P4   | A world               | One village, three fields, a dungeon and the five-room Free Market, NPCs, the first quests       |
| P5   | A class works         | All five 1st jobs playable to 30 with their skills, from imported data                           |
| P6   | Players fight players | A map flagged PvP, pink/red names, a village guard attacking a red name                          |
| P7   | The pipeline is safe  | Submit-for-review editor, Android build, the owner's art in the game                             |
| P8   | Breadth               | 2nd, 3rd and 4th jobs, all towns, mobs, items and quests from the data bible                     |

Anything that does not move one of these steps is not next, whatever the old plan says.

## 5. Proposed cuts

Grouped by what happens to them. Rows are the old plan's ids so they can be ticked off in
`docs/PLAN.md` if you approve. Cutting a row does not delete code that already works: a cut module
stays dormant, like factions, until the pivot branch decides otherwise.

### Cut now (not MapleStory v83 and not in your notes)

| Rows                                    | What                                                                     | Why                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| B8.1, B8.2c, B8.3, B8.3b                | Factions, wanted board, sieges, faction battlefields                     | No factions; PvP is a map flag. Red names and their name effects stay (B8.2b) |
| B7.8, B7.8b                             | Guild halls, guild alliances and wars                                    | v83 has guilds, not halls or wars                                             |
| B7.14, B7.15                            | Housing, marriage                                                        | Not in v62/v83                                                                |
| B7.13                                   | Achievements, titles, rankings                                           | Later MapleStory; not a launch system                                         |
| B6.10d, B6.10e                          | Resources from maps, profession skill trees                              | Professions are not v83; the crafting module stays dormant                    |
| B8.4b                                   | Dungeon tiers and raids                                                  | v83 has party quests, not raids                                               |
| B8.6, B8.7, B8.20, B8.20b, B8.21        | Calendar and weather, live events, Discord/site, push notifications      | Not the game; the community can come later                                    |
| B10.1, H3, B9.3, B9.3b                  | PC build (Tauri), editor desktop app, PWA install/switching              | Android is the app; the web client stays for PC play                          |
| B4.11, B4.11b, B4.12, B8.5, B5.9f       | Layout editor, custom windows, particle editor, FX module, blood         | Fixed MapleStory-style UI; effects come from the art packs                    |
| B2.9, B2.18, B2.17, B2.16b, B2.10-B2.16 | Tilt-shift, sloped-roof buildings, atmosphere, LPC generator and imports | Replaced by the side view and the Hippo/Hero Pixel art pipeline               |
| All H rows, all W rows                  | Creator hub, hosting, website                                            | One game run by the owner; keep only the account pages the game itself uses   |
| B9.1, B9.1b-g, O, K, G, J rows          | Sample game plan and content                                             | Already excluded from the engine count; the real game replaces it             |

### Defer (keeps the plan, after the clone works)

| Rows                            | What                                                                                 | Why later                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| B7.9, B7.9b                     | Pets                                                                                 | v83 has them; not needed for the loop                            |
| B7.11                           | Cash shop                                                                            | v83 has it; no payments needed at first                          |
| B6.13                           | Costumes                                                                             | Cosmetic only                                                    |
| B8.15                           | Channels                                                                             | One world is enough until players arrive                         |
| B7.4b                           | Report and block                                                                     | Needed with a public server, not before                          |
| B8.11, B8.12, H2, H2b, H4c, H4d | Backups, monitoring, maintenance, scheduler                                          | The server app's basics are done; this is live-operations polish |
| A1                              | The hard look                                                                        | Refocus it on the pivot's systems, not the old top-down UI       |
| E1, E5-E10, E20, P4, P6         | Undo, where-used, test button, bulk edit, search, fonts, event mode, first-time help | Editor comfort, not content the clone needs                      |

### Rework (already built, wrong shape)

| Rows                                        | What changes                                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| B3.6, B3.8, B2.2, B2.3, B2.4                | Height/cliff projection, movement, map format, camera, chunk meshes: rebuilt around the 64 px lane and side view                        |
| B4.4, B4.1, E12                             | Map editor paints lanes and autotiles; publish becomes submit-for-review                                                                |
| B3.3, B3.4, B3.5, B5.1, B5.1b, B5.1e        | Stats to STR/DEX/INT/LUK with AP; v83 EXP table; class and job data; v83 damage formulas                                                |
| B5.4, B5.4b-d, B5.11-B5.13, B5.12           | Skill engine kept; numbers and data imported, kinds retuned                                                                             |
| B5.9, B5.9b-d, B5.9g-l, B6.12, B7.6b, B7.12 | HUD, touch bar, windows, player menu: MapleStory-shaped, four stats visible                                                             |
| B8.2, B8.2b                                 | PvP: two zone rules (safe and PvP), no faction side; red names with the pink/red name effects, registered so village guards attack them |
| B11.1                                       | Android: from extra to core; hardened WebView or native renderer                                                                        |
| B2.16c                                      | Art import pipeline becomes the Hippo/Hero Pixel pack pipeline                                                                          |

## 6. What stays

Accounts, the module/content system, the content editor's forms and validation, skills' cast
pipeline, quests, NPC shops, storage and bank, mail, trade (including the Free Market), the auction
house, bonus stat lines, equipment sets and elemental gear, party, guilds, PvP (map flag,
pink/red name effects, honour), village guards, the server app and the hub rules. The
pivot changes the game's shape, not the engine's structure. Factions are the one thing dropped
from the design (24 November).

## 7. Decisions the owner must make

1. Target version: v62 or v83 (one), and the server files for the numbers.
2. Race list and their stat deltas, and whether races change classes or only starting stats.
3. PvP rules: what turns a name pink or red, how long it lasts, and whether PvP maps need level bands.
4. Android: hardened WebView first, or a native renderer now.
5. Editor review: who approves (owner only, or admins), and whether a patch can be partial.
6. Which existing top-down content is migrated and which is retired.
7. Factions code: leave the module dormant (recommended, one line in `modules.json`), or remove it
   from the ten modules that reference it when the pivot branch is cut.
8. The cuts in section 5: approve them, or name the ones to keep.

## 8. Next action

Phase 0: the data bible. Until the server files are in hand, Phase 1's remaining work (porting the
tests and tuning the camera/lane feel) can proceed, because it needs no MapleStory numbers.

## 9. What this does to the number

82.9% counts rows this plan now cuts (hub, website, factions, sieges, housing, LPC art) and rows
that must be redone for the side view. It is no longer a useful headline. After the cuts are
approved, re-run `tools/progress/report.py` over the kept rows only and track the pivot ladder
(P0-P8) beside it.

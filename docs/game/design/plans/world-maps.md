# The World of KichiTale — map lists by region (40–100)

_Design only. Planner's draft, Nov 18, 2026. Companion to plans/world-atlas.md (the places and peoples) and plans/world-40-100.md (bands and pace)._

## Sizes

KichiTale tiles are 32 px. Firstlight Isle's fields are mostly **96 × 72 tiles**, so that's "M".

| Size   | Tiles     | Feel                                          |
| ------ | --------- | --------------------------------------------- |
| **S**  | 64 × 48   | a pocket: a cave room, a camp, a shrine       |
| **M**  | 96 × 72   | a normal field (island size)                  |
| **L**  | 128 × 96  | a big field, many paths                       |
| **XL** | 160 × 120 | a showpiece: open plains, dune seas, citadels |

- Settlements list their outdoor map; interiors (shops, halls) are extra small maps.
- "Exits" = which maps it joins; every hunting map has 2–4, so each region is a web.
- Monster levels are approximate; each map has 2–4 kinds plus a rare one.
- Kinds: **F** faction city/village/camp (Aurenhold = A, Solmara = S), **N** neutral, **H** hunting, **D** dungeon, **R** raid, **B** boss arena.

---

## 1. Frostreach — the White North

| #   | Map                          | Kind        | Size  | Exits                          | Monsters (lvl) — sheets                                                                                          |
| --- | ---------------------------- | ----------- | ----- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 1   | Frostgate                    | F-A city    | L     | 2, 3, airship                  | —                                                                                                                |
| 2   | Rimewood Edge                | H           | M     | 1, 4, 5                        | grey wolves (40), snow slimes (40), snow hares* (40) — lpc-wolf-animation, slimes-stendhal, monster-pack-rabbits |
| 3   | Pinecrest                    | F-A village | S     | 1, 6                           | —                                                                                                                |
| 4   | Icewharf                     | F-S city    | L     | 5, 7, airship                  | —                                                                                                                |
| 5   | Deep Rimewood                | H           | L     | 2, 4, 6, 8                     | white wolves (42), black bears (43), wolf packs w/ howler (44) — lpc-wolf-animation, howl, bears-stendhal        |
| 6   | Frozen Falls                 | H           | M     | 3, 5, 9                        | snow slimes (42), black bears (43), _rare_ frost wolf alpha (45)                                                 |
| 7   | Kettle Ridge                 | F-S village | S     | 4, 8                           | —                                                                                                                |
| 8   | Hoarfrost Steppe             | H           | XL    | 5, 7, 9, 10                    | white wolfmen (44), polar bears (45), frost kobolds (46) — lpc-wolfman, bears-stendhal, kobolds                  |
| 9   | Coldwell                     | **N town**  | M     | 6, 8, 11, Embersands, Deepmine | — (hot spring trading post)                                                                                      |
| 10  | Howling Gap                  | H           | M     | 8, 11, 12                      | frost kobolds (46), wolfmen (47); **boss: The Pale Alpha (48)** roams here — werewolf-lpc + wolves               |
| 11  | Glacier Teeth                | H           | L     | 9, 10, 13                      | ice trolls (48), frost golems (49), pale spiders (49) — trolls, lpc-golem-but-white, lpc-spider                  |
| 12  | Ice-Lake Cavern              | H           | M     | 10, 13                         | pale spiders (49), ice slimes (48), _rare_ spider queen (51) — arachne                                           |
| 13  | Hollow Glacier (gate)        | H           | M     | 11, 12, 14, D                  | frost golems (50), ice trolls (51)                                                                               |
| 14  | Whitecrown Climb             | H           | L     | 13, 15                         | werewolves (52), ice statues (52) — werewolf-lpc, animated-statue                                                |
| 15  | Whitecrown Summit            | H           | M     | 14, camps                      | werewolves (54), frost drake (55) — stendhal-dragons                                                             |
| 16  | Summit camps (A, S)          | F camps     | S ×2  | 15                             | —                                                                                                                |
| D   | **Hollow Glacier** (dungeon) | D           | 3 × M | 13                             | ice trolls, frost golems; boss **The Rimebound Giant** (55)                                                      |

**Region total:** ~16 maps + 1 dungeon. **Monster kinds:** 12.

## 2. Embersands — the Red South

| #   | Map                        | Kind        | Size  | Exits                          | Monsters (lvl) — sheets                                                                                          |
| --- | -------------------------- | ----------- | ----- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 1   | Sandhaven                  | F-A city    | L     | 2, 3, airship                  | —                                                                                                                |
| 2   | Red Mesa                   | H           | L     | 1, 4, 5                        | jackal-wolves (45), wild boars (45), sand slimes (46) — lpc-wolf-animation (tan), lpc-wild-boar, slimes-stendhal |
| 3   | Redstone                   | F-A village | S     | 1, 6                           | —                                                                                                                |
| 4   | Duneharbor                 | F-S city    | L     | 5, 7, airship                  | —                                                                                                                |
| 5   | Canyon Maze                | H           | M     | 2, 4, 6                        | boars (46), armoured boars (47), _rare_ boar chief (49) — lpc-wild-boar Armor                                    |
| 6   | Palm Gully                 | H           | M     | 3, 5, 8                        | sand slimes (47), cobras (47) — lpc-snake, king-cobra                                                            |
| 7   | Palmcrest                  | F-S village | S     | 4, 8                           | —                                                                                                                |
| 8   | The Dune Sea               | H           | XL    | 6, 7, 9, 10                    | dog soldiers (48), king cobras (49), lizardfolk nomads (50) — kobolds, king-cobra red, lpc-drakes-and-lizardfolk |
| 9   | The Grand Bazaar           | **N town**  | L     | 8, 11, Coldwell caravan, ferry | — (tent city at the central oasis)                                                                               |
| 10  | Singing Dunes              | H           | L     | 8, 11                          | lizardfolk (51), dog soldiers (51); **boss: The Dune Serpent (54)** — king-cobra blue scaled up                  |
| 11  | Oasis Ruins                | H           | L     | 9, 10, 12                      | sand trolls (52), earth elementals (53), nagas (54) — trolls, earth-elemental-remix, nagas-bleutailfly           |
| 12  | Drowned Oasis              | H           | M     | 11, 13                         | nagas (54), _rare_ naga matriarch (56)                                                                           |
| 13  | Dynasty Gate               | H           | M     | 12, 14, camps, D               | mummified skeletons (55), djinn (56) — skeletons-rework, djinn-stendhal                                          |
| 14  | Sunken Dynasty Halls       | H           | L     | 13                             | skeletons (57), djinn (58), sand drake (59) — stendhal-dragons gold                                              |
| 15  | Dynasty camps (A, S)       | F camps     | S ×2  | 13                             | —                                                                                                                |
| D   | **Tomb of the Sand Kings** | D           | 3 × M | 13                             | skeletons, djinn; boss **The Last Sand King** (60) — undead-king                                                 |

**Region total:** ~16 maps + 1 dungeon. **Monster kinds:** 12.

## 3. The Deepmine (raid, under Coldwell)

| #   | Map                 | Kind | Size | Monsters                                                                            |
| --- | ------------------- | ---- | ---- | ----------------------------------------------------------------------------------- |
| 1   | Mine Mouth          | H    | M    | mine golems (55), fire imps (55) — lpc-golem, lpc-imp red                           |
| 2   | Collapsed Galleries | H    | L    | fire imps (57), flameskulls (58) — underworld-load flameskull                       |
| 3   | The Seal Chamber    | R    | L    | **The Molten Idol** (60): two arms, then the body — animated-statue (lava recolour) |

## 4. Wrackcoast

| #   | Map                         | Kind        | Size  | Exits         | Monsters (lvl) — sheets                                                                    |
| --- | --------------------------- | ----------- | ----- | ------------- | ------------------------------------------------------------------------------------------ |
| 1   | Stormlanding                | F-A city    | L     | 2, 3, airship | —                                                                                          |
| 2   | Gullrock                    | F-A village | S     | 1, 5          | —                                                                                          |
| 3   | Black Beach                 | H           | L     | 1, 4, 5       | sea slimes (60), frogfolk raiders (61) — craftpix slimes, stendhal-frogmen                 |
| 4   | Tidefort                    | F-S city    | L     | 3, 6, airship | —                                                                                          |
| 5   | Wreck Shallows              | H           | XL    | 2, 3, 6, 7    | frogfolk raiders (61), giant crabs* (62), sea slimes (61) — stendhal-frogmen, lpc-frogman  |
| 6   | Saltmarsh                   | F-S village | S     | 4, 5          | —                                                                                          |
| 7   | Driftport                   | **N port**  | M     | 5, 8, ferry   | — (wrecks lashed together)                                                                 |
| 8   | Saltcliff Rookery           | H           | L     | 7, 9, 10      | nagas (62), cyan snakes (62), cliff bats (63) — nagas-bleutailfly, lpc-snake-cyan, lpc-bat |
| 9   | Tide Caves                  | H           | M     | 8, 10         | bats (63), drowned ghosts (64), _rare_ naga seer (65) — stendhal-ghost                     |
| 10  | The Deep Shelf (underwater) | H           | L     | 8, 9, 11, D   | sharks (64), drowned ghosts (65) — animals-2022 shark, underwater tiles                    |
| 11  | Leviathan's Trench          | B           | M     | 10            | **The Leviathan** (66) — shark, scaled up                                                  |
| D   | **The Sunken Galleon**      | D           | 3 × M | 10            | ghost sailors, sharks; boss **Captain Brineheart** (66) — vampires-rework                  |

**Region total:** ~11 maps + 1 dungeon. **Monster kinds:** 9. _Giant crabs and snow hares are recolours or need checking in the packs._

## 5. Toyhold

| #   | Map                      | Kind           | Size  | Exits              | Monsters (lvl) — sheets                                                                                        |
| --- | ------------------------ | -------------- | ----- | ------------------ | -------------------------------------------------------------------------------------------------------------- |
| 1   | Gingerspire              | F-A city       | L     | 3, 4               | —                                                                                                              |
| 2   | Sugarport                | F-S city       | L     | 3, 5               | —                                                                                                              |
| 3   | The Clock Square         | **N town**     | M     | 1, 2, 6, Highlands | —                                                                                                              |
| 4   | Sweetfield West          | H              | L     | 1, 6               | candy bears (64), pumpkin heads (65) — lpc-candy bear, pumpkin-monster                                         |
| 5   | Sweetfield East          | H              | L     | 2, 6               | candy bears (64), gingerbread golems* (65)                                                                     |
| 6   | Clockwork Alley          | H              | L     | 3, 4, 5, 7         | cutiebots (66), mimics (67), gnome tinkers gone mad (67) — skorpios Cutiebots, mimic-stendhal, gnomes-stendhal |
| 7   | Toybox Tower base        | F camps (A, S) | S     | 6, 8               | —                                                                                                              |
| 8   | Toybox Tower, floors 1–5 | H              | 5 × S | 7, 9               | each floor a band 68–72: cutiebots, mimics, pumpkin heads; _rare_ the Jack-in-the-Box (70) on floor 3          |
| 9   | The Stopped Clock        | R (mini)       | M     | 8                  | **The Timekeeper** (72) — brain-monster with gear effects                                                      |

**Region total:** ~13 maps (5 tower floors) + mini-raid. **Monster kinds:** 7.

## 6. Old Empire Highlands

| #   | Map                             | Kind        | Size         | Exits                             | Monsters (lvl) — sheets                                                                   |
| --- | ------------------------------- | ----------- | ------------ | --------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | Silverhelm                      | F-A city    | XL           | 3, 4                              | — (3rd-job halls)                                                                         |
| 2   | Goldcolumn                      | F-S city    | XL           | 5, 6                              | — (3rd-job halls)                                                                         |
| 3   | Olivebrook                      | F-A village | S            | 1, 7                              | —                                                                                         |
| 4   | West Olive Terraces             | H           | L            | 1, 7, 8                           | sheepfolk bandits (70), centaur outriders (71) — sheepmen-stendhal, lpc-centaur           |
| 5   | Marble Hill                     | F-S village | S            | 2, 9                              | —                                                                                         |
| 6   | East Olive Terraces             | H           | L            | 2, 8, 9                           | sheepfolk bandits (70), centaur outriders (71)                                            |
| 7   | Aqueduct Road (west)            | H           | XL           | 3, 4, 8, Wrackcoast, Thornmere    | living statues (72), ratfolk (72) — animated-statue, ratfolk-stendhal                     |
| 8   | **Marblecross**                 | **N city**  | XL           | 4, 6, 7, 9, 10, Toyhold, Cogspire | — (the continent's crossroads)                                                            |
| 9   | Aqueduct Road (east)            | H           | XL           | 5, 6, 8, Cinderdeep               | living statues (73), ratfolk (73), _rare_ the Rat King (75) — ratfolk rat_king            |
| 10  | The Undercity (ratfolk tunnels) | H           | L            | 8, 7, 9 (secret)                  | ratfolk (73), giant rats*, bats (73)                                                      |
| 11  | Arena Approach                  | H           | L            | 8, 12, camps                      | orc gladiators (75), minotaurs (75) — orcs-stendhal, minotaur-stendhal                    |
| 12  | The Old Arena                   | H + B       | L            | 11, D                             | minotaurs (77), orc champions (77); **boss: The Bronze Colossus (76)** — lpc-golem bronze |
| 13  | Arena camps (A, S)              | F camps     | S ×2         | 11                                | —                                                                                         |
| 14  | 3rd-job trial maps              | trial       | S each       | job halls                         | one per split                                                                             |
| D   | **Labyrinth of Horns**          | D           | 4 × M (maze) | 12                                | minotaurs; boss **The Horned King** (78) — minotaur-with-axe lightning                    |

**Region total:** ~15 maps + trials + 1 dungeon. **Monster kinds:** 8.

## 7. Thornmere

| #   | Map                    | Kind          | Size  | Exits             | Monsters (lvl) — sheets                                                                                                          |
| --- | ---------------------- | ------------- | ----- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Lanternhook            | F-A village   | M     | 3                 | — (stilt town)                                                                                                                   |
| 2   | Mirewatch              | F-S village   | M     | 4                 | — (stilt town)                                                                                                                   |
| 3   | Gloamfen West          | H             | L     | 1, 5, Highlands   | man-eater flowers (76), giant worms (77) — demon-flower, forest-monsters worm                                                    |
| 4   | Gloamfen East          | H             | L     | 2, 5              | man-eater flowers (76), plant ents (77) — pixel-predator-plant, ents                                                             |
| 5   | The Ferryman's Rest    | **N village** | S     | 3, 4, 6           | — (island inn)                                                                                                                   |
| 6   | Witchwood              | H             | XL    | 5, 7, 8           | witch doctors (79), eyeballs (79), pumpkin heads (80) — skeletons-admurin Witch Doctor, forest-monsters eyeball, pumpkin-monster |
| 7   | The Watching Grove     | H             | M     | 6, 8              | observers (80), googons (80) — observers, googon; **night boss: The Grue (82)**                                                  |
| 8   | Drowned Graveyard      | H             | L     | 6, 7, 9, camps, D | zombies (81), skeletons (82), ghosts (82) — zombie-and-skeleton, skeletons-rework, lpc-monsters ghost                            |
| 9   | The Mourning Chapel    | H             | M     | 8                 | ghosts (83), _rare_ the dead princess (84) — dead_princess                                                                       |
| 10  | Graveyard camps (A, S) | F camps       | S ×2  | 8                 | —                                                                                                                                |
| D   | **Barrow of Whispers** | D             | 3 × M | 8                 | bats, vampires; boss **The Vampire Countess** (84) — vampire craftpix                                                            |

**Region total:** ~11 maps + 1 dungeon. **Monster kinds:** 11.

## 8. Cogspire

| #   | Map                     | Kind       | Size  | Exits                       | Monsters (lvl) — sheets                                                   |
| --- | ----------------------- | ---------- | ----- | --------------------------- | ------------------------------------------------------------------------- |
| 1   | The Brass Ward          | F-A city   | L     | 3, 4                        | —                                                                         |
| 2   | The Copper Ward         | F-S city   | L     | 3, 5                        | —                                                                         |
| 3   | The Exchange            | **N town** | M     | 1, 2, 6, Highlands, Toyhold | —                                                                         |
| 4   | Foundry Streets (west)  | H          | L     | 1, 6, 7                     | armoured troopers (82), cutiebots (83) — skorpios Armor1/2, Cutiebots     |
| 5   | Foundry Streets (east)  | H          | L     | 2, 6, 7                     | troopers (82), cutiebots (83)                                             |
| 6   | Rail Yards              | H          | L     | 3, 4, 5, 8                  | mechs (84), troopers (84) — skorpios Mechs, Tracks tiles                  |
| 7   | The Pipeworks           | H          | XL    | 4, 5, 8                     | mechs (85), brain monsters (86) — brain-monster                           |
| 8   | Foundry camps (A, S)    | F camps    | S ×2  | 6, 7                        | —                                                                         |
| 9   | Laboratory Outer Ring   | H          | L     | 7, 10                       | observers (87), brain monsters (87); **boss: The Iron Colossus (88)**     |
| 10  | The Sealed Laboratory   | H          | M     | 9, D                        | skin stealers (89), smilers (89) — lpc-the-backrooms (rare "experiments") |
| D   | **The Homunculus Vats** | D          | 3 × M | 10                          | experiments; boss **The Failed Experiment** (90)                          |

**Region total:** ~11 maps + 1 dungeon. **Monster kinds:** 7.

## 9. Cinderdeep

| #   | Map                   | Kind          | Size  | Exits           | Monsters (lvl) — sheets                                                                                                       |
| --- | --------------------- | ------------- | ----- | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | Ashpost               | F-A camp      | M     | 3               | —                                                                                                                             |
| 2   | Slagwall              | F-S camp      | M     | 4               | —                                                                                                                             |
| 3   | Slag Fields (west)    | H             | L     | 1, 5, Highlands | imps (86), boarmen (87) — lpc-imp, lpc-boarman                                                                                |
| 4   | Slag Fields (east)    | H             | L     | 2, 5            | imps (86), flameskulls (87) — lpc-imp-2, flameskull                                                                           |
| 5   | Emberhall             | **N village** | M     | 3, 4, 6         | — (forge-hold in the volcano)                                                                                                 |
| 6   | Molten Mines          | H             | XL    | 5, 7, 8         | lava elementals (88), drakes (89), cart mimics (89) — earth-elemental-remix (lava), lpc-drakes-and-lizardfolk, mimic-stendhal |
| 7   | Obsidian Ridge        | H             | L     | 6, 8            | drakes (89); **boss: The Twin-Headed Flamewyrm (90)** — flying_twin_headed_dragon-red                                         |
| 8   | The Riftmouth         | H             | L     | 6, 7, R         | daemons (90), demons (91), bat demons (91) — daemon, warlock-s-gauntlet demon, unfinished-bat-demon                           |
| R   | **The Molten Throne** | R             | L + M | 8               | **The Devil Queen** (92) + imp waves — devil-queen-et-al                                                                      |

**Region total:** ~8 maps + 1 raid. **Monster kinds:** 9.

## 10. Wyrmroost

| #   | Map                        | Kind          | Size  | Exits   | Monsters (lvl) — sheets                                                                                                                    |
| --- | -------------------------- | ------------- | ----- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Wingrest                   | F-A city      | L     | 3       | —                                                                                                                                          |
| 2   | Talonhold                  | F-S city      | L     | 4       | —                                                                                                                                          |
| 3   | Dragonbone Slopes (west)   | H             | L     | 1, 5    | drakes (90), red dragonflies (91) — stendhal-dragons, red-dragon                                                                           |
| 4   | Dragonbone Slopes (east)   | H             | L     | 2, 5    | drakes (90), wyverns (91)                                                                                                                  |
| 5   | Dragonsleep                | **N village** | S     | 3, 4, 6 | — (hermit dragon's cave)                                                                                                                   |
| 6   | The Rookery                | H             | XL    | 5, 7, 8 | red dragons (93), gold dragons (95), dragon riders (94) — flying-dragon-rework, lpc-drakes-and-lizardfolk                                  |
| 7   | Nest of the Three          | R             | L     | 6       | **The Three-Headed Wyrm** (100): three heads, then the body                                                                                |
| 8   | Citadel camps (A, S)       | F camps       | S ×2  | 6, 9    | —                                                                                                                                          |
| 9   | Skyroad (floating bridges) | H             | L     | 8, 10   | angels (95), fallen angels (96) — angels-stendhal                                                                                          |
| 10  | Hall of Shattered Saints   | H             | XL    | 9, 11   | elder skeletons (97), violet avengers (97), death knights (98) — elder-skeleton-stendhal, devil-queen-et-al violet_avenger, stendhal-death |
| 11  | The Seraph's Court         | H + B         | M     | 10, D   | floating women (98); **boss: The Fallen Seraph (98)**                                                                                      |
| D   | **The Pale Throne**        | D             | 4 × M | 11      | citadel guards; boss **The Undying King** (100), then a gold dragon — undead-king, flying_dragon-gold                                      |

**Region total:** ~12 maps + 1 raid + 1 dungeon. **Monster kinds:** 11.

---

## Totals (40–100)

|                                      | Count                 |
| ------------------------------------ | --------------------- |
| Outdoor maps (settlements + hunting) | ~125                  |
| of which XL / L / M / S              | ~16 / ~55 / ~30 / ~24 |
| Dungeons (multi-map)                 | 8                     |
| Raids                                | 3 + 1 mini            |
| Monster kinds (regular)              | ~85                   |
| Bosses (field, dungeon, raid)        | ~22                   |

## Notes

- Marked \* (snow hares, giant crabs, gingerbread golems, giant rats) need checking in the packs or a recolour; swap for a listed sheet if not found.
- Sizes are a starting point; showpiece maps (XL) are where the world-building lives (the Dune Sea, Hoarfrost Steppe, Marblecross, the Rookery).
- Settlements' interiors are not counted.

# The Lamps Go Dim: the opening, levels 1 to 40

> **Owner corrections, 6 November:** "Base archetypes- melee, ranged, magic- each can
> specialize" and "Cleric should be a branch of mages." There are three base archetypes at 10
> (melee, ranged, magic), not five families, so one teacher, trial and hall each for melee, ranged
> and magic. Melee's paths at 30 are the Warden, Lancer, Bloodbinder, Gloamblade and Duelist;
> ranged's the Galestrider and Siegewright; magic's the Spellweaver, Skybinder, Chronomancer and
> the Cleric (the healer path, splitting at 70 into the Dawnkeeper or the Necromancer). Where this
> document has a Sworn, Prowler, Scout, Adept or Cleric teacher, trial or hall at 10, read the
> archetype's; the Chaplain is the Cleric path. The class skills are in
> docs/game/classes-1-40.md.

This is the plan for the real game's first chapter, built to stay. Investors will play it. All names are our own placeholders. Nothing is taken from MapleStory, The World of Magic or Ragnarok Online.

- **Part 1** is the overview, a 10-minute read.
- **Part 2** is the detail: areas and monsters, NPCs and quests, gear, shops and pace.
- **Part 3** lists the content blocks to build it, in order, with what each needs from the engine and the engine gaps found.
- **Part 4** has 6 questions for you, each with a recommended answer.
- The appendix lists where the four draft parts disagreed, and what this document picked.

---

# Part 1: Overview

## 1.1 Premise and tone

Long ago a star called the Lantern fell into the western sea and broke. Two of its pieces lit two kingdoms on the mainland:

- **Aurenhold**, in the cool northern highlands, keeps its piece locked in a lake cathedral. It believes light must be guarded.
- **Solmara**, on the southern sun coast, cut its piece into a thousand street lamps. It believes light must be shared.

The two have traded, argued and fought over the light for three hundred years. The star struck **Firstlight Isle**. People touched by its light wash up there with no memory and a spark of talent (the dice-rolled stats). **Kichi**, a magical black and white cat, keeps the island. Kichi lets each newcomer leave once, then closes the mist behind them. Why is the game's long secret: the star broke into three pieces, and the last one sleeps under the island.

**Tone:** bright and warm, with a wink (a cat runs the island). The kingdoms bring adventure and rivalry. A slow mystery runs underneath and gets darker near the border, but never stays grim for long.

## 1.2 Chapter one's story

1. **First light (level 1).** The player wakes on a beach while Kichi watches from a crate. The login screen shows this beach at dawn.
2. **Tidewick (1 to 7).** A fishing village takes the newcomer in. Its quests teach fighting, potions, picking up drops, the minimap, shops, chat, mail and gathering. Mossy Cave is the first place to team up.
3. **Two envoys (6 to 9).** A knight of Aurenhold's Lantern Order and a captain of Solmara's Lampwrights arrive. Errands for each show their kingdom's way. Then each tells their kingdom's story of the star. A player at level 10 can skip this chain.
4. **Grey ash (8 to 10).** Grey slimes creep out of the Old Orchard. Its ancient ent, Hollowbough, has gone grey and wild. He is the island boss and the first sign of the ash.
5. **The five teachers (10).** The player picks a class family by quest and trial. Then Kichi speaks for the first time: "Good. Now you may go."
6. **The one-way ferry (10).** The player names a kingdom at the harbour, and the ferry takes them to its capital. Kichi watches from the pier as the mist closes.
7. **A new home (10 to 20).** The kingdom's light is failing, and every clue points at the other kingdom.
8. **The cold trail (20 to 30).** In the second town and its dungeon, the player finds the same grey ash wherever light was lost.
9. **Second job (30).** In the capital the player picks a path by quest and trial. Kichi sits at the end of the trial: "It is not them. It is the fen."
10. **The Ash-Crowned King (30 to 40).** In the Ashfen, the burned land between the kingdoms, the two sides finally meet. A party defeats the Ash-Crowned King in the Ash Barrow. He drank both kingdoms' light and planted the false clues. His last words name Firstlight Isle. The lamps brighten, both kingdoms claim the win, and a paw-print letter arrives: the hook for chapter two.

Beats 1 to 6, 9 and 10 are shared. Beats 7 and 8 are each kingdom's own, matched in length and rewards:

|                 | **Aurenhold: "The Dimming Shard"**                                                                             | **Solmara: "The Lamps Go Out"**                                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Look and people | teal and white; lakes, autumn pines, white stone; knights, fishers, miners                                     | crimson and gold; sun coast, baobab savanna, jungle ruins; traders, lampwrights, scholars          |
| Patron          | Dame Elsabet Corran, the knight from the island                                                                | Captain Idris Calde, the captain from the island                                                   |
| 10 to 20        | The cathedral shard dims. Thieves in the Old Lake Mine carry star-glass and Solmaran coins.                    | Lamps go dark street by street. Smugglers in the Tidegrotto hoard lamp cores in Aurenhold chains.  |
| 20 to 30        | Pinefall's miners broke into the frozen Rimefall Caverns. The frost is drained star light with grey ash in it. | Ochre Well's scholars dig out the Buried Sun Temple. Its bound djinn says the star broke in three. |
| 30 to 40        | The Order sends the player to Greywatch "to end the Solmaran theft".                                           | The Guild sends the player to Sunpost "to make Aurenhold pay".                                     |

## 1.3 The map of the opening

```
                    FIRSTLIGHT ISLE (far west, neutral, 1-10)
  Driftwood Beach - Tidewick - Petal Meadow - Saltreed Marsh - Old Orchard
                       |   \__________ east road __________/   (Orchard Heart)
                       |           Petal Meadow - Mossy Cave
                one-way ferry ("The Crossing")
          _____________|_____________
   AURENHOLD (north)              SOLMARA (south)
   Candlemere (capital)           Port Saffron (capital)
   Shorelight Meadow 10-12 safe   Saffron Strand 10-12 safe
   Bellheather Downs 12-15 safe   Shellback Shallows 12-15 safe
   Whisperpine Wood 15-20         Sunscorch Savanna 15-20
     (Old Lake Mine)                (Tidegrotto)
   PINEFALL (town)                OCHRE WELL (town)
     Sawtooth Ridge 20-23           Tusk Thicket 20-23
     Mossback Hollow 23-26          Bloomrot Jungle 23-26
     Hornfell Pass 26-30            Scutewater Delta 26-30
     (Rimefall Caverns, Old Ironhide) (Buried Sun Temple, Mother Scute)
   Greyfen Moors 30-35            Broken Aqueduct 30-35
   Highcairn 35-40                Glass Dunes 35-40
   GREYWATCH (camp)               SUNPOST (camp)
          \_____ THE ASHFEN (shared, 31-40) _____/
     Smoulder Marsh 31-36 - The Starscar 36-40 - Cinder Flats 31-36
                  (Ash Barrow door, Twinhead Wyrm)
```

- **Firstlight Isle:** 1 town, 4 fields, 1 cave, 1 boss instance, 5 class trials and the ferry.
- **Each kingdom:** a capital, a second town, 8 fields, 2 dungeons, a frontier camp and 1 field boss.
- **The Ashfen:** 3 shared fields, 2 big field bosses and the one shared dungeon.
- **Totals:** 6 towns and camps, 26 hunting maps (5 island, 16 kingdom, 3 Ashfen, plus Mossy Cave and the Orchard Heart), 5 dungeons, 3 field bosses, 16 trial maps.
- **Travel:** taxis run capital to second town to camp in each kingdom. Return scrolls go to the nearest town, never to a camp. There are no free teleports.

## 1.4 What a player does in each band

| Band  | Where                                     | What they do                                                                                                                                                                              |
| ----- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1-10  | Firstlight Isle                           | Learn every system through one quest each. Team up in Mossy Cave. Meet both envoys. Beat Hollowbough. Pick a family at 10, then a kingdom. All monsters are passive, and there is no PvP. |
| 10-15 | the kingdom's two safe fields             | Settle in the capital. Learn storage, taxis and crafting. The light starts to fail. No PvP.                                                                                               |
| 15-20 | the third field and the first dungeon     | Follow the thieves or smugglers into the kingdom's own 10-20 dungeon (solo or 1 to 3 players). Upgrade scrolls start at 15.                                                               |
| 20-30 | the second town and its 3 fields          | Find the grey ash, fight the kingdom's field boss with others, and clear the 20-30 dungeon (best with 2 to 4).                                                                            |
| 30    | the capital's family hall                 | Pick a path by an errand and a trial.                                                                                                                                                     |
| 30-40 | 2 own border fields, the camp, the Ashfen | Play the second job. Hunt aggressive packs, fight the other side over star-glass and two big field bosses, and clear the Ash Barrow with a party of up to 6.                              |

## 1.5 Classes

The roster is classic-plus (your pick of 5 November): five role stats (Might, Finesse, Arcana, Spirit, Vigor) and five families.

- **At 10, on the island.** Five teachers live in Tidewick. Each teaches one family to anyone with its stat minimum who passes a short solo trial:
  - **Sworn** (Might): hold the pier gate.
  - **Adept** (Arcana): keep five star lamps lit.
  - **Scout** (Finesse): keep the gulls off the fish racks.
  - **Prowler** (Finesse): win back a stolen bell from the rat cellar.
  - **Cleric** (Spirit): keep the shrine flame and an acolyte alive.
- **At 30, in the player's capital.** Each path is one quest: an errand in the kingdom's fields, then a trial of the path's own mechanic. The 11 trial maps are built once for both kingdoms.
  - Sworn: Warden, Lancer or Bloodbinder.
  - Adept: Spellweaver, Skybinder or Chronomancer.
  - Scout: Galestrider or Siegewright.
  - Prowler: Gloamblade or Duelist.
  - Cleric: the Chaplain (Dawnkeeper or Necromancer at 70).
- **Picks are permanent.** Gear is by family (first job), so a path keeps its kit.
- The skills come from the class blocks (Part 3.4). The quests here lend each trial a small kit of those skills.

## 1.6 Factions at a glance

- **The island is the one place future rivals play together.** Anyone can party, trade and mail anyone there.
- **After the ferry:** parties, guilds, trade and mail stay within a side. Chat, whispers and the auction house are shared, so island friends can keep talking.
- **The choice:** the faction questline (levels 6 to 9) leads to both recruiters and their stories. Any level-10 player who has a family can choose at once. A confirm screen lists what changes.
- **Switching** is rare and costly: a quest, 300,000 gold and 30 days between switches. Honor and rank start again at zero.
- **Smaller side:** if one side is at least 10% smaller, its envoy offers a small welcome satchel.
- **PvP:**
  - None on the island.
  - Each kingdom's 10-15 fields are safe zones.
  - Other kingdom fields are open to enemy attack. The only way in is on foot, through the Ashfen and past the enemy camp's guards.
  - In your own capital, you can hit intruders and they cannot hit back.
  - Battlefields come from level 20 once that block is built (proposed brackets 20-29 and 30-39).
- **The Ashfen holds what both sides want:** star-glass for crafting, the Barrow door, and two field bosses whose winning side gets a reward. Every helper gets a token.

## 1.7 Dungeons and bosses at a glance

Every dungeon is one big map with a forked path and a mini-boss on each branch. Both mini-bosses must fall to open the final boss, who has phases. A run has an hour on the clock. The weekly limit counts only cleared runs.

| Levels           | Dungeon                                         | Final boss                                                                                                                            |
| ---------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 9-10             | Orchard Heart (island, solo or party, no limit) | **Hollowbough**, the grey ent: sweeps, roots, ash slimes, then a frenzy                                                               |
| 15-20, Aurenhold | Old Lake Mine                                   | **The Webmother**: bites and webs, then spiderlings and web floors                                                                    |
| 15-20, Solmara   | Tidegrotto                                      | **King Brackwater**: tongue pull and belly slam, then floods in warned quarters                                                       |
| 25-30, Aurenhold | Rimefall Caverns                                | **The Rime Colossus**: slams and freezing rings, then it splits into halves that must fall together                                   |
| 25-30, Solmara   | Buried Sun Temple                               | **The Sand Djinn**: fire bolts, then a sandstorm with rising mummies, then an enrage                                                  |
| 35-40, shared    | The Ash Barrow (party of up to 6)               | **The Ash-Crowned King**: sweeps and skeletons, then he drinks the four lamps' light unless the party relights them, then ghost waves |

**Field bosses:**

| Boss                             | Where                                | Level | Fight                                                 |
| -------------------------------- | ------------------------------------ | ----- | ----------------------------------------------------- |
| Old Ironhide (a great bear)      | Aurenhold, Hornfell Pass             | 28    | open field, MapleStory style                          |
| Mother Scute (a great crocodile) | Solmara, Scutewater Delta            | 28    | open field, MapleStory style                          |
| The Wartotaur                    | the Ashfen                           | 35    | both sides fight over it                              |
| The Twinhead Wyrm                | the Ashfen; frost head and fire head | 40    | both sides fight over it; twice a day at public times |

## 1.8 Gear, gold and pace at a glance

- **Gear by family.** A new weapon every 5 levels, and a new armour piece every one or two. Shops sell a floor at levels 10, 20 and 30 (Normal grade). Drops and crafting give the rest.
- **Grades and randomness.** Grades are colours (Normal, Magic, Rare, Epic, Legendary) with rolled stats. Bonus lines need block B6.5b (question 2).
- **Upgrades** use MapleStory-style scrolls with slots: Lesser 100%, Intermediate 60%, Greater 30%, Master 10%, and Risk scrolls. Shops sell only the Lesser.
- **Crafting.** Anyone may gather (mining, foraging, herbalism) on levelled nodes with no daily limit. Recipes are TWOM-style upgrades: the old weapon, cores, materials and gold make the next one. Unwanted gear breaks down into cores.
- **Gold.** Potions take about 30% of income. A band's shop set costs 1 to 2 hours of play. Scrolls and crafting take most of the rest.
- **Pace.** About 32 hours to level 40 for a new solo player: 1.3 hours on the island, 3.7 for 10-20, 8.3 for 20-30 and 19 for 30-40. No level takes more than about 2.5 hours. For investor sessions, see question 3.

---

# Part 2: The detail

## A. Areas and monsters

### A1. Rules for every map

- **Tiles and sizes.** Tiles are 32 px, and the camera shows about 28 × 16 tiles. Sizes in tiles:

  | Kind          | Width   |
  | ------------- | ------- |
  | Town          | 48-64   |
  | Island field  | 80-104  |
  | Kingdom field | 128-168 |
  | Ashfen field  | 168-176 |
  | Camp          | 40 × 32 |

  Time a walk across in the editor and adjust.

- **Edge links** are portals at the map edge, used with the context button. You arrive 3 tiles inside the matching edge of the next map.
- **Spots.** Each field has 3 hunting spots. Levels rise about 1 per spot, and the strongest spot is furthest from town.
- **Map ids** start `isle.`, `aur.`, `sol.`, `ash.`, `dgn.` or `trial.`. Interiors take their town's id with a suffix.
- **PvP labels:**

  | Label    | Meaning                                             | Maps                             |
  | -------- | --------------------------------------------------- | -------------------------------- |
  | None     | no factions yet                                     | island, its trials, the ferry    |
  | Safe     | no PvP                                              | each kingdom's two 10-15 fields  |
  | Home     | you can hit intruders; they cannot hit back; guards | the two capitals                 |
  | Guarded  | PvP open; guards attack enemy players on sight      | second towns, camps              |
  | Open     | enemy players can attack                            | other kingdom fields, the Ashfen |
  | Instance | one copy per party or player; no PvP                | dungeons, trials                 |

- **Aggro (`mobs.map-rule`):** each monster's own setting on the island and in kingdom fields; `aggressive` in the Ashfen and in dungeons. This follows your answers: aggressive packs in the shared land only, plus dungeons.
- **Respawn:**

  | Where          | Respawn                   |
  | -------------- | ------------------------- |
  | Island         | 8 s                       |
  | Kingdom fields | 10 s, plus a 0-5 s window |
  | Ashfen         | 25 s for a whole pack     |
  | Dungeons       | none in a run             |

- **Return town** (return scrolls and death). Camps are never return towns.

  | Where you are                          | Aurenhold  | Solmara      |
  | -------------------------------------- | ---------- | ------------ |
  | Island                                 | Tidewick   | Tidewick     |
  | The two safe fields                    | Candlemere | Port Saffron |
  | The 15-20 field and the 20-30 fields   | Pinefall   | Ochre Well   |
  | The 30-40 fields, the camp, the Ashfen | Candlemere | Port Saffron |

- **Guard posts.** Open kingdom fields get a guard post at each portal (B7.1b guards).

### A2. Monsters: how to read the tables, and their values

Table columns: **Monster · Art · Lv · Behaviour · Count · Notable drop.** Art is a folder in `assets/monster-packs/`, or in `assets/lpc-packs/` where marked (lpc).

**Behaviour words** and the `mobs.mob` fields they set:

| Word                | Field and value                                               |
| ------------------- | ------------------------------------------------------------- |
| passive, aggressive | `aggro`; aggressive uses `aggro_radius` 192 px                |
| pack N              | same `pack`, `assist_radius` 192; spawns as a group of N      |
| swarm, melee        | `type`                                                        |
| ranged (keep N)     | `type`, with `keep_distance` N px                             |
| caster              | `type`, with a kit skill                                      |
| sturdy              | more HP; see the multipliers below                            |
| fast, normal, slow  | 110%, 75% and 50% of a player's walk speed                    |
| flees N%            | `flee_hp_percent`                                             |
| stationary          | `wander_radius` 0                                             |
| ambush              | aggressive with `aggro_radius` 48; its idle look is an object |

- **Flying is a look only** (not built), so bats, birds, ghosts and the Wyrm walk on walkable ground.
- **Field mini-bosses:** one per field, a regular drawn 1.3 to 1.6× with a tint. Respawn 20 min plus a 0-5 min window, `reset_ms` 5000, `marker` on.

**Values** (starting formulas; the balance pass tunes them):

| Stat                   | Formula                                                            |
| ---------------------- | ------------------------------------------------------------------ |
| HP                     | 12 + 4 × level on the island; 1.2 × level^2.3 from level 10        |
| EXP                    | round(5 + 1.6 × level^1.6)                                         |
| Gold                   | a pile of 1.2 × level^1.3 (80-120% of it), dropped 70% of the time |
| Part                   | sells for 0.6 × level^1.3 + 1; its item value is 4 times that      |
| Attack                 | 2 + 1.9 × level (mini-bosses ×1.5, bosses ×2)                      |
| Defence, magic defence | 0.8 × level, 0.6 × level                                           |
| Accuracy, avoid        | 1.5 × level + 5, 0.8 × level                                       |

| Lv     | 1   | 5    | 10    | 15    | 20    | 25    | 30     | 35     | 40      |
| ------ | --- | ---- | ----- | ----- | ----- | ----- | ------ | ------ | ------- |
| HP     | 16  | 32   | 239   | 608   | 1,179 | 1,970 | 2,996  | 4,271  | 5,807   |
| EXP    | 7   | 26   | 69    | 127   | 198   | 281   | 374    | 478    | 590     |
| Gold   | 1   | 8-12 | 19-29 | 32-49 | 47-71 | 63-95 | 80-120 | 98-146 | 116-174 |
| Attack | 4   | 12   | 21    | 30    | 40    | 50    | 59     | 68     | 78      |

**Multipliers** (they stack: role × place × rank):

| Kind                                   | HP                | EXP                 | Gold         |
| -------------------------------------- | ----------------- | ------------------- | ------------ |
| swarm                                  | 0.5               | 0.5                 | 0.5          |
| pack member (kingdom)                  | 0.9               | 0.9                 | 0.9          |
| ranged or caster                       | 0.85              | 1.05                | 1            |
| sturdy                                 | 1.8               | 1.5                 | 1.3          |
| Ashfen (on top)                        | 1.15              | 1.3                 | 1.2          |
| dungeon (on top)                       | 1.3               | 1.4                 | 1.2          |
| field mini-boss                        | 10                | 10                  | 10           |
| island party mini-boss (Old Gnawtooth) | 20                | 15                  | 10           |
| dungeon mini-boss (10-20 / 20-40)      | 30 / 50           | 20                  | 15           |
| island boss (Hollowbough)              | 100               | 30                  | 10           |
| dungeon boss (10-20 / 20-30 / 30-40)   | 70 / 200 / 400    | 60 / 80 / 120       | 40 / 50 / 60 |
| field boss (L28 / L35 / L40)           | 400 / 700 / 2,500 | 600 / 1,200 / 4,000 | ground pile  |
| add                                    | 0.6               | 0.5                 | 0            |

**Monster skill kit** (shared `skills` rows). Warnings are engine-drawn shapes. The warning time shortens by band: 1.4 s (1-10), 1.2 s (10-20), 1.0 s (20-30), 0.8 s (30-40).

| Key       | What it does                                         | Warned       |
| --------- | ---------------------------------------------------- | ------------ |
| m.lunge   | a step and a hit                                     | no           |
| m.charge  | a 240 px dash line, knockback                        | yes          |
| m.slam    | a circle round the monster, r 96                     | yes          |
| m.cleave  | a front cone of 120°, r 128                          | yes          |
| m.throw   | a stone, coconut, javelin, dagger, arrow or ember    | no: dodge it |
| m.spit    | a poison spit (3 s)                                  | no           |
| m.bolt    | a magic bolt (frost, shadow, ooze or fire)           | no           |
| m.beam    | a 400 px line                                        | yes          |
| m.ring    | r 64 under one player: root 1.5 s, sleep 2 s or burn | yes          |
| m.boulder | r 96 where a rock lands                              | yes          |
| m.call    | brings N monsters (B8.4 adds)                        | a shout      |

- **Damage tiers** (× the basic hit): light 0.6, normal 1, heavy 1.8, boss heavy 2.5.
- **Slows come after the test** (your answer C5), so webs and frost use roots and short stuns.

**Loot by band.** Every monster also drops gold and its band's shared tables (section C9).

### A3. Tile sets (short names used below)

| Short                          | Files in `assets/lpc-packs/`                                                                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spring, Summer, Autumn, Winter | `lpc-revised-4-seasons-tilesets` terrain and buildings                                                                                                                     |
| Atlas                          | `lpc-tile-atlas`, `lpc-tile-atlas2` (blossom trees, boats, fish, crops)                                                                                                    |
| Base                           | `lpc-base-assets/tiles` (water, waterfall, brackish, lava, hole, dungeon, castle walls and floors, bridges, stairs, trunk)                                                 |
| Beach                          | `lpc-beach-desert` (sand, shells, palms, dead trees, rib bones)                                                                                                            |
| Water                          | `lpc-animated-water-and-waterfalls`, `lpc-more-water-transitions` (cold water, ice)                                                                                        |
| Cliffs, Rocks                  | `lpc-cliffsmountains-with-grass-top-and-more`, `lpc-mountains`, `lpc-rocks` (incl. white shard spikes)                                                                     |
| Trees                          | `lpc-trees`, `lpc-conifers`, `lpc-fruit-trees`, `lpc-baobabs`, `lpc-jungle`                                                                                                |
| Ruins                          | `lpc-jungle-ruins`, `lpc-desert-ruins` (with glyphs), Greek and Roman architecture                                                                                         |
| Work                           | `lpc-mine`, `lpc-sawmill`                                                                                                                                                  |
| Dungeon                        | `lpc-dungeon-elements`, `lpc-grave-markers-rework`, crypt and cave-opening sheets in `lpc-submissions-merged`                                                              |
| Village, Bazaar                | `lpc-medieval-village-decorations`, `lpc-lamp-posts-rework`, `lpc-tavern`, `lpc-containers`, `lpc-crops`, the farming tilesets; `lpc-bazaar-rework`, `lpc-arabic-elements` |

- **Buildings** use the B2.18 wall and roof tools.
- **Particles:** petals and leaves use LPC art; dust, fireflies, snow, spray and embers are the engine's soft dots in a colour.

### A4. Firstlight Isle (1-10): every monster passive, PvP none

**`isle.tidewick` Tidewick** (town, 56 × 48)

- **Look:**
  - Spring ground and cobble paths; the sea to the south and west.
  - Plank piers with fishing boats and drying racks.
  - Timber houses, blossom trees and lamp posts.
  - A lighthouse on the north rise; the Star-gazer's Loft is its top floor.
  - A small columned shrine to the north-east.
- **Atmosphere:** sun from the south-east at elevation 55°; light fog `#e4f3ff`; petals; water glints; shrine lamps glow.
- **Layout** (rebuilt 15 November, every place in `modules/opening/src/tidewick/plan.ts`):
  - North: the lighthouse on the north-west rise; the meadow gate at the top of the north road; the columned shrine
    in the north-east (the respawn), with Elder Hobb's green below it.
  - The middle: the paved square with the well, where newcomers wake; the general store and the inn on its north
    side, the post office to the east, the Bent Anchor tavern to the west.
  - East: the road to the farm gate, the forge beside it, the herb garden below.
  - West: the dune hut on the shore.
  - South-west: the harbour bay with the ferry pier (the gangway at its end), the jetty and the pier guardhouse; the
    quay with its stores. South: the road from the square to the beach gate, which Kichi's first walk follows.
  - The teachers live in the pier guardhouse (Sworn), the lighthouse loft (Adept), the dune hut (Scout), the cellar of
    the Bent Anchor tavern (Prowler) and the shrine (Cleric).
- **Portals:**
  - S gate to the beach; N gate to the meadow; E road to the orchard.
  - The ferry pier: NPC travel to the ferry, one way. It needs level 10, a family and a chosen kingdom.
  - Each teacher's door leads to that family's trial.
- **Interiors:** Pier Guardhouse 16×12, Star-gazer's Loft 16×16, Dune Hut 12×10, Tavern 20×16, Cellar 16×12, General Store 16×12, Inn with storage 16×12, Post Office 12×10.

| Map                                | Size   | Look                                                                                                                                                                              | Spots                                                         | Gathering                   | Portals                             |
| ---------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------- | ----------------------------------- |
| `isle.beach` Driftwood Beach (1-3) | 80×56  | sand, tide pools, driftwood, a wrecked rowboat, shells. Kichi's crate on the east dune is the start point. The login view `isle.beach.dawn` has a low sun and gold fog `#ffd9b0`. | Crate Cove, Tide Pools, Wreck Point                           | Driftwood 6, Tide Shell 5   | N to Tidewick                       |
| `isle.meadow` Petal Meadow (3-6)   | 96×72  | wildflowers, blossom trees, stone walls; grass cliffs to the north with the cave mouth; heavy petals                                                                              | Blossom Path, Clover Hill, Old Windbreak                      | Sunpetal 8, Dewleaf 4       | S Tidewick, E marsh, the cave mouth |
| `isle.marsh` Saltreed Marsh (5-8)  | 96×72  | brackish pools, reeds, boardwalks, a broken watchtower; low mist `#e0efe6`                                                                                                        | Reedbeds, Boardwalk, Watchtower Pools                         | Marsh Reed 6, Bog Mint 5    | W meadow, E orchard                 |
| `isle.cave` Mossy Cave (5-8)       | 72×64  | cave floor, glowing moss, a still pool, a small waterfall; dark fog `#22302c`; light shafts from roof holes                                                                       | the Mouth, Glowpool, Gnawers' Den                             | Copper Vein 5, Glowmoss 4   | the Mouth to the meadow             |
| `isle.orchard` Old Orchard (8-10)  | 104×80 | fruit-tree rows that turn grey, pale, then dead; fog runs from `#e4efe8` to `#b9bdbb`; petals turn to ash                                                                         | Apple Rows, Grey Furrows, the Hollow (the Orchard Heart door) | Orchard Apple 6, Sunpetal 4 | W marsh, SW road to Tidewick        |

| Monster                        | Art                                      | Lv  | Behaviour                                               | Count | Notable drop                      |
| ------------------------------ | ---------------------------------------- | --- | ------------------------------------------------------- | ----- | --------------------------------- |
| Driftshell Snail               | `slime-snail-reemax`                     | 1   | slow, melee                                             | 14    | Snail Shell; Shiny Pebble (quest) |
| Runaway Hen                    | `lpc-chicken-rework`                     | 2   | flees 40%                                               | 8     | Hen Feather                       |
| Tide Slime                     | `animated-slime-calciumtrice` blue       | 3   | melee                                                   | 12    | Slime Jelly                       |
| Meadow Bunny                   | `reorganised-lpc-rabbit`                 | 3   | fast, flees 30%                                         | 14    | Bunny Tail                        |
| Petal Slime                    | slime, green                             | 4   | melee                                                   | 14    | Slime Jelly                       |
| Dew Beetle                     | `3-4-view-beetle-redshrike`              | 5   | sturdy                                                  | 12    | Beetle Carapace                   |
| **Big Bun** (mini)             | rabbit drawn 2×                          | 7   | m.slam (a hop-slam)                                     | 1     | Soft Bun Pelt                     |
| Reed Mouse                     | `lpc-animals-2022` (lpc) mouse           | 5   | fast, flees 30%                                         | 14    | Mouse Whisker                     |
| Reed Bee                       | `lpc-monsters` (lpc) bee                 | 6   | swarm, pack 3                                           | 12    | Honeycomb                         |
| Capling                        | `lpc-big-mushroom`                       | 7   | sturdy, slow                                            | 12    | Capling Cap                       |
| **Old Capling** (mini)         | Capling drawn 1.8×                       | 9   | m.ring (sleep 2 s)                                      | 1     | Spore Sack                        |
| Cave Rat                       | `rodents-rat-rework`                     | 5   | pack 3                                                  | 16    | Rat Tail                          |
| Cave Bat                       | `lpc-bat-combined-extended`              | 7   | fast, pack 3                                            | 14    | Bat Wing                          |
| **Old Gnawtooth** (party mini) | `lpc-animals-2022` giant rat, 1.5×       | 9   | m.lunge, m.charge; m.call 4 rats at 50%; respawn 15 min | 1     | Gnawtooth Fang; Tide Copper ×3    |
| Ash Slime                      | slime, grey recolour                     | 8   | melee                                                   | 16    | Grey Ash (quest), Slime Jelly     |
| Ashcap Walker                  | `lpc-animals-2022` mushroom walker, grey | 9   | pack 3                                                  | 14    | Ashcap Spore                      |

Old Gnawtooth is for 2 or 3 players at level 7 to 8, or one player at 9.

**`dgn.orchardheart` the Orchard Heart:**

- A 24 × 24 instanced clearing round a vast grey tree.
- Solo or party, 20 minutes, no weekly limit. The door is in the Hollow.
- It holds Hollowbough (section A9). Each player gets the boss and the green-again ending in their own copy.

**`isle.ferry` The Crossing:**

- A 36 × 18 ship deck under thick mist; the ride is about 40 s.
- Tidewick's pier fades at the stern, with Kichi on it. The ride ends at the chosen capital.
- There is no way back.

**The five level-10 trials** (solo instances, about 28 × 22). The stat minimum is checked first. Failing returns you to the teacher with a hint, and retrying is free.

| Map                                 | Look                                                   | What happens                                                                                                                                                             | Win                                                         | Lose                                   |
| ----------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- | -------------------------------------- |
| `trial.sworn10` the Pier Gate       | the old pier at dusk; a timber gate; low sun           | 3 waves come up the pier: 6 Tide Slimes, then 4 Caplings, then a Pier Brute (Capling 1.5×) with 4 slimes. The gate has 10 marks, and each foe that reaches it takes one. | the gate stands after wave 3 (2:30)                         | the gate falls                         |
| `trial.adept10` the Star Lamp Loft  | a cliff garden at night, 5 star lamps, stars as dots   | Cave Bats fly to lit lamps and snuff them. A lamp relights in 2 s, and only with no bat near.                                                                            | all 5 lit at once within 2:00                               | time runs out                          |
| `trial.scout10` the Fish Rack Dunes | dunes above the harbour, 5 drying racks                | Harbour Gulls dive at the racks. A rack spoils after 3 landings. Trial arrows are free.                                                                                  | 3 or more racks unspoiled at 2:00                           | 3 racks spoil                          |
| `trial.prowler10` the Rat Cellar    | barrels and crates, dark fog `#151515`, one candle     | The bell is in 1 of 6 crates, at random. Rats patrol in threes; a rat that spots you squeaks and calls more.                                                             | the bell is back at the hatch before the candle ends (3:00) | the candle burns out                   |
| `trial.cleric10` the Shrine Yard    | columns, the shrine flame, holy ground drawn as a ring | Ash Slimes come at the flame in waves. Acolyte Tam (an NPC with HP) tends it, and holy ground heals allies inside.                                                       | Tam alive and the flame lit at 2:00                         | Tam falls, or 5 slimes reach the flame |

Trials never make monsters attack objects. Gates, lamps, racks and the flame use event regions, switches and counters.

### A4b. Firstlight Isle, expanded and polished (owner, 15 November)

Owner, 15 November: "Start with the first island. Fully polish it, make the maps look good and full. Side quests,
secret areas. At least 10 maps on first island." This section adds to A4 and B12; where they differ, this one stands.

**The island's maps** (12 to walk, besides Tidewick's eight rooms, the Orchard Heart, the five trials and the ferry):

```
                 Kichi's Hollow*   Mossy Cave - Glowmoss Grotto*      (* secret)
                        |          |
  Gull Cliffs ------ Petal Meadow ------ Saltreed Marsh ------ Shrine Ruins
       |                   |                   |                    |
       |               Tidewick ---------- Bramble Farm ------- Old Orchard
       |                   |
       +------------ Driftwood Beach
                           |
                   Smugglers' Cove*
```

| Map                                    | Size   | Lv   | Look                                                                                                                      | Links                                            |
| -------------------------------------- | ------ | ---- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `isle.tidewick` Tidewick               | 56×48  | town | as A4, fuller: gardens, fences, market stalls on the square, boats at the piers, washing lines, hay and barrels           | N meadow, S beach, E farm                        |
| `isle.beach` Driftwood Beach           | 80×56  | 1-3  | sand to the sea in the south, a grass bank in the north, tide pools, driftwood, shells, a wrecked rowboat at Wreck Point  | N Tidewick, W cliffs; secret: Smugglers' Cove    |
| `isle.cliffs` Gull Cliffs (new)        | 80×64  | 2-4  | grass tops over grey cliffs on three sides, the sea below, wind-bent pines, a gull rookery of white rocks, a fallen cairn | E meadow (high), E beach (down the cliff path)   |
| `isle.meadow` Petal Meadow             | 96×72  | 3-6  | wildflowers, blossom trees, stone windbreaks, a brook with stepping stones; grass cliffs to the north with the cave mouth | S Tidewick, E marsh, N cave, W cliffs; Hollow*   |
| `isle.farm` Bramble Farm (new)         | 96×72  | 4-6  | Odo's fields: cabbage and pumpkin rows, corn, haystacks, a scarecrow, a barn yard with troughs, a pond, bramble hedges    | W Tidewick, E orchard, N marsh                   |
| `isle.marsh` Saltreed Marsh            | 96×72  | 5-8  | green pools and reeds, mud flats, boardwalk planks, the broken watchtower on a rise, low mist                             | W meadow, S farm, E ruins                        |
| `isle.cave` Mossy Cave                 | 72×64  | 5-8  | dark rock, glowing moss, a still pool and a small waterfall, stalagmites, an old miners' corner with lanterns and ore     | the Mouth to the meadow; secret: Glowmoss Grotto |
| `isle.orchard` Old Orchard             | 104×80 | 8-10 | apple rows that turn grey, pale, then bare from west to east; fog from `#e4efe8` to `#b9bdbb`; petals turn to ash         | W farm, N ruins; the Hollow: the Orchard Heart   |
| `isle.ruins` Shrine Ruins (new)        | 96×72  | 8-10 | a grey hill of broken columns, an old altar, toppled statues, dead grass and ash; the grey spreads from here              | W marsh, S orchard                               |
| `isle.cove` Smugglers' Cove (secret)   | 48×40  | 4-6  | a hidden beach under the cliffs, a sea cave, a beached longboat, crates and barrels, a chest                              | back to the beach only                           |
| `isle.grotto` Glowmoss Grotto (secret) | 48×44  | 7-9  | behind the cave's waterfall: glowing pools, blue moss, crystals of light, a forgotten lantern                             | back to the cave only                            |
| `isle.hollow` Kichi's Hollow (secret)  | 32×28  | -    | a small sunny garden on top of the north cliff: a blossom tree, a pond, a cushion in the grass, no monsters, fireflies    | back to the meadow only                          |

**Secrets.** No ring marks them. Each is an action spot in the world (an event): you stand at it and press the
context button.

- **Smugglers' Cove:** a gap in the rocks behind the wreck at Wreck Point. It opens once "Message in a Bottle"
  (SQ-I5) is taken. Before that the rocks say "Something glints between the rocks, but you can't squeeze through."
- **Glowmoss Grotto:** behind the small waterfall. It needs Tilly's Lantern (SQ-I4's reward). Without it: "It's
  pitch black behind the water. You'd need a light."
- **Kichi's Hollow:** a loose board in the Old Windbreak's fence. It opens after MS-14 ("Kichi Speaks"). Before
  that: "A paw-sized gap. Too small for you... for now."

Each secret has a chest that opens once per character: the Cove's holds the Smuggler's Compass (accessory, +2
Finesse); the Grotto's, the Glowmoss Charm (accessory, +2 Spirit); the Hollow's, the Cat's Cushion (a chair you can
sit on, cosmetic).

**The new rewards** (built, story/side.ts): Pebble Charm (earring, Lv 2, avoid +2), Tilly's Lantern (necklace, Lv 7, HP +15,
MP +15), Smuggler's Compass (ring, Lv 4, Finesse +2), Glowmoss Charm (earring, Lv 7, Spirit +2), Farmhand Gloves
(gloves, Lv 4, defence 1, HP +5), Bramble Hat (hat, Lv 6, defence 3, avoid +2), Scholar's Bookmark (earring, Lv 9, MP
+20, magic defence +2), Grey-glass Ring (ring, Lv 9, magic defence +3, HP +15); all bound on pickup, nobody sells them.
The Grotto opens once SQ-I4 is done (its reward is the lantern). Rusk and Brother Aldo offer and take back their side
quests in their tips; Ione takes Oona's candles in hers. The emote "Dance" (SQ-I9), the title "Cat's Friend" (SQ-I12)
and sitting on the Cat's Cushion wait for the engine (PLAN.md OG8 to OG10). No pack has a bottle: the bottle on the
beach shows as a conch until one is found.

**New monsters** (all passive, as the island's):

| Monster                 | Art                 | Lv  | Where                       | Behaviour       | Notable drop  |
| ----------------------- | ------------------- | --- | --------------------------- | --------------- | ------------- |
| Cliff Gull              | `gull`              | 2   | Gull Cliffs                 | fast, flees 30% | Gull Feather  |
| Jelly Drifter           | `jellyfish`         | 3   | Gull Cliffs, tide pools     | slow            | Jelly Goo     |
| Runaway Piglet          | `piglet`            | 4   | Bramble Farm                | fast, flees 40% | Piglet Snout  |
| Field Mouse             | `mouse-white`       | 4   | Bramble Farm                | fast            | Mouse Whisker |
| Black Crow              | `bird-2-black`      | 5   | Bramble Farm, corn          | pack 3          | Crow Feather  |
| **Big Sow** (mini)      | `pig` drawn 1.6×    | 6   | Bramble Farm, the barn yard | m.charge        | Sow's Bristle |
| Cove Rat                | `rat`               | 5   | Smugglers' Cove             | pack 3          | Rat Tail      |
| Glimmer Snail           | `snail`             | 5   | Smugglers' Cove (2 only)    | slow, rare      | Glimmer Shell |
| Grotto Bat              | `bat-blue`          | 8   | Glowmoss Grotto             | fast, pack 3    | Bat Wing      |
| Glowcap                 | `mushroom-walker`   | 8   | Glowmoss Grotto             | sturdy          | Glowcap Spore |
| Lichen Sentinel         | `statue-mossy`      | 9   | Shrine Ruins                | sturdy, slow    | Lichen Chip   |
| Ash Imp                 | `imp-red`           | 10  | Shrine Ruins                | fast            | Ash Ember     |
| **Grey Watcher** (mini) | `statue` drawn 1.5× | 10  | Shrine Ruins, the altar     | m.slam          | Watcher's Eye |

**New side quests** (B12 gains SQ-I5 to SQ-I12):

| Code   | Quest                     | Lv  | Giver → to         | Do                                                                                            | Reward                             |
| ------ | ------------------------- | --- | ------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------- |
| SQ-I5  | Message in a Bottle       | 2   | Abel (pier)        | pick up the bottle on Driftwood Beach; Abel reads "the cove under the cliffs": the Cove opens | EXP 40%, 150 g; the Cove           |
| SQ-I6  | Feathers for the Fletcher | 3   | Rusk               | 10 Gull Feathers from the Cliff Gulls                                                         | EXP 40%, 200 g, 30 Practice Arrows |
| SQ-I7  | Pigs in the Cabbages      | 4   | Odo                | 10 Runaway Piglets and 6 Black Crows on Bramble Farm                                          | EXP 40%, 250 g, Farmhand Gloves    |
| SQ-I8  | The Big Sow               | 6   | Odo                | defeat the Big Sow in the barn yard                                                           | EXP 50%, 400 g, Bramble Hat        |
| SQ-I9  | Reed Pipes                | 6   | Saro               | gather 8 Marsh Reed; Saro plays for the tavern                                                | EXP 40%, 300 g, the emote "Dance"  |
| SQ-I10 | Stones That Hum           | 9   | Brother Aldo       | read the three old stones in the Shrine Ruins (lore: the lamps and a grey king)               | EXP 50%, 500 g, Scholar's Bookmark |
| SQ-I11 | Ashes at the Altar        | 9   | Brother Aldo       | defeat the Grey Watcher and bring its Watcher's Eye                                           | EXP 60%, 700 g, Grey-glass Ring    |
| SQ-I12 | Kichi's Favourite Spot    | 10  | Kichi (the Hollow) | after MS-14: sit on the cushion in Kichi's Hollow                                             | EXP 20%, the title "Cat's Friend"  |

**Map polish rules** (every island map): blended terrain edges (grass into dirt, sand, water, mud; never a hard
square edge), paths that curve and widen at crossings, trees in clusters and along the map's edges (the map never
ends in empty grass), something to look at every screen (a well, a cart, a fence, a ruin, a pond), hunting spots
kept open, and each map its own sound of colour (the beach gold and blue, the farm warm, the marsh green and grey,
the ruins pale).

### A4c. Firstlight Isle: the islanders, and the Drowned Vault (owner, 15 November)

**Islanders who only talk.** Extra people stand about the island with nothing to give but words: a line or two
that tells some of the island's past (the lamps, the grey king, the old shrine, the ferry, the sea) and shows who
they are. They give no quests and sell nothing. Each has a name, a look from the LPC character packs and one to
three greetings that change as the story goes on (a condition on the quest state). About two in Tidewick and one or
two on each field map, standing where people would be: a fisher mending nets on the beach, a shepherd on the cliffs, a
girl picking flowers in the meadow, a reed cutter in the marsh, a scholar sketching the ruins, a farmhand at Bramble
Farm, an old woman feeding the crows in the orchard. No two say the same thing; none of them repeats a quest
giver's words.

**Citizens.** A Citizen is the owner's name (not a class) for a Beginner of level 11 or more who has never left the
island: no family picked and never taken the ferry. The rankings' Beginner section lists them on a list of their own,
**Citizens**. Leaving the island (the ferry) takes a character off it for good.

**The Drowned Vault (secret dungeon, Citizens of level 15 and over).**

- **Where:** at the island's far end from Tidewick, the Shrine Ruins (three maps away by either road). The way in
  is a crack behind the altar, an action spot like the island's other secrets. No map shows it, and no marker or
  minimap mark points to it.
- **Who may enter:** a Citizen of level 15 or more. Anyone else is told only "The stones here are cold. Nothing more."
  A character who has left the island can never enter, whatever its level.
- **The map:** sandstone halls under the sea, a maze. The walls are cliffs (the sand cliffs of the LPC cliff
  pack, `LPC_cliffs_sand`), with narrow passages, dead ends, two loops and pools of seawater. The maze leads to one big
  room at the far end, the boss's hall, with a sunken floor, shallow water and broken pillars. Low blue-green light,
  drifting motes, dripping water.
- **Monsters:** ocean-themed, levels 16 to 20, in the maze's halls, fewer in the passages (from the credited monster
  packs: crabs, eels and sea serpents, jellyfish, drowned sailors, slimes of brine). They fight back (not passive, unlike
  the island's fields).
- **The boss:** level 25, in the big room, one at a time. It comes back **4 hours** after it falls. Its drops are
  better than anything else on the island.
- **The Tidecaller's Hymn (a later extra):** a party skill book the boss drops at a very low rate. The skill raises
  the EXP the whole party earns while it lasts, a little more for each member (small steps, a few percent per
  member, for a few minutes, with a long wait between casts). It is learned at level 25 by anyone, not only
  Citizens, and the book can be traded. It gives a Beginner who stays on the island a reason to stay longer, and
  Citizens something worth staying for.
- **Engine needs:** an entry condition on a secret door (level, job, and "never left the island"), a record that a
  character left the island, and the Citizens list in the rankings.

### A5. Aurenhold (north): teal and white, lakes, pines, white stone

**`aur.candlemere` Candlemere** (capital, 64 × 56, Home)

- **Look:**
  - A white city on terraces round a fjord lake.
  - Waterfalls pour down the west cliffs.
  - White stone streets are lit by lamp posts; blue-grey slate roofs; conifers on the cliffs.
  - The Shard Cathedral stands on an island in the lake, reached by a bridge.
- **Atmosphere:** a cool morning (sun at 120°, elevation 40°); fog `#d4e4ea`, with heavy mist at the falls; light shafts; lamps glow all day; medium depth blur.
- **Districts:** the Lake Docks (west, where the ferry lands), Lamp Street and Lamp Square (middle), Market Row (south), the Halls Terrace (east), Cathedral Isle (north, the respawn at its steps) and the East Gate with the taxi stand.
- **Interiors:**
  - Shard Cathedral (40×48): the showcase, with stained glass, light shafts and the dimming shard on the altar.
  - Lantern Order Keep 28×20.
  - Five family halls (24×18 each): the Shieldhall, the Starlit Library, the Bow Lodge, the Quiet House and the Shard Chapel.
  - The Great Forge, the Inn and storage, and the Auction and Guild Hall.
- **Portals:** the East Gate to Shorelight; the taxi to Pinefall and Greywatch.

| Map                                 | Band, PvP      | Size    | Look and atmosphere                                                                                                                                          | Spots                                                                 | Gathering                                  | Portals                                                                                                               |
| ----------------------------------- | -------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `aur.shorelight` Shorelight Meadow  | 10-12, Safe    | 128×96  | lakeshore meadow, reeds, rowboats, fishers' huts, walls, the lake to the north                                                                               | Ferry Lane, Reedbank, Stonefold (the raven nest crag)                 | Lakebell 6, Pine Log 4                     | W Candlemere, S Bellheather                                                                                           |
| `aur.bellheather` Bellheather Downs | 12-15, Safe    | 136×104 | purple heather hills, standing stones, a ruined fold, windy tors                                                                                             | Shepherd's Fold, Standing Stones, Windy Tor                           | Lakebell 5, Iron Ore 5                     | N Shorelight, S Whisperpine                                                                                           |
| `aur.whisperpine` Whisperpine Wood  | 15-20, Open    | 152×120 | autumn pines, a lumber camp and sawmill, the lake's dark north arm with the mine adit and crane; low sun, falling leaves                                     | Lumber Camp, Needle Hollow, Wolf Ridge; the Minehead                  | Pine Log 8, Iron Ore 5, Lakebell 3         | N Bellheather, S Pinefall, the adit to `dgn.lakemine`                                                                 |
| `aur.pinefall` Pinefall (town)      | 20-30, Guarded | 56×64   | timber and mining on cliff stairs beside a tall waterfall; the sawmill and water wheel; a frozen waterfall on the top terrace; heavy mist, strong depth blur | Lower Gate, Mill Terrace (shops, lodge and respawn, taxi), Upper Adit |                                            | S Whisperpine, W Sawtooth, E Mossback, N Hornfell, the Upper Adit to `dgn.rimefall`, taxi to Candlemere and Greywatch |
| `aur.sawtooth` Sawtooth Ridge       | 20-23, Open    | 144×112 | sharp dark cliffs, rope bridges, spoil heaps, a goblin scrap camp with campfires                                                                             | Spoil Heaps, Goblin Scrapyard, Bear Crags                             | Silver Ore 6, Mossy Pine 3                 | E Pinefall                                                                                                            |
| `aur.mossback` Mossback Hollow      | 23-26, Open    | 144×120 | ancient moss forest, giant stumps, a faun glade ring of old columns; green fog, fireflies, light shafts                                                      | Moss Steps, Faun Glade, Elder Grove                                   | Mossy Pine 7, Frostmint 4                  | W Pinefall                                                                                                            |
| `aur.hornfell` Hornfell Pass        | 26-30, Open    | 160×128 | a pass climbing from autumn into snow, a watchtower ruin, a boulder field den; long shadows, light snow                                                      | Lower Pass, Minotaur Steps, Ironhide's Den                            | Silver Ore 6, Frostmint 4                  | S Pinefall, N Greyfen                                                                                                 |
| `aur.greyfen` Greyfen Moors         | 30-35, Open    | 160×128 | grey-green moor, bog pools, peat cuttings, a half-sunken chapel, ash creeping in; heavy fog `#a3aeab`                                                        | Peat Cuttings, Sunken Chapel, Fenhowl Rise                            | Fen Lotus 6, Greysteel Ore 3               | S Hornfell, E Highcairn                                                                                               |
| `aur.highcairn` Highcairn           | 35-40, Open    | 168×128 | a snowbound high moor, frozen tarns, cairns, giants' stones, a frost gate; very low sun, heavy snow, bloom                                                   | Tarn Shore, Cairn Field, Frostgate                                    | Greysteel Ore 5, Cairn Pine 5, Fen Lotus 2 | W Greyfen, S Greywatch                                                                                                |
| `aur.greywatch` Greywatch (camp)    | 30-40, Guarded | 40×32   | a palisade fort on a grey hill, a watchtower, braziers; ash motes                                                                                            |                                                                       |                                            | N Highcairn, S gate to `ash.smoulder`, taxi to Candlemere and Pinefall                                                |

Pinefall's interiors are the Mine Office, the Lodge (inn and storage) and the Infirmary.

| Monster                         | Art                              | Lv  | Behaviour                            | Count | Notable drop                               |
| ------------------------------- | -------------------------------- | --- | ------------------------------------ | ----- | ------------------------------------------ |
| **Shorelight**                  |                                  |     |                                      |       |                                            |
| Russet Fox                      | `fox-wolf-pack-rework`           | 10  | fast                                 | 16    | Fox Pelt                                   |
| Lake Raven                      | `lpc-raven-and-seagull` raven    | 11  | fast                                 | 14    | Raven Feather; Star-glass Flake (quest)    |
| Highland Goat                   | `lpc-goat`                       | 12  | m.charge                             | 14    | Goat Horn                                  |
| **Old Shagmane** (mini)         | goat 1.5×                        | 13  | m.charge, m.slam                     | 1     | Shagmane Wool                              |
| **Bellheather**                 |                                  |     |                                      |       |                                            |
| Downs Ram                       | `lpc-style-ram-male-sheep`       | 13  | sturdy; m.charge when hit            | 16    | Ram Horn; Raw Wool                         |
| Silver Fox                      | fox (bright)                     | 14  | fast                                 | 14    | Silver Pelt                                |
| Heather Stag                    | `lpc-animals-2022` deer          | 15  | flees 40% then returns               | 12    | Stag Antler                                |
| **Old Greyhorn** (mini)         | ram 1.5×                         | 16  | m.charge twice                       | 1     | Greyhorn Horn                              |
| **Whisperpine**                 |                                  |     |                                      |       |                                            |
| Pine Boar                       | `pigs-rework-stendhal` boar      | 15  | m.charge when hit                    | 16    | Boar Hide                                  |
| Lake Beaver                     | `beaver-stendhal`                | 16  | slow                                 | 12    | Beaver Pelt                                |
| Whisperpine Wolf                | `lpc-wolf-animation` grey        | 17  | pack 3                               | 18    | Wolf Fang                                  |
| Timber Wolf                     | wolf, brown                      | 19  | pack 3, fast                         | 14    | Wolf Fang; Thick Pelt                      |
| **Packmother Frost** (mini)     | wolf, white 1.4×                 | 21  | m.charge; m.call 2 wolves at 50%     | 1     | Frost Pelt                                 |
| **Sawtooth**                    |                                  |     |                                      |       |                                            |
| Ridge Goblin                    | `lpc-goblin` sword               | 20  | pack 3                               | 18    | Goblin Scrap; Rime Crystal (quest)         |
| Goblin Slinger                  | `lpc-goblin`                     | 22  | ranged keep 120; m.throw             | 14    | Goblin Pouch                               |
| Ridge Bear                      | `lpc-animals-2022` black bear    | 23  | sturdy; m.slam                       | 10    | Bear Claw                                  |
| **Scrapjaw the Foreman** (mini) | goblin 1.3×, rust tint           | 24  | m.cleave; m.call 3 at 50%            | 1     | Foreman's Hammerhead                       |
| **Mossback**                    |                                  |     |                                      |       |                                            |
| Seedspitter Ent                 | `ents` Plant Ent                 | 23  | ranged keep 140, slow; m.throw       | 16    | Ent Sap; Frozen Sap (quest)                |
| Faun Piper                      | `lpc-faun-and-minotaur` faun     | 24  | caster; m.ring (sleep)               | 14    | Faun Horn                                  |
| Mossback Ent                    | `ents` Tree Ent                  | 25  | sturdy, slow; m.cleave               | 10    | Mossy Bark                                 |
| **Elder Rootwarden** (mini)     | Tree Ent 1.4×                    | 27  | m.cleave; m.ring (root) on 2 players | 1     | Rootwarden Heartwood                       |
| **Hornfell**                    |                                  |     |                                      |       |                                            |
| Hornfell Minotaur               | `lpc-faun-and-minotaur` minotaur | 27  | m.charge                             | 16    | Minotaur Horn                              |
| Pass Grizzly                    | `lpc-animals-2022` grizzly       | 28  | sturdy; m.slam                       | 12    | Grizzly Pelt                               |
| Ironbrow Minotaur               | muscular minotaur                | 29  | sturdy; m.slam                       | 12    | Ironbrow Horn                              |
| **Bullhorn the Elder** (mini)   | muscular minotaur 1.3×           | 30  | m.charge then m.slam                 | 1     | Elder Horn                                 |
| **Greyfen**                     |                                  |     |                                      |       |                                            |
| Greyfen Wolfman                 | `lpc-wolfman` Gray               | 31  | pack 3                               | 18    | Wolfman Claw; Sun-forged Spearhead (quest) |
| Moor Outrider                   | `lpc-centaur-walk-cycle`         | 33  | ranged keep 160; m.throw (arrow)     | 12    | Centaur Bowstring                          |
| Bog Watcher                     | `observers` young                | 34  | caster; m.beam                       | 12    | Watcher Lens                               |
| **Fenhowl** (mini)              | wolfman White 1.3×               | 36  | m.charge; m.call 2 at 50%            | 1     | Fenhowl Pelt                               |
| **Highcairn**                   |                                  |     |                                      |       |                                            |
| Black Wolfman                   | `lpc-wolfman` Black              | 36  | pack 3, fast                         | 16    | Dark Fur                                   |
| Rimehorn Minotaur               | `minotaur-with-axe` frost        | 37  | sturdy; m.cleave                     | 12    | Frost Axehead                              |
| Elder Watcher                   | `observers` elder                | 38  | caster; m.beam, m.bolt frost         | 10    | Elder Lens                                 |
| **The Cairnbreaker** (mini)     | frost minotaur 1.4×              | 40  | m.cleave twice, m.slam               | 1     | Cairnbreaker Axe                           |

The field boss Old Ironhide is in section A9.

### A6. Solmara (south): crimson and gold, sun coast, savanna, jungle ruins

**`sol.saffron` Port Saffron** (capital, 64 × 56, Home)

- **Look:** a harbour bazaar of domes and arches on sand; red and blue awnings; lamp posts on every street (the "thousand lamps"); palms and a sea wall.
- **Atmosphere:** sun from the south at elevation 60°; warm haze `#f2dcb3`; warm shafts; lamp pools; dust motes.
- **Districts:** the Saffron Quay (south, where the ferry lands), the Lighthouse Plaza (respawn) by the Grand Bazaar, the Lamp Quarter (the Lantern Steps and the Lampwrights' Hall), the Halls Arcade, and the Sun Gate with the taxi stand.
- **Interiors:**
  - Lampwrights' Hall (40×40): the showcase, with rows of glowing lamps, many dark.
  - The core registry.
  - Five family halls: the Bronze Yard, the Sun Observatory, the Caravan Bowyers, the Velvet Arcade and the Sun Chapel.
  - The Sun Forge, the Inn and storage, and the Auction and Guild Dome.

| Map                                | Band, PvP      | Size    | Look and atmosphere                                                                                                                     | Spots                                                  | Gathering                                           | Portals                                                                                                   |
| ---------------------------------- | -------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `sol.strand` Saffron Strand        | 10-12, Safe    | 128×96  | golden beach, palm rows, drying nets, rock pools, salt pans                                                                             | Net Drying, Palm Row, Rock Pools (the gull nest cliff) | Saffron Thread 6, Strand Shell 4                    | W Port Saffron, E Shellback                                                                               |
| `sol.shellback` Shellback Shallows | 12-15, Safe    | 136×104 | tidal flats, lagoons, a wrecked galley, palm islets, glassed dunes                                                                      | Wreck Flats, the Lagoon, Palm Islets                   | Saffron Thread 5, Sun-glass Shard 5                 | W Strand, N Savanna                                                                                       |
| `sol.savanna` Sunscorch Savanna    | 15-20, Open    | 152×120 | golden grass, baobabs, a dry riverbed of shells, granite kopjes, sea cliffs with the grotto mouth                                       | Baobab Flats, Dry Riverbed, the Kopjes                 | Strand Shell 8, Sun-glass Shard 5, Saffron Thread 3 | S Shellback, N Ochre Well, the cliff cave to `dgn.tidegrotto`                                             |
| `sol.ochrewell` Ochre Well (town)  | 20-30, Guarded | 60×56   | a palm-ringed pool under baobabs, caravan wagons, awnings, the jungle edge, a dig site on a ruin terrace; warm evening light, fireflies |                                                        |                                                     | S Savanna, W Tusk, E Bloomrot, N Scutewater, the Dig to `dgn.suntemple`, taxi to Port Saffron and Sunpost |
| `sol.tusk` Tusk Thicket            | 20-23, Open    | 144×112 | jungle edge, mud wallows, a boarman stockade with campfires, a glassed clearing                                                         | the Wallows, the Stockade, Tusk Trail                  | Clear Sun-glass 6, Pearl Mussel 3                   | E Ochre Well                                                                                              |
| `sol.bloomrot` Bloomrot Jungle     | 23-26, Open    | 144×120 | giant trees, plants and fungi, vine-choked ruins with glowing glyphs, a naga shrine; heavy green fog, fireflies                         | Vine Steps, Glyph Court, Naga Shrine                   | Pearl Mussel 7, Ember Pepper 4                      | W Ochre Well                                                                                              |
| `sol.scutewater` Scutewater Delta  | 26-30, Open    | 160×128 | brackish channels, mudbanks, reed beds, stilt huts, baobab islets                                                                       | Reed Channels, Mudbanks, the Wallow                    | Clear Sun-glass 6, Ember Pepper 4                   | S Ochre Well, N Aqueduct                                                                                  |
| `sol.aqueduct` Broken Aqueduct     | 30-35, Open    | 160×128 | dry red hills, a broken aqueduct and baths, glowing heat cracks, ash drifting in                                                        | Aqueduct Arches, Old Baths, Cracked Heights            | Dune Sage 6, Molten Sun-glass 3                     | S Scutewater, E Dunes                                                                                     |
| `sol.dunes` Glass Dunes            | 35-40, Open    | 168×128 | high dunes, giant rib cages, towers of sun-glass, half-buried columns; blinding sun, bloom                                              | Rib Hollows, Glass Towers, Sunpost Road                | Molten Sun-glass 5, Fossil Shell 5, Dune Sage 2     | W Aqueduct, N Sunpost                                                                                     |
| `sol.sunpost` Sunpost (camp)       | 30-40, Guarded | 40×32   | a walled post of ruin stone, awnings, braziers, supply jars                                                                             |                                                        |                                                     | S Dunes, N gate to `ash.cinder`, taxi to Port Saffron and Ochre Well                                      |

Ochre Well's interiors are the Caravanserai (inn and storage), the Scholars' House and the healer's tent.

| Monster                         | Art                                      | Lv  | Behaviour                                  | Count | Notable drop                             |
| ------------------------------- | ---------------------------------------- | --- | ------------------------------------------ | ----- | ---------------------------------------- |
| **Strand**                      |                                          |     |                                            |       |                                          |
| Strand Adder                    | `lpc-monsters` (lpc) snake               | 10  | melee                                      | 16    | Snakeskin                                |
| Harbour Gull                    | `lpc-raven-and-seagull` gull             | 11  | fast                                       | 14    | Gull Feather; Core Shard (quest)         |
| Strand Ray                      | `stingray-sprite-animated-4-directional` | 12  | m.spit                                     | 14    | Ray Barb                                 |
| **Old Flatback** (mini)         | ray 1.5×                                 | 13  | m.charge, m.slam                           | 1     | Flatback Barb                            |
| **Shellback**                   |                                          |     |                                            |       |                                          |
| Palm Monkey                     | `stendhal-animals` monkey                | 13  | ranged keep 100; m.throw (coconut)         | 16    | Monkey Fur                               |
| Sand Burrower                   | `lpc-monsters` (lpc) big worm            | 14  | sturdy, slow                               | 14    | Burrower Hide                            |
| Sea Eagle                       | `lpc-birds` (lpc) eagle                  | 15  | fast; m.charge (dive)                      | 12    | Eagle Feather                            |
| **Old Coconut** (mini)          | monkey 1.6×                              | 16  | m.throw ×3 in a fan                        | 1     | Golden Coconut                           |
| **Savanna**                     |                                          |     |                                            |       |                                          |
| Sunhood Cobra                   | `king-cobra-stendhal` red                | 15  | ranged keep 100; m.spit                    | 16    | Cobra Venom                              |
| Ochre Centipede                 | `lpc-centipede`                          | 16  | slow                                       | 12    | Chitin Plate                             |
| Savanna Bull                    | `lpc-bull`                               | 17  | sturdy; m.charge when hit                  | 18    | Bull Horn                                |
| Maned Lion                      | `lpc-animals-2022` lion, lioness         | 19  | pack 3 (1 lion, 2 lionesses), fast         | 14    | Lion Fang                                |
| **Queen of the Kopjes** (mini)  | lioness 1.4×                             | 21  | m.charge; m.call 2 at 50%                  | 1     | Queen's Mane                             |
| **Tusk Thicket**                |                                          |     |                                            |       |                                          |
| Boarman Raider                  | `lpc-boarman` (lpc)                      | 20  | pack 3                                     | 18    | Tusk Charm; Drained Sun-glass (quest)    |
| Boarman Hurler                  | `lpc-boarman` (lpc)                      | 22  | ranged keep 140; m.throw (javelin)         | 14    | Crude Javelin                            |
| Wild Tusker                     | `lpc-wild-boar` (lpc)                    | 23  | sturdy; m.charge                           | 10    | Rough Hide                               |
| **Ironback** (mini)             | wild boar with armour layers, 1.3×       | 24  | m.charge twice, m.slam                     | 1     | Ironback Plate                           |
| **Bloomrot**                    |                                          |     |                                            |       |                                          |
| Man-eater Bloom                 | `lpc-monsters` (lpc) man-eater flower    | 23  | stationary, ranged; m.spit                 | 16    | Bloom Nectar                             |
| Naga Seer                       | `nagas-bleutailfly` high naga            | 24  | caster; m.ring (poison)                    | 14    | Naga Scale                               |
| Armed Naga                      | `nagas-bleutailfly` armed naga           | 25  | sturdy; m.cleave                           | 10    | Trident Head                             |
| **The Coiled Matron** (mini)    | naga 1.5×                                | 27  | m.cleave; m.call 2 Seers at 50%            | 1     | Matron's Scale                           |
| **Scutewater**                  |                                          |     |                                            |       |                                          |
| Reed Tiger                      | `stendhal-animals` tiger                 | 27  | fast; m.charge (pounce)                    | 16    | Tiger Fang                               |
| Delta Crocodile                 | `crocodile-bleutailfly`                  | 28  | sturdy; m.lunge                            | 12    | Croc Scale                               |
| Delta Tusker                    | `elephant-rework-stendhal`               | 29  | sturdy; m.slam                             | 12    | Tusker Hide                              |
| **Grey Tusker** (mini)          | elephant 1.3×                            | 30  | m.charge then m.slam                       | 1     | Grey Tusk                                |
| **Aqueduct**                    |                                          |     |                                            |       |                                          |
| Ruin Brute                      | `muscleman-ogre-minotaur-reemax` viking  | 31  | pack 3                                     | 18    | Brute Hide; Frost-forged Axehead (quest) |
| Ember Imp                       | `lpc-imp-2` red                          | 33  | ranged keep 140; m.throw (ember)           | 12    | Imp Horn                                 |
| Imp Hexer                       | `lpc-imp-2` blue                         | 34  | caster; m.beam fire, m.ring burn           | 12    | Hexed Coal                               |
| **The Aqueduct Warlord** (mini) | viking 1.4×                              | 36  | m.charge; m.call 2 at 50%                  | 1     | Warlord's Helm                           |
| **Glass Dunes**                 |                                          |     |                                            |       |                                          |
| Glass Imp                       | `lpc-imp-2` green                        | 36  | pack 3, fast                               | 16    | Glass Grit; Stolen Lamp-glass (quest)    |
| Lava Minotaur                   | `minotaur-with-axe` lava                 | 37  | sturdy; m.cleave                           | 12    | Molten Axehead                           |
| Boulder Ogre                    | muscleman minotaur                       | 38  | ranged keep 160, slow; m.boulder           | 10    | Ogre Tusk                                |
| **Cinderhorn** (mini)           | lava minotaur 1.4×                       | 40  | m.cleave twice; m.ring (burn) on 2 players | 1     | Cinderhorn Axe                           |

The field boss Mother Scute is in section A9.

### A7. The Ashfen (shared, 31-40, Open, aggressive packs)

- **Look:** grey fog, drifting embers, dead trees, grave markers, glowing star-glass, the bones of old battles. The two edge fields have the same roster and are joined only through the Starscar. That puts the Barrow door, the richest star-glass and the Wyrm in one contested centre.
- **Walk parity:** it is 8 map changes from each capital to its camp, and 2 more to the Starscar.

| Map                                          | Band  | Size    | Look                                                                                                               | Spots                                                 | Gathering                                                                            | Portals                                        |
| -------------------------------------------- | ----- | ------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `ash.smoulder` Smoulder Marsh (by Greywatch) | 31-36 | 168×128 | burned bog, black pines, a burnt bridge, a field of old graves; fog `#8f9692`, heavy                               | the Burnt Bridge, the Black Pines, the Old Milestone  | Star-glass 5, Ashbloom 4                                                             | Greywatch, E Starscar                          |
| `ash.cinder` Cinder Flats (by Sunpost)       | 31-36 | 168×128 | glassed ash plain, charred wagons, a dry ford, old graves; fog `#9a9088`, heavy                                    | the Glass Ford, the Charred Wagons, the Sun Milestone | Star-glass 5, Ashbloom 4                                                             | Sunpost, W Starscar                            |
| `ash.starscar` The Starscar                  | 36-40 | 176×144 | the crater where the star struck, a rim of star-glass spikes, the Barrow door at the heart; embers, cold blue glow | the Rim, the Grave Rings, the Heart (the door)        | Star-glass 10, Ashbloom 4, Great Star-glass 2 (30 min respawn, announced to the map) | W Smoulder, E Cinder, the door to `dgn.barrow` |

| Monster                                   | Art                                                   | Lv  | Behaviour                                          | Count | Notable drop              |
| ----------------------------------------- | ----------------------------------------------------- | --- | -------------------------------------------------- | ----- | ------------------------- |
| **Smoulder Marsh and Cinder Flats**       |                                                       |     |                                                    |       |                           |
| Ash Skeleton                              | `lpc-skeleton`                                        | 32  | pack 3: blade, bow (m.throw), mage (m.bolt shadow) | 18    | Ashen Bone                |
| Bog Ectoplasm                             | `animated-filthy-ectoplasm`                           | 33  | caster, pack 3; m.bolt ooze (poison)               | 15    | Foul Ichor                |
| Ashbound Zombie                           | `zombie-and-skeleton-32x48-reemax`                    | 34  | pack 4, slow                                       | 16    | Grave Cloth               |
| Mire Hulk / Cinder Hulk                   | `muscleman-ogre-minotaur-reemax` bigzombie            | 35  | sturdy; m.slam                                     | 8     | Hulk Hide                 |
| **The Gravewarden** (mini, one per field) | `skeletons-rework-stendhal` warrior 1.4×              | 37  | m.cleave; m.call 3 skeletons at 50%                | 1     | Warden's Sigil            |
| **The Starscar**                          |                                                       |     |                                                    |       |                           |
| Horned Skeleton                           | `skeletons-rework-stendhal` demon                     | 37  | pack 3                                             | 18    | Ashen Bone                |
| Ash Shade                                 | `unsealed-ghost`                                      | 37  | caster; m.bolt shadow                              | 14    | Ghost Wisp                |
| Barrow Caller                             | `lpc-necromancer-sprite`                              | 38  | caster; m.ring (curse); m.call 2 skeletons         | 8     | Caller's Charm            |
| Fallen Fencer                             | `lich-death-knight-and-fallen-warrior` fallen warrior | 38  | sturdy, alone                                      | 8     | Fencer's Hilt             |
| Lurking Grue                              | `grue`                                                | 39  | ambush                                             | 8     | Grue Shadow               |
| Ashen Courier                             | `unsealed-ghost`, grey tint                           | 37  | flees 50%, fast                                    | 6     | Courier's Satchel (quest) |
| **Ash Revenant** (mini, 3, one per spot)  | warrior skeleton 1.5×                                 | 40  | m.charge; m.slam                                   | 3     | Revenant Heart            |

The Wartotaur and the Twinhead Wyrm are in section A9.

### A8. Twin check (fairness)

| Role                   | Aurenhold                                | Solmara                            | The same                                           |
| ---------------------- | ---------------------------------------- | ---------------------------------- | -------------------------------------------------- |
| Safe 10-12             | Shorelight: melee, fast, charger         | Strand: melee, fast, poison        | 3 kinds, 44 monsters, mini at 13                   |
| Safe 12-15             | Bellheather: sturdy charger, fast, fleer | Shellback: ranged, sturdy, diver   | 3 kinds, 42 monsters, mini at 16                   |
| 15-20 and dungeon door | Whisperpine (Old Lake Mine)              | Savanna (Tidegrotto)               | 4 kinds incl. a pack of 3, 60 monsters, mini at 21 |
| 20-23                  | Sawtooth: pack melee, ranged, sturdy     | Tusk: pack melee, ranged, sturdy   | 42 monsters, mini at 24                            |
| 23-26                  | Mossback: ranged, caster, sturdy         | Bloomrot: ranged, caster, sturdy   | 40 monsters, mini at 27                            |
| 26-30 and field boss   | Hornfell (Old Ironhide)                  | Scutewater (Mother Scute)          | 40 monsters, mini at 30, boss at 28                |
| 30-35                  | Greyfen: pack, ranged, caster            | Aqueduct: pack, ranged, caster     | 42 monsters, mini at 36                            |
| 35-40                  | Highcairn: pack, sturdy cleave, caster   | Dunes: pack, sturdy cleave, ranged | 38 monsters, mini at 40                            |

Gathering nodes are equal by role in each band. Check fairness in play by comparing kills per level and the walk time from the capital to each spot.

### A9. Bosses

Shouts are text keys shown over the boss and in map chat. Warnings are engine-drawn shapes.

**Hollowbough** (the Orchard Heart; island boss, level 10)

- **Art:** `treant-monster-reemax`, drawn 2×.
- **HP:** about 5,200 (×100): about 2.5 minutes for a lone level 10, under a minute for 3 players.
- **Fight:** passive until hit; reset 10 s. Warnings 1.4 s.

| Phase | HP     | Attacks                                                                                    | Shout                              |
| ----- | ------ | ------------------------------------------------------------------------------------------ | ---------------------------------- |
| 1     | 100-60 | Branch Sweep: cone 120°, r 140, knockback. Root Snare: ring under a player, root 1.5 s.    | "The old tree groans awake."       |
| 2     | 60-25  | m.call 4 Ash Slimes at 60% and 4 more at 40%. Ash Cloud: 3 circles r 80 that burn for 4 s. | "Grey dust pours from the bark!"   |
| 3     | 25-0   | Withered: grey tint, attack speed +30%, Branch Sweep twice in a row.                       | "Hollowbough thrashes in the ash!" |

- **On death:** an event swaps the grey ground and pale trees back to green, and Kichi sneezes at the ash (K8).
- **Drops:** Hollow Heartwood (story); Heartwood Ring 30%; island gear at Magic 10% each.

**Old Ironhide** (Hornfell Pass) and **Mother Scute** (Scutewater Delta): kingdom field bosses, twins.

- **Level and HP:** level 28; about 1,022,000 HP (×400). A party of 6 at level 28 kills one in about 5 minutes.
- **Spawn:** 2 h after death plus a 0-60 min window, at 1 of 3 spots in the field. The map gets a shout 1 minute before.
- **Fight:** aggressive once spawned; `reset_ms` 10000; enrage at 10 min (damage +50%). Warnings 1.0 s.
- **Rewards:** every helper gets 3 Hunt Tokens and the quest item. Ground loot goes to the top-damage party first.
- **Art:** Ironhide is the `lpc-animals-2022` grizzly, drawn 2.2×. Scute is `crocodile-bleutailfly`, drawn 2.2×.

| Phase      | Old Ironhide                                                                                                                                        | Mother Scute                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 (100-50) | Maul (cone 90°, r 128, heavy); Rear and Slam (r 128, knockback); Charge (a 400 px line at the farthest player). "A huge bear rises from the rocks!" | Jaw Snap (cone 90°, heavy); Tail Lash (rear cone, knockback); Death Roll (a 300 px dash, then a spin r 96). "The mud stirs. Something vast is coming."                              |
| 2 (50-20)  | Roar (r 200, stun 1 s, 1.2 s warning), then m.call 2 Pass Grizzlies. "Old Ironhide roars!"                                                          | Submerge: untargetable for 6 s; ripples mark where she surfaces, and Burst hits r 128 there. Then m.call 3 hatchlings (crocodile 0.6×, swarm). "Mother Scute sinks into the water!" |
| 3 (20-0)   | Frenzy: speed +20%, Maul twice, a Charge every 12 s. "Old Ironhide goes wild!"                                                                      | Frenzy: speed +20%, Jaw Snap twice, a Death Roll every 12 s. "Mother Scute thrashes in fury!"                                                                                       |

**The Wartotaur** (Ashfen, level 35)

- **Art and HP:** `wartotaur-4-directions`, drawn 1.25×. About 2,990,000 HP: 10 players at level 35 in about 5 minutes.
- **Spawn:** every 3 h plus a 0-30 min window. It rotates through 4 spots in a public order (Smoulder north, Cinder south, Smoulder east, Cinder west), so each side has home ground half the time.
- **Fight:** aggressive; enrage at 12 min. Warnings 0.8 s.
  - Phase 1 (100-50): Axe Cleave (cone 120°, r 160, heavy); Gore Charge (a 400 px line); War Stomp (3 rings spreading out, step through the gaps). "War drums in the ash! The Wartotaur comes."
  - Phase 2 (50-0): Bloodrage (attack speed +25%), plus Whirl (r 160) every 15 s. "The Wartotaur bellows in bloodrage!"

**The Twinhead Wyrm** (Ashfen, level 40)

- **Art and HP:** the twin-headed dragon in `flying-dragon-rework`, blue, drawn 1.5×. About 14,500,000 HP: 25 to 30 players at levels 38 to 40 in about 7 minutes.
- **Spawn:** twice a day at public times, proposed 19:00 and 01:00 UTC. World chat warns 15 minutes before. It uses 4 spots on the Starscar rim, 2 near each camp, in turn.
- **Fight:** aggressive; hard enrage at 20 min (damage +100%). One HP bar: the heads are attack patterns, not separate parts. Warnings 0.8 s.

| Phase      | Attacks                                                                                                                                                                                                                          | Shout                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1 (100-60) | Frost Breath (left head: cone 60°, r 400, leaves frost ground that stuns 1 s on entry) and Fire Breath (right head: the same cone, leaves fire circles for 6 s), by turns. Wing Gust (r 200, knockback). Tail Sweep (rear cone). | "Two heads rise over the Starscar!"       |
| 2 (60-30)  | Every 45 s it rises: untargetable for 8 s while Ember Rain drops 6 circles r 96 under players.                                                                                                                                   | "The Wyrm takes to the sky! Embers fall!" |
| 3 (30-0)   | Twin Breath every 12 s: both cones 90° apart with a safe lane between them, warned together.                                                                                                                                     | "Frost and fire as one!"                  |

**Shared field boss rewards** (your field-bosses answer):

- Every helper of either side gets tokens: 3 Wartotaur Tokens, or 5 Wyrm Tokens.
- The winning side is the faction that dealt the most damage. Wartotaur win: +5% EXP in the Ashfen for 1 hour, plus honor. Wyrm win: +10% EXP and drops for every online player of that side for 1 hour, 5 more Wyrm Tokens for each helper of that side, plus honor.

### A10. Dungeons

**Every dungeon:**

- One big instanced map with a fork. Each branch ends at a mini-boss, who drops a key or a seal. Both open the final boss. A bigger party can split up.
- Aggressive monsters that do not respawn.
- An hour on the clock. Dying puts you back at the entry hall while the hour runs.
- **Weekly cleared runs:** 7 for the 10-20 dungeons, 5 for the 20-30 dungeons, 3 for the Barrow.
- The two kingdoms' dungeons match in length, layout and rewards, with their own art and fights.

| Dungeon                                                          | Door and entry                                                                                                                | Size and look                                                                                                  | Plan                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dgn.lakemine` Old Lake Mine (Aurenhold 15-20; solo or 1-3)      | the Whisperpine adit; level 15 with AU-04 done, or level 18                                                                   | 96×80; mine tunnels, cranes and carts, old lanterns, flooded galleries, a web nest; fog `#1d2630`              | Adit Hall, then the Old Lift fork: A, the Flooded Gallery (Maddoc, the Gallery Key); B, the Deep Seam (the Seam Guardian, the Seam Key); then the Webmother's Nest (24×24)                                                                                          |
| `dgn.tidegrotto` Tidegrotto (Solmara 15-20; solo or 1-3)         | the Savanna sea cliff; level 15 with SO-04 done, or level 18                                                                  | 96×80; a sea cave of wet rock, tide channels, smugglers' crates, a rotten dock, daylight shafts; fog `#1e3a40` | Smugglers' Landing, then the Tide Bell fork: A, the Smugglers' Dock (Quartermaster Hesk, the Dock Key); B, the Pearl Hollows (Pearlmaw, the Pearl Key); then the King's Pool (24×24, four floor quarters)                                                           |
| `dgn.rimefall` Rimefall Caverns (Aurenhold 25-30; best with 2-4) | behind the frozen falls at Pinefall's Upper Adit; level 25 with the Thaw Lantern (AU-09), or level 28                         | 112×96; ice caves, pale crystals, a frozen miners' camp, grey ash in the ice; strong bloom                     | the Ice Gate, then the Miners' Camp fork: A, the Frozen Adits (Old Whitecoat); B, the Crystal Galleries (the Shard Warden); then the Drained Heart (28×28, a frozen lake)                                                                                           |
| `dgn.suntemple` Buried Sun Temple (Solmara 25-30; best with 2-4) | the Dig at Ochre Well; level 25 with the Sun Key (SO-09), or level 28                                                         | 112×96; sandstone halls, sun glyphs that glow, sarcophagi, light through cracks; fog `#c9a46a`                 | the Dig Shaft, then the Sun Dial fork: A, the Hall of Statues (the Sunstone Guardian); B, the Royal Crypts (the Veiled Queen); then the Sun Chamber (28×28, 3 pillars, 4 sarcophagi)                                                                                |
| `dgn.barrow` The Ash Barrow (shared 35-40; a party of up to 6)   | the Starscar heart; level 35 with AF-04 done, or level 38. Each party gets its own copy, but the doorway is contested ground. | 144×112; a great crypt, grave markers, star-glass in the walls, four great lamps per lamp hall; fog `#3a3a40`  | the Barrow Stair, then the Hall of Lamps (four dim lamps, a gentle preview of the King's mechanic), then the fork: A, the Knights' Ossuary (the Grey Herald); B, the Lightless Pit (Old Grin); then the Crowned Hall (32×32, a lamp in each corner, 8 floor graves) |

| Monster               | Art                                      | Lv  | Behaviour                                                      | Count | Notable drop                             |
| --------------------- | ---------------------------------------- | --- | -------------------------------------------------------------- | ----- | ---------------------------------------- |
| **Old Lake Mine**     |                                          |     |                                                                |       |                                          |
| Mine Rat              | `rodents-rat-rework`                     | 15  | swarm, pack 4                                                  | 24    | Rat Tail                                 |
| Blood Bat             | `bat-rework` red                         | 16  | fast, pack 3                                                   | 18    | Bat Wing                                 |
| Lampwick Thief        | `gremio-del-cazador-...` monster_bandido | 17  | melee; m.throw (dagger)                                        | 16    | Stolen Star-glass, Solmaran Coin (quest) |
| Lakestone Golem       | `lpc-golem`                              | 18  | sturdy, slow; m.slam                                           | 8     | Golem Core                               |
| **Tidegrotto**        |                                          |     |                                                                |       |                                          |
| Grotto Jelly          | `jellyfish-stendhal`                     | 15  | swarm, pack 4; touch poisons                                   | 24    | Jelly Gel                                |
| Grotto Frogman        | `lpc-frogman` frogman_1                  | 16  | pack 3; m.charge (hop)                                         | 18    | Frog Skin                                |
| Grotto Smuggler       | paper doll: bandana and cutlass          | 17  | melee; m.throw (dagger)                                        | 16    | Lamp Core in Aurenhold chain (quest)     |
| Pearl Mimic           | `mimic-stendhal` (closed chest idle)     | 18  | ambush, sturdy                                                 | 8     | Pearl                                    |
| **Rimefall Caverns**  |                                          |     |                                                                |       |                                          |
| Icicle Bat            | `bat-rework`                             | 25  | swarm, pack 4, fast                                            | 24    | Frost Wing                               |
| Rime Sprite           | `ice-elemental-wolfgang-wozniak`         | 26  | caster; m.bolt frost                                           | 16    | Rime Crystal                             |
| Rimefur Bear          | `lpc-animals-2022` polar bear            | 27  | sturdy; m.slam                                                 | 10    | Rimefur Pelt                             |
| Rimebound Miner       | `lpc-zombie`                             | 28  | pack 3, slow (risen miners: a hint of the King)                | 16    | Frozen Pick; Grey Ash                    |
| **Buried Sun Temple** |                                          |     |                                                                |       |                                          |
| Temple Bat            | `lpc-monsters` (lpc) bat                 | 25  | swarm, pack 4, fast                                            | 24    | Bat Wing                                 |
| Temple Cobra          | `king-cobra-stendhal` blue               | 26  | ranged keep 100; m.spit                                        | 16    | Cobra Venom                              |
| Sandstone Sentry      | `animated-statue-calciumtrice`, no moss  | 27  | sturdy; m.slam                                                 | 10    | Sunstone Chip                            |
| Temple Mummy          | `mummies-stendhal` mummy-01              | 28  | pack 3, slow; m.ring (root)                                    | 16    | Burial Linen; Grey Ash                   |
| **Ash Barrow**        |                                          |     |                                                                |       |                                          |
| Barrow Ghoul          | `lpc-zombie`                             | 35  | pack 4, slow                                                   | 24    | Grave Dust                               |
| Barrow Skeleton       | `lpc-skeleton`                           | 36  | pack 3: blade, bow, mage                                       | 24    | Old Bone                                 |
| Filth Wisp            | `animated-filthy-ectoplasm`              | 36  | swarm caster, pack 3; m.bolt ooze                              | 18    | Ectoplasm                                |
| Fallen Warrior        | `lich-death-knight-and-fallen-warrior`   | 37  | sturdy; m.cleave                                               | 10    | Barrow Iron                              |
| Ash Shade             | `unsealed-ghost`                         | 37  | caster; m.bolt shadow                                          | 12    | Shade Wisp                               |
| Barrow Lich           | dead lich from the same pack             | 38  | elite caster, one per wing; m.ring (curse); m.call 2 skeletons | 2     | Lich Dust                                |

**Mini-bosses** (warnings 1.2 s in 10-20, 1.0 s in 20-30, 0.8 s in the Barrow):

| Dungeon          | Mini A                                                                                                                                                 | Mini B                                                                                                                                                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lake Mine (L19)  | **Maddoc the Lampwick** (bandit 1.25×): Dagger Fan, a cone of 5 knives; Smoke Step, vanishing for 2 s and reappearing behind a player at a marked ring | **the Seam Guardian** (golem 1.5×): Rock Slam r 112; Boulder Toss on 2 players                                                                                                                                                                                                                                 |
| Tidegrotto (L19) | **Quartermaster Hesk** (smuggler 1.25×): Cutlass Flurry, a cone of 120°; Powder Keg, r 112 with a 1.5 s fuse                                           | **Pearlmaw** (mimic 1.6×): Chomp, a front cone; Coin Spray, 3 circles r 64                                                                                                                                                                                                                                     |
| Rimefall (L29)   | **Old Whitecoat** (polar bear 1.5×): Maul; Snow Roar, r 200 stun 1 s                                                                                   | **the Shard Warden** (ice elemental 2.5×): Shard Burst, 2 spreading rings; Frost Lance, m.beam                                                                                                                                                                                                                 |
| Sun Temple (L29) | **the Sunstone Guardian** (mossy statue 1.5×): Hammer Quake r 128; Stone Stride, m.charge                                                              | **the Veiled Queen** (mummy-02 1.4×): Grave Wrap root; Curse of Sand, r 112 burning 6 s; m.call 2 at 50%                                                                                                                                                                                                       |
| Barrow (L39)     | **the Grey Herald** (death knight 1.5×; the hooded Grey Stranger unmasked): Rend, a 120° cone; Death Charge, 400 px; m.call 2 Fallen Warriors at 50%   | **Old Grin** (`grue` 1.4×; the sheet swaps from Grue to GrueGrin when attacking and to GrueBloodyGrin below 30%): Lights Out every 25 s, when the pit goes near black for 6 s and only 3 braziers keep light (standing outside stacks shadow damage); Grin, a cone that stuns 1 s; attack speed +30% below 30% |

**Final bosses:**

**The Webmother** (Old Lake Mine, L20)

- **Art:** `lpc-spider` (lpc) spider07, drawn 2×. Her spiderlings are `giant-spider-32x32` (L16, swarm).
- **HP:** about 82,500 (×70): about 5 minutes for a solo at 18, about 2 for 3 players at 17. Enrage at 8 min.
- **Phase 1 (100-50):** Venom Bite, a cone of 90° with 4 s poison. Web Shot, a line that roots for 1.5 s. "Something skitters in the dark above."
- **Phase 2 (50-0):** 4 spiderlings, then 2 every 20 s (6 at most). Web Floor: 3 patches r 96 that root for 1 s every 2 s. "The nest wakes! Webs cover the floor!"
- **Drops:** Webmother Silk.

**King Brackwater** (Tidegrotto, L20)

- **Art:** `lpc-frogman` crown variant, drawn 1.6×.
- **HP and enrage:** the same as the Webmother.
- **Phase 1:** Tongue Pull, a 300 px line that drags a player to him. Belly Slam, r 128 with knockback. "Who dares the King's pool?"
- **Phase 2:** Tide Flood: one floor quarter glows blue (a 2 s warning), then floods for 4 s with damage and a push, the quarters in turn. m.call 3 frogmen at 50% and 2 at 25%. "The tide rises at the King's word!"
- **Drops:** Brackwater Crown Shard.

**The Rime Colossus** (Rimefall, L30)

- **Art:** `lpc-golem-but-white`, drawn 2×.
- **HP:** about 599,000 (×200): about 4 minutes for 4 players at level 28. Enrage at 10 min.
- **Phase 1 (100-30):** Fist Slam, r 96 in front. Freezing Ring, 3 spreading rings that freeze (stun) for 1 s. Ice Spikes, 3 circles under players. "The frozen lake cracks. A giant stands."
- **Phase 2 (at 30%):** he splits into two halves (white golem 1.3×, each with 15% of his max HP, keeping Slam and Ring). They must fall within 10 s of each other, or the fallen half re-forms at 50%. This is a B8.4 phase with 2 adds and an event timer. "The Colossus splits in two!"
- **Drops:** Colossus Core.

**The Sand Djinn** (Sun Temple, L30)

- **Art:** `djinn-stendhal`, drawn 2.2×.
- **HP and enrage:** the same as the Colossus.
- **Phase 1 (100-60):** Fire Bolt, a line at a player. Flame Circle, r 96 burning for 5 s. "Who wakes the bound one?"
- **Phase 2 (60-30):** Sandstorm: the fog thickens to `#b08850` and sand blows. 2 mummies rise every 15 s (4 at most). He blinks between the pillars every 20 s. "Sand, rise! The dead, rise!"
- **Phase 3 (30-0):** Fire Bolt in a 3-way fan, attack speed +30%, and a Flame Circle under every player every 15 s. "The star broke in three... I burn!"
- **Drops:** Djinn Ember; the "three pieces" lore item.

**The Ash-Crowned King** (the Barrow, L40)

- **Art:** see question 5.
- **HP:** about 2,323,000 (×400): 6 to 8 minutes for 6 players at level 38 with a Cleric.
- **Rules:** a 1 s potion wait in the Crowned Hall (your answer allows a short wait in boss rooms). Hard enrage at 15 min.

| Phase      | Attacks                                                                                                                                                                                                                                                                                                                                                                     | Shout                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 1 (100-70) | Sword Sweep: cone 150°, r 160, heavy; the tank holds him. Grave Call every 30 s: 4 floor graves are marked 1.5 s ahead, then 4 skeletons rise.                                                                                                                                                                                                                              | "You walk in my hall, little lights."                     |
| 2 (70-40)  | **Drink the Light**, every 45 s: he channels for 10 s at the centre (it cannot be broken) while the corner lamps go dark one by one. He heals 2% of max HP a second for each dark lamp. A player relights a lamp by standing in its ring for 3 s. If all 4 are dark when the channel ends, he heals 25% and gains +20% damage (this stacks). Grave Call goes on every 40 s. | "Your kingdoms' light tastes sweet. I will drink it all." |
| 3 (40-0)   | 4 Ash Shades come from the walls every 20 s. Sword Sweep twice in a row. Crown Nova: r 200 round him, a 1.0 s warning, boss heavy.                                                                                                                                                                                                                                          | "Rise, all of you! Ash to ash!"                           |

On death his last words name Firstlight Isle (script E10), and the four lamps flare.

### A11. The trials at 30 (11 maps, built once for both kingdoms)

- **Entry:** from the path mentor in the player's capital hall. The maps are `trial.<path>30`, 32 × 24 unless noted.
- **Base look:** the Proving Hall, an old arena under the city: castle floors, a sand pit, columns, braziers and the `gremio-del-cazador` banners. Each trial adds the set dressing it names.
- **Kichi** sits at every exit (AD-4).
- **Rules:** foes are level 30. The lent kit comes from the class blocks. Failing returns you to the hall with a hint; retrying is free; there is no EXP loss.

| Path         | Trial                    | Tests                                                       | Foes (art)                                                                                                                                 | Win                                     | Lose                    |
| ------------ | ------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- | ----------------------- |
| Warden       | the Holding Gate         | holding in Guard; blocks fire Bulwark Slams                 | 4 waves of orcs (`orcs-stendhal`), plus a troll ram-bearer (`trolls`) that must be stunned before the gate                                 | the gate stands after 4 waves (3:00)    | 3 ram hits, or you fall |
| Lancer       | the Shield Line (48×20)  | Momentum and dashes breaking ranks                          | a three-rank shield wall of kobolds with archers behind (`kobolds-dog-soldier-rework`)                                                     | the leader falls (2:30)                 | time runs out           |
| Bloodbinder  | the Red Ring             | the blood price: potions blocked, lifesteal the only heal   | ratfolk waves, then the rat king (`ratfolk-stendhal`)                                                                                      | the rat king falls                      | you fall                |
| Spellweaver  | the Loom Hall            | the right element per target                                | three warded doors; each guardian (`lpc-golem`, `lpc-golem-but-white`, `earth-elemental-remix`) takes one element only, shown by its rune  | three guardians down (3:00)             | time runs out           |
| Skybinder    | the Windward Cliff       | gather and scatter                                          | slimes (`slimes-stendhal`) from four sides; chanters (`1-hour-lpc-enemy`) start a warned cliff-fall that only Gust's knockback cancels     | 80 kills (2:00)                         | 3 chants finish         |
| Chronomancer | the Stopped Clock        | hits that land where foes will be                           | gnome runners (`gnomes-stendhal`) dash at the clock tower; Stasis freezes the fast ones                                                    | 2 or fewer reach the tower (2:30)       | a third reaches it      |
| Galestrider  | the Running Hunt (40×30) | shooting on the move                                        | foxes (`fox-wolf-pack-rework`) and gulls cross a valley while warned rockfalls chase the player                                            | 25 targets (2:00)                       | time runs out           |
| Siegewright  | the Breach               | build, then hold                                            | 60 s to build, then 4 waves of snarfkin (`gork-rework-stendhal-snarfkin`) and a minotaur breaker (`minotaur-stendhal`) at a hole in a wall | fewer than 5 through                    | 5 through               |
| Gloamblade   | the Lampless Street      | Fade; lit lamp squares end stealth                          | kobold watchmen patrol; 3 marked captains (veteran kobolds)                                                                                | 3 marks down with under 3 alarms (3:00) | 3 alarms                |
| Duelist      | the Fencing Yard         | phrases: each guard opens to a different move               | 5 phantom fencers (paper-doll rapier fencers in a ghost tint) in turn                                                                      | 5 down (3:00)                           | time runs out           |
| Chaplain     | the Besieged Chapel      | holy ground under siege; switching between harm and healing | 3 wounded soldiers (NPCs with HP); skeletons (`skeletons-rework-stendhal`) through 3 doors                                                 | 2 or more soldiers alive at 3:00        | 2 soldiers fall         |

### A12. Gathering spots

- **How it works:** a gather takes 2.5 s, is broken by damage, and yields 1 to 3 of the material. A node serves one player at a time.
- **Nodes and levels:**

  | Node tier | Gathering level | EXP per gather | Respawn | Yield |
  | --------- | --------------- | -------------- | ------- | ----- |
  | island    | 1               | 8              | 90 s    | 2-3   |
  | tier 1    | 2               | 12             | 90 s    | 2-3   |
  | tier 2    | 4               | 20             | 120 s   | 1-3   |
  | tier 3    | 6               | 30             | 180 s   | 1-2   |
  | Ashfen    | 8               | 45             | 300 s   | 1-2   |

- **Professions** run from level 1 to 10 in this chapter. Total EXP for each level: 40, 120, 260, 480, 800, 1,250, 1,850, 2,650, 3,700.

| Profession                          | Island                                | Aurenhold 10 / 20 / 30                   | Solmara 10 / 20 / 30                                 | Ashfen                              |
| ----------------------------------- | ------------------------------------- | ---------------------------------------- | ---------------------------------------------------- | ----------------------------------- |
| Herbalism                           | Sunpetal, Dewleaf, Bog Mint, Glowmoss | Lakebell / Frostmint / Fen Lotus         | Saffron Thread / Ember Pepper / Dune Sage            | Ashbloom                            |
| Foraging (wood or shell)            | Driftwood, Tide Shell, Marsh Reed     | Pine Log / Mossy Pine / Cairn Pine       | Strand Shell / Pearl Mussel / Fossil Shell           | none                                |
| Mining (metal or glass)             | Tide Copper (Copper Vein)             | Iron Ore / Silver Ore / Greysteel Ore    | Sun-glass Shard / Clear Sun-glass / Molten Sun-glass | Star-glass; Great Star-glass (rare) |
| Mining find (3%)                    | none                                  | Lake Quartz / Frost Opal / Moor Sapphire | Shore Citrine / Ochre Garnet / Dune Ruby             | none                                |
| Herbalism find (2% on tier 2 and 3) | none                                  | Lightmoss                                | Lightmoss                                            | none                                |
| Food                                | Orchard Apple                         | none                                     | none                                                 | none                                |

**Node art** (objects; nothing drawn in code):

- Herbs: sprigs from the farming tilesets' plants sheet and `lpc-crops`.
- Glowmoss: an emissive moss tile.
- Timber: logs and stumps.
- Shells: from Beach.
- Ore: the ore piles in `lpc-mine`.
- Sun-glass: sand shard rocks with a warm glow.
- Star-glass: the white shard spikes with a cool glow `#bfe8ff`.

### A13. Monster art: import notes

Every pack named above exists on disk. The client's `monsters.json` (B5.9b) wants square frames, four facing rows, and `idle`, `walk`, `attack`, `hurt` and an optional death strip. At import:

- **Pad** non-square frames to a square. Set `size` (how bosses are scaled) and `foot`.
- **One-facing and side-view art** points all four rows at what it has: the slimes, the Capling, the ice elemental, the unsealed ghost, the minotaur with axe (mirrored) and the statue (mirrored).
- **Walk-only sheets:** `attack` replays the walk with the lunge, and `hurt` is one walk frame with the hit flash.
- **Repacks:**
  - `3-4-view-beetle-redshrike`: cut to a grid and key out the white.
  - `lpc-wolf-animation`: front, back and side frames differ in size.
  - `lpc-golem-but-white`: a strip of 63; cut it in `lpc-golem`'s order.
  - `lpc-centipede`: up and down share the vertical rows.
  - `grue`: one still frame per facing; swap sheets for the grin.
- **Death frames.** About 30 sheets have none, and the renderer holds the last pose. Suggest a short fade-and-sink (engine gap 6). LPC monsters use `lpc-monster-death-animations`. Built-in deaths: wither (treant), lie down (2022 bears), hurt row (faun and minotaur), shatter (ice elemental).
- **Recolours,** credited like their source: the tuxedo Kichi (`lpc-cats-and-dogs`) and the grey Ash Slime. Every other variant uses colours already in the packs.
- **Swaps from the first draft, all checked on disk:**
  - The Webmother is `lpc-spider`; `giant-spider-32x32` is too small for her and serves as the spiderlings.
  - The bears are the `lpc-animals-2022` sheets (`bears-stendhal` is walk-only).
  - The mimics are `mimic-stendhal` (`chest-and-mimic` has 16 px frames).
  - The adder is the `lpc-monsters` snake (`lpc-snake` is still frames only).

---

## B. NPCs and quests

### B0. How to read this

- **Codes.** NPCs are `town.name` (for example `tw.nell`). A quest's content id is its code in lower case (`MS-03` becomes `q.ms03`).

  | Code   | Line                  |
  | ------ | --------------------- |
  | MS     | island story          |
  | FQ     | faction line          |
  | CL     | class pick            |
  | AU, SO | each kingdom's thread |
  | AD     | advancement at 30     |
  | AF     | shared Ashfen story   |
  | PW     | path work             |
  | SQ     | side quests           |
  | RQ     | repeatable            |
  | OS     | optional systems      |

- **EXP rewards** are a share of the quest level's EXP. Quest gold is about the quest EXP ÷ 8.
- **Family rewards:** "family" gear is the piece for the player's family (B7.1 reward conditions; the fallback is a choice of five).
- **Faction gates:** kingdom quests need that faction. Each AF quest is built twice, one row per camp, with that camp's giver.
- **[party]** quests count kills and bosses for every member in range. Rewards that do not fit in the bag arrive by mail.
- **[check]** marks an engine detail; the fallbacks are in section 3.2.

### B1. Kichi and the people who come back

**Kichi** (`tw.kichi`: one NPC with a placement for each step, each with its own `show_if`). Kichi never speaks before K9; until then the narration describes what the cat does.

| #      | Where                                    | Shown when                          | What happens                                                                                              |
| ------ | ---------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| K1     | on the crate by the start point          | MS-01, `kichi_step` 0               | watches the player wake, then hops down                                                                   |
| K2-K4  | three spots up the beach path            | `kichi_step` 1-3                    | the tutorial arrow points at it; touch regions move it on                                                 |
| K5     | the Tidewick gate                        | `kichi_step` 4, until MS-01 is done | waits for Nell                                                                                            |
| K6     | the harbour crates                       | after MS-01, before the ferry       | naps; gives a random line ("Kichi blinks slowly.", "Kichi ignores you completely.", "Kichi purrs, once.") |
| K7     | the far end of Mossy Cave                | MS-11 active or done                | sits by a crack that glows like a slow heartbeat                                                          |
| K8     | the Orchard Heart, after the boss        | in the instance                     | sniffs the grey ash and sneezes                                                                           |
| K9     | the teacher's house                      | family chosen, `kichi_spoke` off    | speaks for the first time (E5)                                                                            |
| K10    | the end of the pier, seen from the ferry | FQ-07                               | watches the mist close                                                                                    |
| K11    | the exit of every 30 trial               | trial won                           | "Cats go where they like." / "It is not them. It is the fen." (E8)                                        |
| letter | mail                                     | the end of AU-15 or SO-15           | the paw-print letter (E11)                                                                                |

**People who come back:**

- **Dame Elsabet Corran** (Aurenhold) and **Captain Idris Calde** (Solmara) recruit the player on the island and lead each kingdom's thread to the end.
- **The Grey Stranger** (`any.stranger`, a hooded paper doll in grey) appears at AU-04 or SO-04, then at AF-02. When the player comes close, only a little grey ash is left. In the Barrow the stranger is unmasked as the Grey Herald.
- **The Lamplighter's Shade** (`af.shade`, `unsealed-ghost`) stands at the Barrow door, seen by both sides. It is gentle and sad and repeats "four lamps".

### B2. NPCs by town

Looks are LPC paper-doll parts unless a sheet is named. Aurenhold dresses in teal and white, Solmara in crimson and gold. Roles are B6.6 role tags; guards are B7.1b fighting NPCs.

**Tidewick** (no guards; the envoys' ships are moored as scenery, one with teal flags and one with crimson):

| Code       | Name and role                                                 | Where                      | Personality                                                          |
| ---------- | ------------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------- |
| tw.nell    | Nell Saltby, net-mender (MS-01, MS-02)                        | nets by the beach gate     | Talks fast, worries about everyone. "Kichi always finds them first." |
| tw.hobb    | Elder Hobb Tarrow, village head                               | the green by the shrine    | Slow and warm; remembers every newcomer's name.                      |
| tw.marta   | Marta Gill, general store                                     | market stall               | A cheerful haggler.                                                  |
| tw.dorran  | Dorran Keel, smith                                            | the forge                  | Gruff; praises a good blister.                                       |
| tw.wenna   | Wenna Brightwater, herbalist (gathering and potions)          | herb garden                | Gentle; forgets what she was saying.                                 |
| tw.oona    | Oona Quill, postmistress (mail)                               | post office                | Nosy; reads postcards "by accident".                                 |
| tw.teague  | Harbourmaster Teague Rook (storage, the ferry and the choice) | harbour office             | Stern but fair; logs every newcomer.                                 |
| tw.saro    | Saro Bell, town crier (chat, news)                            | the square                 | Loud; loves news more than the truth.                                |
| tw.abel    | Abel Strand, old fisher (OS-1)                                | the jetty                  | Lazy; tells tall tales of sea serpents.                              |
| tw.odo     | Odo Bramble, farmer                                           | the meadow gate            | Grumbles at rabbits and feeds them anyway.                           |
| tw.liesl   | Liesl Harrow, orchard keeper                                  | the orchard gate           | Quiet; grieving for her old tree.                                    |
| tw.gus     | Gus Murk, cave warden                                         | the Mossy Cave mouth       | Jumpy; hates bats; goes in anyway.                                   |
| tw.tilly   | Tilly Murk, his niece (escort, SQ-I4)                         | the cave's back tunnel     | Fearless; never listens. (`lpc-children-walk-animation`)             |
| tw.pim     | Pim, a boy                                                    | wanders the square         | Wants Kichi to like him. Kichi does not care.                        |
| tw.corwin  | Old Corwin Hale, pier guard: **Sworn teacher**                | the pier guardhouse        | Few words; one joke a year.                                          |
| tw.ione    | Ione Vael, star-gazer: **Adept teacher**                      | the lighthouse loft        | Dreamy; names every star, forgets every meal.                        |
| tw.rusk    | Rusk Tamber, dune archer: **Scout teacher**                   | the dune hut               | Dry wit; never misses, never brags.                                  |
| tw.mags    | Mags Corrigan, old smuggler: **Prowler teacher**              | the Bent Anchor cellar     | A sly grin; calls everyone "pet".                                    |
| tw.aldo    | Brother Aldo Fenwick, shrine keeper: **Cleric teacher**       | the shrine                 | Warm, a little stern about manners.                                  |
| tw.elsabet | Dame Elsabet Corran, Lantern Order (Aurenhold recruiter)      | the north pier, from FQ-01 | Proud, honest, duty first.                                           |
| tw.idris   | Captain Idris Calde, Lampwrights (Solmara recruiter)          | the south pier, from FQ-01 | Charming and quick; a trader at heart.                               |
| tw.tam     | Acolyte Tam (Cleric trial only; has HP)                       | the Shrine Yard trial      | Brave, and scared stiff.                                             |

**The capitals** (one twin NPC per role):

| Role                                                    | Candlemere                                                                                        | Port Saffron                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Patron                                                  | cm.elsabet Dame Elsabet                                                                           | ps.idris Captain Idris                                                                               |
| Head of the order                                       | cm.vane Lord Commander Aldric Vane: stiff, proud, sure Solmara is to blame                        | ps.cassia Guildmaster Cassia Varro: sharp, proud, sure Aurenhold stole the light                     |
| Keeper of the light                                     | cm.osric Keeper Osric Pell: an anxious scholar who measures the shard hourly                      | ps.teodor Lampscholar Teodor Quell: anxious; counts every lamp                                       |
| Lamp crew (RQ-1, RQ-2)                                  | cm.juno Lamplighter Juno Pike                                                                     | ps.sana Lampwright Sana Brightwick                                                                   |
| Arrival guide                                           | cm.hilde Dockmaster Hilde Brannock: "Mind the swans. They bite."                                  | ps.rafe Dockmaster Rafe Dallow: "Mind the gulls. They steal."                                        |
| Apothecary (potions, tonics; alchemy)                   | cm.ferris Ferris Coombe                                                                           | ps.maren Maren Spicer                                                                                |
| Weaponsmith (smithing, breaking down)                   | cm.gunnhild Gunnhild Ironsides                                                                    | ps.bastian Bastian Kell                                                                              |
| Armourer                                                | cm.tobin Tobin Wex                                                                                | ps.leena Leena Silkweave                                                                             |
| Fletcher (ammo, fletching)                              | cm.cade2 Wil Fletch                                                                               | ps.amir Amir Quill                                                                                   |
| Scribe (Lesser scrolls, scribing)                       | cm.aldous Aldous Penwright                                                                        | ps.zara Zara Inkwell                                                                                 |
| Master smith (enhancement, OS-4)                        | cm.ulric Master Smith Ulric Stone, the Great Forge                                                | ps.nadira Master Smith Nadira Flint, the Sun Forge                                                   |
| Crafters (OS-3)                                         | cm.agna Agna Delve (ore), cm.fenn Fenn Larch (pine), cm.rosamund Rosamund Reed (herbs, jewellery) | ps.talia Talia Marrow (spice), ps.lio Lio Pearlman (shell, jewellery), ps.ysa Ysa Tellen (sun-glass) |
| Storage                                                 | cm.perrin Perrin Oake                                                                             | ps.ossian Ossian Dray                                                                                |
| Mail                                                    | cm.edda Postmaster Edda Wynn                                                                      | ps.lulu Postmistress Lulu Fairhand                                                                   |
| Taxi                                                    | cm.bet Bet Harlow, coach-driver                                                                   | ps.ben Ben Ashar, caravan-master                                                                     |
| Shrine (Warding Charms, Lamplight Scrolls)              | cm.brenna Sister Brenna Lowe (also SQ-A2)                                                         | ps.asha Herdmother Asha Venn's sister Mira Venn                                                      |
| Quartermaster (faction shop, Wartotaur and Wyrm tokens) | cm.oswin Field Marshal Oswin Thorne (also battlefields, later)                                    | ps.dara Field Captain Dara Voss                                                                      |
| Auction house (later, B7.10)                            | cm.clemence Clemence Drey                                                                         | ps.perpetua Perpetua Lark                                                                            |
| Guild registrar (later, B7.7)                           | cm.hollis Hollis Banfield                                                                         | ps.iolo Iolo Penn                                                                                    |
| Guard captain and 8 guards                              | cm.holt Sergeant Matthias Holt; Lantern Guards                                                    | ps.esme Captain Esme Rourke; Sun Guards                                                              |
| Side quest givers                                       | cm.tom Old Tom Wade (SQ-A1)                                                                       | ps.dita Dita Pann (SQ-S1), ps.joss Joss Abara (SQ-S2), ps.asha Herdmother Asha Venn (SQ-S3)          |
| Flavour                                                 | cm.wren Wren, a lamp boy with rumours by band                                                     | ps.kit Kit, a lamp girl with rumours by band                                                         |

Capital guards attack enemy-side intruders and red names on sight.

**The family halls** (second job; the first mentor is the hall head and gives AD-1):

| Hall (Candlemere / Port Saffron)  | Path         | Candlemere                                             | Port Saffron                                      |
| --------------------------------- | ------------ | ------------------------------------------------------ | ------------------------------------------------- |
| Shieldhall / Bronze Yard          | Warden       | Ser Haldor Brask: "A shield is a promise."             | Marshal Tobias Kade: booming, generous            |
|                                   | Lancer       | Ser Kaia Rennick: restless                             | Rana Swiftwater: grinning, competitive            |
|                                   | Bloodbinder  | Morwen Vail: pale, unsettling calm                     | Sable Crane: dark humour                          |
| Starlit Library / Sun Observatory | Spellweaver  | Magister Ottilie Frost: corrects your grammar          | Magus Celandine Rho: loves fusions                |
|                                   | Skybinder    | Linus Ashby: lives on the roof                         | Ezra Windmere: reads weather like a book          |
|                                   | Chronomancer | Tolliver Quarry, clockmaker: always five minutes early | Hourwarden Pella Saffi: finishes your sentences   |
| Bow Lodge / Caravan Bowyers       | Galestrider  | Huntmaster Signe Larkin: talks while walking           | Dune-warden Kofi Marr: patient, sees far          |
|                                   | Siegewright  | Engineer Brom Kettering: draws plans on everything     | Artificer Lyssa Gearhart: loud, often eyebrowless |
| Quiet House / Velvet Arcade       | Gloamblade   | Veyla Dusk: likes to startle you                       | Silk Vanter: somehow too polite                   |
|                                   | Duelist      | Maestro Lucan Fairweather: theatrical                  | Maestra Ines Calavar: stern, then kind            |
| Shard Chapel / Sun Chapel         | Chaplain     | Chaplain Ingrid Morrow: motherly, firm                 | Chaplain Oren Dask: sings off-key                 |

**Second towns** (respawn at the Pinefall Lodge and the Ochre Well square):

| Role                                | Pinefall                                                                                    | Ochre Well                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Town head                           | pf.margit Reeve Margit Holm: tired, stubborn                                                | ow.hanna Oasis Warden Hanna Sorrel: hides worry under jokes                                   |
| Dig boss (dungeon story)            | pf.bjorn Foreman Bjorn Tallow: guilty, he broke the wall                                    | ow.benedek Scholar Benedek Oro: excited, then frightened                                      |
| Hunter (Hunt Token shop)            | pf.kestra Kestra Vey: few words                                                             | ow.zeke Zeke Mabry: missing two fingers, proud of it                                          |
| Apothecary, smith, fletcher, scribe | pf.hamm Hamm Birch (RQ-3), pf.sigrun Sigrun Axe, pf.fletch Rolf Arrowby, pf.quill Ada Quill | ow.dalia Dalia Fig, ow.petra Petra Lusk, ow.saif Saif Reed, ow.noor Noor Inkwell              |
| Crafting station                    | pf.brida Brida Holm (forge and workbench)                                                   | ow.rhea Kiln-mistress Rhea Sandor                                                             |
| Healer                              | pf.annick Healer Annick Fell (SQ-A6)                                                        | ow.mabel Healer Mabel Quince (RQ-4)                                                           |
| Storage, taxi                       | pf.ivo Ivo Brandt; pf.pell Pell Dorrit                                                      | ow.amon Amon Tuck; ow.suri Suri Dawes                                                         |
| Side quests                         | pf.oda Oda the ore-carrier and her goat (SQ-A4)                                             | ow.ezer Old Ezer Dunne (SQ-S4), ow.ilse Ilse Varga (SQ-S5), ow.dov Carver Dov Hollins (SQ-S6) |
| Guards                              | 3 Pinefall Watch                                                                            | 3 Ochre Well Watch                                                                            |

**Camps** (no storage, taxi stand of their own, auction house or respawn; the capital's taxi reaches them):

| Role                      | Greywatch                                                  | Sunpost                                                  |
| ------------------------- | ---------------------------------------------------------- | -------------------------------------------------------- |
| Commander (AF, PW, RQ-6)  | gw.strake Captain Wilhelmina Strake: hard, dry, protective | sp.basil Captain Basil Merrow: jolly, brave, bad at maps |
| Supplier                  | gw.dunstan Dunstan Moss                                    | sp.jinny Jinny Pott                                      |
| Scoutmaster (SQ-A7, RQ-5) | gw.lenna Lenna Frey                                        | sp.ravi Ravi Tull                                        |
| Armourer                  | gw.oskar Oskar Brunn: tests steel with his teeth           | sp.gaspar Gaspar Lind: tests steel by ear                |
| Workbench (SQ-A8, PW-SIE) | gw.cade Bowyer Cade Ellery                                 | sp.oriel Lampwright Oriel Vance                          |
| Guards (6, strong)        | attack Solmarans and red names                             | attack Aurenholders and red names                        |

**Field and dungeon NPCs:**

| Code                        | Who                                                                   | Where                      | Use           |
| --------------------------- | --------------------------------------------------------------------- | -------------------------- | ------------- |
| au.gideon                   | Foreman Gideon Rusk                                                   | the Old Lake Mine door     | AU-04, AU-05  |
| au.arn, au.tove, au.lissa   | woodcutters                                                           | Whisperpine lumber camp    | SQ-A3         |
| au.thistle                  | Thistle, a young faun who did not turn cold (`lpc-faun-and-minotaur`) | Mossback Hollow            | SQ-A5         |
| au.rolf, au.nessa           | hired thieves in web cocoons                                          | the Old Lake Mine branches | AU-05         |
| au.halvard, au.jory         | frozen miners                                                         | the Rimefall branches      | AU-10         |
| au.edric, au.maud, au.ansel | wounded Lantern scouts                                                | Greyfen Moors              | SQ-A7         |
| so.cosimo                   | Old Diver Cosimo Reef                                                 | the Tidegrotto door        | SO-04, SO-05  |
| so.taro, so.sela, so.bako   | herders                                                               | Sunscorch Savanna          | SQ-S3         |
| so.gil, so.marisol          | hired smugglers in pens                                               | the Tidegrotto branches    | SO-05         |
| so.farid, so.lina, so.tibo  | wounded Sun scouts                                                    | Broken Aqueduct            | SQ-S7         |
| any.stranger                | the Grey Stranger                                                     | AU-04, SO-04, AF-02 steps  | foreshadowing |
| af.shade                    | the Lamplighter's Shade                                               | the Barrow door            | AF-04         |

### B3. Chapter one in order

| Beat                 | Quests                                                                               | Level |
| -------------------- | ------------------------------------------------------------------------------------ | ----- |
| First light          | MS-01                                                                                | 1     |
| Tidewick             | MS-02 to MS-11                                                                       | 1-7   |
| Two envoys           | FQ-01 to FQ-05                                                                       | 6-9   |
| Grey ash             | MS-12, MS-13                                                                         | 8-10  |
| The five teachers    | MS-06 (the tour, at 3), then one CL quest, then MS-14                                | 10    |
| The ferry            | FQ-06, FQ-07                                                                         | 10    |
| A new home           | AU-01 to AU-06 or SO-01 to SO-06                                                     | 10-20 |
| The cold trail       | AU-07 to AU-11 or SO-07 to SO-11                                                     | 20-30 |
| Second job           | AD-0 to AD-5                                                                         | 30    |
| The Ash-Crowned King | AU/SO-12, AU/SO-13, AF-01 to AF-03, AU/SO-14, AF-04, AF-05, AU/SO-15; AF-06 optional | 31-40 |

### B4. Firstlight Isle: the main quests (one system each)

| Quest                           | Lv  | From → to      | Do                                                                                                                                                                                                                                                                                       | Teaches                                      | Reward                                                      |
| ------------------------------- | --- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------- |
| MS-01 First Light               | 1   | autorun → Nell | follow Kichi (K1 to K5) to the gate, talk to Nell (E1). Nell: "Oh! Another one! Kichi always finds them first."                                                                                                                                                                          | walking, camera, talking                     | EXP 100%, 3 Petal Tonics                                    |
| MS-02 Welcome to Tidewick       | 2   | Nell → Hobb    | follow the minimap mark to Hobb. Hobb: "Everyone who washes up here has a spark in them. We'll find yours."                                                                                                                                                                              | minimap, quest log                           | EXP 60%, 100 g, Shell Earring                               |
| MS-03 Sticks and Slimes         | 2   | Hobb → Dorran  | kill 6 Tide Slimes. Dorran: "Keep the blisters. They're free."                                                                                                                                                                                                                           | tap a target, auto-attack, damage numbers    | EXP 60%, 100 g, Fisher's Cap                                |
| MS-04 Pick It Up                | 3   | Dorran → Marta | collect 5 Slime Jelly                                                                                                                                                                                                                                                                    | the pick-up button, drop ownership, the bag  | EXP 50%, 150 g, 5 Petal Tonics                              |
| MS-05 A Snack for the Elder     | 3   | Marta → Hobb   | buy a Fish Skewer and deliver it; sell something                                                                                                                                                                                                                                         | the shop window                              | EXP 40%, 100 g                                              |
| MS-06 Five Doors                | 3   | Hobb → Hobb    | talk to the five teachers (E2). Each names their stat minimum (20 in the main stat) and a tip: Corwin "Might, and a stubborn streak."; Ione "Arcana. And curiosity."; Rusk "Finesse. And patience."; Mags "Finesse. And a light touch."; Aldo "Spirit, and a kind heart. Mostly Spirit." | the stat window, AP, auto-assign             | EXP 60%, 2 Lamplight Scrolls                                |
| MS-07 Petal Meadow              | 4   | Hobb → Odo     | kill 8 Meadow Bunnies and 6 Dew Beetles; drink a potion                                                                                                                                                                                                                                  | quick slots, the 0.15 s potion wait, portals | EXP 60%, 200 g, 10 Petal Tonics                             |
| MS-08 Saro's Big News           | 4   | Saro → Saro    | say hello on the map channel [check]                                                                                                                                                                                                                                                     | chat, channels, whispers                     | EXP 30%, 50 g                                               |
| MS-09 A Letter with a Paw Print | 5   | Oona → Hobb    | claim a sealed postcard from the mailbox and deliver it. It is blank but for a paw print. Hobb: "Don't ask me how a cat posts a letter."                                                                                                                                                 | mail and attachments                         | EXP 50%, 200 g                                              |
| MS-10 Herbs and a Mortar        | 5   | Wenna → Wenna  | gather 6 Sunpetal; craft 3 Petal Tonics (5 a craft)                                                                                                                                                                                                                                      | gathering, crafting                          | EXP 50%, 200 g, the Petal Tonic recipe, a Herb Pouch        |
| MS-11 Mossy Cave [party]        | 6-7 | Gus → Gus      | kill 10 Cave Rats, 8 Cave Bats and Old Gnawtooth. Kichi sits by the glowing crack (K7). Gus: "Bring a friend if you've got one."                                                                                                                                                         | parties, shared kills                        | EXP 80%, 400 g, Oilskin Gloves                              |
| MS-12 Grey in the Orchard       | 8   | Liesl → Aldo   | kill 10 Ash Slimes, collect 5 Grey Ash, deliver them. Aldo: "It smells like a candle just blown out. Cold light."                                                                                                                                                                        |                                              | EXP 60%, 500 g                                              |
| MS-13 Hollowbough [party]       | 9   | Aldo → Liesl   | enter the Orchard Heart and defeat Hollowbough. Afterwards a sleeping Hollowbough NPC stands in the Hollow. Liesl: "He's sleeping. Just sleeping. Thank you."                                                                                                                            | instances, a boss                            | EXP 100%, 1,000 g, Heartwood Ring                           |
| MS-14 Kichi Speaks              | 10  | Kichi → Kichi  | starts when a CL quest completes (E5)                                                                                                                                                                                                                                                    |                                              | Kichi's Bell (necklace, kept for good; chapter two uses it) |

The class pick needs level 10 only, not MS-12 or MS-13.

### B5. The faction line (your W4 answer)

| Quest                                          | Lv  | From → to                             | Do                                                                                                                                         | Reward                                        |
| ---------------------------------------------- | --- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| FQ-01 Two Sails                                | 6   | Saro → Teague                         | talk to Elsabet (north pier) and Idris (south pier); they show from this step. Teague: "Listen to both."                                   | EXP 30%, 200 g                                |
| FQ-02 Keep the Watch (guard the light)         | 7   | Elsabet → Elsabet                     | kill 10 Cave Bats, then stand watch at the lighthouse top for 30 s (an event timer). "You kept your post. That's all the Order ever asks." | EXP 50%, 300 g, Lantern Order Pin (keepsake)  |
| FQ-03 A Light for Every Door (share the light) | 7   | Idris → Idris                         | deliver a Little Sun-lamp to Odo, Abel, Oona and Liesl. "See their faces? That's what light is for."                                       | EXP 50%, 300 g, Lampwright's Badge (keepsake) |
| FQ-04 The Knight's Story                       | 8   | Elsabet                               | after FQ-02; script E3                                                                                                                     | EXP 40%, 300 g                                |
| FQ-05 The Captain's Story                      | 8   | Idris                                 | after FQ-03; script E4                                                                                                                     | EXP 40%, 300 g                                |
| FQ-06 Two Roads                                | 10  | Teague                                | needs a family (any CL quest done); the choice (E6) and the B8.1 confirm screen                                                            | the faction                                   |
| FQ-07 Across the Water                         | 10  | autorun on the ferry → the dockmaster | the ride (E7); arrive at the Lake Docks or the Saffron Quay                                                                                | EXP 30%, the patron's welcome letter          |

**The confirm screen lists:**

- the home capital, the enemy side, and the name colour and emblem (teal with the Lantern, or gold with the Sun-lamp);
- that parties, guilds, trade and mail stay within the side, while chat and the auction house are shared;
- that the island cannot be visited again;
- that switching is rare and costly (a quest, 300,000 gold, 30 days apart; honor and rank start again at zero);
- any welcome bonus.

**Smaller-side bonus:** B8.1 counts characters of level 10 or more on each side who played in the last 14 days. If one side is at least 10% smaller, its envoy offers the Fair Wind Satchel, worth about 30 minutes of play: 2,000 gold, a Fair Wind Coupon (+50% EXP for 60 minutes), 10 Herb Draughts, and the kingdom cape at Magic grade. It arrives by mail on landing. The window and the gap are settings.

After the ferry, the island shows only as mist on the world map (B8.8 on `left_island`), and Tidewick's harbour refuses anyone with `left_island` set.

### B6. The class pick at 10 (CL)

Every CL quest follows the same pattern:

1. **Needs:** level 10, no family, and the stat minimum (20 in the main stat; the class blocks may change it). Otherwise: "Come back when your [stat] is [n]."
2. **The teacher's line:**
   - Corwin: "A Sworn holds. Hold my gate for three waves, and I'll teach you the rest."
   - Ione: "Five lamps, five stars. Keep them lit and the sky is yours."
   - Rusk: "Gulls are thieves with wings. Keep them off my fish."
   - Mags: "The rats took my bell, pet. Fetch it before the candle's gone."
   - Aldo: "Keep the flame, and keep Tam alive. Tam is more important."
3. **The trial** (section A4). The player is lent a trial kit: the family's main attack and one or two skills [check].
4. **Confirm** (E5): "I'm sure." or "Not yet." The pick is permanent, and the job is set by an event command [check].
5. **Reward:** EXP 20%, 1,000 gold, the step-10 family weapon (Iron Sword, Oak Wand, Oak Bow, Iron Dagger or Iron Sceptre), 1,000 Wooden Arrows (Scout) or 300 Iron Stars (Prowler). Then MS-14.

| Quest                   | Teacher | Trial             | Trial kit                                          |
| ----------------------- | ------- | ----------------- | -------------------------------------------------- |
| CL-SWO The Pier Gate    | Corwin  | `trial.sworn10`   | an arc that taunts, a dash                         |
| CL-ADE The Star Lamps   | Ione    | `trial.adept10`   | a bolt, a blink                                    |
| CL-SCO The Fish Racks   | Rusk    | `trial.scout10`   | a shot, a tumble                                   |
| CL-PRO The Rat Cellar   | Mags    | `trial.prowler10` | quick stabs, a short stealth                       |
| CL-CLE The Shrine Flame | Aldo    | `trial.cleric10`  | a mace arc, a heal on the tapped ally, holy ground |

### B7. Aurenhold, "The Dimming Shard" (10-30)

Every quest needs `faction = aurenhold`. Solmara's thread (B8) mirrors it in length, objective kinds and rewards.

| Quest                             | Lv  | From → to       | Do and key lines                                                                                                                                                                                                                                   | Reward                                                     |
| --------------------------------- | --- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| AU-01 Ashore in Candlemere        | 10  | Hilde → Elsabet | talk to Perrin (storage) and Bet (taxi), reach the cathedral steps (respawn), talk to Elsabet: "Now see what we are guarding."                                                                                                                     | EXP 30%, 1,000 g, 3 Lamplight Scrolls, Lantern Order Cloak |
| AU-02 The Shard Grows Dim         | 11  | Elsabet → Juno  | an event: the shard flickers. Osric: "Down two marks this week." Juno gives 5 Lamp Oil; refill 5 lamps on Lamp Street (per-player self switches)                                                                                                   | EXP 30%, 1,200 g, 10 Herb Draughts                         |
| AU-03 Ravens and Star-glass       | 12  | Holt → Vane     | collect 8 Star-glass Flakes from Lake Ravens (30%); search the big nest on the Stonefold crag for a Sun-stamped Coin. Vane: "A Solmaran coin. Of course it is."                                                                                    | EXP 30%, 1,500 g, family hat (11)                          |
| AU-04 The Thieves' Camp           | 15  | Vane → Gideon   | reach the abandoned camp in Whisperpine; open 3 crates for the Thieves' Ledger and a bag of coins. The Grey Stranger watches from the trees. Gideon: "'The old lake gallery.' That's my mine."                                                     | EXP 30%, 2,000 g, family weapon (step 15)                  |
| AU-05 The Old Lake Mine [party]   | 17  | Gideon → Vane   | in the dungeon, cut the cocoons on each branch. Rolf: "A man in grey paid us. Sun coins. Said to leave a few where they'd be found." Nessa: "He never ate. Never slept. Left ash on the chair." Defeat the Webmother; take the Star-glass Satchel. | EXP 50%, 3,000 g, Lakeminer's Ring                         |
| AU-06 Too New to Be True          | 20  | Vane → Margit   | talk to Elsabet ("These coins were minted last month. Someone wanted them found.") and Osric ("The light didn't go south. It went cold."), then take the coach (a free Coach Token) to Pinefall                                                    | EXP 25%, 2,500 g                                           |
| AU-07 Goblins on the Ridge        | 21  | Margit → Margit | kill 20 Ridge Goblins and collect 8 Rime Crystals. Then Osric's letter arrives: "There is grey ash inside the ice. Grey. Like the island stories."                                                                                                 | EXP 25%, 4,000 g, family hat (21)                          |
| AU-08 Old Ironhide [party]        | 26  | Kestra → Kestra | help defeat Old Ironhide; every helper gets Frost-matted Fur. "Everyone who helps gets a share."                                                                                                                                                   | EXP 30%, 5,000 g, family gloves (26, Magic)                |
| AU-09 A Lantern Against the Frost | 25  | Bjorn → Brida   | gather 5 Mossy Pine and 3 Silver Ore, then craft the Thaw Lantern with 3 Rime Crystals. It opens Rimefall for good.                                                                                                                                | EXP 25%, 5,000 g, the Thaw Lantern                         |
| AU-10 Rimefall Caverns [party]    | 28  | Bjorn → Bjorn   | thaw a miner on each branch. Halvard: "The ice whispers. About a crown." Jory: "It drank the light. I watched it drink the light." Defeat the Colossus; take the Ash-choked Sliver.                                                                | EXP 50%, 7,000 g, Rimefall Earring                         |
| AU-11 The Same Grey Ash           | 30  | Bjorn → Elsabet | deliver the sliver (E9)                                                                                                                                                                                                                            | EXP 30%, 6,000 g; she points to the hall                   |

### B8. Solmara, "The Lamps Go Out" (10-30)

| Quest                               | Lv  | From → to         | Do and key lines                                                                                                                                                                                        | Reward                               |
| ----------------------------------- | --- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| SO-01 Ashore in Port Saffron        | 10  | Rafe → Idris      | talk to Ossian (storage) and Ben (taxi), reach the Lighthouse Plaza (respawn), talk to Idris                                                                                                            | as AU-01, with the Lampwright Mantle |
| SO-02 The Lamps Go Out              | 11  | Idris → Sana      | an event: lamps wink out on the registry's wall map. Teodor: "Six streets this week." Replace 5 dead cores on the Lantern Steps.                                                                        | as AU-02                             |
| SO-03 Gulls and Lamp Cores          | 12  | Esme → Cassia     | collect 8 Core Shards from Harbour Gulls; search the nest on the Rock Pools cliff for a link of Aurenhold chain. Cassia: "Aurenhold iron. Of course it is."                                             | as AU-03                             |
| SO-04 The Smugglers' Camp           | 15  | Cassia → Cosimo   | reach the camp in the Dry Riverbed; open 3 crates for the Smugglers' Tally and chain-bound cores. The Grey Stranger watches from the grass. Cosimo: "'The tide pens.' That's the Tidegrotto."           | as AU-04                             |
| SO-05 The Tidegrotto [party]        | 17  | Cosimo → Cassia   | open a pen on each branch. Gil: "A woman in grey paid us. Aurenhold silver." Marisol: "Her hands were cold as a fish. There was ash on the money." Defeat King Brackwater; take the Chained Lamp Cores. | as AU-05, with the Brackwater Ring   |
| SO-06 Too Bright to Be True         | 20  | Cassia → Hanna    | Idris: "This silver was minted last month." Teodor: "The light didn't go north. It went dry." A free Caravan Token to Ochre Well.                                                                       | as AU-06                             |
| SO-07 Raiders in the Thicket        | 21  | Hanna → Hanna     | kill 20 Boarman Raiders, who rob the caravans of sun-glass, and collect 8 Drained Sun-glass. Then Teodor's letter: "There is grey ash in the glass."                                                    | as AU-07                             |
| SO-08 Mother Scute [party]          | 26  | Zeke → Zeke       | help defeat Mother Scute; every helper gets a Dulled Scute                                                                                                                                              | as AU-08                             |
| SO-09 A Key of Sun-glass            | 25  | Benedek → Rhea    | gather 5 Pearl Mussels and 3 Clear Sun-glass, then craft the Sun Key with 3 Drained Sun-glass                                                                                                           | as AU-09, with the Sun Key           |
| SO-10 The Buried Sun Temple [party] | 28  | Benedek → Benedek | read a mural on each branch ("A star breaking into three pieces." / "A crowned figure drinking light from a lamp."). Defeat the Djinn, who speaks (E9). Take the Djinn's Ash-bound Seal.                | as AU-10, with the Sunburied Earring |
| SO-11 The Same Grey Ash             | 30  | Benedek → Idris   | deliver the seal (E9)                                                                                                                                                                                   | as AU-11                             |

### B9. The second job at 30 (AD): one pattern for every path

| Step                           | What happens                                                                                                                                                                                        | Reward                                                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| AD-0 A Letter from the Hall    | at level 30, mail from the hall head: "You are ready. Come to the hall."                                                                                                                            |                                                                                                                        |
| AD-1 The Paths of the [Family] | the hall head explains each path through a choice menu. For the Cleric: one path for now ("At seventy, the light and the dark ask more of you.")                                                    | EXP 5%                                                                                                                 |
| AD-2 [Path]: the Errand        | one path's errand active at a time; abandoning it frees another                                                                                                                                     | EXP 15%, 3,000 g                                                                                                       |
| AD-3 [Path]: the Trial         | a solo instance with the path's kit lent [check], no limit, no EXP loss                                                                                                                             |                                                                                                                        |
| AD-4 The Cat at the Door       | Kichi at the exit (E8); sets `heard_fen`                                                                                                                                                            |                                                                                                                        |
| AD-5 Sworn to the Path         | "Swear to the [Path]? There is no turning back." The job changes by event [check]. Mentors: "A cat? In my trial hall? ...Don't tell the Commander." or "...The Guildmaster would never believe it." | EXP 20%, 5,000 g, the path's step-30 weapon (Magic), 2 Warding Charms, a path title; Siegewright also 200 Engine Parts |

| Path         | Errand, Aurenhold                                                                                    | Errand, Solmara                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Warden       | 10 Minotaur Horns from Hornfell                                                                      | 10 Croc Scales from Scutewater                                                |
| Lancer       | touch 4 waystones on Hornfell within 3 min                                                           | touch 4 stilt-markers in Scutewater within 3 min                              |
| Bloodbinder  | a Heart-blood Vial from each 20-30 field mini-boss (Scrapjaw, Rootwarden, Bullhorn)                  | the same from Ironback, the Coiled Matron and the Grey Tusker                 |
| Spellweaver  | 10 each of Mossback ents, Sawtooth goblins and Hornfell minotaurs (each weak to a different element) | 10 each of Bloomrot blooms, Tusk boarmen and Scutewater crocodiles            |
| Skybinder    | 60 monsters in Hornfell                                                                              | 60 monsters in Scutewater                                                     |
| Chronomancer | wind 3 clocks: the Candlemere clock tower, the Pinefall mine clock, a Hornfell sundial               | the Port Saffron harbour clock, the Ochre Well sundial, a Bloomrot ruin clock |
| Galestrider  | 20 Bog Watchers in Greyfen (near edge)                                                               | 20 Ember Imps in the Aqueduct                                                 |
| Siegewright  | craft 3 Field Stakes at Brida's workbench                                                            | craft 3 at Rhea's                                                             |
| Gloamblade   | take back 3 strongboxes from the goblin camp on Sawtooth                                             | from the boarman stockade in Tusk                                             |
| Duelist      | 15 Faun Pipers and 5 Clean-cut Trophies                                                              | 15 Armed Nagas and 5 trophies                                                 |
| Chaplain     | Blessed Water to 4 wounded miners (2 in the Pinefall infirmary, 2 on Hornfell)                       | to 4 caravaners (2 in Ochre Well, 2 in Scutewater)                            |

### B10. Levels 30 to 40: the border, the Ashfen and the King

| Quest                                   | Lv  | From → to                       | Do and key lines                                                                                                                                                                                                                                                          | Reward                                                             |
| --------------------------------------- | --- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| AU-12 / SO-12 Orders                    | 31  | Vane / Cassia → Strake / Merrow | after AD-5. "Go to Greywatch and end the Solmaran theft." / "Go to Sunpost and make Aurenhold pay." Strake: "First, learn to stay alive out here." Merrow: "Pay, she says. Lovely. First, don't die."                                                                     | EXP 15%, 6,000 g, 5 Lamplight Scrolls                              |
| AU-13 / SO-13 Spears and Axes           | 32  | camp → armourer                 | kill 25 Greyfen Wolfmen / Ruin Brutes and collect 8 Sun-forged Spearheads / Frost-forged Axeheads. Oskar: "Fake. There's ash in this steel." Gaspar: "Hear that? Dead. Ash in the metal."                                                                                 | EXP 15%, 8,000 g, family top or robe (32)                          |
| AF-01 Into the Ashfen                   | 33  | commander → commander           | reach the three landmarks of your edge field (Smoulder: the Burnt Bridge, the Black Pines, the Old Milestone; Cinder: the Glass Ford, the Charred Wagons, the Sun Milestone); gather 3 contested Star-glass                                                               | EXP 15%, 8,000 g, 10 Lifebloom Draughts                            |
| AF-02 Graves of Both Kingdoms           | 34  | commander → commander           | kill 30 Ash Skeletons; take 3 Lantern and 3 Sun Regiment Badges from the edge field's graves. The Grey Stranger stands among them. "Ours and theirs, in the same graves. They fought side by side. Against what?"                                                         | EXP 15%, 9,000 g, family boots (34)                                |
| AF-03 The Wartotaur [party]             | 35  | commander → commander           | help defeat the Wartotaur; every helper gets an Ash-marked Horn. "A crown, burned in. I've seen it on the fake steel too."                                                                                                                                                | EXP 20%, 10,000 g, family weapon (step 35, Magic)                  |
| AU-14 The Cairn Record                  | 36  | Strake → Elsabet (at Greywatch) | read 4 cairn tablets on Highcairn among the Rimehorn Minotaurs and Elder Watchers: "With the Lampwrights' help we laid the Ash-Crowned King beneath the fen. Our light holds him down." Elsabet: "Vane will never believe this. So we don't tell Vane. We go to the fen." | EXP 15%, 11,000 g, family gloves (36)                              |
| SO-14 The Dune Ledger                   | 36  | Merrow → Idris (at Sunpost)     | read 4 survey stones in the Glass Dunes: "With the Order's knights we sealed the Ash-Crowned King beneath the fen." Idris: "So we don't tell Cassia. We go to the fen."                                                                                                   | as AU-14                                                           |
| AF-04 The Barrow Door                   | 37  | patron → the Shade              | reach the door in the Starscar heart, talk to the Shade ("Four lamps... we lit four lamps over him. They went out... one by one..."), kill 30 Ash Shades and Lurking Grues round the door. Unlocks the Barrow.                                                            | EXP 15%, 11,000 g                                                  |
| AF-05 The Ash-Crowned King [party]      | 38  | patron → patron                 | "Take friends. Take a Cleric. And whatever he does with those lamps, don't let him have them." Defeat the Grey Herald ("The grey cloak falls away. It is the stranger who paid the thieves."), Old Grin and the King (E10); bring back the Ash Crown                      | EXP 60%, 20,000 g, Barrowbound Necklace, the title "Lampbearer"    |
| AU-15 / SO-15 The Lamps Brighten        | 38+ | patron → Vane / Cassia          | come home: the shard blazes, or the Lantern Steps light street by street. "Aurenhold's victory!" / "Solmara's victory!" Patron, aside: "He'll (She'll) tell it his (her) way. You and I know better." The paw-print letter follows (E11).                                 | EXP 30%, 15,000 g, Elsabet's Lantern or Idris's Compass (cosmetic) |
| AF-06 Frost and Fire [party] (optional) | 39  | commander → commander           | help defeat the Twinhead Wyrm. "Two heads. One breathes frost, one breathes fire. Both sides will want it."                                                                                                                                                               | EXP 20%, 12,000 g, the title "Wyrmbreaker" (first kill)            |

### B11. Path work (PW), levels 33 to 37

- Each path's quest shows at the camp commander from its level ("Your mentor wrote to me about you").
- Each is built so the path's own mechanic is the easy way through.
- **Reward:** EXP 15%, 9,000 g, an Intermediate scroll of choice and a deed title. The class blocks may hang one quest-taught skill here.

| Quest                         | Path         | Lv  | Do                                                                                                                                  |
| ----------------------------- | ------------ | --- | ----------------------------------------------------------------------------------------------------------------------------------- |
| PW-WAR Hold the Road          | Warden       | 33  | kill 60 pack monsters in your edge field, then plant the Border Banner at its milestone                                             |
| PW-LAN The Long Charge        | Lancer       | 33  | touch 6 stones across Greyfen / the Aqueduct within 4 minutes                                                                       |
| PW-BLO Blood Price            | Bloodbinder  | 36  | defeat the Starscar's 3 Ash Revenants and take 3 Revenant Hearts                                                                    |
| PW-SPW Three Threads          | Spellweaver  | 34  | 15 each of Ash Skeletons, Bog Ectoplasms and Ashbound Zombies (weak to fire, storm and frost)                                       |
| PW-SKY Clear the Field        | Skybinder    | 34  | 120 undead in your edge field                                                                                                       |
| PW-CHR Wind the Old Clocks    | Chronomancer | 34  | wind 4 bell-clocks in the edge field's ruins; each starts a 60 s undead wave that must not reach it [check]                         |
| PW-GAL Eyes in the Sky        | Galestrider  | 35  | 30 Bog Watchers / 30 Glass Imps, and 15 Bog Ectoplasms                                                                              |
| PW-SIE Watchposts             | Siegewright  | 35  | craft 3 Watchpost Kits at the camp workbench and set them at 3 spots in the edge field                                              |
| PW-GLO The Couriers' Satchels | Gloamblade   | 36  | ambush 5 Ashen Couriers in the Starscar and take their satchels. They carry the King's orders: "keep the lamp-folk fighting".       |
| PW-DUE The Fallen Fencers     | Duelist      | 36  | defeat 5 Fallen Fencers and take their hilts                                                                                        |
| PW-CHA Last Rites             | Chaplain     | 34  | lay 8 graves to rest (each raises 3 skeletons), then heal 4 wounded camp guards to full [check; fallback: deliver Blessed Bandages] |

### B12. Side quests (20; kingdom ones are twins)

| Code       | Quest                                             | Lv  | Giver              | Do                                                                                                                               | Reward                                               |
| ---------- | ------------------------------------------------- | --- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| SQ-I1      | Shiny Things                                      | 2   | Pim                | 5 Shiny Pebbles from Driftshell Snails. Kichi naps in the empty box instead.                                                     | EXP 40%, 150 g, Pebble Charm                         |
| SQ-I2      | Not My Cabbages                                   | 3   | Odo                | 12 Meadow Bunnies and 6 Petal Slimes in the cabbages                                                                             | EXP 40%, 200 g, Straw Hat                            |
| SQ-I3      | Candles for the Lighthouse                        | 5   | Oona → Ione → Oona | deliver candles; bring back a star chart                                                                                         | EXP 40%, 250 g, 5 Dewdrop Tonics                     |
| SQ-I4      | Tilly Went Exploring                              | 7   | Gus                | find Tilly in the back tunnel and lead her out; bats go for her [check: escort]                                                  | EXP 60%, 400 g, Tilly's Lantern                      |
| SQ-A1 / S1 | Foxes at the Racks / Snakes in the Salt Pans      | 11  | Old Tom / Dita     | 15 Russet Foxes / 15 Strand Adders                                                                                               | EXP 20%, 900 g, 15 Herb Draughts                     |
| SQ-A2 / S2 | Wool for the Choir / Burrower Leather             | 13  | Brenna / Joss      | 10 Raw Wool from Downs Rams / 10 Burrower Hides                                                                                  | EXP 20%, 1,100 g, Choir Scarf / Tanner's Wrap        |
| SQ-A3 / S3 | Lunch for the Woodcutters / Water for the Herders | 16  | Fenn / Asha        | deliver to 3 workers in Whisperpine / the Savanna                                                                                | EXP 18%, 1,400 g, family gloves (16)                 |
| SQ-A4 / S4 | Ore up the Ridge / The Caravan Trail              | 21  | Oda / Ezer         | escort Oda and her goat across Sawtooth (goblins ambush twice) / Ezer's cart through Tusk Thicket (boarmen ambush twice) [check] | EXP 15%, 3,000 g, 10 Heartleaf Draughts              |
| SQ-A5 / S5 | Why the Fauns Went Cold / Words on the Old Stones | 23  | Thistle / Ilse     | visit 3 places in Mossback / read 3 glyphs in Bloomrot ("a grey king in the fen")                                                | EXP 15%, 3,500 g, Faun's Reed Pipe / Scholar's Charm |
| SQ-A6 / S6 | Frozen Sap / Scales for the Carver                | 25  | Annick / Dov       | 12 Frozen Sap from Seedspitter Ents / 12 Naga Scales                                                                             | EXP 12%, 4,500 g, 20 Heartleaf Draughts              |
| SQ-A7 / S7 | The Lost Patrol                                   | 32  | Lenna / Ravi       | find 3 wounded scouts in Greyfen / the Aqueduct (grey figures in the fog, foes with the other side's weapons, a door in the fen) | EXP 10%, 7,000 g, 10 Lifebloom Draughts              |
| SQ-A8 / S8 | Frost Steel / Glass the Imps Took                 | 37  | Cade / Oriel       | 12 Frost Axeheads from Rimehorn Minotaurs / 12 Stolen Lamp-glass from Glass Imps                                                 | EXP 10%, 9,000 g, an Intermediate scroll of choice   |

### B13. Repeatable quests and token shops

Your quests-dailies answer: a few repeatable collect quests with no daily cap; the Barrow follows its weekly limit.

| Code        | Quest                                            | Lv               | Giver            | Do                                                                     | Reward                                |
| ----------- | ------------------------------------------------ | ---------------- | ---------------- | ---------------------------------------------------------------------- | ------------------------------------- |
| RQ-1 / RQ-2 | Oil for the Lamps / Cores for the Streets        | 12+              | Juno / Sana      | 10 Pine Logs and 5 Lakebell / 10 Sun-glass Shards and 5 Saffron Thread | 700 g, EXP 3%, 1 Lamplighter's Mark   |
| RQ-3 / RQ-4 | Socks for the Miners / Salve for the Caravans    | 22+              | Hamm / Mabel     | 15 Goblin Scrap and 15 Faun Horns / 15 Tusk Charms and 15 Naga Scales  | 2,000 g, EXP 3%, 5 Heartleaf Draughts |
| RQ-5        | Star-glass for the Forge (two rows)              | 31+              | each scoutmaster | 10 Star-glass                                                          | 5,000 g, EXP 2%, 25 faction points    |
| RQ-6        | Barrow Watch (two rows; weekly, counting clears) | 38+, after AF-05 | each commander   | clear the Barrow [party]                                               | 10,000 g, EXP 10%, 3 Barrow Seals     |

Token shops are in section C6.

### B14. Optional system quests

None of these blocks the story.

| Code | Quest                              | Lv  | Giver          | Do                                                                  | Reward                                                                                                            |
| ---- | ---------------------------------- | --- | -------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| OS-1 | Two Hands, One Shell               | 6   | Abel           | trade a Tidewick Shell with any player [check]                      | Paired Shell and 200 g for both                                                                                   |
| OS-2 | A Friend on the Isle               | 6   | Saro           | add a friend [check]. "Friends remember you, even across the sea."  | Friendship Bracelet (cosmetic)                                                                                    |
| OS-3 | Hands of Candlemere / Port Saffron | 12  | Agna / Talia   | meet the three crafters, gather 5 materials, craft one starter item | 1,000 g, EXP 10%, the starter recipes                                                                             |
| OS-4 | Scroll and Anvil                   | 15  | Ulric / Nadira | apply the given Lesser scroll [check]                               | 2 Lesser scrolls of the family's weapon kind, 1 Intermediate Armour Defence, 1,500 g, the Lesser Scribing recipes |
| OS-5 | Banners                            | 20  | Hollis / Iolo  | join or found a guild (once guilds are built)                       | 2,000 g                                                                                                           |
| OS-6 | First Muster                       | 20  | Oswin / Dara   | one battlefield (once built)                                        | 50 faction points, 3,000 g                                                                                        |

### B15. Event scripts (dialogue with the speaker's sprite)

**E1 Waking on the beach** (MS-01; the player is frozen):

- The screen fades in from white over the sound of waves.
- "Sand. Sun. The sound of the sea." "You don't remember how you got here." "Something is watching you."
- The camera finds Kichi: "A black and white cat. It looks at you as if you're late."
- `kichi_step` goes to 1: "The cat hops down and trots up the path." A pointer says "Follow the cat." Touch regions move `kichi_step` to 2, 3 and 4. At the gate, Nell runs out.

**E2 Teacher tips** (MS-06): each teacher gives the stat line in B4.

**E3 The Knight's Story** (Elsabet):

- "Three hundred years ago the Lantern fell. A piece fell on our highlands. It burned so bright the lake boiled for a month."
- "Queen Maudra the First built a cathedral around it and set knights to guard it. We are those knights."
- "Light that is not guarded is stolen. Solmara cut theirs into a thousand lamps. Now their lamps fail, and they look north at ours."
- Choices:
  - "Why guard it?" → "The first winter, raiders came. Forty knights held the lake bridge."
  - "What is Candlemere like?" → "White stone, cold water, warm halls."
  - "Why do people wash up here?" → "No one knows. The cat seems to."
  - "I've heard enough." → "If you choose the north, I'll be on the ferry with you."

**E4 The Captain's Story** (Idris):

- "The Lantern fell, aye. A piece landed in our dunes and burned in the sand for a year."
- "Old Hesper Lampwright cut it into a thousand cores. Now every street has a lamp, and no child sleeps in the dark."
- "Aurenhold locked theirs in a church. Now our lamps are dying, and theirs still shines. Funny, that."
- Choices:
  - "Why share it?" → "A lamp in every window beats one sun in a box."
  - "What is Port Saffron like?" → "Domes, awnings, spice on the wind, gulls stealing your lunch."
  - "Why do people wash up here?" → "Sailors say the cat runs this island. I've met the cat. I believe them."
  - "I've heard enough." → "If you choose the south, save me a seat on that ferry."

**E5 The pick, then Kichi speaks:**

- Teacher: "Last chance. Once you're [Family], you stay [Family]." Choices: "I'm sure." / "Not yet."
- The family is set, and the CL quest completes. "Then welcome, [Family]."
- Kichi (K9): "The cat looks up at you." "Good." (a 1 s wait) "Now you may go."
- Teacher: "...It talked. Thirty years on this island, and it never once talked to me."
- Sets `kichi_spoke`, gives Kichi's Bell, and hides K9.

**E6 Two Roads** (Teague):

- Without level 10 and a family: "The ferry sails for those with a teacher." The script ends.
- Otherwise: "The ferry sails once for each of you. Once."
- If island quests are active: "Liesl's orchard still has work for you. Once you sail, you can't come back."
- Choices: Aurenhold / Solmara / "Tell me about them again" (each envoy's one-line summary) / "Not yet".
- On a kingdom, the envoy steps up ("The Order will be glad of you." / "The Guild will be glad of you."). The smaller side adds: "We're short of hands. Choose us, and there's a satchel waiting when we land."
- Then the B8.1 confirm screen, then the transfer to the ferry.

**E7 Across the Water** (skippable after the first watch):

- "The cat watches you go. It does not wave. It is a cat."
- The mist thickens [check: an atmosphere change by event; fallback: a second, misty copy of the map]. "The mist closes behind you. Firstlight Isle is gone."
- Sets `left_island`. The envoy: "Not far now." The transfer follows; the welcome mail carries the satchel if it was offered.

**E8 The cat at the door:**

- "A black and white cat sits by the way out, washing a paw."
- Choice: "How did you get here?" → "Cats go where they like."
- "It is not them." (a wait) "It is the fen."
- "The cat walks into the light of the exit and is gone." Sets `heard_fen`.

**E9 The Same Grey Ash:**

- Elsabet: "Grey ash. Inside the ice." Choice: "I've seen this before, on Firstlight Isle." / "I don't know what it is."
- Then: "Thieves with new coins. Frost that drinks light. Ash on the island. This isn't Solmara. Vane won't hear it. Not yet. First, your hall has sent for you."
- Idris says the same with "This isn't Aurenhold" and Cassia.
- The Djinn: "Three pieces fell, little lamp. Two you burn. The third sleeps where the star struck. Someone in the fen is thirsty. Run along."

**E10 The King's last words:**

- "Little lamps. You think the light is yours? It was never yours. It fell for... (he coughs ash) ...Firstlight."
- "The third piece sleeps under that isle. The cat... cannot keep it... forever..."
- He crumbles, and the lamps flare white.

**E11 The paw-print letter:**

- From and subject: a paw print.
- "You did well." / "The mist is thinning." / "K."
- Attached: Kichi's Whisker (keepsake).

### B16. Switches, variables, key items, tutorial pointers

**Switches and variables:**

| Name                                             | Scope           | Set by                     | Used by                                                    |
| ------------------------------------------------ | --------------- | -------------------------- | ---------------------------------------------------------- |
| `kichi_step` (0-4)                               | player          | E1                         | Kichi K1-K5; the tutorial pointer                          |
| `kichi_spoke`                                    | player          | E5                         | hides K9                                                   |
| `left_island`                                    | player          | E7                         | Tidewick refuses entry; the island shows as mist; hides K6 |
| `heard_fen`                                      | player          | E8                         | the mentors' cat line                                      |
| `rimefall_open`, `suntemple_open`, `barrow_open` | player          | AU-09, SO-09, AF-04        | dungeon entry                                              |
| trial counters                                   | instance (B7.2) | trial events               | win and lose checks                                        |
| lamp, core and clock self switches               | player          | AU-02, SO-02, AD-2, PW-CHR | each object counts once                                    |

**Key items:**

- **Kept:** Kichi's Bell, Kichi's Whisker, the keepsakes, the Thaw Lantern and the Sun Key.
- **Removed when their quest completes:** the quest items.
- **One use:** the Coach and Caravan Tokens.

**Tutorial pointers (B8.19):**

| Quest        | Pointer                                 |
| ------------ | --------------------------------------- |
| MS-01        | the shown Kichi                         |
| MS-02        | Hobb and his minimap mark               |
| MS-03        | a ring on the nearest slime             |
| MS-04        | "Press pick up"                         |
| MS-05        | the shop tabs                           |
| MS-06        | the stat window                         |
| MS-07        | a quick slot                            |
| MS-08        | the chat button                         |
| MS-09        | the mail icon                           |
| MS-10        | the nearest herb, then the craft window |
| MS-11        | the party window, on entering the cave  |
| AU-01, SO-01 | storage, the taxi, the patron           |
| OS-4         | the enhancement window                  |

Below level 15 with no quest active, the pointer shows the next giver. The faction and path choices get no pointer: they are the player's own.

---

## C. Gear, shops, crafting and pace

### C1. Ground rules

- **Gear names the family, never the path** (your answer). Every weapon type of a family is open from level 10.
- **Gear rows are shared by both kingdoms**, so fairness comes free. Flavour comes from materials, recipes, food, capes and dungeon accessories.
- **Dense upgrades.** Shops sell a Normal-grade floor at steps 10, 20 and 30. Drops and crafting give the steps between and the better grades.
- **Item `tier`:** island 0, levels 10-19 tier 1, 20-29 tier 2, 30-39 tier 3, level 40 tier 4.

### C2. Stats, families and weapon types

Stat keys are `might`, `finesse`, `arcana`, `spirit` and `vigor`, plus gear stats: attack, magic attack, defence, magic defence, max HP, max MP, accuracy, avoid, crit rate, move speed, block rate and boss damage.

| Family   | Main / second                                                                          | Weapons                                | Armour         | Off-hand     |
| -------- | -------------------------------------------------------------------------------------- | -------------------------------------- | -------------- | ------------ |
| Sworn    | Might / Vigor (Warden and Bloodbinder put Vigor first); minimums on Might **or** Vigor | sword (1H), spear (2H), greataxe (2H)  | heavy          | kite shield  |
| Adept    | Arcana / Spirit                                                                        | wand (1H), staff (2H)                  | robes          | none         |
| Scout    | Finesse / Might                                                                        | bow (arrows), crossbow (bolts)         | medium         | none         |
| Prowler  | Finesse / Might                                                                        | dagger (stars for star skills), rapier | medium         | none         |
| Cleric   | Spirit / Vigor                                                                         | sceptre (1H), prayer staff (2H)        | robe over mail | round shield |
| Beginner | none                                                                                   | club                                   | sailcloth      | buckler      |

**Proposed weapon formulas** (the class blocks own them):

- **Physical:** damage max = (primary × k + secondary) × attack ÷ 100. k is 4.0 for the sword, 4.4 for the spear (64 px reach), 4.8 for the greataxe, 3.6 for the dagger, 3.8 for the rapier, 3.4 for the bow (ammo attack adds) and 3.6 for the crossbow.
- **Magic:** damage max = (primary × k + secondary) × magic attack ÷ 100. k is 3.0 for the wand, 3.3 for the staff and 3.2 for the sceptre (melee reach).
- **The club** uses the best of the four attack stats × 3.5 + Vigor.
- **Attack speed:** 450 ms (dagger) to 900 ms (greataxe).
- **Mastery** (minimum damage) is 60% at level 10.

**Power baseline** (4 AP a level in the main stat, Normal gear): a same-level monster dies in about 5 to 6 hits at every band, which gives the 6 to 7 kills a minute the pace assumes.

### C3. Equipment

**When each slot upgrades:**

| Slot                    | Island  | Tier 1 | Tier 2 | Tier 3 | 40         |
| ----------------------- | ------- | ------ | ------ | ------ | ---------- |
| Weapon                  | 1, 4, 7 | 10, 15 | 20, 25 | 30, 35 | 40         |
| Hat                     | 3       | 11     | 21     | 31     |            |
| Top and bottom, or robe | 1, 6    | 12     | 22     | 32     |            |
| Shield                  | 5       | 13     | 23     | 33     | 40 (Sworn) |
| Boots                   | 1       | 14     | 24     | 34     |            |
| Gloves                  | 5       | 16     | 26     | 36     |            |

**Requirements** (your equip-stat answer: level, class and stats):

- `jobs` names the family's first job, so its paths qualify.
- **Weapon minimums:** 3 × level − 5 in the main stat (15: 40, 20: 55, 25: 70, 30: 85, 35: 100, 40: 115). Step-10 weapons have none, so nobody is stuck at the class pick.
- **Armour minimums:** 2 × level + 5.
- Accessories and island gear need a level only. Keeping up needs about 3 of every 5 AP in the main stat.

**Weapons** (attack, or magic attack, as base ± 10%):

| Step                       | Sword / Spear / Greataxe              | Wand / Staff       | Bow / Crossbow           | Dagger / Rapier     | Sceptre / Prayer Staff |
| -------------------------- | ------------------------------------- | ------------------ | ------------------------ | ------------------- | ---------------------- |
| 10 Iron, Oak               | 22 / 26 / 29                          | 22 / 28            | 21 / 24                  | 19 / 21             | 22 / 28                |
| 15 Steel, Yew              | 30 / 36 / 39                          | 30 / 38            | 28 / 33                  | 26 / 28             | 30 / 38                |
| 20 Silversteel, Silverbark | 40 / 48 / 52                          | 40 / 50            | 38 / 44                  | 34 / 38             | 40 / 50                |
| 25 Runed                   | 50 / 60 / 65                          | 50 / 62            | 48 / 55                  | 42 / 48             | 50 / 62                |
| 30 Duskforged, Duskwood    | 62 / 74 / 81                          | 62 / 78            | 59 / 68                  | 53 / 59             | 62 / 78                |
| 35 Starglass               | 74 / 89 / 96                          | 74 / 92            | 70 / 81                  | 63 / 70             | 74 / 92                |
| 40 Ashen                   | Oathblade 88 / Pike 106 / Cleaver 114 | Rod 88 / Spire 110 | Longbow 84 / Arbalest 97 | Fang 75 / Needle 84 | Censer 88 / Crook 110  |

- **Fixed extra lines** grow with the step:
  - Spears, crossbows and rapiers: accuracy +4 to +12.
  - Greataxes: HP +30 to +100.
  - Wands: MP +20 to +75; staves MP +40 to +150.
  - Daggers: crit +1 to +4%.
  - Sceptres: MP +20 to +75; prayer staves Spirit +3 to +8.
- **Values:** 700, 1,500, 2,550, 3,850, 5,400, 7,200 and 9,200 by step. Shops charge 5 × value and pay back 25%, so gear drops do not flood the game with gold.

**Armour, by tier** (defence / magic defence):

| Family                  | Tier 1     | Tier 2        | Tier 3     | Example: the top at 12 / 22 / 32           |
| ----------------------- | ---------- | ------------- | ---------- | ------------------------------------------ |
| Sworn (heavy)           | Guard's    | Vanguard      | Bastion    | 9/3, 20/6, 33/10, Might +2/+3/+5           |
| Adept (robe)            | Apprentice | Scholar's     | Magister's | robe 7/14, 15/29, 25/50, Arcana and MP     |
| Scout (medium)          | Tracker's  | Pathfinder's  | Windward   | 6/4, 14/10, 23/16, Finesse                 |
| Prowler (medium)        | Footpad's  | Nightrunner's | Shadeweave | 6/4, 14/10, 23/16, Finesse                 |
| Cleric (robe over mail) | Acolyte's  | Votary's      | Hallowed   | vestment 9/12, 20/26, 33/44, Spirit and MP |

- **Each tier has a hat, top and bottom (or robe), boots and gloves, plus a shield for the Sworn and the Cleric.**
  - Hats carry the main stat (Sworn: Vigor).
  - Bottoms and boots carry avoid or HP.
  - Gloves carry accuracy, MP or crit.
  - The Ashen Bulwark (shield, level 40) is 60/18 with block +5%.
- **Variance:** defence ±15%; HP and MP lines ±20%.
- **Shop prices:**

  | Slot   | Tier 1 | Tier 2 | Tier 3 |
  | ------ | ------ | ------ | ------ |
  | Hat    | 1,700  | 5,600  | 11,500 |
  | Top    | 3,000  | 9,150  | 18,250 |
  | Bottom | 2,000  | 6,100  | 12,200 |
  | Robe   | 4,950  | 15,200 | 30,450 |
  | Shield | 2,900  | 8,250  | 16,100 |
  | Boots  | 2,650  | 7,150  | 13,600 |
  | Gloves | 1,700  | 4,150  | 7,550  |

**Island gear** (classless, no scroll slots):

| Item                                    | Slot               | Lv  | Stats                      | Price        |
| --------------------------------------- | ------------------ | --- | -------------------------- | ------------ |
| Driftwood Club                          | weapon             | 1   | attack 8                   | starting kit |
| Fisher's Gaff                           | weapon             | 4   | attack 11                  | 300          |
| Orchard Cudgel                          | weapon             | 7   | attack 14                  | 700          |
| Sailcloth Shirt, Trousers, Rope Sandals | top, bottom, boots | 1   | defence 1                  | starting kit |
| Fisher's Cap                            | hat                | 3   | defence 2, HP +5           | 120          |
| Straw Hat (SQ-I2)                       | hat                | 3   | defence 2, avoid +2        | quest only   |
| Oilskin Gloves                          | gloves             | 5   | defence 1, accuracy +2     | 150          |
| Driftwood Buckler                       | shield             | 5   | defence 2                  | 150          |
| Netmender's Vest, Trousers              | top, bottom        | 6   | defence 3 / 2, HP +10 / +5 | 250 / 200    |

**Accessories** (all families; level only). Where a name has two forms, the first is Aurenhold's and the second Solmara's.

| Item                                                 | Slot                 | Lv  | Stats                                                    | Source                       | Binding                  |
| ---------------------------------------------------- | -------------------- | --- | -------------------------------------------------------- | ---------------------------- | ------------------------ |
| Shell Earring                                        | earring              | 2   | HP +10, MP +10                                           | MS-02                        | on pickup                |
| Pebble Charm                                         | earring              | 2   | avoid +2                                                 | SQ-I1                        | on pickup                |
| Tide Copper Ring                                     | ring                 | 5   | HP +10, accuracy +2                                      | island crafting              | none                     |
| Tilly's Lantern                                      | necklace             | 7   | HP +15, MP +15                                           | SQ-I4                        | on pickup                |
| Heartwood Ring                                       | ring                 | 8   | the four attack stats +1 each, HP +15                    | MS-13; Hollowbough 30%       | none                     |
| Kichi's Bell                                         | necklace             | 10  | HP +30, MP +30, avoid +3                                 | MS-14                        | on pickup, never removed |
| Lantern Order Cloak / Lampwright Mantle              | cape                 | 10  | defence +3, magic defence +3, HP +20                     | AU-01 / SO-01                | on pickup                |
| Choir Scarf / Tanner's Wrap                          | cape                 | 13  | magic defence +4, HP +25                                 | SQ-A2 / S2                   | on pickup                |
| Lakeminer's / Brackwater Ring, Pendant, Belt (a set) | ring, necklace, belt | 15  | attack +1 and HP; HP and MP; defence and HP              | 10-20 dungeon; AU-05 / SO-05 | on equip                 |
| Gemset Ring, Pendant, Earring                        |                      | 18  | HP with accuracy, MP or avoid                            | jewelcrafting                | none                     |
| Faun's Reed Pipe / Scholar's Charm                   | necklace             | 23  | HP +40, MP +40                                           | SQ-A5 / S5                   | on pickup                |
| Rimefall / Sunburied Earring, Ring, Cape (a set)     |                      | 25  | HP and MP; attack +2; defence +6                         | 20-30 dungeon; AU-10 / SO-10 | on equip                 |
| Ironhide / Scuteplate Belt                           | belt                 | 25  | defence +8, HP +120, Vigor +2                            | field boss 20%; tokens       | none                     |
| Fine Gemset (three pieces)                           |                      | 28  | twice the Gemset stats                                   | jewelcrafting                | none                     |
| Barrowbound Necklace, Ring, Earring, Cape (a set)    |                      | 35  | HP +100 and MP +100; attack +3; avoid; defence +9        | Barrow; AF-05                | on equip                 |
| Warhide Belt                                         | belt                 | 35  | defence +12, HP +200, Vigor +3                           | Wartotaur 25%; tokens        | none                     |
| Bright Gemset (three pieces)                         |                      | 38  | HP +100 to +130 and the line                             | jewelcrafting                | none                     |
| Frostfang / Emberfang Ring                           | ring                 | 40  | attack +4, magic attack +4, magic defence or defence +10 | Wyrm 15% each; tokens        | on equip                 |

**Sets:**

- Lakeminer's / Brackwater: 2 pieces HP +60; 3 pieces attack and magic attack +3.
- Rimefall / Sunburied: 2 pieces HP +120; 3 pieces attack and magic attack +5, defence +5.
- Barrowbound: 2 pieces HP +200; 3 pieces attack and magic attack +6; 4 pieces boss damage +5%.
- Frostfang with Emberfang: attack and magic attack +6, HP +150.

**Grades and bonus lines:**

- Grades are Normal, Magic, Rare, Epic and Legendary, with drop weights 70 / 20 / 8 / 1.8 / 0.2 (TWOM-style colours). Shop entries are fixed at Normal; bosses and chests use fixed-grade lines.
- **With B6.5b:** Magic gets 0-1 lines, Rare 1-2, Epic 2-3 and Legendary 3, each stronger.
  - Lines show at once on a drop; a Recast Scroll rerolls them and keeps the grade.
  - The pools: a main stat (+1-3 at tier 1 to +3-7 at tier 3); attack or magic attack (weapons and gloves, rings from Epic); HP and MP; defence; accuracy; avoid; crit (from Rare); move speed (boots); boss damage (weapons, from Epic).

**Looks (LPC parts only):**

| Family  | Tier 1                                     | Tier 2        | Tier 3        |
| ------- | ------------------------------------------ | ------------- | ------------- |
| Sworn   | chainmail, nasal helmet, iron; kite shield | plate, steel  | plate, silver |
| Adept   | robe and wizard hat, brown                 | blue and grey | black         |
| Scout   | leather and cloth hood, in leather         | forest        | slate         |
| Prowler | tunic, blue-grey, with a charcoal hood     | black         | black leather |
| Cleric  | white longsleeve, round shield             | silver mail   | gold plate    |

- Capes: teal for Aurenhold, red for Solmara, sky for Rimefall, orange for Sunburied, charcoal for Barrowbound.
- The wand, rapier, crossbow, gloves and more helmets must be imported (gap 8).

**Suggested item ids:**

| Range                                  | Contents                        |
| -------------------------------------- | ------------------------------- |
| 1000-1099                              | island gear                     |
| 2000 + type × 10 + step                | weapons: the Iron Sword is 2010 |
| 3000 + family × 100 + slot × 10 + tier | armour                          |
| 4000s                                  | accessories                     |
| 5000s                                  | consumables (5200s ammo)        |
| 6000s                                  | materials                       |
| 7000s                                  | scrolls                         |
| 8000s                                  | tokens and boss items           |

### C4. Enhancement (B6.5; your answer: MapleStory scrolls)

**Slots:**

| Item                     | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
| ------------------------ | ------ | ------ | ------ | ------ |
| Weapons                  | 5      | 7      | 7      | 8      |
| Hat, top, bottom, shield | 5      | 5      | 7      | 7      |
| Robes                    | 8      | 8      | 10     |        |
| Boots, gloves            | 4      | 5      | 5      |        |
| Accessories              | 2      | 3      | 3      | 5      |
| Island gear              | 0      |        |        |        |

**12 scroll families:**

- Weapon Attack; Weapon Magic Attack (it needs the `magic_weapon` equip type, gap 9).
- Armour Defence; Armour HP.
- Five stat families (for hat, top, robe and accessories).
- Gloves Attack; Gloves Magic Attack.
- Boots Speed.

**Tiers:** Lesser 100%, Intermediate 60%, Greater 30%, Master 10%, Risk 10% (50% destroy). The gain goes by the item's tier.

| Family                                    | Lesser        | Intermediate  | Greater         | Master            | Risk              |
| ----------------------------------------- | ------------- | ------------- | --------------- | ----------------- | ----------------- |
| Weapon attack, by item tier 1 / 2 / 3 / 4 | 1 / 1 / 1 / 1 | 2 / 3 / 4 / 4 | 4 / 5 / 7 / 8   | 6 / 8 / 11 / 12   | 7 / 10 / 13 / 14  |
| Defence, by item tier 1 / 2 / 3 / 4       | 2 / 3 / 4 / 5 | 4 / 6 / 8 / 9 | 6 / 9 / 12 / 14 | 10 / 14 / 18 / 20 | 12 / 17 / 22 / 24 |

- HP, stat, glove and boots scrolls follow the same shape. Glove and boots scrolls start at Intermediate.
- That makes 56 scroll items.

**Sources:**

| Tier         | Where it comes from                                                           | Price                                             |
| ------------ | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| Lesser       | scribes; scribing                                                             | 600 (defence, HP), 1,000 (stats), 2,000 (weapons) |
| Intermediate | drops (about 1 an hour), mini-bosses, chests, scribing with a Folio, tokens   | not sold                                          |
| Greater      | rarer drops, bosses, tokens                                                   | not sold                                          |
| Master       | very rare drops (1 in 30 hours before 30, 1 in 15 after), bosses, Wyrm tokens | not sold                                          |
| Risk         | from level 30: drops, the Wartotaur, the Barrow                               | not sold                                          |

Glove and boots scrolls are never sold or crafted: they are the chase.

**Support items:**

| Item               | Effect                                        | Source                                              |
| ------------------ | --------------------------------------------- | --------------------------------------------------- |
| Protection Scroll  | the next failure keeps its slot               | dungeon bosses 2-3%, the level 25 gift, Hunt Tokens |
| Restoration Scroll | a 30% chance to give back one used slot       | Wartotaur                                           |
| Safeguard          | a Risk scroll cannot destroy the item         | Wyrm                                                |
| Reset Scroll       | removes all upgrades and gives the slots back | the King, 1%                                        |
| Recast Scroll      | rerolls bonus lines, keeps the grade (B6.5b)  | the King 2%; Wartotaur tokens                       |

**First lesson:** OS-4 at about level 15.

### C5. Consumables

**Potions** share the `potion` cooldown group, with the 0.15 s wait. They stack to 200.

| Item              | Effect        | Price           | Sold at                 |
| ----------------- | ------------- | --------------- | ----------------------- |
| Petal Tonic       | 60 HP         | 8               | Tidewick                |
| Dewdrop Tonic     | 40 MP         | 10              | Tidewick                |
| Herb Draught      | 160 HP        | 30              | towns                   |
| Moonwater         | 120 MP        | 35              | towns                   |
| Heartleaf Draught | 360 HP        | 70              | towns                   |
| Clear Moonwater   | 260 MP        | 80              | towns                   |
| Lifebloom Draught | 700 HP        | 150 (camps 180) | capitals, camps         |
| Starwater         | 480 MP        | 160 (camps 190) | capitals, camps         |
| Lantern Elixir    | 50% HP and MP | not sold        | alchemy, bosses, tokens |

**Food** heals over 10 s, with a 10 s `food` cooldown:

| Item                           | Effect   | Price |
| ------------------------------ | -------- | ----- |
| Fish Skewer (Tidewick)         | 250 HP   | 12    |
| Orchard Apple (gathered)       | 100 HP   | —     |
| Trout Pie / Spiced Flatbread   | 700 HP   | 50    |
| Highland Stew / Date Tagine    | 1,800 HP | 120   |
| Pine Needle Tea / Hibiscus Tea | 500 MP   | 60    |
| Frostberry Tea / Saffron Tea   | 1,200 MP | 140   |

**Tonics** last 10 minutes, each with its own status row:

| Tonic                         | Effect                        | Price |
| ----------------------------- | ----------------------------- | ----- |
| Tonic of each stat (5)        | +5                            | 300   |
| Strong Tonic of each stat (5) | +10, level 25                 | 900   |
| Ironbark                      | defence and magic defence +15 | 400   |
| Hunter's Eye                  | accuracy +10                  | 300   |
| Swiftfoot                     | move speed +10                | 500   |

**Other items:**

| Item                        | Effect                          | Price                                         |
| --------------------------- | ------------------------------- | --------------------------------------------- |
| Antidote                    | cleanses poison                 | 40                                            |
| Thawing Salve               | cleanses chill and root         | 60                                            |
| Lamplight Scroll            | return to the map's return town | 40 on the island, 150 elsewhere, 180 at camps |
| Warding Charm               | saves the EXP lost on one death | 2,500, 3 a day                                |
| Satchel Patches (4)         | +4 bag slots in a tab           | gifts only                                    |
| Glass Vial, Blank Parchment | crafting inputs                 | 3, 40                                         |
| Fair Wind Coupon            | +50% EXP for 60 min             | the smaller-side bonus only                   |

**Ammo:**

| Ammo                                                     | Attack | Lv  | Price         |
| -------------------------------------------------------- | ------ | --- | ------------- |
| Wooden Arrow / Bolt                                      | 0      | 10  | 100 for 100 g |
| Iron Arrow / Bolt                                        | 2      | 20  | 100 for 200 g |
| Barbed Arrow / Bolt                                      | 4      | 30  | crafted only  |
| Iron Star                                                | 2      | 10  | 100 for 200 g |
| Steel Star                                               | 4      | 20  | 100 for 400 g |
| Glass Star                                               | 6      | 30  | crafted only  |
| Engine Part (Siegewright; a new ammo type `engine_part`) | 0      | 30  | 10 for 200 g  |

### C6. Shops (B6.7)

- Gear entries are Normal grade, with a family condition, so each family sees its own list.
- Both kingdoms carry the same stock at the same prices.
- Shops pay 25% of value and keep 10 items to buy back.

| Where                             | Stock                                                                                                                                                                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tidewick: Marta (general store)   | Petal and Dewdrop Tonics, Fish Skewer, Lamplight Scroll, Glass Vial; after the class pick, Wooden Arrows, Bolts and Iron Stars                                                                                                   |
| Tidewick: Dorran (smithy)         | the island gear                                                                                                                                                                                                                  |
| Tidewick: Wenna                   | Glass Vials, a Mortar; the island recipes                                                                                                                                                                                        |
| Capital: apothecary               | Herb Draught and up, the kingdom's food, the 13 tonics, Antidote, Thawing Salve, Glass Vial; alchemy                                                                                                                             |
| Capital: weaponsmith and armourer | step-10 and step-30 weapons; tier-1 and tier-3 armour; smithing, breaking down, core folding                                                                                                                                     |
| Capital: fletcher                 | all sold ammo, Engine Parts; fletching                                                                                                                                                                                           |
| Capital: scribe                   | Lesser scrolls, Blank Parchment; scribing                                                                                                                                                                                        |
| Capital: jeweller                 | jewelcrafting                                                                                                                                                                                                                    |
| Capital: shrine                   | Warding Charms, Lamplight Scrolls                                                                                                                                                                                                |
| Capital: quartermaster            | Wartotaur and Wyrm tokens; faction looks                                                                                                                                                                                         |
| Second town                       | the potions up to Clear Moonwater, food, Antidote, Salve, Lamplight Scrolls; step-10 and step-20 weapons and tier-1 and tier-2 armour; Iron ammo and Steel Stars; Lesser scrolls; the hunter's Hunt Token shop; storage and taxi |
| Camp supplier                     | Lifebloom 180, Starwater 190, Antidote 50, Salve 70, Lamplight 180, ammo +20%, Engine Parts 240. No gear, crafting or storage. Ammo is the Scout's potion.                                                                       |

**Token shops** (B6.7 with an item as currency; tokens are bound items):

| Token                                | Spent at              | Buys (price in tokens)                                                                    |
| ------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------- |
| Lamplighter's Mark (RQ-1, RQ-2)      | Juno, Sana            | lamp-themed looks; the title "Lamplighter" at 20                                          |
| Ironhide / Scute Hunt Token          | Kestra, Zeke          | the field-boss belt 30; an Intermediate scroll 8; Protection Scroll 25; Lantern Elixir 2  |
| Wartotaur Token                      | capital quartermaster | Warhide Belt 40; a Greater scroll 20; Restoration Scroll 20; Recast Scroll 25             |
| Wyrm Token                           | capital quartermaster | Frostfang or Emberfang Ring 60; a Master scroll 40; Safeguard 30; 5 Lantern Elixirs for 5 |
| Barrow Seal (RQ-6, the Barrow chest) | camp commander        | a Barrowbound piece 12                                                                    |

**Fixed costs:**

| Cost                    | Price                                                                    |
| ----------------------- | ------------------------------------------------------------------------ |
| Taxi                    | capital to second town 400; second town to camp 600; capital to camp 800 |
| The ferry               | free                                                                     |
| Storage                 | 10 g an item                                                             |
| Mail postage (proposal) | 20 g an attachment                                                       |
| Faction switch          | 300,000 g plus the quest, 30 days apart                                  |

### C7. Gathering and crafting (B6.10)

**Professions.** Anyone may learn all three gathering professions and every recipe kind (question 6).

**Cores.** Any smith breaks gear into cores:

| Gear level | Core   | Count (Normal / Magic / Rare / Epic / Legendary) | Fee   |
| ---------- | ------ | ------------------------------------------------ | ----- |
| 10-19      | Rough  | 1 / 2 / 4 / 8 / 15                               | 50    |
| 20-29      | Fine   | 1 / 2 / 4 / 8 / 15                               | 200   |
| 30-39      | Bright | 1 / 2 / 4 / 8 / 15                               | 600   |
| 40         | Ashen  | 1 / 2 / 4 / 8 / 15                               | 1,500 |

- Until breaking down reads grades, every piece gives 2 cores.
- **Folding:** 6 Rough + 300 g make a Fine Core; 6 Fine + 1,000 g make a Bright Core.
- **The loop:** 4 in 5 gear drops are for another family. Players sell them, trade them or break them into cores.

**Recipes.** Build Aurenhold's sheet, then copy it for Solmara with the material ids swapped. Crafted gear rolls at Magic or better (gap 5).

| Craft                                                | Recipe                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Island                                               | 5 Petal Tonics (3 Sunpetal, 5 Vials, 5 g); 5 Dewdrop Tonics (3 Dewleaf or Bog Mint); Tide Copper Ring (4 Tide Copper, 2 Driftwood, 100 g)                                                                                                                                                                                                                                                                           |
| Alchemy                                              | 5 potions from 3 herbs of the tier, 5 Vials and 20-110 g; Lantern Elixir (2 Ashbloom, 1 Lightmoss, 1 Star-glass, 300 g); tonics (2 herbs, 2 monster parts, 80-250 g); Antidote; Thawing Salve                                                                                                                                                                                                                       |
| Weapon upgrades (TWOM style; the old weapon goes in) | 10→15: 4 Rough Cores, 8 + 4 tier-1 materials, 6 P1 parts, 1,500 g. 15→20: 8 Rough, 12 + 6, 6 P2, 4,000 g. 20→25: 5 Fine, 8 + 4 tier-2, 8 P3, 8,000 g. 25→30: 10 Fine, 12 + 6, 6 P4, a tier-2 gem, 15,000 g. 30→35: 5 Bright, 8 + 4 tier-3, 8 P5, 4 Star-glass, 25,000 g. 35→40 Ashen: 10 Bright, 12 + 6 tier-3, 10 Star-glass, 3 Crown Shards, 1 Great Star-glass, 50,000 g; taught by that type's Smith's Pattern. |
| Armour upgrades                                      | tier 1→2: the piece, 6 Rough, 6 tier-2 materials, 8 A1, 3,000 g. Tier 2→3: 6 Fine, 6 tier-3, 8 A2, 9,000 g. Ashen Bulwark: 8 Bright, 8 tier-3 metal, 2 Crown Shards, 6 Star-glass, 40,000 g.                                                                                                                                                                                                                        |
| Jewelcrafting                                        | Gemset (18): 2 tier-1 gems, 4 metal, 3 Rough, 2,000 g. Fine Gemset (28): tier 2, 6,000 g. Bright Gemset (38): tier 3 and 2 Star-glass, 15,000 g.                                                                                                                                                                                                                                                                    |
| Scribing                                             | Lesser scroll: Parchment, 3 Rough, 2 herbs, 400 g. Intermediate: Parchment, 3 Fine, a gem, 2 herbs, 2,500 g, with that family's Scribe's Folio.                                                                                                                                                                                                                                                                     |
| Fletching                                            | 500 Iron Arrows or Bolts; 500 Barbed; 300 Steel Stars; 300 Glass Stars; 20 Engine Parts                                                                                                                                                                                                                                                                                                                             |

- **Main material:** metal for blades, spears, axes, daggers, rapiers and sceptres; wood or shell for wands, staves, bows and crossbows. The second material is the other one.
- **Parts by band:**

  | Part | Aurenhold     | Solmara      |
  | ---- | ------------- | ------------ |
  | P1   | Goat Horn     | Ray Barb     |
  | P2   | Wolf Fang     | Cobra Venom  |
  | P3   | Goblin Scrap  | Tusk Charm   |
  | P4   | Faun Horn     | Naga Scale   |
  | P5   | Wolfman Claw  | Imp Horn     |
  | A1   | Boar Hide     | Chitin Plate |
  | A2   | Minotaur Horn | Croc Scale   |

- **Recipe items:** Scribe's Folios (drops at levels 20 to 39, 0.005%; 20-30 dungeon bosses 1%) and Smith's Patterns (the King, 1% each). Both need gap 6.
- **About 170 recipes a kingdom.** Build weapons, potions and jewellery first. The armour recipes can come second.

**Material values** (shops pay 25%):

| Material                           | Value                    |
| ---------------------------------- | ------------------------ |
| island                             | 8                        |
| tier 1 / 2 / 3                     | 20 / 40 / 80             |
| Star-glass                         | 300                      |
| Ashbloom                           | 200                      |
| Lightmoss                          | 400                      |
| Great Star-glass                   | 5,000                    |
| gems, tier 1 / 2 / 3               | 600 / 1,600 / 3,600      |
| Rough / Fine / Bright / Ashen Core | 80 / 320 / 1,000 / 3,200 |

### C8. Gold

| Band  | Hours | Income an hour | Potions | Net an hour | Typical spend                                                                                                         |
| ----- | ----- | -------------- | ------- | ----------- | --------------------------------------------------------------------------------------------------------------------- |
| 1-10  | 1.3   | 3,200          | 22%     | 2,500       | island gear; about 2,800 left when boarding                                                                           |
| 10-20 | 3.7   | 16,500         | 27%     | 12,000      | tier-1 pieces, the step-15 craft, Lesser scrolls, travel: about 25,000                                                |
| 20-30 | 8.3   | 34,500         | 25%     | 26,000      | the step-20 weapon, tier 2, crafts, scrolls, player trades: about 90,000                                              |
| 30-40 | 19    | 52,100         | 31%     | 36,000      | tier 3, the step-35 and Ashen crafts, Gemsets, scrolls, charms: about 320,000; the rest goes to trades or chapter two |

- **Sinks:** potions, food and ammo (about 30%), shop gear, Lesser scrolls, crafting and folding fees, breaking-down fees, Warding Charms, taxis, storage, postage and the faction switch. Later: auction tax and guild costs.
- **Gifts:**

  | When          | Gift                                                                   |
  | ------------- | ---------------------------------------------------------------------- |
  | New character | Driftwood Club, the sailcloth set, 10 Petal and 5 Dewdrop Tonics, 50 g |
  | Level 5       | 15 Petal, 15 Dewdrop                                                   |
  | Level 10      | 30 Herb Draughts, 30 Moonwater, Satchel Patch: Use                     |
  | Landing       | 3 Warding Charms, 5 Lamplight Scrolls                                  |
  | Level 15      | 3 Lesser Armour Defence                                                |
  | Level 20      | 40 Heartleaf, 40 Clear Moonwater, Satchel Patch: Etc, a Warding Charm  |
  | Level 25      | a Protection Scroll, 3 Lesser Armour HP                                |
  | Level 30      | 50 Lifebloom, 50 Starwater, Satchel Patch: Equip                       |

- **Path weapons at 30:**

  | Path                      | Weapon   |
  | ------------------------- | -------- |
  | Warden                    | sword    |
  | Lancer                    | spear    |
  | Bloodbinder               | greataxe |
  | Spellweaver, Chronomancer | wand     |
  | Skybinder                 | staff    |
  | Galestrider               | bow      |
  | Siegewright               | crossbow |
  | Gloamblade                | dagger   |
  | Duelist                   | rapier   |
  | Chaplain                  | sceptre  |

### C9. Drops

- **Each monster:** gold 70%; its part 50% (mini-bosses 100%, 3 to 5 of them).
- **Shared tables by level band:**

  | Table   | What it holds                                                                                                           |
  | ------- | ----------------------------------------------------------------------------------------------------------------------- |
  | island  | tonics 3%; each island gear row 0.5%; Tide Copper 1%                                                                    |
  | potions | that band's HP and MP potions, 3% each                                                                                  |
  | gear    | each band row 0.08%, about 10 pieces an hour, 2 of them for your family; each Ashen weapon 0.002%                       |
  | scrolls | Lesser 0.05% each, Intermediate 0.03%, Greater 0.005%, Master 0.001%; from 30, more Greater and Master, and Risk 0.001% |
  | cores   | 1%                                                                                                                      |
  | gems    | the band's gem, 0.3%                                                                                                    |
  | folios  | 0.005% each                                                                                                             |
  | Ashfen  | Star-glass 2%, Ashbloom 1%, Lantern Elixir 0.3%                                                                         |

- **Field mini-bosses:** gold ×10, 3 to 5 parts, 2 to 3 cores, band gear at Magic (1.2% each) and Rare (0.2%), each Intermediate 0.8%.
- **Dungeon mini-bosses:** band gear at Magic 1.5% and Rare 0.3%, each Intermediate 1.5%, each set piece 8%, 3 to 5 cores.
- **Final bosses** (ground drops for the party for 5 s):

  | Boss         | Gear and sets                                                        | Other                                                                                                 |
  | ------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
  | 10-20 bosses | gear Magic 2%, Rare 0.5%, Epic 0.06%; set pieces 10% each            | Intermediate 2.5%, Greater 0.4%; 5-8 Rough Cores; Protection 2%                                       |
  | 20-30 bosses | Magic 2%, Rare 0.6%, Epic 0.1%; sets 12%                             | Intermediate 3.5%, Greater 0.7%, Master 0.1%; 5-8 Fine Cores; Protection 3%; Folios 1%                |
  | The King     | up to Legendary 0.02%; Ashen weapons 0.6% each; Barrowbound 10% each | Intermediate 4%, Greater 1%, Master and Risk 0.2%; 5-8 Bright Cores; Patterns 1%; Recast 2%; Reset 1% |

- **Clear rewards,** for each member once per cleared run:

  | Dungeon | EXP     | Gold   | Items                                                  |
  | ------- | ------- | ------ | ------------------------------------------------------ |
  | 10-20   | 12,000  | 3,000  | 5 Rough Cores, 10 Herb Draughts                        |
  | 20-30   | 50,000  | 8,000  | 5 Fine Cores, 10 Heartleaf                             |
  | Barrow  | 150,000 | 20,000 | 5 Bright Cores, 1-2 Crown Shards (bound), 10 Lifebloom |

- **Field boss ground drops:**
  - Ironhide and Scute: 8,000 to 12,000 g, the belt 20%, Rare tier-2 gear, Intermediate 4%, Greater 1%, 5 to 8 Fine Cores.
  - Wartotaur: 25,000 to 35,000 g, the Warhide Belt 25%, Rare and Epic tier-3 gear, Risk 1%, Restoration 5%.
  - Wyrm: 80,000 to 120,000 g, each ring 15%, Epic and Legendary gear, Master 2%, Safeguard 10%.

### C10. Trade

- **On the island:** anyone trades, mails and parties with anyone.
- **After the ferry:** trade (B7.6, 9 items a side) and mail stay within your side. Chat is shared. Until the auction house comes, selling posts go in world chat.
- **What moves:** Intermediate and rarer scrolls, Rare and better gear (4 in 5 drops are for another family), unworn set pieces, field-boss belts, gathered materials, Star-glass (400 to 900 g each), gems, cores and recipe items.
- **Binding:**

  | Items                                                                        | Binding                                 |
  | ---------------------------------------------------------------------------- | --------------------------------------- |
  | Shop, dropped and crafted gear; scrolls, materials, potions, ammo and charms | none                                    |
  | Dungeon sets and the Wyrm rings                                              | bound on equip                          |
  | Quest gear, keepsakes, tokens and Crown Shards                               | bound on pickup, character storage only |

### C11. EXP pace

| Band  | Hours (solo, new player) | Share from quests and clears | Kills       | Minutes a level           |
| ----- | ------------------------ | ---------------------------- | ----------- | ------------------------- |
| 1-10  | 1.3                      | 50%                          | about 210   | 1 at first, 16 at level 9 |
| 10-20 | 3.7                      | 35%                          | about 1,000 | 14-32                     |
| 20-30 | 8.3                      | 30%                          | about 2,450 | 34-68                     |
| 30-40 | 19                       | 25%                          | about 5,400 | 82-154                    |
| Total | about 32                 |                              | about 9,000 |                           |

**EXP to the next level** (`classes.exp` rows):

| Lv  | EXP   | Lv  | EXP    | Lv  | EXP     | Lv  | EXP     |
| --- | ----- | --- | ------ | --- | ------- | --- | ------- |
| 1   | 40    | 11  | 8,500  | 21  | 55,500  | 31  | 216,500 |
| 2   | 170   | 12  | 10,700 | 22  | 64,500  | 32  | 244,500 |
| 3   | 400   | 13  | 13,300 | 23  | 74,800  | 33  | 275,600 |
| 4   | 750   | 14  | 16,400 | 24  | 86,300  | 34  | 310,100 |
| 5   | 1,250 | 15  | 20,000 | 25  | 99,200  | 35  | 348,400 |
| 6   | 1,900 | 16  | 24,100 | 26  | 113,800 | 36  | 390,700 |
| 7   | 2,750 | 17  | 28,800 | 27  | 130,100 | 37  | 437,400 |
| 8   | 3,750 | 18  | 34,200 | 28  | 148,300 | 38  | 489,100 |
| 9   | 5,050 | 19  | 40,400 | 29  | 168,600 | 39  | 546,100 |
| 10  | 6,650 | 20  | 47,500 | 30  | 191,300 | 40  | 608,900 |

- Reaching level 40 takes 4,657,410 EXP in all.
- Set `expFormula` to `round(37 * pow(level, 2) * pow(1.06, level))` so that levels past 40 follow the curve until chapter two writes its rows. The opening's table replaces the demo world's.
- **Quest guide:** a story step gives 25 to 40% of a level, a side quest 8 to 15%, a repeatable 3 to 5%.
- **Parties** share EXP within 15 levels, with +10% for each extra member.
- **Level gap:** full EXP within 5 levels, then 10% less per level, never below 10%.
- **Death** costs 10% of the level's EXP (a Warding Charm saves it). PvP deaths cost nothing.

---

# Part 3: Building it

## 3.1 What must be in the engine first

The test version's engine blocks (PLAN, "Test version"):

| Track            | Blocks                                                                                                           |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| A                | B6.7 shops (being built), B6.4 mail, B7.1 quests, B7.1b NPC conditions and guards, B7.2 dungeons, B8.19 tutorial |
| B                | B7.5 parties (being built), B8.4 bosses, B8.1 factions, B8.8 world map, B6.12 player windows                     |
| Class engine     | B5.11 class kit, B5.12 class bars, B5.13 healer kit                                                              |
| Also in the test | B6.5 enhancement, B6.10 crafting with gathering, B7.6 trade, B7.4 friends                                        |

Done already: items, inventory, item use, loot, mobs, NPCs, events, chat, buildings, summons, test play.

## 3.2 Engine gaps found (flagged)

| #   | Gap                                                                                                                                                                                                                                                                                                                  | Needed by                                                        | Recommendation or fallback                                                                                                                                                                                                                                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **PvP zone rules are not in the test.** B8.2 (zone rules, the relation provider) is not on the test list, but the Safe, Home, Guarded and Open labels, "hit intruders, they cannot hit back", and guards attacking enemy players all need it.                                                                        | every kingdom map, the Ashfen                                    | Add a slim B8.2 (zone rules and relations only; no battlefields or kill log) to the test (question 1). Fallback: PvP off everywhere in the test.                                                                                                                                                           |
| 2   | **Bonus lines (B6.5b) are not in the test.**                                                                                                                                                                                                                                                                         | gear grades                                                      | Add them (question 2). Fallback: rolled base stats only.                                                                                                                                                                                                                                                   |
| 3   | **Event commands:** set the job; set the faction; lend a trial kit (a status or form that swaps the skill bar, removed on leaving); block potions on a map; no EXP loss on a map; instance-scope counters and counting monsters that enter a region; an NPC's HP as a condition; change an instance's fog mid-fight. | CL, AD, FQ-06, trials, PW-CHA, the Djinn, Old Grin, E7           | Build them with B7.1 and B7.2, or as small additions to B6.9. Fallbacks: a quest-taught skill that works only on trial maps; a respawn point inside each trial; spawners switched by switches and a timer instead of counts; Blessed Bandages; sand dots and black fog regions; a second, misty ferry map. |
| 4   | **Quest objectives from other modules:** chat, trade, friend, guild and enhancement events.                                                                                                                                                                                                                          | MS-08, OS-1, OS-2, OS-4, OS-5                                    | Each module emits a standard event that quests count. Fallback: a talk step.                                                                                                                                                                                                                               |
| 5   | **Loot and crafting extras:** a "pick one" table mode (one sure piece from a chest); a side-wide rate (the Wyrm reward, B8.4 with B8.1); a grade floor for crafted gear; breaking down by grade; an item that teaches a recipe.                                                                                      | bosses, crafting                                                 | Small additions to B5.7 and B6.10. Until then: each line rolls on its own, 2 cores a piece, and recipes are taught by NPCs.                                                                                                                                                                                |
| 6   | **Monster art and AI:** about 30 sheets have no death frames; flying is not built; slows wait for after the test; splitting on death is not built.                                                                                                                                                                   | all maps                                                         | A short fade-and-sink for sheets without deaths (a B5.9b follow-up); flyers walk; roots and stuns stand in for slows; the Colossus split is a B8.4 phase with adds.                                                                                                                                        |
| 7   | **Escorts:** an NPC that walks with the player and has HP.                                                                                                                                                                                                                                                           | SQ-I4, SQ-A4, SQ-S4                                              | A B7.1b fighting NPC on a move route, or a B5.8 follower started by the quest.                                                                                                                                                                                                                             |
| 8   | **Art still missing:** no item icon set is in the repository yet (your answer: the 496-icon set); the paper-doll wand, rapier, crossbow, gloves and more helmets need importing through `tools/lpc`.                                                                                                                 | every item; three weapon types                                   | Import before the gear blocks.                                                                                                                                                                                                                                                                             |
| 9   | **Scroll targets:** all weapons share one equip type.                                                                                                                                                                                                                                                                | Weapon Magic Attack scrolls                                      | Add the equip type `magic_weapon`, or let B6.5 filter scrolls by weapon type.                                                                                                                                                                                                                              |
| 10  | **Not in the test:** the auction house (B7.10), guilds (B7.7), battlefields (B8.3b) and the dialogue editor (B6.9b).                                                                                                                                                                                                 | the capital NPCs, OS-5, OS-6, the authoring of about 150 scripts | Their NPCs stand and say "coming soon"; OS-5 and OS-6 wait. Events are written in the generated forms and sheets (B4.2, B4.2b), which is slower but works.                                                                                                                                                 |

## 3.3 The content blocks, in order

Each block is a few hours of work in light mode. Each block adds its own map ids, content rows, strings and a short playtest in test play (B4.8b). Blocks marked ⚑ hit a gap from 3.2.

| #   | Block                          | What it builds                                                                                                                                                                                                           | Needs from the engine         |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| O1  | Stats, families and pace       | the five stats, the Beginner and five family jobs (placeholder skills), weapon types, the EXP table and `expFormula`, AP, the 10 stat minimums, grades, the `engine_part` ammo type and the `magic_weapon` equip type ⚑9 | classes, combat, items        |
| O2  | Monster art I                  | `monsters.json` entries for the island and the 10-20 packs, sizes, the Kichi and Ash Slime recolours ⚑6                                                                                                                  | B5.9b                         |
| O3  | Monster art II                 | the 20-40, dungeon and boss packs; paper-doll monsters (smugglers, fencers)                                                                                                                                              | B5.9b, B2.20                  |
| O4  | Gear looks and icons           | imports through `tools/lpc` (wand, rapier, crossbow, gloves, helmets); the icon set ⚑8                                                                                                                                   | paperdoll                     |
| O5  | The monster kit                | the m.* skills, warnings by band, damage tiers                                                                                                                                                                           | skills, B5.9b                 |
| O6  | Tidewick                       | the town map, interiors, atmosphere, the login view                                                                                                                                                                      | B2.18, atmosphere             |
| O7  | Island fields                  | beach, meadow, marsh, cave and orchard; spawns, minis, island loot and gold                                                                                                                                              | mobs, loot                    |
| O8  | Island items and shops         | island gear, tonics, food, the starting kit, level gifts, Tidewick shops                                                                                                                                                 | B6.7, B6.3                    |
| O9  | Island people                  | all Tidewick NPCs, Kichi K1 to K9                                                                                                                                                                                        | B6.6, B7.1b                   |
| O10 | Island story                   | MS-01 to MS-14, E1, E2, E5, the postcard mail, tutorial pointers                                                                                                                                                         | B7.1, B6.4, B6.8, B6.9, B8.19 |
| O11 | The Orchard Heart              | the instance, Hollowbough's phases and ending event                                                                                                                                                                      | B7.2, B8.4                    |
| O12 | Faction line and ferry         | FQ-01 to FQ-07, E3, E4, E6, E7, the ferry map, the faction rows, the smaller-side satchel, the island mist on the world map ⚑3                                                                                           | B8.1, B8.8, B6.4              |
| O13 | Level-10 trials                | five trial maps with events, counters and placeholder kits; CL quests ⚑3                                                                                                                                                 | B7.2, events, B7.1            |
| O14 | Island side and social quests  | SQ-I1 to I4, OS-1, OS-2 ⚑4, ⚑7                                                                                                                                                                                           | B7.6, B7.4                    |
| O15 | Candlemere                     | the map, cathedral showcase, interiors, NPCs and guards                                                                                                                                                                  | B2.18, B7.1b, ⚑1              |
| O16 | Port Saffron                   | the map, Lampwrights' Hall, interiors, NPCs and guards                                                                                                                                                                   | as O15                        |
| O17 | 10-20 items and shops          | tier-1 gear and step-10/15 weapons, potions, food, tonics, ammo, capital shops, taxis, shared loot tables                                                                                                                | B6.7, B5.7                    |
| O18 | Aurenhold 10-20 fields         | Shorelight, Bellheather, Whisperpine with monsters, minis, nodes and guard posts                                                                                                                                         | mobs, B6.10 nodes             |
| O19 | Solmara 10-20 fields           | Strand, Shellback, Savanna                                                                                                                                                                                               | as O18                        |
| O20 | Old Lake Mine                  | the dungeon, minis, the Webmother, clear rewards                                                                                                                                                                         | B7.2, B8.4                    |
| O21 | Tidegrotto                     | the dungeon, minis, King Brackwater                                                                                                                                                                                      | B7.2, B8.4                    |
| O22 | Kingdom threads 10-20          | AU-01 to 06, SO-01 to 06, SQ 10-20, RQ-1 and 2, OS-3                                                                                                                                                                     | B7.1, B7.1b                   |
| O23 | Pinefall and Aurenhold 20-30   | the town, Sawtooth, Mossback, Hornfell, Old Ironhide                                                                                                                                                                     | B8.4 field-boss windows       |
| O24 | Ochre Well and Solmara 20-30   | the town, Tusk, Bloomrot, Scutewater, Mother Scute                                                                                                                                                                       | as O23                        |
| O25 | Rimefall Caverns               | the dungeon, minis, the Rime Colossus split                                                                                                                                                                              | B7.2, B8.4                    |
| O26 | Buried Sun Temple              | the dungeon, minis, the Sand Djinn ⚑3 (fog)                                                                                                                                                                              | B7.2, B8.4                    |
| O27 | 20-30 items, shops and threads | tier-2 gear, second-town shops, the Hunt Token shops, AU and SO 07 to 11, SQ 20-30, RQ-3 and 4                                                                                                                           | B6.7, B7.1                    |
| O28 | Family halls                   | ten hall interiors (five per capital), 22 mentors, AD-0 to AD-5 for 11 paths ⚑3                                                                                                                                          | B7.1, B6.4, classes           |
| O29 | Trials at 30, part 1           | Warden, Lancer, Bloodbinder, Spellweaver, Skybinder, Chronomancer ⚑3                                                                                                                                                     | B7.2, events                  |
| O30 | Trials at 30, part 2           | Galestrider, Siegewright, Gloamblade, Duelist, Chaplain; Kichi K11                                                                                                                                                       | as O29                        |
| O31 | Aurenhold border               | Greyfen, Highcairn, Greywatch                                                                                                                                                                                            | mobs, ⚑1                      |
| O32 | Solmara border                 | Aqueduct, Dunes, Sunpost                                                                                                                                                                                                 | as O31                        |
| O33 | The Ashfen                     | three fields, packs, contested nodes, the Wartotaur and the Twinhead Wyrm with side rewards ⚑5                                                                                                                           | B8.4, B8.1, ⚑1                |
| O34 | The Ash Barrow                 | the dungeon, the Grey Herald, Old Grin, the King's lamps ⚑3                                                                                                                                                              | B7.2, B8.4, B7.5              |
| O35 | 30-40 story                    | AU and SO 12 to 15, AF-01 to 06 (two rows each), E8 to E11, the paw-print letter                                                                                                                                         | B7.1, B6.4                    |
| O36 | 30-40 items and path work      | tier-3 and Ashen gear, the sets, the token shops, PW quests, SQ 30-40, RQ-5 and 6                                                                                                                                        | B6.7, B7.1                    |
| O37 | Enhancement                    | the 56 scrolls, support items, slots on every gear row, OS-4 ⚑4                                                                                                                                                          | B6.5                          |
| O38 | Crafting I                     | professions, nodes on every map, materials, gems, cores, breaking down and folding                                                                                                                                       | B6.10                         |
| O39 | Crafting II                    | the recipes: Aurenhold's sheet, then Solmara's copy; Folios and Patterns ⚑5                                                                                                                                              | B6.10                         |
| O40 | Bonus lines                    | the grade line pools, the Recast Scroll                                                                                                                                                                                  | B6.5b ⚑2                      |
| O41 | World map                      | the World → Isle, Aurenhold, Solmara, Ashfen grouping, band labels, markers                                                                                                                                              | B8.8                          |
| O42 | Balance pass                   | bots and a person play 1 to 40; tune HP, EXP, gold and boss times; level-30 test characters for investors                                                                                                                | B4.8b, B8.16 if built         |

The bands can run on two tracks once O1 to O5 are in: O15 to O22 on one, and O6 to O14 on the other.

## 3.4 Where the class blocks slot in

The roster is classic-plus: five families, 11 paths at 30, 16 jobs in all. Following the plan's "one block per class or two for their first and second jobs", that is 10 class blocks:

| Block                                                                                                                                                                                              | What it builds                                                                                                          | Slots in                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| K1 to K5: Sworn, Adept, Scout, Prowler, Cleric first jobs                                                                                                                                          | the main attack and four skills from 10 to 29, growth and AP, the family's `weapons`, effect art keys, the CL trial kit | after B5.11, B5.12 and B5.13; before O13 (O13 can start with placeholder kits and take the real ones when K1 to K5 land); each family must exist before its gear rows (O17) are tied to it |
| K6 to K10: the second jobs of each family (all its paths in one block: Warden, Lancer, Bloodbinder; Spellweaver, Skybinder, Chronomancer; Galestrider, Siegewright; Gloamblade, Duelist; Chaplain) | the 30-39 skills, each path's AD-3 trial kit, any quest-taught PW skill                                                 | before O28 to O30 and O36                                                                                                                                                                  |

They are written from the class menu (docs/game/class-concepts.md) once you approve the skill lists. Gear needs nothing from them beyond the family jobs, because gear follows the family.

---

# Part 4: Questions for you

1. **PvP in the test.** The kingdoms' safe and open fields, the capitals' one-way hitting and the guards all need the zone rules of block B8.2, which is not on the test list. Should a slim B8.2 (zone rules and relations only) join the test?
   **Recommended: yes.** Without it, PvP is off everywhere, and the Ashfen is not really contested.
2. **Bonus lines (B6.5b) in the test?**
   **Recommended: yes.** Your gear answer asks for randomised bonus lines. Without them, the grade colours mean little.
3. **Pace and the investor test.** The real pace is about 32 hours to level 40.
   **Recommended:** keep it in the game, and on the test server raise `expRate` to 3× and offer ready-made level 30 characters (one per family), so investors can try the second jobs in one sitting.
4. **The Twinhead Wyrm's schedule.** Twice a day at public times (proposed 19:00 and 01:00 UTC), with the Wartotaur every 3 hours on a public spot rotation and the kingdom field bosses on respawn windows.
   **Recommended: yes.** Public times stop the boss-timer monopolies TWOM had. The times are settings.
5. **The Ash-Crowned King's look.** The `undead-king` sheet is a small walk-only sprite that looks coarse at 2.5× and has no attack frames. A paper-doll skeleton king (the LPC skeleton body with crown and cape layers) has full slash and spellcast animations.
   **Recommended: the paper-doll king,** drawn at about 1.6×. Keep `undead-king` for a later boss.
6. **The economy rules.** Proposed: anyone may gather and craft everything, with no profession limit; Lesser (100%) scrolls are sold in shops as a gold sink; there are no dungeon entry items for now.
   **Recommended: yes, yes, and no entry items** until the gold view (B8.16) shows too much gold.

---

# Appendix: where the draft parts disagreed, and what this document picked

| Topic                              | The drafts said                                                                                                          | Picked                                                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map names                          | The quest draft used working names (Lakeshore Meadow, the Pinewood, Bearback Ridge, Cinder Road, Gravefield and others). | The maps draft's names. Quests were moved to the matching maps. For example, the Solmara 20-23 field has boarmen and the nagas are at 23-26, so SO-07 is now about boarmen.                 |
| Ashfen                             | three shapes, and no monster tables in the maps draft                                                                    | Smoulder Marsh and Cinder Flats (31-36) and the Starscar (36-40), with the rosters written here; Cinder Road and Gravefield steps were moved to them                                        |
| Hollowbough                        | an open-field boss, or a private instance                                                                                | the Orchard Heart instance, so each player gets the green-again ending; the maps draft's three phases                                                                                       |
| Monster numbers                    | the maps draft's provisional stats, or the pace draft's formulas and per-monster tables (with different monster names)   | the pace draft's formulas, applied to the maps draft's roster. Boss multipliers were adjusted to fit the fight times: Hollowbough ×100, the 10-20 bosses ×70, the Colossus halves 15% each. |
| Dungeon entry and levels           | level 15, 22 and 33, or quest-gated 15/18, 25/28 and 35/38                                                               | the quest gates. The 20-30 dungeon regulars were raised to 25-28 to match.                                                                                                                  |
| Weekly clears                      | 5 / 3 / 2, or 7 / 5 / 3                                                                                                  | 7 / 5 / 3, which the pace is built on                                                                                                                                                       |
| Field boss timings                 | 2 hours, 3 hours and twice a day; or 3 hours, 5 hours and once a day at random                                           | the first set, with public times (question 4)                                                                                                                                               |
| Field boss level                   | 30 or 28                                                                                                                 | 28                                                                                                                                                                                          |
| Webmother, bears, mimic, adder art | the frame's picks                                                                                                        | the packs checked on disk (A13)                                                                                                                                                             |
| Trials at 30                       | one Proving Hall with statues, or 11 themed trials                                                                       | the themed trials (they test each path better), on the Proving Hall base look and the maps draft's ids                                                                                      |
| Level-10 trials                    | two sets of rules                                                                                                        | the maps draft's looks with the quest draft's win, lose and kit rules                                                                                                                       |
| Potions                            | Red, Orange, White and Clear Potions (MapleStory names)                                                                  | the gear draft's own names; quest rewards were renamed to match                                                                                                                             |
| Gathering                          | three different sets of material names, 2 s or 2.5 s gathers, shared or one-at-a-time nodes                              | the maps draft's names on its node lists, with the gear draft's professions, levels and timings; Ashbloom and Great Star-glass were added                                                   |
| Quest gear                         | quest rewards named pieces at levels the gear tables do not have                                                         | each reward points at a gear row of the right level; a few quest-only trinkets were kept                                                                                                    |
| Kichi's Bell                       | a keepsake that does nothing, or a necklace given on the ferry                                                           | a necklace, given at MS-14, kept for good; chapter two uses it                                                                                                                              |
| Kingdom cape                       | given at the choice, or by AU-01 / SO-01                                                                                 | by AU-01 / SO-01, on landing                                                                                                                                                                |
| Smaller-side bonus                 | a 3,000 g satchel with +20% EXP, or 2,000 g with +50% EXP                                                                | 2,000 g, +50% EXP for an hour, 10 potions and the cape at Magic: about 30 minutes of play                                                                                                   |
| Ammo at camps                      | "potions and scrolls only", or ammo at +20%                                                                              | ammo at +20%, since ammo is the Scout's potion; camps are still not towns                                                                                                                   |
| Faction-switch cost                | "costly", or 300,000 g                                                                                                   | a quest, 300,000 g and 30 days apart                                                                                                                                                        |

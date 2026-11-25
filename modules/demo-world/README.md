# demo-world

The investor demo's world (B9.0): a content module. Its seed writes a town, a hunting field
and a small dungeon with their monsters, one class with a basic attack and four skills,
gear, potions, drops, the starting kit, loading tips and first-time hints, all through the
other modules' content types, so the editor can change every part of it afterwards. Its
only code gives new characters their starter skills. Gameplay layer; requires
`core-world`, `characters`, `classes`, `combat`, `status-effects`, `skills`, `mobs`,
`items`, `inventory`, `loot` and `hints` (Review D43). It owns no tables and no content
types.

## When it seeds

The deploy image seeds an empty database by running every module's seed hook and
publishing once (`Server.seedIfEmpty`, [docs/deploy.md](../../docs/deploy.md)). This
module's seed writes the demo only with its `seed` setting on, which is `GAME_WORLD=demo` or
`DEMO_WORLD=1` in the environment (the image sets `GAME_WORLD=opening` and `DEMO_WORLD=0`: it builds the opening, G1;
`GAME_WORLD=opening` keeps this one off). So tests and a new game
of one's own keep core-world's starter field and their own sample content; `DEMO_WORLD=1
pnpm db:seed` builds the demo locally. The seed writes nothing when the demo's town is
there already, so it is safe to run twice. After it writes the demo it stores the
`starterSkills` setting (the Warrior's four skills) and `starterItems` (the kit's potions
on keys 6 and 7).

| Setting         | Default                   | What it does                                                                    |
| --------------- | ------------------------- | ------------------------------------------------------------------------------- |
| `seed`          | `GAME_WORLD` is `demo`    | A new database gets the demo world (server-local: never moves with the game)    |
| `starterSkills` | empty; the seed sets four | Skills every new character knows at level 1, on its skill bar from key 1 onward |
| `starterItems`  | empty; the seed sets two  | Items on a new character's skill bar: `{ slot, item }` (slot 0 is key 1)        |

Its API has one call, `starting(characterId)`: it resolves once a new character's starter
skills and items are on its skill bar (tests wait on it instead of a pause).

## The world

| Map | Name         | What is there                                                                                                 |
| --- | ------------ | ------------------------------------------------------------------------------------------------------------- |
| 2   | Brightwater  | The town square (B2.18's houses, statue, lamps, stalls, trees), where new players start and the dead wake     |
| 3   | Green Meadow | A path from the town to the ruins, a grass plateau with cliffs, a river; slimes (level 1), watchers (level 3) |
| 4   | Old Ruins    | Stone floor cut through rock: the entrance hall, a bats' chamber (level 3), the Bone King's hall (boss, 6)    |

Map 1 stays core-world's starter field, unused. Every demo map returns to the town
(`return_map`: the dead wake at its spawn, pve-death-respawn). Portals: the foot of the
town's street to the meadow's north end; the meadow's south end into the ruins; and back.
The maps are built in code from the starter tileset's LPC tiles (`src/maps.ts`), and their
trees, lamps and stones come from the client's LPC object atlas
(`packages/client-web/public/assets/lpc-objects/demo-objects`), which the seed puts in the
asset store as the object set `demo-objects` with its credits; each object makes the
ground under its foot solid, as the map editor does. No art is drawn in code. Each map has
an atmosphere (B2.17): a sunny town with lit lamps and petals, a meadow with leaves, dim
ruins with fog and motes.

## The Warrior

Every new character is job 0, the Warrior (sword or axe; STR and DEX grow each level). It
starts in the town with a Short Sword in hand (the starting kit's `equip`, B9.0), five Red
Potions and three Blue Potions on keys 6 and 7 (the touch screen's two potion buttons; they
share a 0.15 s wait, owner, 5 November), and its four skills on keys 1 to 4:

| Key | Skill        | Kind                                                                |
| --- | ------------ | ------------------------------------------------------------------- |
| J   | basic attack | The sword's own swing (combat), free                                |
| 1   | Power Strike | A strong hit on one enemy: 3 MP, no cooldown (combat-fight-rhythm)  |
| 2   | Slash Blast  | An area attack around the Warrior, up to six enemies: 6 MP          |
| 3   | War Cry      | A buff: 30% more attack and 5 defense for 30 seconds; 20 s cooldown |
| 4   | Charge       | A dash forward that strikes what it passes; 3 s cooldown            |

The skills cost no skill points (`sp_per_level` 0) and the Warrior gets none (there is no
skill window yet, B6.12). The Bone King's two skills (a slam whose circle glows on the
ground for 0.9 s before it lands, the telegraph; a thrown bone) sit under job 99, which no
character takes, so they never show in a player's skill list.

## Items, monsters and drops

Gear rolls its stats and grade as it drops (gear-random-stats) and asks for a level, the
Warrior, or STR (equip-stat-requirements); armour shows on the character (LPC parts):
Short Sword, Longsword (level 3), War Axe (level 5, 20 STR), Traveler's Hood, Leather Armor
(level 2), Chainmail (level 4), Red Potion (heals 50 HP), Blue Potion (MP, through
characters' `characters.restore`; B6.3 item use). Each monster has a loot table with gold:

| Monster   | Level | HP  | EXP | Drops                                                           |
| --------- | ----- | --- | --- | --------------------------------------------------------------- |
| Slime     | 1     | 40  | 6   | Gold, Traveler's Hood, Leather Armor, Red Potion                |
| Watcher   | 3     | 90  | 18  | Gold, Leather Armor, Longsword, both potions (ranged)           |
| Cave Bat  | 3     | 80  | 20  | Gold, Chainmail, Longsword, both potions (aggressive)           |
| Bone King | 6     | 700 | 220 | Gold, War Axe, Chainmail, Red Potions (boss, a slam and a toss) |

The EXP table (30, 70, 130, 210, ...) takes a new player to level 3 in the meadow and to 4
or 5 by the Bone King, in about ten minutes. The meadow keeps each monster's own
aggression; in the ruins everything attacks (`mobs.map-rule`).

## Hints

Nine first-time hints (the hints module) say the default keys once each: moving and the
portal in the town; J, the skills on 1 to 4 with the potions on 6 and 7, and Z in the
meadow; I and U on the first
pickup; one on the first gear worn and the first level-up; the Bone King's telegraph in the
ruins. All text is plain English in `src/strings.ts` (`demo-world.*` string keys).

## Tests

`modules/demo-world/test/demo-world.test.ts`: off unless switched on (a test game keeps the
starter field, and its characters learn nothing by themselves); on an empty database the
first start builds and publishes it, once; every monster's look names art the client has
(its monster sheets, or LPC parts and palettes of the paper-doll manifest); a new
Warrior's place, sword, potions and skill bar; the town hints once; both potions drunk
over a real connection, a quick second press meeting the 0.15 s wait; straight walkable
lines from each arrival to each portal and to the Bone King; the EXP numbers.
`tests/e2e/demo.test.ts` is the bot that plays it in a browser (the done-when): its first
slime falls to the basic attack alone, it drinks with 6 and 7, and the Bone King drops its
War Axe.

# The MapleStory pivot: what changes, in what order

Owner's decision (24 November, notes and v83 reference): the game becomes a side-scroller with
gravity and weight, an offset camera much lower than today, a walkable lane about 2 x 32 px, and
MapleStory's rules underneath: four stats, its damage formulas, its mob stats and skills, the
same class branches, plus our races and PvP. PvP is a per-map flag (owner, 24 November): a map is a
PvP map or it is not, so a dedicated PvP map is one marked for it, and red names keep their name
effects while village guards hunt them. Factions are dropped (owner, 24 November: "we dont need
factions"); the module stays in the tree but no game content or map plan uses it. The editor stops
publishing straight to live: a creator submits, an admin sees the diff and applies or denies it. The
Android app must be a real app, not a shell. Art comes from the owner's packs (Hippo games, Hero
Pixel editor megapack).

This document was rewritten after reading the whole tree (24 November): every module, package and
app was inventoried by its README, its source and its tests. The short version: **the engine is
mostly built and the game content is mostly missing.** The order below follows from that.

Everything is modular (section 6): the clone's own work arrives as a few new modules and one edited
one, and anything the clone does not want is switched off in `modules.json` rather than deleted.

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

**Locked (owner, 25 November): v83.** One version, written down, so numbers do not drift between
systems. The numbers come from these, checked against each other where they disagree:

| Source                                             | What it gives                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------- |
| mapletip.com/maplestory/gms-v83 (and its subpages) | A browsable GMS v83 database: monsters with stats, items, maps, quests, NPCs    |
| github.com/MapleStoryUnity/wzData                  | The GMS 62 and 83 WZ archives themselves, the data the server files carry       |
| github.com/andrenogrib/gms_v83_wztoweb             | A v83 WZ-to-website exporter with tabbed JSON per data type and Cosmic drop SQL |
| maplearchive.app                                   | Pre-Big Bang archive; fills a gap where v83 is missing or looks wrong           |
| bbb.hidden-street.net                              | Pre-Big Bang database; a second opinion for drops, quests and prices            |

The data bible is compiled from these into `v83-data` rows. Anything the sources disagree on is
written down with both values and the one chosen.

## 2. What the source already has (read 24 November)

The tree holds 48 modules, 17 packages and two Android apps, with about 3,600 tests in 451 test
files. The table groups them by what a MapleStory player would call the system. "Built" means
there is a working module with passing tests, not a sketch; "content" means a sample, not v83.

| Area                  | In the tree                                                                                                                                                                                                                                                   | State                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Accounts              | `accounts` 5.3k lines, 140 tests: login, sessions, email verification, password reset, 2FA for staff, consent, age, deletion window and purge                                                                                                                 | Built                        |
| Sign-in providers     | Google, Discord, Apple, Twitch, Facebook (authorization code + PKCE, state, nonce), linked sign-ins                                                                                                                                                           | Built                        |
| World and maps        | `core-world` 2.1k, 59 tests: maps, regions, portals, instances, private copies, Tiled/LPC terrain import                                                                                                                                                      | Built                        |
| Movement              | `movement` 1.3k, 14 tests: platformer by default, footholds, walls, ropes, ladders, cliffs, speed check, blockers                                                                                                                                             | Built, feel unproven         |
| Camera and renderer   | `render-core` 9.2k, 196 tests: Three.js stage, platformer camera, side map view, tile-size hero, autotile rules                                                                                                                                               | Built                        |
| Characters and stats  | `characters` 5.1k, 76 tests: slots, names, creation, soft delete/restore, content-defined base and derived stats, modifiers, AP, HP/MP, name rules                                                                                                            | Built                        |
| Looks                 | `paperdoll` 1k, 23 tests: layered looks, look sources, sync, client resolution                                                                                                                                                                                | Built                        |
| Classes and EXP       | `classes` 807 lines, 12 tests: job tiers, advancement, level growth, AP gain, EXP table as content                                                                                                                                                            | Built, no job rows           |
| Skills                | `skills` 6.5k, 143 tests: definitions, learning, SP, master levels, books, cast pipeline, kinds, class kits, healer kit, hotbar                                                                                                                               | Built, no skill rows         |
| Combat                | `combat` 4k, 63 tests: hit shapes, lag compensation, rolls, crit, elements, projectiles, ground zones, hit limits, blink, stealth, death                                                                                                                      | Built, own formulas          |
| Monsters              | `mobs` 3.5k, 79 tests: definitions, AI registry and states, 5 Hz tick, spawners, sleeping maps, steering, touch damage, boss phases, guards                                                                                                                   | Built, no monster rows       |
| Buffs and summons     | `status-effects` 1.2k/21, `summons` 1.6k/45, `targeting` 1.1k/42                                                                                                                                                                                              | Built                        |
| Items                 | `items` 2k/36: grades, stats rolled per item, uses, **sets with bonuses**, collections, ammo, weapon, costumes; bonus-line fields exist                                                                                                                       | Built, no item rows          |
| Upgrading             | `enhancement` 1.8k/39: scroll families, slots by gear kind and tier, protect/support items                                                                                                                                                                    | Built                        |
| Bag, storage and bank | `inventory` 5.8k/91: tabs and slots as content, operations, ledger, equip, **storage and account bank**, starting kit, gifts, charm                                                                                                                           | Built                        |
| Shops                 | `shops` 1.8k/38: stock (unlimited, player, daily), buy/sell/buyback, conditions; editor screen exists                                                                                                                                                         | Built                        |
| Trade and auction     | `trade` 916/8: offer, lock, confirm, atomic swap, gold tax. `auction` 1.5k/6: NPC role, buyout, escrow, fees, slots, mail payouts, price history                                                                                                              | Built                        |
| Mail                  | `mail` 2.3k/36: player mail plus system mail, attachments with instance data, overflow registry                                                                                                                                                               | Built                        |
| Loot and EXP          | `loot` 1.9k/33: damage credit, EXP shares, drops with rates, ownership, gold shares                                                                                                                                                                           | Built                        |
| Quests                | `quests` 2.9k/50: steps, objectives, prerequisites, rewards, repeat rules, progress from events, markers, arrow, log, tracker, one-transaction hand-in                                                                                                        | Built, no quest rows         |
| Scripting             | `events` 4.8k/61: RPG Maker MZ-style pages, conditions, switches, variables, common events, touch/autorun/parallel, solid pages                                                                                                                               | Built                        |
| NPCs                  | `npcs` 3.4k/29: definitions, placements, roles, outlaws registry, combat and guards, escorts, idle wander                                                                                                                                                     | Built                        |
| Instances             | `dungeons` 1.3k/32: per-party copies, join/leave/close, death return, daily/weekly entry limits                                                                                                                                                               | Built                        |
| Chat and social       | `chat` 2k/27 (map/world/whisper, channels, slash commands, notices, flood, report hooks), `parties` 1.9k/53, `friends` 1.6k/39, `guilds` 3.1k/28, `players` 1k/17                                                                                             | Built                        |
| PvP                   | `pvp` 1.4k/44: per-map zone rules, relation answers, kill log, honour, ranks, DoT attribution; `wanted` 581 lines                                                                                                                                             | Built, faction-shaped        |
| Factions              | `factions` 842, 29 tests: sides, map and portal rules, capital returns, chat/party/mail/trade guards, conditions                                                                                                                                              | Built, dropped from design   |
| Sessions              | `sessions` 1.2k/37: enter/leave, second device, reconnect token, combat logout, idle timeout, shutdown                                                                                                                                                        | Built                        |
| Safety                | `security` 655/6: staff flags for floods, early casts/attacks, long sessions, shared devices/network                                                                                                                                                          | Built                        |
| Our extras            | `pets` 1.1k/3, `cash-shop` 2.4k/8 (boxes, stylers, locker, dye), `crafting` 2.7k/64 (professions, recipes, nodes, disassembly), `season-pass` 766/2, `titles` 649/2, `hot-time` 536/4, `hints` 312/6, `themes` 989/15, `audio` 672/8                          | Built, some thin test suites |
| Travel                | `travel` 280, no tests: routes content and a service                                                                                                                                                                                                          | Thin                         |
| Editor (server side)  | `editor` 6.2k/148: drafts and revisions, validation, publish and rollback, diff, CSV/Excel import-export, templates, GitHub save, bulk edit                                                                                                                   | Built                        |
| Editor (app)          | `packages/editor` 38.7k/134: map screen with lane painting, database screens per content type, sprites, looks, themes, publish panel, hot-time calendar, PvP screen                                                                                           | Built                        |
| Client                | `packages/client-web` 38.7k/222 and `client-core` 1.8k/54: Three stage, React overlay, ~50 windows (bag, stats, skills, shop, trade, auction, mail, quests, guild, party, cash shop, PvP, wanted, season pass, rankings, pets, settings), touch controls, PWA | Built                        |
| Kernel and server app | `packages/core` 12.5k/226: HTTP and socket servers, ticks, sessions, module loading, content publish, admin console. `server-app` 1.2k/187 with `agent` 5.7k/51: embedded Postgres, panel, backups, Save to GitHub                                            | Built                        |
| Android               | `android/game` and `android/editor`: WebView APKs with the client's files inside, server for sign-in/API/ws                                                                                                                                                   | Built, WebView only          |
| Website               | `site/`: static page builder, docs map, screenshots, its own tests                                                                                                                                                                                            | Built (cut from the design)  |
| Content               | Seeds in 12 modules: creation options, starter map, bag tabs, item grades and ammo, two loot tables, a monster or two, NPCs, paper doll, pets, a quest, one shop, faction sides                                                                               | Sample only                  |

What is **not** in the tree: race content rows, job rows, skill rows, MapleStory item, monster, map
or quest data, the v83 EXP table as data, a submit/approve/deny review queue, and an art import of
the owner's packs into the tileset and sprite libraries.

## 3. What is actually missing

| #   | Missing                                                                                            | Where it bites                           |
| --- | -------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 1   | Every v83 number (section 1's "still missing" list)                                                | Combat, mobs, skills, items, EXP         |
| 2   | Job rows (five branches, tiers, requirements) and skill rows (numbers, kinds)                      | Nothing to advance into or learn         |
| 3   | Item, monster, map, drop and quest content                                                         | The world is a sample map with a slime   |
| 4   | Races: no content type, no stat deltas, no creation step                                           | The owner's own addition                 |
| 5   | v83 damage and EXP formulas (the engine has its own)                                               | Fights and levelling feel wrong          |
| 6   | PvP: zone rules are faction-shaped; player kills never register a red name for guards              | The owner's rule cannot be expressed yet |
| 7   | Review gate: publish is a permission and goes live; no submit, no admin diff, no approve/deny      | The owner's editor rule                  |
| 8   | Lane and camera feel, and tests that still assume the top-down grid                                | Movement and skills                      |
| 9   | Art pipeline: Hippo and Hero Pixel packs are in the repo root, not in the tileset/sprite libraries | The MapleStory look                      |
| 10  | Android hardening: WebView, no store build, input latency untested                                 | The owner's app                          |
| 11  | Menu/title screen authoring in the editor                                                          | The menu editor requirement              |
| 12  | Faction references inside about ten modules (dormant, not removed)                                 | Wording and hooks, not play              |

## 4. The rebuilt order

Each phase ends with something playable and a test that fails today. The difference from the
first version of this plan: most phases are now **data plus wiring**, not new systems.

### Phase 0 — Data bible and decisions (S, blocks everything)

Compile the v83 data from section 1's sources (the owner's server files if they arrive) and turn
every number in section 1 into one checked table: formulas, weapon multipliers, mobs, skills, items,
drops, quests, maps. The version is v83 (owner, 25 November). Record the race list with stat deltas,
and the PvP name-colour rules. Nothing else that reads numbers starts until this exists.

### Phase 1 — Lane, movement and camera (S/M; the system exists)

The platformer lane, footholds, walls, ropes, ladders, cliffs and blockers are built, and the map
editor already paints them. What is left is the feel and the proof: gravity and weight tuning,
camera offset with the lane low in view, monsters and NPCs standing on the lane, portals and spawns
carrying a z, edges and cliffs stopping bodies. Port the movement, skills and combat tests that
still assume the 2D grid (the skills cliff test was the first). Done when a character walks, jumps,
climbs and fights across the starter map on PC and touch, and the server and client agree to the
pixel.

### Phase 2 — Map format and map editor (S/M; the editor exists)

The lane map format, the side-view viewer and the lane painter exist. Left: prove the autotile brush
on ground and walls with the owner's tiles, parallax background layers, the map tree (village →
field → dungeon), large maps without frame drops, and retiring the old top-down maps. Done when a
four-village world can be laid out by a person who has not read the code, and it plays.

### Phase 3 — Stats, AP and races (S/M; stats and AP exist)

Four stats are already content rows, and AP allocation, reset and modifiers are built. Left: set the
four stats and the 5 AP per level, the classic creation rolls (summing to 25), HP/MP growth from the table, job requirements read from stats, and a new **`races` module**: a content type with base
stat deltas, a look and maybe a start map, chosen at creation. Done when a new character picks a
race, rolls stats, spends AP, meets a Warrior's 35 STR, and the numbers match the table.

### Phase 4 — Combat, damage and monsters (M; the engine exists)

Hit shapes, rolls, crit, elements, projectiles, zones, stealth and death are built. Left: v83's
min/max formulas per weapon (weapon attack and multipliers as content), mastery, accuracy and
avoidability, defense, knockback and hit stun feel, damage ranges on the HUD, and the monster and
spawn data from the bible. Done when a level-1 Beginner and a level-10 Warrior hit the same mob for
the ranges the formulas predict, on PC and touch.

### Phase 5 — Classes and skills (M; the engine exists)

The cast pipeline, kinds, class kits, healer kit, master levels, books, SP reset and hotbar are
built and tested. Left: the five branches as content, advancements at 10/30/70/120, SP rules, the
v83 skill numbers retuned into the existing kinds, and Beginner plus Warrior first so the loop is
playable. Done when one branch per job is playable from 1 to 30 with its skills learned and cast.

### Phase 6 — EXP and progression (S; the system exists)

The EXP table is content, levelling and AP/SP gains are built, party EXP splitting exists. Left:
the v83 table to 200, level-up rewards, unspent SP blocking advancement, and the death penalty.
Done when 1 to 30 takes the expected number of mobs and the table is checked against the server.

### Phase 7 — Items, economy and drops (M; the systems exist)

Bag, equipment, scrolls, sets with bonuses, shops, storage, bank, trade, auction, mail and loot are
built. Left: the item and price data, the remaining gear systems the owner kept (bonus stat lines
are half there: the roll fields exist, the display and re-roll do not; elemental gear needs gear
elements and resist stats), and placing the keepers, shops and auction NPCs with the editor. The
Free Market map itself belongs to Phase 8. Done when a character buys, equips, scrolls, drops and
trades gear, stores and withdraws it, and sells and buys through the auction house, with numbers
from the table.

### Phase 8 — World, NPCs and quests (L; the systems exist)

Quests, events, NPCs, guards, escorts, dungeons and portals are built. Left: the four villages
(Henesys, Ellinia, Kerning, Perion) and the fields between them, a dungeon, the **five-room Free
Market** as a meeting map (no player shops; the auction is an NPC service), NPC placements, quest
content and rewards, and the first quest chain. No faction variants: one world for everyone. Done
when a new character walks village to dungeon, trades in the Free Market, and takes and finishes the
first quests.

### Phase 9 — PvP: maps marked for it, names, guards (S/M; the module exists)

The rule is a map flag (owner, 24 November): **a map is a PvP map or it is not.** In the `pvp`
module, collapse the five faction-shaped zone rules to two (safe and PvP) and drop the faction side.
(The code is done, 25 November: `pvp.zone` is safe or pvp, regions the same, the zone and honour
sides are gone, a player kill registers the killer as an outlaw in `npcs` so guards attack red
names, and party or guild members are never enemies on a PvP map, a red name included (owner,
25 November: "you cant attack red name guild or party members"). The timings and penalties are
settled too (owner, 25 November: keep the defaults): pink ten minutes, red an hour of time online,
no PvP death EXP loss unless red, no level bands.) Keep the name effects:
attacking turns a name pink, killing a player who was not fighting turns it red, and it wears off.
Villages are safe maps with guards, and a guard attacks a red name on sight: the NPC side exists
(`fighting.outlaws`); the missing half is player kills registering the killer as an outlaw. Done
when a player can be attacked on a marked map and not in a village, a killer turns red, a village
guard attacks that red name, and no UI asks for a faction or a contested zone.

### Phase 10 — Editor review gate and the menu editor (M; half exists)

Publish is currently a permission (`editor.publish`) that goes live, and Save to GitHub pushes a
`content/...` branch for review outside the game. Left: a new **`review` module** with submit for
review as a first-class queue: a creator's patch of row changes, an admin screen showing the diff
with validation results, and apply or deny with a reason. Then a **`menus` module** for the
menu/title screen authoring the owner asked for, and removing editor options the clone does not use. Done when a creator submits, the admin applies, and
the game shows the change without the creator touching live content; a denied patch changes nothing.

### Phase 11 — Android, art and the nostalgia pass (L)

The APK already ships the client inside itself; the gap is feel and the store, not packaging. Choose
a hardened WebView or a native renderer, fix input latency, safe areas and performance, and produce
the store build. Import the Hippo games and Hero Pixel megapack into the tileset, object and sprite
libraries with credits, and build the MapleStory-feeling HUD, fonts and sounds from them. Done when
the game installs from the store build, plays on a phone without a browser, and a newcomer
recognises the look.

## 5. What matters most, in order

The phases are the build order; this is the ladder that proves the game works.

| Step | What it proves        | Done when                                                                                        |
| ---- | --------------------- | ------------------------------------------------------------------------------------------------ |
| P0   | The numbers exist     | Data bible from the server files; version, races, name-colour rules written down                 |
| P1   | A body on a lane      | Walk, jump, climb, fall and collide on a painted map; the camera feels right on PC and phone     |
| P2   | A fight with v83 math | One mob on one field: damage ranges, hits, death, EXP, level up, four stats and AP               |
| P3   | A character builds    | Race chosen, Warrior to level 10, skills learned and cast, weapon and potion bought and equipped |
| P4   | A world               | One village, three fields, a dungeon and the five-room Free Market, NPCs, and the first quests   |
| P5   | A class works         | All five 1st jobs playable to 30 with their skills, from imported data                           |
| P6   | Players fight players | A map flagged PvP, pink/red names, a village guard attacking a red name                          |
| P7   | The pipeline is safe  | Submit-for-review editor, Android build, the owner's art in the game                             |
| P8   | Breadth               | 2nd, 3rd and 4th jobs, all towns, mobs, items and quests from the data bible                     |

Anything that does not move one of these steps is not next, whatever the old plan says.

## 6. Everything is a module: switch it off, or add one

The tree is modular by construction (`docs/writing-a-module.md`): a module is a package with a
manifest, it is on when its id is in `modules.json`, and its manifest declares `requires` and
`optional`, so a module that is not loaded reports itself absent to the ones that ask instead of
breaking them. That changes what "cut" means here: a row is left out of `modules.json`, no code is
deleted, and turning it back on is a one-line change. It is also how the clone gets its own rules:
as a new module beside the engine, not as a change to the kernel. Third-party modules live in a
`/modules` folder outside the tree and load the same way.

### Switched off in `modules.json`

| Rows                                    | Module(s)                            | What goes with it                                                   | Why                                                                 |
| --------------------------------------- | ------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| B8.1, B8.2c, B8.3, B8.3b                | `factions`, `wanted`                 | Sides, sieges, faction battlefields, bounties                       | No factions; PvP is a map flag. Red names stay in `pvp` (B8.2b)     |
| B7.8, B7.8b                             | none (row only)                      | Guild halls, alliances and wars                                     | v83 has guilds; the `guilds` module stays on                        |
| B7.14, B7.15                            | none (row only)                      | Housing, marriage                                                   | Not in v62/v83                                                      |
| B7.13                                   | none (row only)                      | Achievements                                                        | Later MapleStory; `titles` and rankings are already built as extras |
| B6.10d, B6.10e                          | none (row only; `crafting` stays on) | Deep professions: gathering from maps, profession trees             | Not v83; kept for recipes (decision 8, 25 November)                 |
| B8.4b                                   | none (row only; `dungeons` stays on) | Raid tiers                                                          | v83 has party quests; kept for them (decision 8)                    |
| B8.6, B8.7, B8.20, B8.20b, B8.21        | none (row only)                      | Calendar and weather, live events, Discord/site, push notifications | Not the game; the community can come later                          |
| B10.1, H3, B9.3, B9.3b                  | none (row only)                      | Tauri, the desktop editor, PWA install and switching                | Android is the app; the web client stays for PC play                |
| B4.11, B4.11b, B4.12, B8.5              | none (row only)                      | Layout editor, window editor, particle editor, FX                   | Fixed MapleStory-style UI; effects come from the art packs          |
| B2.9, B2.18, B2.17, B2.16b              | none (row only)                      | Tilt-shift, sloped roofs, atmosphere, LPC generator and imports     | Replaced by the side view and the Hippo/Hero Pixel art pipeline     |
| All H and W rows but four (decision 10) | `agent`, `licence`, `signer`, `site` | Hub, hosting, website                                               | One game run by the owner; the website is already built and off     |
| B9.1, B9.1b-g, O, K, G, J rows          | none (row only)                      | The sample game's plan and content                                  | The real game replaces it                                           |

### Added as new modules (the clone's real work)

| New module            | What it is                                                                                                                | What it hooks into                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `races`               | A content type: name, base stat deltas, a look, a start map; a creation step that applies them and shows the delta        | `characters` stats and creation, `paperdoll` for the look                                 |
| `v83-data`            | The data bible as seed content: jobs, skills, items, monsters, maps, drops, quests and the EXP table                      | The content types of `classes`, `skills`, `items`, `mobs`, `core-world`, `loot`, `quests` |
| `review`              | Submit-for-review: a creator's patch of editor drafts, an admin diff with validation results, apply or deny with a reason | `editor` drafts and publish, `accounts` permissions, `chat` notices                       |
| `menus`               | Menu and title-screen definitions and their editor screen                                                                 | The editor's content types, `themes`, the client's menu bar                               |
| `pvp` (edit, not new) | Two zone rules (safe and PvP), no faction side, player kills registering a red name so guards attack it                   | `npcs`' `fighting.outlaws`, `characters` relations                                        |

Every one of these is a normal module with its own tables, tests and content types, so it can be
turned off like the rest if a game does not want it.

### Built extras: no work, keep them on

These were owner requests and are already in the tree with tests: pets, the cash shop, crafting, the
season pass, titles, hot time, hints, themes, the auction house, mail, storage and bank. They need
no phase work. Only factions clashes with the design; the rest can stay enabled and be decorated
with content later.

### Defer (kept in the plan, after the clone works)

| Rows                            | What                                                                                 | Why later                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| B7.4b                           | Report and block                                                                     | Needed with a public server, not before                          |
| B8.11, B8.12, H2, H2b, H4c, H4d | Backups, monitoring, maintenance, scheduler                                          | The server app's basics are done; this is live-operations polish |
| A1                              | The hard look                                                                        | Refocus it on the pivot's systems, not the old top-down UI       |
| E1, E5-E10, E20, P4, P6         | Undo, where-used, test button, bulk edit, search, fonts, event mode, first-time help | Editor comfort, not content the clone needs                      |
| B8.15                           | Channels                                                                             | One world is enough until players arrive                         |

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

## 7. What stays

The whole engine: accounts, the module/content system, the editor's forms, validation, drafts and
publish, the skill cast pipeline, quests, events, NPCs, dungeons, shops, storage and bank, mail,
trade (including the Free Market), the auction house, bonus stat lines and equipment sets, party,
guilds, PvP (map flag, pink/red name effects, honour), village guards, the server app and its
backups. Factions are the one thing dropped from the design (24 November). All of it is switchable:
`modules.json` decides what a game runs, so none of this has to be deleted to go unused.

## 8. Decisions the owner must make

1. ~~Target version: v62 or v83 (one), and the server files for the numbers.~~ **v83** (owner,
   25 November), from the sources in section 1.
2. Race list and their stat deltas, and whether races change classes or only starting stats.
3. ~~PvP rules: what turns a name pink or red, how long it lasts, and whether PvP maps need level
   bands.~~ **Defaults kept** (owner, 25 November): pink ten minutes, red an hour of time online,
   no PvP death EXP loss unless red, no level bands.
4. Android: hardened WebView first, or a native renderer now.
5. Editor review: who approves (owner only, or admins), and whether a patch can be partial.
6. Which existing top-down content is migrated and which is retired.
7. Factions code: leave the module dormant (recommended, one line in `modules.json`), or remove it
   from the ten modules that reference it when the pivot branch is cut.
8. ~~The cuts in section 6: approve them, or name the ones to keep.~~ **Approved** (owner,
   25 November) with `crafting` and `dungeons` left on: only `factions` and `wanted` leave
   `modules.json`, and the cut rows are dropped from the plan.
9. Which modules launch on: the built extras (pets, cash shop, crafting, season pass, titles, hot
   time) can all go off, and only factions has to. **Open.**
10. ~~The H and W rows: section 6 cuts them all, but PLAN's own "now" list puts W0y and H10c
    next.~~ **Four stay** (owner, 25 November): W0y (the game's own website), H10c (the editor
    usable on a phone), H10f (a stopped or suspended game keeps its website) and H10k (an optional
    newsletter link). Every other H and W row is marked `[-]`.

## 9. Next action

Phase 0: the data bible. Until the server files are in hand, Phase 1's remaining work (camera and
lane feel, porting the tests) can proceed, because it needs no MapleStory numbers.

## 10. What this does to the number

82.9% counts rows this plan now cuts (hub, website, factions, sieges, housing, LPC art) and rows
that must be redone for the side view. The cuts were approved on 25 November (`factions` and
`wanted` off, `crafting` and `dungeons` kept), and the re-baseline has run: **83.7% (520 of 621
points, 129 of 161 rows)** after the H and W rows of decision 10 left the count. Most of the cuts never counted, because sieges, housing, the layout and
particle editors, Tauri, achievements and the Discord/site rows already sat in `extra.json`
("extra, after basic completion"). The seven counted rows that did move were `factions`, the two
PWA app rows, tilt-shift, the LPC generator, atmosphere and sloped roofs: marked `[-]` in
`docs/PLAN.md`, which is the marker the report already skips. The H and W rows the owner kept (decision 10) still count. It is no longer a useful headline. The honest split after
this audit is: engine and editor largely built, game content at the sample stage. The re-baseline is done; track the pivot ladder
(P0-P8) beside it, because every step on that ladder needs content that does not exist yet.

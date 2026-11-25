# Part 8: Build order and sample-game defaults (22, Appendix A)

[Contents](../design.md)

## 22. Build order and milestones

Build in this order. Each milestone must run, have tests and meet its acceptance criteria before
the next. Every system is delivered as its own module, and each milestone's acceptance test also
runs with unrelated modules disabled. The milestones are cut into small blocks in
[PLAN.md](../../PLAN.md), which carries the live status.

| Milestone | Scope                                                                                                                                                                                                                                                                                                                                                                                                                    | Acceptance                                                                                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1        | Monorepo, tooling, core server, module system, SDK, ECS, event bus, protocol and content registries, client-core and platform-layer split, schema validation and migration scaffolding. The core registries (expression, condition, effect, reset clock, schedule trigger, command), session registry, localized string table, schema versioning and content migrations, layer, cycle and manifest lint, disable-test CI | A test module loads, disables and hot-reloads. A headless client-core bot connects and moves. Migrations run from empty and a persistence test passes against real Postgres. The lint reports zero upward edges, and a formula, a condition and an effect register through the SDK |
| M2        | render-core: P2D renderer with chunked tiles, height and cliffs, ramps, objects with depth sorting, overhead fade, camera. Paper-doll baking and atlas with LRU. Audio interface in client-core with stub playback                                                                                                                                                                                                       | Demo map with 100 animated characters with different equipment at 60 FPS, and a live equipment-swap button                                                                                                                                                                         |
| M3        | Server core: tick loop, binary protocol, accounts, character creation, movement and collision, prediction and interpolation, interest management. characters stat engine (stat definitions, stat rows, modifiers, formulas), classes (tiers, growth), audio module with music per map, session, reconnect and shutdown rules, channel-ready hooks                                                                        | Two browsers walk and see each other smoothly with 100 ms latency and 3% packet loss. A new stat added in the editor appears in game                                                                                                                                               |
| M4        | Map editor v1, tileset importer, sprite and paper-doll editor, publish and hot reload. editor module (roles, draft locks, validation runner, serialized publish), stat, class and localization panels, audio library                                                                                                                                                                                                     | Build a map from scratch, publish it and walk in it                                                                                                                                                                                                                                |
| M5        | Combat and the skill engine, controls and tap-targeting, HP and MP, status effects, targeting, relation registry, mobs (2.24) with AI and spawners, damage, EXP, level-up, loot, summons, death, respawn and EXP loss, HUD, job advancement, the effect registry used by skills and combat                                                                                                                               | A playable hunting ground with 3 mob types and a class with 5 skills, all made in the editor                                                                                                                                                                                       |
| M6        | items (grades, ammo types, use definitions, collection list, costumes), inventory (item use, ammo, ledger) with live paper-doll sync, mail, enhancement (scrolls only), shops, npcs, events with sandboxed scripting, crafting and gathering                                                                                                                                                                             | Equipping a sword is seen by every nearby client within one tick. A full craft and enhancement flow works                                                                                                                                                                          |
| M7        | quests, dungeons, parties, chat, friends (block guard), trade with crash-injection tests, storage, guilds with the 16x16 symbol editor, guild-hall, pets, auction on top of mail                                                                                                                                                                                                                                         | Integration tests for trade atomicity and party EXP split. A guild can create a symbol and teleport to its hall                                                                                                                                                                    |
| M8        | factions (late choice), zones, pvp, sieges, bosses with phase state machines, fx (particles, weather, lighting), calendar and seasons, live-events, worldmap, GM tools with the item ledger viewer, privacy export and purge, load-test tool, performance pass                                                                                                                                                           | A bot load test holds a stable 20 Hz tick at 300 bots. The effects and skill acceptance criteria pass                                                                                                                                                                              |
| M9        | A complete sample game built only through the editor, with the Appendix A defaults: 1 town, 2 hunting maps, 1 dungeon with a boss, 2 classes with advancement, 40 items, 10 quests                                                                                                                                                                                                                                       | A new person can follow the docs to create, publish and play it                                                                                                                                                                                                                    |
| M10       | PC build (Tauri v2) with gamepad support and a desktop settings menu                                                                                                                                                                                                                                                                                                                                                     | Same client-core runs as a desktop app                                                                                                                                                                                                                                             |
| M11       | Android build (Capacitor) with touch controls and the Mobile quality preset                                                                                                                                                                                                                                                                                                                                              | Playable on a mid-range Android phone                                                                                                                                                                                                                                              |

The design order puts the renderer (M2) before the server core (M3) (Review D26, decided).
Enchanting is not in any milestone.

### 22.1 Documentation required

README quickstart, architecture overview with Mermaid diagrams, protocol specification, content
schema reference, database guide (ER diagram, tables per module, backup and restore, scaling
notes), editor user guide, and a Docker deployment guide for one VPS running the server, Postgres,
the static client and TLS with Docker Compose (questionnaire: hosting).

## Appendix A: Sample game defaults

Everything here is content for the sample game, not engine behaviour. All values are editable.
Values marked † are starter values proposed in v1.3, not taken from v1.1 or v1.2.

The sample game follows the two reference games (1.3). The owner asked for it to feel like The
World of Magic: IMO: open hunting grounds, skill-based grinding for EXP and loot, a two-faction
PvP world with battlefields, guilds, pets and field bosses. It uses its own names, art (LPC) and
text, nothing taken from that game. Its name is open; "Sample Realm" is the working title.

### A.1 Stats (`characters_stat_defs`)

| Key                                                               | Kind    | Notes                                                                     |
| ----------------------------------------------------------------- | ------- | ------------------------------------------------------------------------- |
| str, dex, int, luk                                                | base    | Allocatable, one stat per AP                                              |
| hp_base, mp_base                                                  | base    | Allocatable. Gain per AP is set per class in `classes_ap_gains`           |
| max_hp, max_mp                                                    | derived | Resource maximums built from hp_base, mp_base, level growth and modifiers |
| weapon_attack, magic_attack                                       | derived | From gear and base stats                                                  |
| weapon_defense, magic_defense, accuracy, avoidability, move_speed | derived | From base stats and gear                                                  |
| crit_rate, crit_damage                                            | rating  | Changed by gear and skills only                                           |
| hp_regen, mp_regen                                                | derived | Amount per regen interval                                                 |

Scrollable stats: weapon_attack, magic_attack, str, dex, int, luk, hp_base, mp_base,
weapon_defense, magic_defense, accuracy, avoidability, move_speed.

### A.2 Classes

| Class    | Primary and secondary | Weapons                                                            | HP and MP profile                       |
| -------- | --------------------- | ------------------------------------------------------------------ | --------------------------------------- |
| Warrior  | str, dex              | One- and two-handed swords, axes, maces, spears, polearms, shields | Highest HP growth, lowest MP            |
| Magician | int, luk              | Staves, wands                                                      | Lowest HP growth, highest MP            |
| Bowman   | dex, str              | Bows, crossbows, with arrows                                       | Medium HP, medium MP                    |
| Rogue    | luk, dex              | Daggers, claws (throwing stars)                                    | Medium HP, medium MP, high avoidability |

Characters start as a base class and advance at level 10 into one of the four classes, with
further advancements at levels 30, 70 and 120 that branch within each class, unlocked by a quest,
a trial or automatically, chosen per tier. Level cap 200. M9 builds two of the four classes in
full (Review D22).

### A.3 Formula slots (combat content)

Each weapon type has its own damage formula (owner, 29 October; Review D29). The sample
types, all editable rows of `combat.weapon-type`:

| Weapon type    | Hands | Kind     | `damage_max`                                                                    |
| -------------- | ----- | -------- | ------------------------------------------------------------------------------- |
| Bare hands     | -     | physical | `(a.stat(str) * 1.4 + a.stat(dex)) * 15 / 100`                                  |
| One-hand sword | 1     | physical | `(a.stat(str) * 4.0 + a.stat(dex)) * a.stat(weapon_attack) / 100`               |
| Two-hand sword | 2     | physical | `(a.stat(str) * 4.6 + a.stat(dex)) * a.stat(weapon_attack) / 100`               |
| Axe            | 1     | physical | `(a.stat(str) * 4.4 + a.stat(dex)) * a.stat(weapon_attack) / 100`               |
| Spear          | 2     | physical | `(a.stat(str) * 5.0 + a.stat(dex)) * a.stat(weapon_attack) / 100`               |
| Dagger         | 1     | physical | `(a.stat(luk) * 3.6 + a.stat(str) + a.stat(dex)) * a.stat(weapon_attack) / 100` |
| Bow            | 2     | physical | `(a.stat(dex) * 3.4 + a.stat(str)) * a.stat(weapon_attack) / 100`               |
| Crossbow       | 2     | physical | `(a.stat(dex) * 3.6 + a.stat(str)) * a.stat(weapon_attack) / 100`               |
| Claw           | 1     | physical | `(a.stat(luk) * 3.6 + a.stat(str) + a.stat(dex)) * a.stat(weapon_attack) / 100` |
| Wand           | 1     | magic    | `(a.stat(int) * 3.0 + a.stat(luk)) * a.stat(magic_attack) / 100`                |
| Staff          | 2     | magic    | `(a.stat(int) * 3.2 + a.stat(luk)) * a.stat(magic_attack) / 100`                |

- `damage_min = damage_max * mastery_percent / 100`, also per weapon type when a row sets it.
- Skills multiply the rolled result by their damage percent divided by 100.
- `hit_chance` and `level_gap` are formula slots over accuracy, avoidability and the level
  difference. Large level gaps reduce damage and hit chance.
- `primary` and `secondary` resolve from the attacker's class (Review D16).

### A.4 Other defaults

| Setting                | Default                                                                             | Source          |
| ---------------------- | ----------------------------------------------------------------------------------- | --------------- |
| Free AP per level      | 5                                                                                   | v1.1 5          |
| Skill points           | 3 per level after each advancement, plus 1 on advancement                           | v1.2 2.18       |
| HP and MP regeneration | Every 10 seconds                                                                    | v1.1 5.1        |
| Factions               | Two; the choice unlocks at level 30                                                 | v1.1 11.1       |
| Party size             | 6                                                                                   | v1.1 16.2       |
| Friend list            | 20                                                                                  | v1.1 16.1       |
| Guild                  | 5 ranks, 10 members expandable to 100, 16x16 symbol                                 | v1.1 16.3       |
| Scroll tiers           | 100, 60, 30 and 10 percent; risk scroll 10 percent with a 50 percent destroy chance | v1.2 2.17.2     |
| Item grades            | Normal, Magic, Rare, Epic, Legendary                                                | v1.1 12         |
| Ammo                   | Arrow, bolt, throwing star. Stacks up to 2000 (arrow, bolt) and 500 to 1200 (star)  | v1.2 2.16       |
| Auction                | 24, 48 or 72 hours; 10 listings per character                                       | v1.1 17         |
| Inventory              | 4 tabs, 24 slots to start, up to 96 †                                               | v1.3            |
| Trade                  | 9 items per side †                                                                  | v1.3            |
| Mail                   | 30-day expiry, 5 attachments, 100-message mailbox †                                 | v1.3            |
| Reconnect and idle     | 30-second resume, 10-second combat logout, 30-minute idle timeout †                 | v1.3            |
| Character slots        | 3 per account, and 3 more to buy or earn                                            | v1.1 2.7, B3.3b |
| Character names        | 3 to 12 Latin letters or digits; a rename holds the old name 30 days                | B3.3b (owner)   |
| Character deletion     | 7-day recovery window; the player restores it †                                     | v1.3, B3.3b     |
| Account deletion       | 30-day recovery window, then purged; gone from backups within 60 days               | 2.26.7, B3.2b   |
| Minimum age            | 13, or the country's age for online services (up to 16)                             | B3.2b (owner)   |
| Dungeon re-entry       | 5-minute grace †                                                                    | v1.3            |
| Audio memory           | 64 MB desktop, 32 MB mobile †                                                       | v1.3            |
| Tiles and characters   | 32 px tiles, 64x64 LPC paper-doll characters                                        | Questionnaire   |
| Language               | English                                                                             | Questionnaire   |

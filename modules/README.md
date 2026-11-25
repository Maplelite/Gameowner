# Built-in modules

Each folder here is one module package (see [docs/writing-a-module.md](../docs/writing-a-module.md)).
`modules.json` at the repository root decides which ones load. Third-party modules load the
same way from `/modules`.

The first built-in modules arrive in M3: core-world, accounts, characters, classes,
movement and audio. The UI theme editor (B4.10) adds themes (the game's fonts and light and dark colours, premade and its own). M5 adds combat (B5.1, B5.2), status-effects (B5.3), skills (B5.4,
B5.4b), targeting (B5.5), mobs (B5.6) and summons (B5.8). M6 starts with items (B6.1: definitions, grades,
rolled stats, ammo types, uses, sets, the collection list and costumes) and inventory (B6.2:
bags, equipping, ammo, the item ledger and storage), then loot (B5.7, B5.7b: drop tables,
items and gold on the ground with the pick-up key, EXP split by damage, rates). The
investor demo (B9.0) adds hints (first-time hints, once each) and demo-world, a content
module whose seed writes the demo world when `GAME_WORLD=demo` (or `DEMO_WORLD=1`), opening
(G1: the real game, levels 1 to 40, whose seed writes each block's part when
`GAME_WORLD=opening`), and npcs
(B6.6: NPCs on maps, idle walks, talking with role buttons such as the storage keeper, with shops (B6.7) the shopkeeper and, with mail (B6.4: player and system mail with gold and items, claims, expiry on the reset clock), the mailbox,
markers, `npc.interacted`), then events (B6.8: map events with pages, conditions and
triggers, switches and variables per player and for the whole server, the interpreter with
a tick budget), then quests (B7.1: quest content with steps, prerequisites, rewards and repeat rules, progress from standard events, the offer and log windows, markers and an arrow to the next target; B7.1b: NPCs and event pages that show at a quest step, switch or level), then chat (B7.3), parties (B7.5: persistent parties, shared EXP, loot rule and gold split, offline rules) and players (B7.6b: who is on a map, name tags and the player menu, profiles). security (B3.1b) keeps flags for staff to review: floods, early casts and attacks,
long sessions, and accounts that share a device or network.

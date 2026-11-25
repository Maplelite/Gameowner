# KichiCreator (formerly MMORPG Maker) Engine: Design Document v1.4

Version 1.4, October 29, 2026.

A modular toolset for building and hosting real-time action MMORPGs: a web editor with a
Perspective 2D (P2D) map system, an authoritative modular server backed by PostgreSQL, and a
browser client built to move to PC and Android.

**This is the single source of truth.** It merges v1.1, the v1.2 addendum, the v1.3 addendum and
the standalone Server Boundary section, then applies the design review
([REVIEW.md](REVIEW.md), issues D1 to D27) and the owner's questionnaire answers of 2026-10-29
([conversation log](../conversation-log.md), section 5). Where the versions disagreed, v1.3 won,
then the review. Nothing here refers to an addendum. The source PDFs stay in this folder for
reference ([README.md](README.md)).

Where a rule changed from the PDFs, the text names the review issue (for example "Review D5").
One question is still open: the script API names (Review D25, 2.11.4), which use the proposal
until the owner confirms.

## Contents

| Part                                                                | Sections                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [1. Foundations](v1.4/01-foundations.md)                            | 1 Vision and pillars, 1.1 Pillars, 1.2 Scope, 1.3 References and decisions; 2.1 Modular core, 2.2 Module contract, 2.3 Built-in modules, 2.4 Tech stack, 2.5 Database, 2.6 Networking, 2.7 Accounts, admin and hot reload, 2.8 Platforms |
| [2. Server boundary](v1.4/02-server-boundary.md)                    | 2.9.1 Kernel services, 2.9.2 Layers, 2.9.3 Ownership, 2.9.4 Provides and requires, 2.9.5 Modularity rules, 2.9.6 Acceptance                                                                                                              |
| [3. Gameplay boundaries](v1.4/03-system-boundaries.md)              | 2.10 Combat and skills, 2.11 Events and triggers (script API), 2.12 NPCs, shops and quests, 2.13 Factions and PvP, 2.14 Chat, friends and parties, 2.15 Map navigation, 2.16 Ammo, 2.17 Scroll enhancement, 2.18 Skill data model        |
| [4. Registries and module specs](v1.4/04-registries-and-modules.md) | 2.19 Core registries (expressions, conditions, effects, reset clock, schedule trigger, commands), 2.20 Inventory and item use, 2.21 Trade, 2.22 Mail, 2.23 Dungeons, 2.24 Mobs, 2.25 Audio                                               |
| [5. Operations](v1.4/05-operations.md)                              | 2.26.1 Channel-ready hooks, 2.26.2 Sessions, 2.26.3 Tick load and shutdown, 2.26.4 Content delivery, 2.26.5 Schema migrations and hot reload, 2.26.6 Localization, 2.26.7 Security and privacy, 2.26.8 Editor roles and GM support       |
| [6. World, characters and combat](v1.4/06-world-and-characters.md)  | 3 World and P2D maps, 4 Paper-doll characters, 5 Characters and stats (5.1 HP and MP, 5.2 Data model), 6 Classes, 7 Progression, 8 Controls and targeting, 9 Skills, 10 Combat and monsters, 11 Factions and PvP                         |
| [7. Items, social, effects, editor](v1.4/07-items-social-world.md)  | 12 Items, 13 Enhancement, 14 Crafting, 15 Pets, 16 Social systems and guilds, 17 Auction house, 18 Effects, weather and seasons, 19 Live events, 20 Economy, 21 The editor                                                               |
| [8. Build order and defaults](v1.4/08-build-and-defaults.md)        | 22 Build order and milestones, 22.1 Documentation; Appendix A Sample game defaults                                                                                                                                                       |

The hub, the host agent, hosted games and self-hosting (PLAN's H5 to H8) have their own design:
[hub.md](hub.md) (7 November, version 2), with its plans, prices and licences in
[hub-plans.md](hub-plans.md) (8 November, for the owner's approval).

Section 2.27 of v1.3 (housekeeping) is applied rather than kept: its module list is 2.3, its
milestone changes are in 22, and its cross-reference fixes are made in place.

## What changed since the PDFs

| Change                                                                                          | Where          | Why                                  |
| ----------------------------------------------------------------------------------------------- | -------------- | ------------------------------------ |
| loot has no optional dependencies; fx and calendar take core-world as optional                  | 2.9.4          | Review D1, D2 (decided)              |
| editor has no module dependencies; admin is optional on inventory only                          | 2.9.4          | Review D3                            |
| Faction chat is a group channel; chat drops factions                                            | 2.13, 2.14     | Review D4                            |
| inventory drops through a drop-handler registry loot fills                                      | 2.9.3, 2.20    | Review D5                            |
| Boss tints and weather are effects fx registers                                                 | 2.24.4         | Review D6                            |
| NPC role shortcuts become the `npc.interacted` standard event                                   | 2.12.2         | Review D7                            |
| A catalog of standard events in the SDK                                                         | 2.1, 2.9       | Review D8                            |
| quests and dungeons can fall back to mail                                                       | 2.9.4          | Review D9                            |
| Event commands are kernel commands marked for scripts                                           | 2.11.4, 2.19.6 | Review D10                           |
| `combat.in-combat` condition for trade, logout and the guild hall                               | 2.9.3          | Review D11                           |
| worldmap reads markers from its dependencies                                                    | 2.15           | Review D12                           |
| combat owns runtime HP; characters saves it                                                     | 2.9.3, 5.2.4   | Review D13 (decided)                 |
| characters owns fame                                                                            | 5              | Review D14                           |
| Tables renamed to the module prefix rule                                                        | 14 to 19, 2.15 | Review D15                           |
| `primary` and `secondary` aliases in damage formulas                                            | Appendix A.3   | Review D16                           |
| HTTP routes authenticate through the auth hook and declare permissions                          | 2.9.1, 2.26.7  | Review D17                           |
| Field maps switch content versions when empty, or by GM command                                 | 2.7            | Review D18 (decided)                 |
| Slots and names are free as soon as a character is deleted                                      | 5.2.1, 5.2.5   | Review D27                           |
| `packages/` layout                                                                              | 2.4            | Review D23 (decided)                 |
| LPC community art only, tests included (owner, 30 October)                                      | 4              | Review D24 (decided)                 |
| Script API with RPG Maker MZ-style names                                                        | 2.11.4         | Review D25 (proposal; question open) |
| Sample game in the style of The World of Magic; English first; one VPS; TOTP in production only | 1.2, 22.1, A   | Questionnaire                        |
| Item stats have a base and an optional variance, rolled per instance                            | 12             | Owner request (29 October)           |
| Weapon types with their own damage formulas; combat content, filled in by items                 | 12, A.3        | Review D29 (owner request)           |
| Weapons show only from an attack until 1 s after it; never when idle or walking                 | 4              | Owner request (30 October)           |
| LPC monster parts on extra layers (tail, wings, horns, fins, ears); off at player creation      | 4              | Owner request (30 October)           |

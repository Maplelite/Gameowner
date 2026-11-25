# Part 2: Server boundary (2.9)

[Contents](../design.md)

This section defines exactly what the server core contains and what must be a module. Rule of
thumb: the core holds only what no module can work without, and it knows nothing about maps,
characters, combat or items. A core with zero modules boots, accepts connections and does
nothing else.

`tools/module-lint/design-graph.ts` encodes 2.9.4 and the review amendments below, and
`pnpm lint:modules` checks both the written graph and the real module packages.

## 2.9.1 Core services (the kernel)

| Service                    | Responsibility                                                                                                                                                                          | Explicitly not in core                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Module loader              | Dependency-ordered load, start, stop, hot reload, manifest validation, semver checks                                                                                                    | Any knowledge of specific modules                                |
| Tick scheduler             | Fixed 20 Hz tick with ordered phases: input, simulate, post-simulate, replicate                                                                                                         | What runs inside each phase                                      |
| ECS and event bus          | Entities, components, systems, and a typed module-to-module event bus with local and global scopes (2.26.1). The SDK carries the catalog of standard events (Review D8)                 | Any built-in component types (position, health and so on)        |
| Transport and protocol     | WebSocket, framing, versioning, message registry by namespace, per-message-type rate limiting, batching                                                                                 | Message content and per-message validation                       |
| Spatial index and interest | Generic spatial hash and interest management over any entity that has registered a position provider                                                                                    | Maps, tiles, collision                                           |
| Simulation spaces          | A generic container that hosts entities and ticks them in isolation. Modules decide what a space is (a map, an instance, a lobby). Space ids are globally unique uuids                  | Map data, portals, regions                                       |
| Content registry           | Zod schema registration, drafts, validation, publish to an immutable content version, hot swap, rollback (last 20), schema versions and migrations                                      | Content meaning and editor forms (the editor module hosts those) |
| Persistence service        | Table and migration registration, repository interfaces, transaction and row-lock helpers, write-behind queue                                                                           | Any table schema of its own beyond operational data              |
| Auth hook                  | An interface for authenticating a connection, and an HTTP request (Review D17), and mapping it to a session. The accounts module implements it                                          | Passwords, accounts, character slots                             |
| Command registry           | Modules register named commands with the contexts they run in (console, GM, script) and a permission. Commands marked for scripts are the event commands (Review D10)                   | Any specific command                                             |
| HTTP host                  | Fastify instance where modules register routes (login, editor API, assets). A route declares its access (public or signed in) and an optional permission the kernel checks (Review D17) | Any route                                                        |
| Platform services          | Config, logging, metrics, roles and permissions, audit log writer. Also the mailer interface for email, the localized string table, and a job runner for timed purges                   | GM tooling, bans (admin module). Email content, translations     |
| Expression engine          | Compile, validate and evaluate formulas for every module (2.19.1)                                                                                                                       | Any formula, variable or function name                           |
| Condition registry         | Named true or false checks that modules register and any module evaluates (2.19.2)                                                                                                      | Any condition                                                    |
| Effect registry            | Typed effect and cost handlers shared by skills, items, events and mobs (2.19.3)                                                                                                        | Any effect type                                                  |
| Reset clock                | Daily and weekly reset events in a configured timezone (2.19.4)                                                                                                                         | What resets                                                      |
| Schedule trigger           | Named triggers that live-events and calendar fire and modules handle (2.19.5)                                                                                                           | What is scheduled                                                |
| Session registry           | One live session per character across all processes, backed by a database constraint (2.26.1)                                                                                           | Accounts, characters                                             |

## 2.9.2 Module layers

Modules are grouped into layers. A module may depend on modules in its own layer or lower
layers, never higher. A lint rule enforces this, together with the ban on importing module
internals. Meta modules call down: nothing in layers 0 to 3 references them, and they drive
lower modules through registries and events.

| Layer         | Modules                                                                                                                                                                          | May depend on                                                               |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 0. Core       | Kernel services above                                                                                                                                                            | Nothing                                                                     |
| 1. Foundation | core-world, accounts, characters, classes, movement, paperdoll, p2d, audio                                                                                                       | Core                                                                        |
| 2. Gameplay   | combat, skills, status-effects, targeting, loot, summons, mobs, items, inventory, mail, enhancement, crafting, npcs, shops, quests, events, dungeons, pets, factions, pvp, trade | Core, Foundation, and other gameplay modules                                |
| 3. Social     | chat, friends, parties, guilds, guild-hall, auction, sieges                                                                                                                      | Core, Foundation, Gameplay (required or optional), and other social modules |
| 4. Meta       | admin, editor, live-events, fx, calendar, worldmap                                                                                                                               | Any lower layer. Every dependency is optional                               |

The editor module hosts the forms, publish panel, asset manager and validation runner that 2.9.1
refers to.

## 2.9.3 Ownership of shared concerns

| Concern                                            | Owner                                                   | How others use it                                                                                                                                     |
| -------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map and space instances                            | core-world (hosts core simulation spaces)               | Other modules join spaces through the core-world API. A non-map game could replace core-world                                                         |
| Position history and lag compensation              | movement                                                | Exposes `rewind(entity, ms)`. Combat calls it and never stores history                                                                                |
| Message validation (range, cooldown, inventory)    | The module that owns the message                        | Core only rate-limits and checks framing                                                                                                              |
| Cross-module data access                           | Each module's public API, events and registries         | No reading another module's tables. Example: mobs asks combat to apply damage, never touches combat tables                                            |
| Cross-module events                                | SDK standard events catalog (Review D8)                 | Any module emits or listens to `entity.killed`, `character.leveled`, `npc.interacted` and the rest without a dependency                               |
| GM commands                                        | Each module registers its own with the command registry | admin provides the console and permissions UI                                                                                                         |
| Persistence of entities                            | The owning module                                       | Declares which components persist through the persistence service                                                                                     |
| Stat definitions, values, derived stats, modifiers | characters                                              | stats API. The same definitions serve characters, mobs, summons and pets                                                                              |
| HP changes, HP cost, HP regeneration, death state  | combat                                                  | `combat.applyHp`, heal, shield, spendHp. Emits `entity.killed`. characters saves the HP column from a provider combat registers (Review D13, decided) |
| MP and other resources                             | characters                                              | `characters.resources.spend` and `restore`                                                                                                            |
| Respawn, revive, EXP loss                          | characters                                              | Listens to `entity.killed`. Death penalty modifier registry                                                                                           |
| Fame                                               | characters                                              | `characters.fame.adjust`, once per day per target on the reset clock, with `character_fame_log` (Review D14)                                          |
| Level-up growth, AP gains, advancement             | classes                                                 | Listens to `character.leveled`                                                                                                                        |
| Skill points                                       | skills                                                  | Listens to `character.leveled` and `class.advanced`                                                                                                   |
| Relations (enemy, friendly, neutral)               | characters                                              | `relations.get(a, b)`. pvp and mobs register providers                                                                                                |
| Groups (party, guild, faction)                     | characters                                              | `groups.of(entity, kind)`. parties, guilds, factions register                                                                                         |
| Interaction blocks                                 | characters                                              | `guards.check(a, b, kind)`. friends registers the block guard                                                                                         |
| In-combat state                                    | combat                                                  | The condition `combat.in-combat`; without combat it reads as not in combat (Review D11)                                                               |
| Ammo                                               | inventory, types in items                               | Cost handlers in the core effect registry                                                                                                             |
| Item use                                           | inventory, definitions in items                         | Effects from the effect registry                                                                                                                      |
| Dropping items on the ground                       | inventory owns a drop-handler registry                  | loot registers into it; without loot, dropping is refused with a message (Review D5)                                                                  |
| Collection list, set bonuses, costumes             | items                                                   | Stat modifiers and a paperdoll look source                                                                                                            |
| Mail and attachments                               | mail                                                    | `mail.sendSystem`                                                                                                                                     |
| Item history                                       | inventory                                               | `inventory_ledger`, read by admin through an API                                                                                                      |
| Dungeon instances and entry limits                 | dungeons                                                | Uses core-world instances and the reset clock                                                                                                         |
| Audio definitions                                  | audio                                                   | Other modules reference audio ids                                                                                                                     |
| Daily and weekly resets                            | Core reset clock                                        | `reset.daily` and `reset.weekly` events                                                                                                               |
| One live session per character                     | Core session registry                                   | Database constraint                                                                                                                                   |
| Player-visible text                                | Core string table                                       | Modules register keys                                                                                                                                 |

## 2.9.4 Provides and requires per module

Amended rows are marked with the review issue; the as-written values are in
[REVIEW.md](../REVIEW.md) and in `design-graph.ts`.

| Module         | Provides                                                                                                                                                                       | Requires                         | Optional                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | ------------------------------------------------ |
| core-world     | Maps, regions, portals, instances                                                                                                                                              | -                                | p2d                                              |
| accounts       | Auth hook implementation, sessions, account settings                                                                                                                           | -                                | -                                                |
| characters     | Character row, stat engine, resources, level and EXP, fame, EXP distributor registry, relation, group and guard registries, death penalty modifiers, respawn and revive, slots | accounts                         | -                                                |
| classes        | Job tiers, advancement, growth and AP gain tables, EXP table                                                                                                                   | characters                       | -                                                |
| movement       | Movement, collision, position history, rewind                                                                                                                                  | core-world                       | p2d                                              |
| paperdoll      | Layered look data, look sync, look-source registry                                                                                                                             | characters                       | -                                                |
| p2d            | Height, cliff and ramp data, projection helpers                                                                                                                                | -                                | -                                                |
| audio          | Audio definitions, playlists, mixer categories, play requests                                                                                                                  | -                                | -                                                |
| combat         | Hit detection, projectiles, ground zones, damage formulas, damage, heal, shield and HP-spend API, threat, death, basic attacks, HP regen, in-combat condition                  | characters, movement             | -                                                |
| skills         | Skill definitions, learning, cast pipeline, skill points, hotbar                                                                                                               | characters, combat               | classes, inventory                               |
| status-effects | Buffs, debuffs, auras, over-time effects, stat modifiers                                                                                                                       | characters                       | combat                                           |
| targeting      | Target selection, auto-target, validity, server revalidation                                                                                                                   | characters, movement             | -                                                |
| loot           | Drop tables, loot rolls, ground items, ownership rules, pickup, drop handler for inventory                                                                                     | items, inventory                 | - (D1, decided; written: mobs, pets)             |
| summons        | Turrets, followers, decoys, caps, cleanup                                                                                                                                      | combat, skills                   | mobs                                             |
| mobs           | Monster definitions, AI, spawners, mini-bosses, bosses                                                                                                                         | core-world, movement, characters | combat, skills, loot                             |
| items          | Item definitions, grades, ammo types, use definitions, set bonuses, collection list, costumes                                                                                  | characters                       | paperdoll                                        |
| inventory      | Bags, equipment, storage, item use, ammo handling, item ledger, drop-handler registry                                                                                          | items, characters                | paperdoll                                        |
| mail           | Mailbox, system mail, attachments, claim                                                                                                                                       | characters, inventory            | -                                                |
| enhancement    | Scroll upgrading                                                                                                                                                               | items, inventory                 | -                                                |
| crafting       | Recipes, professions, gathering                                                                                                                                                | items, inventory                 | npcs                                             |
| npcs           | NPC definitions, placement, quest markers, `npc.interacted` with role tags (D7)                                                                                                | core-world, paperdoll            | events, quests                                   |
| shops          | Shop definitions, stock, buy and sell                                                                                                                                          | items, inventory                 | -                                                |
| quests         | Quest definitions, tracking, quest log                                                                                                                                         | characters                       | items, inventory, events, mail (D9)              |
| events         | Map events, pages, triggers, command interpreter, switches and variables                                                                                                       | core-world, characters           | -                                                |
| dungeons       | Dungeon definitions, instance lifecycle, timers, entry rules                                                                                                                   | core-world, characters           | mobs, loot, quests, items, inventory, mail (D9)  |
| pets           | Companion pets, auto-loot                                                                                                                                                      | characters, items                | inventory, loot                                  |
| factions       | Factions, choice flow, ranks, faction points                                                                                                                                   | characters                       | -                                                |
| pvp            | Zone rules, relation provider, PvP death rules, battlefields, kill log, leaderboards                                                                                           | core-world, characters           | factions                                         |
| trade          | Atomic player-to-player trade                                                                                                                                                  | inventory, characters            | -                                                |
| chat           | Channels, group channels over `characters.groups`, delivery, whispers, moderation                                                                                              | characters                       | - (D4; written: factions)                        |
| friends        | Friend list, blocks, presence                                                                                                                                                  | characters                       | chat                                             |
| parties        | Party membership, shared EXP, party loot rule, group provider                                                                                                                  | characters                       | chat, loot                                       |
| guilds         | Guilds, ranks, symbols, guild skills                                                                                                                                           | characters                       | factions, inventory, chat                        |
| guild-hall     | Halls, decor, storage                                                                                                                                                          | guilds, core-world               | inventory                                        |
| auction        | Listings, escrow, price history                                                                                                                                                | inventory, mail                  | -                                                |
| sieges         | Guild sieges                                                                                                                                                                   | guilds, pvp, core-world          | -                                                |
| fx             | Effects, weather, lighting; `fx.tint` and `fx.weather` effect types (D6)                                                                                                       | -                                | core-world (D2, decided; written: requires)      |
| calendar       | Seasons, world clock                                                                                                                                                           | -                                | core-world (D2, decided; written: requires)      |
| live-events    | Event scheduler, reset overrides, attendance                                                                                                                                   | -                                | quests, mobs, calendar, mail                     |
| worldmap       | Map hierarchy, minimap data, marker layers read from its dependencies' APIs (D12), map search                                                                                  | -                                | core-world, mobs, npcs, quests, parties, pvp, fx |
| editor         | Editor host and API, publish panel, asset manager, validation runner. Works through kernel registries                                                                          | -                                | - (D3; written: all)                             |
| admin          | Console, bans, audit viewer, item ledger viewer, reload tools. Everything else through the command registry                                                                    | -                                | inventory (D3; written: all)                     |

## 2.9.5 Rules that keep it modular

- **Optional dependencies must degrade, not fail.** mobs works without skills (basic attacks
  only). loot works without pets. pets work without guilds. Each module's acceptance test runs
  with every optional dependency disabled.
- **Events over calls.** Prefer a typed event (`entity.killed`, `item.equipped`) to a direct API
  call whenever the caller does not need a return value. Shared events live in the SDK catalog,
  so listening never needs a dependency (Review D8).
- **Registries over hard-coding.** Effects, status types, AI behaviours, formula functions,
  conditions and editor panels are registered by modules, so a third-party module can add one
  without touching another.
- **Registry inversion.** When a lower module needs something only a higher module knows, the
  lower module defines a registry and the higher module registers into it. The registries are:
  relations, groups, interaction guards, EXP distributors and death penalty modifiers
  (characters), look sources (paperdoll), loot ownership rules (loot), equip modifier sources and
  drop handlers (inventory), plus the core condition, effect, cost and command registries and the
  schedule trigger. A lower module never imports a higher one.
- **No upward imports.** A foundation module can never import a gameplay module. A lint rule
  enforces the layer table.
- **Dependency graph.** Required and optional dependencies together must form an acyclic graph.
  A lint rule fails the build on any cycle and on any import with no manifest entry.
- **Meta modules call down** (2.9.2).
- **Disable test.** CI boots the server once per module with that module disabled. Every
  dependent either degrades or refuses to load with a clear error naming the missing module.
- **Empty registries degrade.** A registry with no registrants returns its neutral result:
  relations default to players friendly and monsters enemy, guards allow, and a condition or
  effect with no handler fails validation at publish.
- **Per-game module list.** `modules.json` decides what loads. A game with only accounts,
  characters, movement and chat is a valid chat-room game.

## 2.9.6 Acceptance criteria

- The core boots with zero modules and passes a health check.
- A game with combat, skills and mobs disabled still boots, and players can log in, walk and
  chat.
- Disabling any single module either leaves the rest running or fails fast with an error naming
  the missing dependency. Disabling factions, guilds, parties, pvp, status-effects, skills or
  inventory one at a time still boots the rest.
- A third-party module registers a new effect type, a new editor panel and a new GM command
  using only the SDK. It also registers a condition, a relation provider and a loot ownership
  rule using only the SDK.
- The lint rule fails the build on any upward-layer import, any cross-module table read and any
  cycle. It reports zero upward edges and zero cycles for the full module set in 2.9.4.

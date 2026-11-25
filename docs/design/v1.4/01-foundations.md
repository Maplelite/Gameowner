# Part 1: Vision and architecture basics (1, 2.1 to 2.8)

[Contents](../design.md)

## 1. Vision and pillars

This project is an MMORPG maker. It does for real-time multiplayer action RPGs what a classic
RPG maker does for single-player turn-based games. A creator builds a complete game in a web
editor (maps, characters, equipment, monsters, skills, quests, shops, events, effects),
publishes it, and hosts a live multiplayer world from that data. Combat happens live on the
map. There is no turn-based mode and no separate battle screen.

Two rules run through every system:

- **All game data lives in SQL.** Content and rules are rows in PostgreSQL tables.
- **A creator never needs code.** Code only registers new handler types. Content and rules are
  rows edited in the editor.

### 1.1 Pillars

- Real-time action combat on the map, server-authoritative, with hitboxes driven by animation
  data.
- P2D (Perspective 2D) maps: 2D gameplay data projected with a tilted, pseudo-3D camera. This is
  a required core feature.
- Modular core: a minimal core server with zero gameplay. Every feature is a module.
- True database: PostgreSQL for all player data and game content. No JSON-file or SQLite
  persistence.
- Fully data-driven: adding a skill, monster, boss, map, quest or stat never requires code. Stats
  are rows, not columns.
- Live paper-doll characters: equipment changes appear on every nearby screen immediately.
- Platforms: browser first, then PC, then Android, with one shared client core.
- Style: chunky, readable pixel art with a tilted-perspective look, and a classic-feeling
  progression, world and social structure. The target look is described in
  [visual-reference.md](../visual-reference.md): RPG Maker-style tiles under a perspective
  camera, textured cliff walls, recessed water, waterfalls, stairs, upright trees with shadows,
  optional tilt-shift.

### 1.2 Scope

- **One game first.** The engine builds one game and one world now, with no creator accounts and
  no multi-tenant hosting.
- **Future-proofing at almost no cost.** Every content table carries a `game_id` column
  (default 1), and no module code assumes a single game, so multiple games per server can be
  added later without a redesign.
- **Scaling target for v1.** One process, built channel-ready (2.26.1). Multi-process play is a
  later packaging job, not a redesign.
- **Class roster of the sample game:** Warrior, Magician, Bowman, Rogue (Appendix A). The roster
  is sample content, not an engine requirement.
- **Out of scope for now:** achievements and titles, player shops, mounts and premium currency.
  A third-party module can add them later through the SDK. Faction rank titles stay.
- **Languages:** English ships first; the string table is ready for more (questionnaire).
- **Hosting:** one Docker host, a VPS (questionnaire; see 22.1).

### 1.3 Design references and decisions

- Two reference games guide the design: **MapleStory** (classic systems and formulas) and
  **The World of Magic: IMO** by Com2uS (two-faction PvP battlefields, guild sieges and
  dungeons, collection list, costumes, pets, field bosses, party dungeons). Where this document
  says "like MapleStory", default numbers follow the classic game and stay editable. The owner
  asked for a sample game in the style of The World of Magic (Appendix A).
- **Enchanting is removed.** Scrolls are the only upgrade system (2.17). The +N enchant level
  system and the star enhancement track no longer exist.
- **Stats are fully data-driven.** Stat definitions and every value live in SQL tables, not
  fixed columns. Adding a stat is a row in the editor, not a migration (5.2).
- **Engine focus.** Game content such as the class roster, faction names, stat keys, formulas
  and level numbers are sample-game defaults, not engine requirements. They live in Appendix A.
- **Everything is stored in PostgreSQL.** There is no file, JSON-blob or in-memory-only storage
  for game data.

## 2. Architecture

### 2.1 Modular core and modules

The core server contains no gameplay. Every feature ships as a module on top of it.

- Lifecycle: load modules in dependency order, start, stop and hot-reload them.
- Scheduler: fixed 20 Hz tick with ordered phases (input, simulate, post-simulate, replicate).
- Lightweight custom ECS: entities, components, systems. No shared mutable globals.
- Typed event bus for module-to-module communication, with the SDK's catalog of standard events
  ([Review D8](../REVIEW.md)).
- Protocol registry: modules register their own binary message types in their own namespace. The
  core owns transport, framing, versioning and interest management.
- Content registry: modules register content schemas (Zod). The editor builds forms from them and
  the publish step validates them.
- Persistence service: modules register tables and migrations and use repository interfaces.
- Core registries: expression engine, condition registry, effect registry, reset clock, schedule
  trigger, command registry and session registry (2.19, 2.26.1).
- Config, logging, metrics, roles and permissions, and the hot-reload pipeline.

### 2.2 Module contract

- Each module is a package with a manifest: id, version, dependencies (semver), optional
  dependencies, provided APIs, and everything it registers.
- Modules interact only through the SDK, events, registries and the declared public APIs of
  other modules. Importing another module's internals is a lint error.
- Modules can be enabled or disabled per game in `modules.json`. A game with combat disabled must
  still boot and run.
- The SDK package is the only public surface. It is semver-versioned, typed and documented.
  Third-party modules load from a `/modules` folder using the same SDK. Built-in modules get no
  special access.
- The client and the editor mirror this. Each module package carries its client and editor
  contributions (UI panels, input actions, renderers, editor panels, database editors,
  validation rules), and they follow the same layers. The skill-ui is the client part of
  skills.
- Every module content schema has a `schemaVersion` and ships pure migration functions
  (2.26.5).

### 2.3 Built-in modules

| Module                                                           | Responsibility                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| core-world, p2d                                                  | Maps, regions, portals, instances. P2D map data and perspective support                       |
| audio                                                            | Audio definitions, playlists, mixer                                                           |
| accounts                                                         | Login, sessions, sign-in with other providers (B3.1c)                                         |
| characters                                                       | Character row, stats, resources, level and EXP, fame, relation, group and guard registries    |
| classes                                                          | Job tiers, advancement, growth, EXP table                                                     |
| movement                                                         | Movement, collision, cliffs and ramps, position history                                       |
| paperdoll                                                        | Layered characters, baking, live look sync                                                    |
| combat, skills, status-effects                                   | Hit detection and damage, skill engine, buffs and statuses (buffs are part of status-effects) |
| targeting, loot, summons                                         | Target selection, drops and pickup, summoned units                                            |
| mobs                                                             | Monster AI, spawners, mini-bosses, bosses                                                     |
| items, inventory, mail, enhancement, crafting                    | Items, bags and item use, mailbox, scroll upgrading, crafting and gathering                   |
| npcs, shops, quests, events, dungeons                            | NPCs, shops, quests, visual events and scripting, dungeon instances                           |
| factions, pvp, sieges                                            | Faction choice and ranks, zones and battlefields, guild sieges                                |
| chat, friends, parties, guilds, guild-hall, trade, auction, pets | Social systems, guild hall, secure trade, auction house, companion pets                       |
| fx, calendar, worldmap                                           | Particles, weather, seasons, map navigation                                                   |
| live-events                                                      | Scheduler, timed events, attendance                                                           |
| admin, editor                                                    | GM tools and audit, editor host and publish                                                   |

### 2.4 Tech stack (fixed)

- TypeScript (strict) everywhere, pnpm monorepo, Node 22 LTS.
- Server: Node with the `ws` library and a custom binary protocol. Fastify for HTTP (login,
  character list, editor API, assets).
- Database: PostgreSQL 16 with Drizzle ORM for kernel tables and committed migrations. Modules
  register their own SQL migrations. Docker Compose provides Postgres.
- Renderer: Three.js on WebGL2 with a perspective camera, shared by client and editor through a
  render-core package.
- UI: React with Zustand as a CSS overlay on the canvas. Audio: Howler.js. Tests: Vitest, and
  Playwright with headless Chromium for browser tests. Lint: ESLint and Prettier.
- Repository layout: `packages/` holds core, sdk, shared, client-core, render-core, client-web
  and editor; `modules/*` holds the modules; `tools/` holds the module lint, database scripts
  and the disable test ([Review D23](../REVIEW.md), decided).
- One command, `pnpm dev`, starts the database, server, client and editor.

### 2.5 Database (hard requirement)

- All persistent data lives in PostgreSQL. SQLite, JSON files, flat-file saves and
  in-memory-only persistence are not acceptable. In-memory state is only a cache.
- Player data: accounts, sessions, characters, stats, skills, inventory, equipment, quest
  progress, friends, guilds, storage, mail, trade logs, bans and audit logs.
- Game content: maps, tilesets, sprites, stat definitions, items, skills, classes, mobs, NPCs,
  shops, quests, drop tables, formulas, audio, localized strings and config.
- Operational data: content versions, publish history, module versions, migration history, reset
  clock state.
- Normalized tables with primary and foreign keys, constraints, and indexes on every lookup path.
  Large maps are stored as a `maps` row plus a `map_chunks` table (16x16-tile chunks per layer,
  compressed bytea), never as one JSON blob. JSONB is allowed only for open-ended module
  settings, event command lists and small structured content fields (for example a starting
  kit's item list), and must be validated against its schema. Item instance base stats and
  scroll bonuses are rows, not JSONB.
- Each module owns its tables and registers its own migrations. Table names start with the module
  id (dashes become underscores); a module's own table may also be named exactly after the
  module (`characters`), and per-character tables start with `character_`. A module may not read
  another module's tables directly. Table names that broke this rule are renamed
  ([Review D15](../REVIEW.md)).
- Content versioning: editing writes drafts, and Publish validates and promotes them to an
  immutable content version. The server hot-swaps versions safely. The last 20 versions are
  kept, with one-click rollback (2.26.5).
- Integrity: every operation that moves value (trades, purchases, crafts, storage moves, mail) is
  a single transaction with row locks, so items can never be duplicated or lost. Items have
  unique instance ids.
- Gameplay is simulated in memory and saved by write-behind every 30 seconds, on logout, on map
  change, and immediately for high-value events (level-up, rare drop, trade, craft).
- Operations: `db:migrate`, `db:seed`, `db:reset` and `db:backup` scripts, and tests against a
  real Postgres instance (not mocks).
- Export and import of content as JSON (21) are interchange formats, never the store
  ([Review D20](../REVIEW.md)).

### 2.6 Networking and server authority

- Authoritative simulation at a fixed 20 Hz tick (50 ms). Each map is an isolated instance with
  no shared globals, so instances can move to worker threads later.
- Binary WebSocket protocol with a versioned header. Positions quantized to 1/8 pixel, with
  delta-compressed snapshots and per-client acknowledgment.
- The client sends batched input commands (sequence number, move vector, facing, action bitmask).
  It predicts its own movement and reconciles, and interpolates others with 100 ms of buffering.
- Hit validation is server-authoritative with up to 200 ms of lag compensation using a 250 ms
  position history. Attack animations begin instantly on the attacker's screen, with damage and
  deaths confirmed by the server.
- Interest management by spatial hash (16x16-tile cells, 3-cell radius).
- Anti-cheat baseline: the server validates movement speed, cooldowns, costs, range and inventory
  operations, and rate-limits every message type. Repeat violations are logged and disconnected.
- Each connection's frames are processed strictly in order ([Review C1](../REVIEW.md)).
- Capacity target: 300 concurrent players per process and 50 in one map, with a bot load-test
  tool that reuses the headless client core.

### 2.7 Accounts, admin and hot reload

- Email and password accounts (argon2), or sign-in with Google, Discord and other providers,
  one account linking several and a password (owner, 30 October: "Play first, plus Google";
  B3.1c). A new player plays at once and confirms the email later (2.26.7).
  Database-backed sessions, 3 free character slots per account and 3 more to buy or earn
  (owner, 30 October: "3- can buy 3 more"; B3.3b).
- GM commands: warp, spawn, give, kick, ban, announce, reload, with roles, a GM log and a ban
  table.
- Publishing from the editor validates content and applies it to the running server without a
  restart. Instances made for a run (dungeons, guild halls) finish on the old version and new
  ones use the new version. Open-world field maps never finish, so a field map switches to the
  new version when it is empty, and a GM command can force the switch by moving its players into
  a fresh instance at the same position ([Review D18](../REVIEW.md), decided). Hot reload details
  are in 2.26.5.
- Security, privacy and operations rules are in 2.26.

### 2.8 Platform roadmap and portability

Order of delivery: (1) browser, now; (2) PC (Windows, macOS, Linux); (3) Android. Only the
browser is built in the main milestones, but the architecture makes the others a packaging job.

- The client is split into client-core (protocol, prediction, state, content loading, module
  registry, UI view-models, runnable headless) and thin platform layers behind interfaces:
  Renderer, Input, Audio, Storage, Transport, Clock. client-core has zero DOM or React imports,
  and a lint rule enforces it.
- P2D rendering targets the Renderer interface. The browser implementation is Three.js on WebGL2.
  Audio targets the Audio interface (Howler.js in the browser, 2.25).
- Input is action-based with rebindable keyboard, gamepad and touch mappings. Keyboard and
  gamepad are built now, and the touch scheme (virtual joystick and skill buttons) is designed as
  an interface.
- The UI is responsive, scalable and safe-area aware, with no hover-only interactions.
- Budgets are per platform: GPU atlas 128 MB on desktop and 64 MB on mobile, decoded audio 64 MB
  on desktop and 32 MB on mobile, compressed textures, and a lower-quality preset.
- Transport is an interface (WebSocket now). The binary protocol is fully documented and
  platform-independent ([protocol.md](../../protocol.md)).
- Future packaging: PC through Tauri v2 and Android through Capacitor, both wrapping the same web
  client.

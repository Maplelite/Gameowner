# Part 3: Gameplay system boundaries (2.10 to 2.18)

[Contents](../design.md)

## 2.10 Combat and skills boundary

Skills decide what happens. Combat decides who gets hit and for how much. Status-effects decide
what lingers. Skills never change HP, and combat never knows what a skill is. This replaces the
overlapping descriptions in sections 9 and 10.

### 2.10.1 Who owns what

| Module         | Owns                                                                                                                                                                                                                                                                      | Does not own                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| skills         | Skill definitions, per-level tables, learning rules, skill point spending, cooldowns, costs, charges, the cast pipeline (validate, charge cost, cast timing, cancel rules), hotbar and toggle state                                                                       | Hit detection, damage, HP changes, status ticking |
| combat         | Hitboxes, projectiles, ground zones, hit detection (using movement's rewind API), damage formulas, crits, accuracy and avoidability, elements, PvP modifiers, all HP changes including heals and shields, aggro and threat, death, basic attacks, the in-combat condition | Skill data, cooldowns, costs, learning            |
| status-effects | Stuns, slows, buffs, debuffs, damage and heal over time, auras, stacking and dispel rules, stat modifiers                                                                                                                                                                 | Damage math (it asks combat to apply each tick)   |

### 2.10.2 The contract between them

1. **Cast.** skills validates the request, charges the cost, starts the cooldown and times the
   cast. An HP cost is charged with `combat.spendHp`; MP and other resources use
   `characters.resources`.
2. **Attack request.** At each active frame, skills calls `combat.attack(attackerId, AttackSpec)`.
   An AttackSpec holds: source (skill id or basic attack), shape and size, origin and facing,
   spawn kind (instant hit, projectile or ground zone), damage percent, hit count, element, max
   targets, pierce, falloff, an ordered list of effects to apply on hit, `costs` (attack cost
   entries such as ammo, 2.16) and `bonuses` (stat modifiers valid for that one attack).
3. **Resolve.** combat finds the targets (with lag compensation), rolls damage, changes HP, and
   emits `entity.damaged` and `entity.killed`.
4. **Effects through the registry.** combat resolves each effect in the list through the core
   effect registry. status-effects registers apply-status, cleanse and dispel; combat registers
   damage, heal, shield and knockback. combat therefore has no dependency on status-effects or
   skills.
5. **Relations.** combat and targeting ask `characters.relations.get(a, b)` for enemy, friendly
   or neutral. pvp registers a provider into that registry. Neither combat nor targeting depends
   on pvp or factions.
6. **Basic attacks.** combat builds its own AttackSpec from the equipped weapon, with an ammo
   cost of one for weapons whose definition names an ammo type. With skills disabled,
   basic-attack combat still works.
7. **Death.** combat only marks death and emits `entity.killed`. Respawn and EXP loss belong to
   characters (5.2.4).
8. **Loot ownership.** loot listens to `entity.killed`. parties registers its ownership rule into
   loot, so loot never imports parties.
9. **Events out.** skills emits `skill.cast.started`, `skill.cast.ended`, `skill.learned`,
   `skill.points-reset` and `skill.master-rolled`.
   Other modules (fx, quests, pets) listen and never call skills directly.

### 2.10.3 targeting, loot and summons

- **targeting**: selected target per player, tap-select validation, auto-target when nothing is
  selected, target cycling, validity rules (death, range, leash, PvP rules), server revalidation
  of the client's chosen target. Provides `targeting.resolve(entity, filter, range)` to combat and
  skills. Requires characters and movement; no optional dependencies.
- **loot**: drop tables, loot rolls, ground items, ownership (top damage or party for a short
  time, then free for all), pickup rules including manual pickup of rare items. Listens to
  `entity.killed`. Provides `loot.pickup` for pets, and registers the drop handler inventory uses
  for dropped items (Review D5). Requires items and inventory; no optional dependencies: mobs
  names its loot table (2.24.1) and calls loot, pets call `loot.pickup` (Review D1, decided).
- **summons**: spawning and despawning of turrets, followers and decoys, lifespan, inherited stat
  percentage, cap per owner, and cleanup on logout, map change or owner death. Summons cast their
  skills through skills and attack through combat.

### 2.10.4 Decisions recorded

- Projectiles and ground zones belong to combat, because anything that hits belongs to combat.
  Skills only asks for them.
- Basic attacks belong to combat, not to a built-in skill.
- Heals and shields belong to combat, so skills never writes HP.
- Buffs are part of status-effects. There is no separate buffs module.
- Auto-hunt (8.1) is a client feature that issues normal inputs. It needs no server module.
- The sample damage formula's `a.stat(primary)` and `a.stat(secondary)` are aliases in combat's
  damage context, resolved from the attacker's class at evaluation (Review D16).

### 2.10.5 Acceptance criteria

- With skills disabled, players can target a mob and kill it with basic attacks, and loot drops.
- skills uses only combat's public API. A lint rule fails the build if skills imports combat
  internals or writes HP.
- A custom replacement for skills can drive combat using only `combat.attack`.
- Killing a mob while a pet is active and a party is present gives the right loot owner and EXP
  split.
- Disabling targeting leaves attacks working with facing-direction fallback.
- With status-effects disabled, a skill that applies a stun still casts and deals damage. The
  stun entry is skipped and a warning is logged. The editor flags the skill at publish.
- With pvp disabled, no player damages another player and monsters still work.

## 2.11 Event and trigger system (module: events)

The events module is the engine's no-code scripting layer, modelled on RPG Maker. A creator
places events on maps, gives each event pages with conditions, picks a trigger, and fills a
command list. Everything runs on the server. It is separate from live-events, which is only the
time-based scheduler.

### 2.11.1 Building blocks

| Concept      | What it is                                                                                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map event    | An event placed on a map at a position. It has a name, a graphic and one or more pages                                                                                                             |
| Event page   | One set of: conditions, graphic, movement type, trigger, options and a command list. The active page is the highest-numbered page whose conditions are met                                         |
| Conditions   | Switch on, variable compare, self-switch on, plus any condition from the core condition registry (item owned, level, class, quest state, faction, season, weather, time of day, party size, guild) |
| Trigger      | What starts the command list (2.11.3)                                                                                                                                                              |
| Command list | An ordered list of commands with branches and loops (2.11.4)                                                                                                                                       |
| Common event | A command list not tied to a map. It is called from other events, started by a trigger, or run when a switch turns on                                                                              |
| Switch       | A named on/off flag                                                                                                                                                                                |
| Variable     | A named integer                                                                                                                                                                                    |
| Self-switch  | Four flags (A to D) private to one event, used for chests, doors and one-time scenes                                                                                                               |

### 2.11.2 State scopes (multiplayer)

RPG Maker has one player, so the engine adds a scope to every switch, variable and self-switch.
The creator picks the scope when defining it.

| Scope    | Meaning                                                                                  | Example                                              |
| -------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Player   | Stored per character in the database. Other players do not see it                        | A chest each player can open once. Quest flags       |
| Global   | One value for the whole server, persisted                                                | A world boss was defeated. A town festival is active |
| Instance | One value per map instance (party dungeon, guild hall). Cleared when the instance closes | A dungeon door opened by the party                   |

### 2.11.3 Triggers

| Trigger             | Starts when                                                                                                | Runs for                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Action              | A player interacts with the event (tap, or the context button in range)                                    | That player                                        |
| Touch               | A player steps onto or into range of the event                                                             | That player                                        |
| Event touch         | A moving event reaches a player                                                                            | That player                                        |
| Autorun             | The page becomes active, and it repeats until a switch ends it                                             | Map or instance (default), or each player (option) |
| Parallel            | Always, in the background, without blocking anyone                                                         | Map or instance (default), or each player (option) |
| Region enter / exit | A player enters or leaves a painted region                                                                 | That player                                        |
| Game event          | A standard event fires: mob killed, level up, item used, quest completed, login, logout, death, skill used | The player involved                                |
| Schedule            | A schedule trigger fires (daily reset, season change, time of day)                                         | Global                                             |

### 2.11.4 Commands

Event commands are entries in the kernel command registry marked usable from scripts, with a
parameter schema the editor builds forms from (Review D10). Any module registers its own, and
the editor's event command picker lists every script-enabled command. events ships only the
Message, Flow control, State and Script groups; the other groups come from the owning modules.

| Group               | Commands                                                                                                                 | Registered by                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Message             | Show text (with faces and name box), show choices, input number, select item, show picture                               | events                                                         |
| Flow control        | Conditional branch, loop, break loop, exit event, label and jump, call common event, comment, wait                       | events                                                         |
| State               | Control switch, variable, self-switch and timer                                                                          | events                                                         |
| Character           | Change gold, items, EXP, level, HP and MP, skills, class and status effects                                              | characters, inventory, combat, skills, classes, status-effects |
| Movement and camera | Warp, set move route, scroll camera, show or hide event, change graphic                                                  | core-world, movement, events                                   |
| World               | Spawn mob, set weather, tint or lighting, play BGM or sound effect, set time of day                                      | mobs, fx, audio, calendar                                      |
| Systems             | Open shop, storage, crafting or auction. Start, advance or complete a quest. Party and guild actions                     | shops, inventory, crafting, auction, quests, parties, guilds   |
| Script              | Run script: sandboxed JavaScript in QuickJS (WASM) with a limited API, CPU time limit and memory cap, always server-side | events                                                         |

**Script API (Review D25, proposed; the owner's confirmation is pending).** The Script command
is the same idea as RPG Maker MZ's Script event command, sandboxed because it runs on the shared
server. MZ plugins correspond to this engine's modules. The API uses MZ-style names:

| Name                                                                         | Does                                         |
| ---------------------------------------------------------------------------- | -------------------------------------------- |
| `$gameSwitches.value(id)`, `$gameSwitches.setValue(id, on)`                  | Read and write switches in the run's scopes  |
| `$gameVariables.value(id)`, `$gameVariables.setValue(id, n)`                 | Read and write variables in the run's scopes |
| `$gamePlayer.level`, `$gamePlayer.classId`, `$gamePlayer.x`, `$gamePlayer.y` | Read the player the run belongs to           |
| `command(name, params)`                                                      | Run any script-enabled command               |
| `log(text)`                                                                  | Write to the server log with the run id      |

There is no network, file or timer access.

### 2.11.5 Execution rules

- **Server-authoritative.** The server runs every command list. The client only displays text
  and choices and sends back the player's answer.
- **One interpreter per run.** Each running list has its own interpreter with a call stack and a
  program counter. Common events called from a list run on that list's interpreter.
- **Tick budget.** Each interpreter executes a capped number of commands per tick. A wait or a
  message pauses it. Infinite loops without a wait are stopped and logged.
- **Player freeze.** A page option decides whether the player is frozen while the event runs. If
  the player disconnects or dies, the run is cancelled safely.
- **Single-user lock.** An option lets only one player run an event at a time, for shared objects
  like a crafting station.
- **Prompts time out.** A message or choice with no answer after a set time ends the run.
- **Transactions.** Commands that move items or gold run inside one database transaction (2.5).
- **Missing modules.** A command from a disabled module fails validation at publish and is greyed
  out in the editor.

### 2.11.6 Data and tables

Command lists are stored as JSONB validated against the command registry's schemas (the allowed
use of JSONB in 2.5). Everything else is normalized.

| Table                                          | Holds                                                                            |
| ---------------------------------------------- | -------------------------------------------------------------------------------- |
| `events_map_events`, `events_pages`            | Placed events and their pages with conditions, trigger, options and command list |
| `events_common`                                | Common events with trigger and optional switch                                   |
| `events_switch_defs`, `events_variable_defs`   | Names, scope and default values                                                  |
| `events_state_global`, `events_state_instance` | Global and instance values                                                       |
| `events_state_player`, `events_state_self`     | Per-character values and self-switches                                           |

### 2.11.7 Editor

- An RPG Maker-style event dialog: page tabs; conditions, graphic, movement, trigger and options
  on the left; the command list on the right with indentation for branches.
- A switch and variable manager with scope and search, and a common event editor.
- Event placement on the map with copy, paste and a search for every use of a switch, variable,
  item or event.
- Publish validation: missing references, unreachable pages, commands from disabled modules and
  infinite loops.
- A test run: start any command list from a chosen line, with a live view of the switch and
  variable values.

### 2.11.8 Acceptance criteria

- Using only the editor, a creator builds: a shop NPC, a chest each player can open once, a door
  that needs a quest item, a cutscene with move routes and camera scrolls, and a boss intro seen
  by everyone in the instance.
- A parallel event runs ambient effects without blocking players. A common event is called from
  three different places.
- A script command runs inside its limits and is cut off when it exceeds its CPU or memory cap.
- Two players trigger the same event and each sees their own state when the scope is Player.
- A game with combat disabled still runs every event that does not use combat commands.

## 2.12 NPCs, shops and quests

Three separate modules. npcs owns who an NPC is, events owns what happens when you talk to one,
shops owns what is for sale, and quests owns the objectives and rewards. They talk through
events and public APIs only.

### 2.12.1 Responsibilities

| Module | Owns                                                                                                                                                                   | Does not own                                     | Requires / optional                         |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------- |
| npcs   | NPC definitions (name, look, portrait, name tag, role tags), placement on maps, idle behaviour, quest markers over the head, interaction range. Emits `npc.interacted` | Dialogue, shop contents, quest data              | core-world, paperdoll / events, quests      |
| shops  | Shop definitions, item lists, prices, currencies, stock, buy and sell rules, buyback, the shop window protocol                                                         | Item data, inventory changes (it asks inventory) | items, inventory / -                        |
| quests | Quest definitions, objectives, prerequisites, rewards, state per character, progress tracking, quest log, markers                                                      | Dialogue, NPC placement, item data               | characters / items, inventory, events, mail |

### 2.12.2 NPCs

- **Definition (`npcs_defs`).** Id, name, paperdoll look or sprite, portrait set, name tag style,
  role tags (shopkeeper, crafter, storage keeper, auctioneer, quest giver, guide) and default
  interaction event.
- **Placement (`npcs_placements`).** An NPC is placed on the map's entity layer. Each placement
  points at an event (a map event or a common event) that runs on interaction. The same NPC can
  have different pages by condition, so a quest giver changes dialogue as the quest advances.
- **Behaviour.** Stand still, face the player when addressed, wander inside a leash radius, or
  follow a patrol route. NPCs are not targetable or attackable unless flagged.
- **Markers.** A marker above the head shows quest available, in progress or ready to turn in.
  npcs asks quests for markers when quests is loaded.
- **Role shortcuts (Review D7).** On interaction, npcs emits the standard `npc.interacted` event
  with the NPC's role tags and their parameters (for example a shop id). shops, inventory
  (storage), crafting, auction and quests listen and open their windows, so a simple shopkeeper
  needs no event and npcs depends on none of them.

### 2.12.3 Shops

- **Tables.** `shops_defs` (name, currency, sell ratio, buyback size), `shops_items` (item,
  price, currency, stock limit, restock timer, conditions) and `shops_stock`.
- **Conditions per entry.** Level, class, quest state, faction rank, season or any registered
  condition. Entries that fail show greyed with the reason, or are hidden by option.
- **Currencies.** Gold by default. Other currencies are items or point counters, such as event
  tokens or faction points.
- **Stock.** Unlimited, limited per player per day, or limited server-wide with a restock timer.
- **Selling.** Players sell to the shop at a sell ratio of the item's value. Sold items go to a
  buyback list for a limited time.
- **Integrity.** Every buy and sell is one transaction with row locks. The server revalidates
  price, stock, conditions, space and level. Every purchase is logged.
- **Events.** The script command Open shop opens a shop by id, and a shop can be defined inline
  for a one-off.

### 2.12.4 Quests

| Part          | Details                                                                                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quest states  | Locked, available, active, ready to turn in, complete, and failed or abandoned                                                                                              |
| Objectives    | Kill monsters, collect items, deliver items, talk to an NPC, reach a region, use an item, craft an item, win a battlefield, or a custom objective an event advances         |
| Prerequisites | Level, class, other quests, faction, item, or any registered condition                                                                                                      |
| Rewards       | EXP, gold, items (with a choice of one from a list), skill points, fame, faction points, or running a common event. Items that do not fit in the bag go by mail (Review D9) |
| Repeat rules  | Once, repeatable, daily or weekly. Reset times come from the core reset clock                                                                                               |
| Tracking      | The module listens to standard events (`entity.killed`, item picked up, region entered and so on) and updates progress, saved in `character_quests`                         |
| Party         | A party quest can count kills from any member in range, read through the group registry. The objective rule is set per quest                                                |
| Quest items   | Items flagged as quest items are bound and removed on completion or abandon                                                                                                 |
| Quest log     | A window with active and completed quests, objectives, progress, rewards, and tracking pins on the minimap                                                                  |

### 2.12.5 Contract with events

- Quest commands (start, advance, complete, abandon) are script-enabled commands quests
  registers, and quest state is a registered condition for event pages.
- quests never calls events directly. A quest can name a common event to run on start or
  completion, through the `quest.started` and `quest.completed` standard events that events
  listens to.
- Completion is one transaction that checks objectives, removes quest items and grants rewards.
  Calling it twice cannot grant rewards twice.
- A game with the events module disabled still supports kill and collect quests started from a
  quest board role tag.

### 2.12.6 Tables

| Table                                                | Owner  | Holds                                 |
| ---------------------------------------------------- | ------ | ------------------------------------- |
| `npcs_defs`, `npcs_placements`                       | npcs   | NPC definitions and where they stand  |
| `shops_defs`, `shops_items`, `shops_stock`           | shops  | Shops, entries and stock counters     |
| `quests_defs`, `quests_objectives`, `quests_rewards` | quests | Quest content                         |
| `character_quests`                                   | quests | State and progress for each character |

### 2.12.7 Editor

- NPC editor with the paperdoll previewer, role tags and placement on the map.
- Shop editor with an item picker, price and condition columns, and stock settings.
- Quest editor with a visual objective list, prerequisites, reward picker and a flow view of
  quest chains.
- Validation catches missing items, unreachable quests, rewards the shop or drops never supply,
  and NPCs with no interaction.

### 2.12.8 Acceptance criteria

- Using only the editor, a creator builds a shopkeeper, a quest giver whose dialogue changes with
  quest state, a kill quest, a collect quest, a daily quest, and a quest chain with an item
  reward choice.
- A purchase with a full inventory fails with no gold taken. A double click cannot buy twice.
- A quest cannot be completed twice, even with two clients racing.
- With npcs disabled, shops and quests still load, and a quest board can start quests.

## 2.13 Factions and PvP

Two modules. factions decides who belongs to which side. pvp decides who may attack whom, where,
and what happens when they do. The engine supports any number of factions; names, count, unlock
level and rules are config. Two factions at level 30 is only the sample game.

### 2.13.1 Responsibilities

| Module   | Owns                                                                                                                                                                                                                                                | Does not own                    | Requires / optional               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------------------------------- |
| factions | Faction definitions (name, color, emblem, home town), the choice flow and its unlock rules, faction change rules and cooldown, faction points and ranks with titles, the faction shop and has-chosen-faction conditions, the faction group provider | Who may attack whom, zone rules | characters / -                    |
| pvp      | Zone rules, the relation provider, open-world PvP rules, PvP death rules, kill diminishing returns, battlefields (queue, objectives, scoring, rewards), leaderboards                                                                                | Faction membership, damage math | core-world, characters / factions |

Guild sieges are the sieges module (layer 3, requires guilds, pvp and core-world).

### 2.13.2 Relations

- pvp registers a relation provider into `characters.relations`. It returns enemy, friendly or
  neutral for any two entities, taking zone rules, faction, party and guild into account (read
  through the group registry).
- combat and targeting ask `characters.relations.get(a, b)` to decide who can be attacked, healed
  or buffed. Neither knows what a faction is.
- Default rules (all config): players are friendly to each other, monsters are enemies of
  players. With the pvp module disabled, there is no player-versus-player damage.
- In a non-neutral zone, enemy-faction players are enemies. In a neutral zone, nobody can attack
  a player. A zone can also be free-for-all, or limited to guild versus guild.
- Friendly fire is off by default, and each skill carries its own PvP damage and crowd-control
  modifiers (9.9).

### 2.13.3 Faction rules

- **Choice.** Characters start with no faction. The choice unlocks at a configurable level
  through a quest line. A confirmation screen lists what changes. factions writes the result
  through the characters API.
- **Neutral until chosen.** A neutral player cannot attack or be attacked in faction zones, and
  faction-only shops and quests stay locked.
- **Changing.** Allowed only through a configurable quest or item with a cooldown. It resets
  faction rank and points, and emits `faction.changed`.
- **Guilds.** A guild's faction follows its master. Members of another faction cannot join. When
  a master changes faction, guilds reacts to `faction.changed` and removes them with an alert.
  factions never calls guilds.
- **Rank.** Kills and objectives earn faction points. Points feed ranks with titles, a faction
  shop and a leaderboard.
- **Faction chat** is chat's group channel of kind `faction` (Review D4).

### 2.13.4 PvP rules

- **Death.** PvP deaths cost no EXP or items and use a short respawn timer. pvp registers a death
  penalty modifier that removes the penalty in PvP zones.
- **Farming protection.** Repeated kills of the same player give diminishing rewards.
- **Battlefields.** Scheduled or queued team matches in instanced maps with an objective (capture
  points, kill score, or a structure to destroy), a timer and team scoring. Winners earn faction
  rewards. Objectives are authored with events and regions. Scheduled battlefields start from the
  schedule trigger; pvp registers start handlers and never imports live-events.
- **Anti-abuse.** The server revalidates relation and zone on every attack, and logs suspicious
  patterns such as win trading.

### 2.13.5 Tables

| Table                              | Owner    | Holds                                   |
| ---------------------------------- | -------- | --------------------------------------- |
| `factions_defs`, `factions_ranks`  | factions | Faction content and rank titles         |
| `character_faction`                | factions | Points, rank, chosen_at, last_change    |
| `pvp_battlefield_defs`             | pvp      | Battlefield rules and maps              |
| `pvp_matches`, `pvp_match_players` | pvp      | Match history and results               |
| `pvp_kill_log`, `pvp_leaderboard`  | pvp      | Kills for diminishing returns, rankings |

### 2.13.6 Acceptance criteria

- Using only the editor, a creator builds three factions, a late choice quest, a neutral town,
  an open PvP field and a capture-point battlefield.
- A neutral player and a player in a neutral zone cannot be damaged by any skill, including area
  skills.
- With pvp disabled, players cannot damage each other and monsters still work.
- A faction change resets points and rank and updates name colors for nearby players within one
  tick.

## 2.14 Chat, friends and parties

Three modules that share one rule: each is useful alone, and the others plug into it. Chat is the
only module that carries messages.

### 2.14.1 Responsibilities

| Module  | Owns                                                                                                                                                                               | Does not own                             | Requires / optional     |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------- |
| chat    | Channels, group channels, message delivery, whispers, history, slash commands, rate limits, mute and filter, reports, chat bubbles, item links                                     | Who is in a party, guild or friend list  | characters / -          |
| friends | Friend list, requests, groups, notes, block list (as a guard), online status and location, capacity and expansion                                                                  | Messages                                 | characters / chat       |
| parties | Persistent party membership, leader, invites and requests, shared EXP (a distributor), loot rule, party HP bars, party buff targeting, party quest hooks, the party group provider | Party chat messages, EXP awarding itself | characters / chat, loot |

### 2.14.2 Chat

- **Channels.** Built-in channels are map, whisper and system. Other modules register theirs when
  chat is enabled (guild-less games still work). Each channel defines who can join, who can
  speak, range, color and cooldown.
- **Group channels (Review D4).** chat offers a channel per group kind, backed by
  `characters.groups`: party, guild and faction chat need no dependency between chat and those
  modules.
- **Moderation.** Per-channel rate limits, a word filter, mute by GM or by player, the block
  guard (`characters.guards.check(a, b, 'whisper')`), and a report button that stores the last
  messages for a GM.
- **Commands.** Slash commands such as `/w`, `/p`, `/g` and `/me` come from the command
  registry, so modules add their own.
- **History.** Recent history is kept per channel for reconnecting players. Whispers and reports
  are logged to the database with a retention limit.
- **Presentation.** Chat bubbles over characters, channel tabs, item and quest links, and an
  option to hide channels.

### 2.14.3 Friends

- Add by character name, and the other player must accept. Either side can remove. Default
  capacity is 20, with an expansion item.
- Shows online status, map and channel, and level. Supports groups, notes and a block list.
- friends registers one block guard in the interaction guard registry. chat, parties, trade, mail
  and guilds call `characters.guards.check(a, b, kind)` with the kinds `whisper`,
  `party.invite`, `trade`, `mail` and `guild.invite`. A block applies everywhere from one setting,
  and no module depends on friends.
- Stored in `character_friends`. Online status is cached in memory and never polled from the
  database.

### 2.14.4 Parties

- **Membership.** Up to 6 members (configurable) with a leader. The leader invites, kicks and
  transfers leadership. Players can request to join. A party is a persistent record and ends only
  when the leader disbands it, everyone leaves, or the last members are removed.
- **Persistence.** Membership survives logout, server restart and updates. Offline members stay
  on the roster, shown as offline, and are skipped for EXP sharing, buffs and HP bars until they
  return.
- **Write rules.** Every membership change (invite accepted, leave, kick, leader change, disband)
  is one transaction written immediately, never by write-behind. On boot, parties load lazily
  when the first member logs in.
- **Offline rules** (optional, off by default), each with an editable value: leader handover to
  the most recently active online member after the leader is offline for a set time (suggested 24
  hours); inactive member purge after a set time offline (suggested 14 days), with a note on the
  member's next login.
- **Editable settings.** All party settings live in the game config, and a GM can change them
  live: maximum size, loot rule default, EXP share range and level range, bonus per member,
  leader handover and its hours, inactive purge and its days.
- **Not persisted.** Dungeon instances, active party buffs and loot rolls are runtime state. A
  party quest's progress is saved with the quest.
- **Shared EXP.** characters owns EXP awarding through an EXP distributor registry. parties
  registers a distributor that splits EXP among members on the same map within a level range,
  with a bonus per member present.
- **Loot rules.** Free for all, round robin or leader decides, applied through loot's ownership
  rule registry.
- **Helpers.** `parties.members(entity)` and `parties.inRange(entity, radius)` serve party buffs,
  quests and dungeons. parties registers the group provider of kind `party`.
- **Events.** `party.joined`, `party.left`, `party.disbanded` and `party.leader-changed` (standard
  events).

### 2.14.5 Tables

| Table                                            | Owner   | Holds                                                                                              |
| ------------------------------------------------ | ------- | -------------------------------------------------------------------------------------------------- |
| `chat_whisper_log`, `chat_reports`, `chat_mutes` | chat    | Whisper history, reports and mutes                                                                 |
| `character_friends`                              | friends | Friends, groups, notes and blocks                                                                  |
| `parties_defs`                                   | parties | One row per party: id, leader_character_id, name (optional), loot_rule, created_at, last_active_at |
| `parties_members`                                | parties | One row per member: party_id, character_id (unique: one party per character), role, joined_at      |
| `parties_log`                                    | parties | Optional log of creation, joins, leaves, kicks and leader changes                                  |

### 2.14.6 Acceptance criteria

- A game with chat only (no friends or parties) boots, and map and whisper chat work.
- A blocked player cannot whisper, invite to a party or trade with the blocker.
- A party of four on one map splits EXP by the configured rule, and a member on another map gets
  none.
- Four members log out, the server is stopped and restarted with a new content version, and all
  four log in to the same party with the same leader.
- A member offline during a restart still appears on the roster as offline, and rejoins EXP
  sharing as soon as they log in.
- With leader handover off, an offline leader keeps the role indefinitely. With it on, a leader
  offline past the set time passes leadership to another member.
- With inactive purge off, an offline member is never removed. With it on, they are removed after
  the set time. Changing either setting takes effect without a restart.
- Disbanding removes every member in one transaction.
- A character can be in only one party, enforced by a database constraint.
- A module added later registers its own channel and slash command through the SDK without
  touching chat.
- A muted player cannot speak in any channel, but can still read.

## 2.15 Map navigation (module: worldmap)

Players navigate with four map levels, from the whole world down to the room they are standing
in. worldmap owns the hierarchy data and the UI view-models. As a meta module it reads markers
from its optional dependencies' public APIs; nothing registers into it (Review D12).

### 2.15.1 The four levels

| Level                 | Shows                                                                                                                                           | Click behaviour                                                           |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| World map             | Every continent as one picture. The player's continent is highlighted, with a level range on each continent                                     | Click a continent to open its continent map                               |
| Continent map         | The local areas on one continent (a town with its surrounding fields and dungeons), each a labelled region with a level range and faction color | Click an area to open its local map                                       |
| Local map             | Every map in one area as labelled nodes joined by portal links, with a you-are-here marker, party members and quest markers                     | Click a node for an info card: level range, monsters, NPCs, notable drops |
| Current map (minimap) | A small always-on view of the current map: terrain and collision outline, the player, party members, NPCs, portals, quest and boss markers      | Resize, zoom, collapse, set opacity. A larger version opens on tap        |

### 2.15.2 Rules

- **Data.** `worldmap_world_defs`, `worldmap_continent_defs`, `worldmap_local_defs` and
  `worldmap_local_nodes` (local map id, map id, x, y, label, level range). Every map must belong
  to exactly one local map; publish validation flags maps with no entry.
- **Minimap source.** Generated from the map's terrain and collision data, or replaced by a
  custom image per map.
- **Marker layers.** Quests (available and active), parties (members), pvp (battlefield
  objectives), mobs (bosses) and fx (weather icon), read from those modules' APIs when they are
  loaded. Each layer can be toggled by the player.
- **Info cards.** The monster and NPC lists come from the mobs and npcs public APIs.
- **Search.** A search box finds a map, NPC or monster by name and highlights where it is.
- **Discovery** (optional, off by default). Maps appear on the local map only after the player has
  visited them.
- **Fast travel** (optional, off by default). A node can be a teleport destination, using waypoint
  items or events. worldmap only displays and requests travel; it never moves a player itself.
- **Safety info.** Nodes can be tinted by zone type using pvp's zone data when present.
- **Touch and gamepad.** No hover-only interactions. Every level is reachable with one tap or key.

### 2.15.3 Editor

- A map hierarchy editor: upload world, continent and local images, place continent hotspots,
  drag map nodes onto a local map, and draw portal links.
- A minimap preview per map with the generated view and a replace-image option.
- Validation for unlisted maps, nodes pointing at deleted maps, and links with no matching portal.

### 2.15.4 Acceptance criteria

- Using only the editor, a creator builds two continents, four local areas and a node for every
  map, and a player can drill from world to current map in three taps.
- A party member on another map in the same area appears on the local map. A party member on the
  same map appears on the minimap within one tick.
- With worldmap disabled, the game runs, and the minimap falls back to a plain collision outline.

## 2.16 Ammo

Ammo works like MapleStory. Bows, crossbows and claws need ammo. Each attack uses ammo from the
player's own stacks, and ammo adds attack power. Ammo is data, and a game can add more types.
Ammo has no module of its own: items owns ammo types and the ammo tag, level requirement, attack
value and stack size on item definitions; inventory owns consumption, the active-stack choice and
the HUD count.

| Rule           | Detail                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ammo types     | Data. Defaults: arrow (bows), bolt (crossbows), throwing star (claws). Guns and bullets can be added as a type and are off by default. Other weapons use none                         |
| Compatibility  | Each weapon names the ammo type it uses. Each ammo item has an ammo type tag, a level requirement and an attack value                                                                 |
| Where it lives | In the consumable tab; the player does not equip it. The server takes ammo from the first matching stack the player can use. An option lets the player choose the active stack        |
| Consumption    | One unit per attack by default. Each skill has an ammo cost column in its per-level table. Ammo is spent when the shot is released, and refunded if the cast is cancelled before then |
| Attack bonus   | The ammo's attack value is added to weapon attack for that attack                                                                                                                     |
| No ammo cost   | Skills and buffs can be flagged no-ammo for a duration. Passives can reduce ammo cost by a percentage                                                                                 |
| Out of ammo    | The attack or skill is refused with a message. The cooldown and MP are not spent                                                                                                      |
| Stacks         | Set per item. Defaults: arrows and bolts up to 2000, throwing stars 500 to 1200                                                                                                       |
| Sources        | NPC shops, monster drops, crafting and quests. Tradable by default. Pets auto-loot it like any item                                                                                   |
| Recharge       | Optional, off by default. A bullet-style ammo item can be refilled at an NPC for gold                                                                                                 |

- **Cost handlers.** A cost handler is an entry of kind cost in the core effect registry, so any
  module can attach costs to an attack. inventory registers the ammo handler. A handler has
  `check` (no spending), `commit` (spend when the shot is released) and `refund` (cast
  cancelled), and may return bonuses; the ammo handler returns the ammo's attack value.
- **Flow.** skills adds an ammo cost to the AttackSpec from the per-level ammo cost column. At
  validation the check runs, and out of ammo refuses the cast with no MP or cooldown spent. At
  release, commit spends the ammo. A cancel before release calls refund.
- **Weapon-type checks** (bow, claw, staff) call `inventory.equippedWeaponType`, so skills lists
  inventory as optional. Without inventory, weapon and ammo checks are skipped and the skill
  editor warns.
- **Server rules.** The server validates compatibility, level and count on every attack. Ammo
  counts are held in memory and saved by write-behind, plus on logout, map change and trade; a
  crash can lose at most the unsaved shots, never create ammo. Moving ammo between players,
  storage or the auction uses the normal transaction rules.
- **Editor.** An ammo type table, a weapon compatibility column on weapon items, and the ammo
  cost column on skills. Validation warns when a weapon uses an ammo type nothing can supply.
- **Acceptance.** A creator makes an arrow, a double shot that uses 2 arrows and a no-ammo buff
  using only the editor. An archer with no arrows cannot attack. A throwing star skill with a
  3-star cost fails cleanly with 2 stars left. A game with no ammo types defined still runs, and
  bows and claws work without ammo.

## 2.17 Scroll enhancement (the only upgrade system)

Scrolls are the only upgrade system, as in MapleStory. Grades, set bonuses, the collection list,
costumes and item flags (12) stay.

### 2.17.1 How it works

- **Upgrade slots.** Every upgradeable item has a fixed number of slots by item type and tier
  (for example 7 on a weapon). Each scroll attempt uses one slot, and the count is saved on the
  item instance.
- **Scrolls.** A scroll targets one stat on one set of equipment types. Any stat flagged
  scrollable in `characters_stat_defs` can be a target (there is no jumping, so no jump scrolls).
  Each scroll has a success rate and a stat gain that grows with the item's tier.
- **Success.** The stat rises and one slot is used.
- **Failure.** By default the slot is used, the item is kept, and nothing is gained. A risk
  scroll's failure has a chance to destroy the item.
- **Using a scroll.** The player drags a scroll onto an item. A preview shows the success rate,
  the gain and the slots left. A result message and effect follow.
- **Bonuses** are rows in `enhancement_applied` (instance_id, stat_id, bonus), not a column on the
  item. enhancement registers an equip modifier source with inventory, so equipping applies base
  stats and scroll bonuses through the single modifier API. Item base stats are rows in
  `inventory_item_stats` (instance_id, stat_id, value).

### 2.17.2 Default scroll tiers (all editable)

| Tier            | Success | Gain (relative) | Failure                                                    |
| --------------- | ------- | --------------- | ---------------------------------------------------------- |
| Lesser          | 100%    | Smallest        | Not possible                                               |
| Intermediate    | 60%     | Larger          | Slot used                                                  |
| Greater         | 30%     | Larger again    | Slot used                                                  |
| Master          | 10%     | Largest         | Slot used                                                  |
| Risk (optional) | 10%     | Largest +       | Slot used, with a chance (default 50%) to destroy the item |

The editor builds a whole scroll family from one form: pick the stat and equipment types, and it
creates the tiers with their rates and gains. A preview shows the expected gain per attempt.

### 2.17.3 Support items

| Item               | Effect                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------- |
| Protection scroll  | Makes the next failure not use a slot                                                        |
| Restoration scroll | Gives back one used slot at a lower success rate, never above the item's original slot count |
| Randomizer scroll  | Rerolls all upgraded stat bonuses up or down within a range                                  |
| Reset scroll       | Removes all upgrades from the item and gives back its slots                                  |
| Safeguard          | Prevents destruction on a risk scroll failure                                                |

### 2.17.4 Rules, data and acceptance

- **Integrity.** Each attempt is one transaction that removes the scroll, rolls on the server,
  updates the item instance and writes a log row. The roll cannot be replayed.
- **Tables.** `enhancement_scroll_defs`, `enhancement_scroll_gains` (gain by item tier),
  `enhancement_item_slots` (slots per item type and tier), `enhancement_applied` and
  `enhancement_log`.
- **Source.** Scrolls come from drops, shops, crafting and events. Rare high-tier scrolls are the
  intended grind.
- **Editor.** A scroll family editor, a slot table editor, and validation for scrolls that target
  no equipment and for equipment no scroll can upgrade.
- **Acceptance.** A creator can make a full scroll family, scroll an item to use all slots, and
  watch a failed risk scroll destroy an item. A protection scroll prevents slot loss. Every
  attempt appears in the log.

## 2.18 Skill data model (MapleStory-style)

Section 9 covers categories, effects and execution. These additions follow how MapleStory
structures its skills, so a creator can rebuild classic skills from data.

| Item                    | Detail                                                                                                                                                                                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Skill book              | All skills of one job tier form a skill book. A character holds the books of the tiers they have reached, and skill points are locked to the tier                                                                                                                       |
| Levels and master level | Each skill has levels from 1 to its max level. Top-tier skills start with a lower master level (the level points can buy up to, per character), raised by a mastery book item with a success rate and a required skill level (Review D33, B5.4d)                        |
| Skill points            | Owned by skills in `character_skill_points` (character_id, tier_id, points). Defaults: 3 per level after each advancement, plus 1 on the advancement itself. Points do not carry across tiers                                                                           |
| Prerequisites           | A map of required skill to minimum level. The skill window draws these as links                                                                                                                                                                                         |
| Per-level attributes    | MP cost, duration, cooldown, attack range as a rectangle (left, top, right, bottom in pixels), max targets, attack delay, effect chance, generic x and y values for buffs, mastery percent, ammo cost (2.16), and a summon flag. Every column can be a formula (2.19.1) |
| Effects and animation   | Each skill has a cast effect, a hit effect on targets, and an affected effect on players or monsters it touches, each with frame delays, plus a character action (animation) it plays                                                                                   |
| Skill window            | Tabs per job tier with tree links, current and next-level tooltips built from the per-level data, and a reset item                                                                                                                                                      |

- The engine ships no skill lists. The sample game recreates classic-style skill lists for its
  classes using only this data model.
- Job advancement levels default to 10, 30, 70 and 120, editable. Each advancement is unlocked
  by a quest, a trial or automatically at the level, chosen per tier.
- Skills that need a weapon type check the equipped weapon at cast time (2.16).
- **Acceptance.** A creator can build a skill with a prerequisite, a per-level table including
  ammo cost and target count, a cast and hit effect, and a skill book that raises its master
  level, using only the editor. Skill points earned in one tier cannot be spent on another
  tier's skills. The skill window shows tree links and tooltips generated from the per-level
  data with no hand-written text.

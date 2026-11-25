# Part 4: Core registries and module specs (2.19 to 2.25)

[Contents](../design.md)

## 2.19 Core registries

Small core services with no built-in content. They exist so lower modules never need to import
higher ones.

### 2.19.1 Expression engine

- **Language.** Pure expressions: numbers, booleans, arithmetic, comparison, `and`, `or`, `not`,
  parentheses and function calls. No loops, assignment, strings or user-defined functions.
- **Built-in functions:** `min`, `max`, `clamp`, `floor`, `ceil`, `round`, `abs`, `pow`, `sqrt`,
  `lerp`, `if(condition, a, b)`, `rand(low, high)`, and `table(name, key)` to read a content table
  such as the EXP table. Modules register more.
- **Contexts.** Every field that holds a formula declares a context that names the variables it
  may use. A damage formula sees `a.stat(key)`, `t.stat(key)`, `skill.level` and
  `skill.value(column)`, for example. Unknown names fail at publish.
- **Safety.** Formulas compile at publish into a small instruction list with a step budget, so a
  formula cannot loop or run long. Division by zero returns 0 and logs a warning. `rand` uses a
  seeded server random source. The client never evaluates authoritative formulas.
- **Storage.** A formula is a string in a content column typed `formula` in its Zod schema.
  Per-level skill tables, EXP tables, growth values, derived stats and damage all use the same
  type.
- **Editor.** A formula field with autocomplete from its context, a syntax check, a test panel
  with sample values, and a dependency view. Validation reports cycles.

### 2.19.2 Condition registry

- A condition has a name, a parameter schema and a `check(entity, params, context)` function that
  returns true or false. Modules register theirs: level (characters), class and advancement
  (classes), quest state (quests), item owned (inventory), faction (factions), season and weather
  (calendar, fx), party size (parties), guild (guilds), in combat (combat).
- events, shops, quests, class advancement, portals, spawners, drop tables, dungeons and music
  playlists refer to conditions by name. The editor builds its condition picker from the
  registry. A condition from a disabled module fails validation at publish and is greyed out.
- A condition tree (and, or, not) is stored as normalized rows in the owning module's tables. The
  core only evaluates it.

### 2.19.3 Effect registry

- Registers effect types (damage, heal, apply-status, spawn, teleport, give item, teach skill,
  hatch egg, `fx.tint`, `fx.weather` and so on) and cost kinds (ammo, item). Each entry has a
  parameter schema, a server handler and an editor form.
- skills, items, events, mobs and AI behaviours write effect lists. Missing handlers are caught
  at publish. At runtime a missing handler is skipped and logged.

### 2.19.4 Reset clock

- Config holds the timezone, the daily reset time and the weekly reset day. The clock emits
  `reset.daily` and `reset.weekly`, and stores the last fired time in operational data, so a
  restart never fires twice or skips one. Day boundaries follow the timezone through daylight
  saving changes.
- quests, dungeons, shops, mail expiry, fame and attendance read it. live-events can override or
  add schedules but is not needed for resets.

### 2.19.5 Schedule trigger

A named trigger that live-events and calendar fire (battlefield start, siege start, field boss
window, season change). Modules register handlers by name. A handler with no scheduler simply
never fires, and a GM can fire it by command (`trigger.fire`).

### 2.19.6 Command registry

Modules register named commands with a parameter schema, the contexts they run in (console, GM,
script) and a GM permission. Console and system callers hold every permission; GM callers need
the command's permission; script callers can run only commands marked for scripts, and run
published content, so the context check is their gate. Event commands (2.11.4) and slash
commands (2.14.2) are entries in this registry (Review D10).

## 2.20 Inventory and item use (modules: inventory, items)

### 2.20.1 Layout

- **Tabs are data** (`inventory_tab_defs`). The sample game has equipment, consumable, misc, and
  setup and cosmetic. Each tab has a starting slot count, an expansion step and a maximum, all
  editable. A slot holds one stack, and stack size comes from the item definition.
- **Equipment slots are data** (`inventory_slot_defs`): key, label, accepted item types, and
  which other slots an item blocks (a two-handed weapon blocks the shield slot).
- **Storage.** `character_storage` holds bank items and gold with its own slot count and deposit
  fee. The shared account storage option (5.2.5) uses the same code with account scope.

### 2.20.2 Operations

Every operation is a client request that the server validates fully: move, swap, split, merge,
sort, drop, equip, unequip, use, expand, deposit, withdraw. Each request carries a request id, so
a repeated request applies once.

- **Equip** checks level, class, stat and weapon requirements through the condition registry,
  applies item stats and enhancement bonuses as modifiers with the instance id as source, and
  emits `item.equipped`. inventory registers as a look source in paperdoll's registry, so
  paperdoll never imports inventory.
- **Unequip** removes the modifiers by source and emits `item.unequipped`.
- **Drop** places a ground item through the drop handler loot registers in inventory's
  drop-handler registry; without loot, dropping is refused with a message (Review D5). Bound
  items cannot be dropped, according to item flags.
- Item instances have unique ids. Stackables are rows with a quantity. Unique items are one row
  each.

### 2.20.3 Integrity

- Every operation that moves value is one transaction. Locks are taken in a fixed order
  (character id, then slot), so two operations cannot deadlock or both succeed on the same item.
- inventory exposes add, remove, has, count and transfer. Other modules call only these and never
  write inventory tables.
- **Item ledger.** Every value-moving operation writes `inventory_ledger` (instance_id, item_id,
  quantity, from, to, reason, transaction id, time). It records trades, mail, auction, drops,
  pickups, shop buys and sells, crafts, scrolls, quest rewards and GM actions. Common consumables
  below a configurable grade are summarized, not logged per unit; they have no unique instance
  ids, so the full-history guarantee applies to unique items (Review D19). admin reads the ledger
  through an API to answer where an item went.

### 2.20.4 Item use

- items defines how an item is used in `items_use_defs`: use conditions, cooldown group, whether
  it is consumed, and an ordered effect list from the effect registry. Examples: restore HP and
  MP (combat and characters register the effects), apply a buff (status-effects), teach or raise
  a skill (skills), hatch an egg (pets), apply a scroll (enhancement), revive (characters).
- inventory owns the use request. It checks the slot, conditions and cooldown group, runs the
  effects, and consumes the item in one transaction. Hotkey slots, shared cooldown groups, and the
  percent and over-time potions in 5.1 are all data on these rows. Use emits `item.used`.
- If an effect handler is missing, the item is not consumed and the player sees a clear message.

### 2.20.5 Acceptance criteria

- Two requests to move the same stack at once leave exactly one valid result.
- A repeated request id applies once. A full bag refuses pickup, shop buy, mail claim and trade
  with nothing lost.
- A creator makes a percent potion, a buff scroll and a skill book using only the editor.
- Following any unique item instance id through `inventory_ledger` reconstructs its whole
  history.

## 2.21 Trade (module: trade)

### 2.21.1 Session rules

- One trade per player at a time. A request needs both players on the same map within a
  configurable range, alive and not in combat (the `combat.in-combat` condition, Review D11), and
  it must pass `characters.guards.check(a, b, 'trade')`. A request cooldown (default 3 seconds)
  and a rate limit stop spam.
- Each side offers up to 9 items (configurable) and any amount of gold. Items must be tradable
  under their flags. Offered items are reserved, not moved.
- Any change to either offer clears both confirmations. Each player sees the other's offer with
  full item details and must confirm. The trade completes only when both have confirmed and
  neither offer has changed since.
- The session cancels on distance, map change, death, combat, disconnect, 60 seconds without
  activity, or either player cancelling. Reservations release and nothing moves.

### 2.21.2 Commit

- One transaction locks both characters (lower character id first) and every offered item row,
  re-checks ownership, flags, gold and free space on both sides, moves everything, writes the
  ledger and `trade_log`, and commits. Any failure rolls back all of it.
- A crash before commit leaves both sides as they were. After commit the result is final. A
  repeated confirm cannot commit twice.
- `trade_log` stores a full item snapshot of both sides, the gold and the result. Both characters
  are saved immediately after commit as a critical save.

### 2.21.3 Tables and acceptance

- Tables: `trade_log` and `trade_log_items`. Sessions are runtime only.
- Tests: crash injection at every step; two clients racing the final confirm; trading an item
  while it is also dropped, listed, mailed or equipped (exactly one wins and nothing
  duplicates); a blocked player cannot trade; full bags fail cleanly.

## 2.22 Mail (module: mail)

mail is the single mailbox for players and systems. Auction proceeds and returns, quest and
event rewards that do not fit in a bag, attendance rewards, GM compensation and player mail all
use it. auction depends on mail and has no mailbox of its own.

- **Messages.** `mail_messages` holds id, recipient character id, sender kind (player, system,
  module) and name, subject and body (localized string keys for system mail), gold, expiry, and
  read and claimed times. `mail_attachments` holds message id and item instance id.
- **Sending.** `mail.sendSystem(recipient, template, params, attachments)` is the API every module
  calls. Player mail is optional per game (default on) with a send fee, an attachment limit
  (default 5) and a block check through the guard registry. Attachments move out of the sender's
  inventory into the message in one transaction.
- **Claiming.** A claim moves gold and items into the inventory in one transaction. A partial
  claim leaves the unclaimed attachments. Messages with no attachments are deleted after reading
  or expiry.
- **Expiry.** Default 30 days for unclaimed mail, then returned to the sender or deleted, set per
  template. The expiry job uses the reset clock.
- **Limits.** Mailbox capacity (default 100) and a notification badge. A full mailbox refuses
  player mail and queues system mail for retry.
- **Tables:** `mail_messages`, `mail_attachments`, `mail_templates` (content) and `mail_log`.
- **Acceptance:** a quest reward with a full bag arrives in mail; claiming twice at once never
  duplicates; an auction sale pays out through mail; expiry returns an unclaimed item.

## 2.23 Dungeons (module: dungeons)

dungeons owns party and solo instances (10.5). The shared instance container stays in
core-world; dungeons owns the rules around it.

- **Definition (`dungeons_defs`):** name, template map, entry conditions (condition registry),
  minimum and maximum group size, level range, time limit, daily or weekly entry limit, boss and
  reward references, and whether a group is required.
- **Group requirement.** A party dungeon asks `characters.groups.of(entity, 'party')`. Without
  parties enabled only solo dungeons work, and party dungeons fail validation at publish.
- **Lifecycle.** Created on entry, then running with a timer, then cleared, failed, timed out or
  abandoned, then closed and unloaded. The daily entry is spent only when the run starts, so a
  failed entry costs nothing.
- **Disconnects.** A player who disconnects can re-enter a running instance within a grace period
  (default 5 minutes). Staying out longer removes them from the run.
- **Rewards.** Granted at clear through inventory, falling back to mail when the bag is full
  (Review D9). Boss loot ownership follows the loot module's rules.
- **Limits and resets** come from the reset clock and are stored per character in
  `dungeons_entries`.
- **State.** Instance switches and variables use the instance scope (2.11.2) and are cleared at
  close.
- **Tables:** `dungeons_defs`, `dungeons_rewards`, `dungeons_entries`, `dungeons_runs`.
- **Acceptance:** a creator builds a three-room dungeon with a timer, a daily limit and a boss
  using only the editor. A member who disconnects can return. A full bag at the end results in
  mail.

## 2.24 Mobs (module: mobs)

Monster data and behaviour, all editor-driven.

### 2.24.1 Definitions

- `mobs_defs`: name, sprite, level, size and hitbox, type (melee, ranged, caster, swarm), aggro
  type and radius, assist radius, leash distance, move speed, EXP value, loot table, knockback
  resistance, and flags (boss, mini-boss and so on).
- `mobs_stat_values` holds a stat id and value per monster, using the same stat definitions as
  characters. `mobs_resistances` holds element and status resistances and immunities.
- `mobs_skill_pool`: skill id, weight, range band, HP band, cooldown and telegraph, per phase.

### 2.24.2 AI

- Behaviours are registered by name, so a third party can add one. A monster definition lists
  behaviours per state. Built-in states: idle, wander within leash, chase, attack, flee, return
  and heal.
- Decisions run on a slower AI tick (default 5 Hz) staggered across monsters. Movement and
  attacks run on the main tick. Threat comes from combat. Targets are chosen by highest threat in
  range, then nearest.
- A space with no player nearby sleeps. It stops ticking AI, and respawn timers are resolved when
  a player returns.

### 2.24.3 Spawners

- `mobs_spawners`: region or area, monster, count, respawn time with a random window, per-region
  cap, and conditions from the registry (season, time of day, quest state).
- Mini-boss spawners use a timer inside a random window and a minimap marker flag.
- A map over its cap pauses spawning.

### 2.24.4 Bosses

- Boss behaviour is a state machine in tables: `mobs_boss_states` (phase, HP threshold or timer
  entry condition, skill pool), `mobs_boss_transitions` (from, to, condition) and
  `mobs_boss_actions` (on enter: an effect list with summons, announcements, and tints and
  weather through the `fx.tint` and `fx.weather` effects; Review D6).
- Telegraphs, safe zones and adds are ground zones and spawn effects. Enrage timers and add waves
  are rows too.
- Field bosses spawn from scheduled windows through the schedule trigger, with a server-wide
  announcement. Loot goes by damage contribution through loot.
- Dungeon bosses sit in dungeon definitions and reuse the same state machine.

### 2.24.5 Acceptance criteria

- A creator builds a melee mob, a ranged mob, a mini-boss and a three-phase boss with telegraphed
  attacks and adds, using only the editor.
- With skills disabled, mobs use basic attacks. With loot disabled, mobs die and drop nothing,
  with a warning.
- A map with no players uses no AI time.

## 2.25 Audio (module: audio)

Sound is client-side playback driven by server data. The server never plays audio; it names an
audio id.

- **Definitions.** `audio_defs`: id, asset, kind (bgm, sfx, ambient, voice), mixer category, loop,
  base volume, pitch range and memory class. `audio_playlists`: a map, region, season or
  time-of-day playlist built from conditions, with a crossfade length.
- **Sources.** Maps and regions reference playlists. Skills, items, events and fx reference audio
  ids. Event commands play music or a sound for one player, a region or a map through
  `audio.play(target, id)`.
- **Playback.** Howler.js behind the client-core Audio interface. Music streams and crossfades.
  Short sounds preload per map. Positional sounds attenuate by ground-plane distance to the
  camera target. A global concurrency cap drops the quietest sounds first.
- **Player settings.** Master, music, effects, ambient and voice volumes, mute on a background
  tab, and a mobile low-memory mode that streams more and preloads less.
- **Budgets.** Decoded audio memory is 64 MB on desktop and 32 MB on mobile. Validation warns when
  a map's preload set exceeds the budget.
- **Editor.** An audio library with tags and preview, a playlist editor with condition rows, and a
  mixer preview.
- **Acceptance:** a map changes music by day, night and season without a reload; a boss intro
  switches music for everyone in the instance; a muted category stays silent.

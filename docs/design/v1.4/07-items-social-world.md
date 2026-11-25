# Part 7: Items, social systems, effects and the editor (12 to 21)

[Contents](../design.md)

## 12. Items (module: items)

Item design follows the reference structure: gear earned through hunting and crafting, scroll
upgrades (2.17), a collection list, costumes and skill books. Exact numbers are editable defaults.

- **Grades by color** (sample: Normal, Magic, Rare, Epic, Legendary), with editable names,
  colors, stat roll ranges and drop rates. Higher grades roll more stats and stronger bonuses.
- **Weapon types** (owner, 29 October; Review D29): every weapon names a weapon type (sword,
  bow, wand...). Each type has its own damage formula, hands, ammo and attack speed; classes
  list the types they can use and skills can require one.
- **Stat variance** (owner, 29 October): each stat on an item definition has a base value and
  an optional variance. An item instance rolls each stat once when it is created (drop, craft,
  reward or GM give) anywhere from base minus variance to base plus variance, never below 0,
  and keeps it. Attack 17 with variance 5 gives 12 to 22. Variance 0, the default, is a fixed
  stat. The roll is even across the range: every value is equally likely (owner, 30 October).
- **Equipment slots** are data (2.20.1). The sample: weapon, shield, hat, top, bottom, gloves,
  boots, cape, belt, necklace, two rings and earring, plus costume layers.
- **Gear tiers** tied to level brackets (a new tier about every 10 levels), so gear stays relevant
  for a while and is then replaced. Obtained by hunting, boss drops and crafting.
- **Set bonuses** for matching equipment pieces, applied as stat modifiers.
- **Skill books** that teach or raise skills (item use, 2.20.4).
- **Collection list:** a registry where players record items by category, giving permanent small
  stat bonuses for each completed category. Account-wide or character-wide by config (5.2.5),
  with a UI tab showing progress.
- **Costumes:** cosmetic equipment layers that override the visible look and carry no stats,
  obtainable from events, shops and crafting. items registers a look source with paperdoll.
- **Item flags:** bound on pickup, bound on equip, tradable, auction-listable, stackable, and a
  storage rule.
- **Ammo types** and the ammo fields on item definitions (2.16).
- **Inventory:** tabs are data (2.20.1); the sample has four (equipment, consumable, misc, setup
  and cosmetic), expandable with items.
- There is no enchant level: scrolls are the only upgrade system (1.3).

## 13. Equipment enhancement

Enhancement is scroll upgrading only, specified in 2.17. The optional star track of v1.1 is
removed.

## 14. Crafting (module: crafting)

Crafting is done through crafting NPCs, using raw materials dropped by monsters and gathered from
the world.

- **Professions and NPCs:** crafters (weapon smith, armour smith, accessory maker, alchemist) are
  NPCs with a crafter role tag, each with a recipe list (crafting listens to `npc.interacted`).
  Players can also learn recipes from a book, quest or NPC.
- **Recipes:** a product (item and quantity), required materials (item and quantity), a gold cost,
  a level or job requirement, and an optional success rate. Equipment products roll their stats in
  a range.
- **Materials:** monsters drop ores, leather, cloth, gems and magic components through drop
  tables. Some come from gathering.
- **Gathering professions:** nodes on maps (herbs, ores) that the player interacts with. A
  gathering profession has levels, with higher levels unlocking higher-tier nodes. Nodes have a
  respawn timer, serve one player at a time, can be limited to regions, and the skill levels up
  from use to a cap.
- **Alchemy and consumables:** gathered ingredients become potions and buffs, with a success rate
  and item quality.
- **Disassembly:** players can break down unwanted equipment at a crafting NPC into a random set of
  materials, for a gold fee and a result table by item tier and level.
- **Special crafting:** a catalyst item that raises success rates or yields.
- **Failure:** low-tier recipes always succeed, while high-tier recipes can fail with a clearly
  shown chance. Failure consumes materials by a configurable percentage.
- **UI:** a crafting window with a recipe list (filter by owned materials and craftable), a
  required-items panel with owned counts and shortfalls, a success rate, a confirm button, a
  progress bar and a results popup.
- **Integrity:** every craft is one database transaction that removes materials and gold and adds
  the product, so items can never be duplicated or lost. Crafts are logged in the item ledger.
- **Tables:** `crafting_recipes`, `crafting_recipe_materials`, `crafting_professions`,
  `crafting_gather_nodes`, `crafting_disassembly_tables`, `character_crafting` (Review D15).
- **Editor:** a recipe editor with a material picker and cost and success preview, a profession
  and gathering level editor, a node placer in the map editor, and a disassembly table editor.
  Validation catches missing items and recipes with no obtainable material.

## 15. Pets (module: pets)

- **Obtaining:** egg items (a hatch-egg effect), quests, events and shops. A player can own several
  pets and has one active (a second slot can be unlocked).
- **Following:** the pet follows its owner and is mostly client-side. The server tracks pet id,
  level, EXP and look, and clients animate the follow movement, so pets add almost no network
  cost.
- **Auto-loot:** the active pet picks up drops within a radius through `loot.pickup`, respecting
  loot ownership rules and a configurable pickup limit.
- **Growth:** pets gain EXP from their owner's kills and level up. They unlock small passive
  bonuses or one or two simple pet skills (a loot radius boost, a small stat buff). An optional
  loyalty meter can be raised with a feeding item.
- **Appearance:** skins and evolution stages are data-driven, and pets use the same sprite and
  layer system as characters.
- **Tables:** `pets_defs`, `character_pets`, `pets_skills` (Review D15).

## 16. Social systems

Chat, friends and parties are specified in 2.14.

### 16.1 Friends

A friend list with a capacity of 20 by default and an expansion item. Add by character name; the
other player must accept, and either side can remove. Shows online status, location (map and
channel) and level. Supports groups, notes, friend chat and a block list (2.14.3).

### 16.2 Parties

Up to 6 members with a leader. Shared EXP within a level range on the same map, with a bonus per
member present. Members see each other's HP bars. Party chat, party quests and shared dungeon
entry (2.14.4).

### 16.3 Guilds (module: guilds)

- Creation requires a minimum level and a creation fee (both editable) and a unique name.
- 5 customizable ranks (master, vice master and three member ranks). Permissions per rank:
  invite, kick, promote, edit notice, edit symbol, use guild skills, and hall permissions.
- Starting capacity is 10 members, expandable up to 100 with gold. A guild notice, guild chat (a
  group channel), and a roster showing rank, level, job and online status.
- Guild points (earned through member activity) buy guild skills with member-wide buffs. Alliances
  between guilds with a shared chat.
- Disbanding and leaving have clear confirmations, and guild data persists in the database.
- guilds registers the group provider of kind `guild` and checks the block guard on invites.

### 16.4 Guild symbol editor (single size: 16x16)

Each guild has one custom symbol, exactly 16x16 pixels with transparency, drawn by the guild in an
in-game pixel editor. There is no other size, no animation, and no runtime scaling beyond
whole-number upscales (2x, 3x) with nearest-neighbour filtering.

- **Tools:** pencil, eraser, flood fill, eyedropper, line, rectangle (outline and filled), ellipse,
  horizontal and vertical symmetry toggles, clear canvas, and unlimited undo and redo.
- **Palette:** 32 default colors, a full RGB picker and recent colors. The canvas is zoomed (about
  16x per pixel) with a grid toggle. A live preview shows the symbol at 1x and 2x beside a
  character sprite and name tag, on dark and light backgrounds. Save and cancel, with a
  confirmation on unsaved changes.
- **Rules:** only ranks with the edit-symbol permission (the guild master by default) can open the
  editor. Changing the symbol costs an editable gold fee with a cooldown (default 24 hours). The
  server validates exact 16x16 dimensions, valid format and size cap, and rate-limits uploads.
- **Moderation:** players can report a symbol, and GMs can review reports, reset a symbol to
  default and block a guild from editing. All changes are logged.
- **Storage and delivery:** `guilds_symbols` stores one image per guild (at most 1 KB) with a
  content hash, version, editor's character id and timestamp. The server sends only the guild id
  and symbol hash with character info. Clients download and cache each symbol by hash, and nearby
  clients update the moment a guild changes its symbol.
- **Display:** beside the guild name on character name tags, and in the guild window, roster, chat
  guild tags and siege maps. A per-game config and player setting control showing it (always,
  only for own faction, party or guild, or hidden).
- Creators can pre-draw preset symbols in the asset manager, and guilds can start from them.

### 16.5 Guild hall (module: guild-hall)

- Every guild can unlock a guild hall: a private instanced map unique to that guild, created from
  a template map built in the map editor.
- **Access:** a Teleport to Guild Hall button in the guild window and a command, with a short cast
  time and a cooldown. It cannot be used in combat (the `combat.in-combat` condition), in
  dungeons or on PvP maps. A return teleport sends members back to where they left or to the
  town, and members can bring party members who are in the guild.
- **Unlock and upgrade:** the guild master buys the hall with gold and guild points once the guild
  reaches a required level (all editable). The hall has upgrade levels that unlock more space,
  rooms and features.
- **Contents** (optional per game): a shared guild storage chest with rank-based permissions and a
  transaction log, a notice board and member roster, a crafting station and an enhancement
  station, a training area, buff altars that give timed buffs bought with guild points, a guild
  skill trainer, a trophy room (siege victories and boss kills) and decorations.
- **Customization:** the guild master places furniture from a catalog on a placement grid in an
  in-game edit mode. Decorations are items stored in the database, and layouts are saved and can
  be reset.
- **Permissions:** rank-based access for entry, storage, decoration editing and buffs. Guests can
  be invited for a limited time.
- **Technical:** one instance per guild, loaded on demand and unloaded when empty, with a player
  cap (default 50). Tables: `guild_hall_halls`, `guild_hall_upgrades`, `guild_hall_decor`,
  `guild_hall_storage_items`, `guild_hall_storage_log` (Review D15). Storage moves use
  transactions with row locks.
- **Editor:** the template map editor with reserved spots for stations and NPCs, upgrade and cost
  tables, the decoration catalog, and buff altar definitions.

## 17. Auction house (module: auction)

- Shared by all factions and accessed through auctioneer NPCs in towns.
- Players list items at a fixed price for 24, 48 or 72 hours. Buyers search and buy instantly.
  Bidding is an optional mode, off by default.
- A listing deposit (returned on sale) and a sales tax percentage, both editable. Minimum and
  maximum price limits per item, and a per-character listing cap (default 10, expandable).
- **Search and filters:** name, category, item grade, level range, stat and price, with sorting. A
  price history for each item shows recent sale prices.
- **Escrow:** listing moves the item into an escrow table in one transaction. Proceeds and expired
  or cancelled items go through mail (2.22). Every step is transactional with row locks, and every
  action is logged.
- Bound, quest and faction-restricted items cannot be listed.
- **Tables:** `auction_listings`, `auction_history`, `auction_price_stats`.

## 18. Effects, weather and seasons (modules: fx, calendar)

One effects system (fx) powers map atmosphere, skill and combat visuals, and event-triggered
effects. It is data-driven, edited in the editor and built for the P2D renderer. calendar owns the
world clock and seasons. Both are meta modules: core-world is optional for them (Review D2,
decided), and other modules reach them only through effects (`fx.tint`, `fx.weather`) and the
schedule trigger.

### 18.1 Particle system

- GPU-instanced particles with a global particle budget, one draw call per emitter batch.
- **Emitter properties:** shape (point, line, circle, ring, rectangle, or a map region), spawn rate
  or bursts, max particles, lifetime range, initial velocity range and direction cone, gravity,
  drag, wind influence, spin and a random seed.
- Over-lifetime curves for size, speed, rotation, opacity and color (gradient), edited visually.
- **Rendering:** texture or sprite-sheet frames (animated), blend modes (normal, additive,
  multiply, screen), soft edges, and optional stretch along velocity for rain streaks and sparks.
- **Collision:** particles can die or splash when hitting the ground plane and optionally react to
  solid collision cells.
- **Sub-emitters:** on death or collision a particle spawns another emitter (rain splash, spark
  trail, smoke puff).
- **Space:** world space, or anchored to a character, projectile or hit point.
- **Depth modes:** particles sit at a ground-plane position with a height value, project correctly
  with the perspective camera, and a layer can sit under characters, between them (depth-sorted)
  or above them.

### 18.2 Layered map effects

Every map has an ordered stack of effect layers, each with its own settings, visibility conditions
and blend mode.

- **Weather:** rain (light, heavy, storm), snow, hail, sandstorm, falling leaves or petals, ash,
  embers. Each is a preset built from particles, adjustable per map (intensity, wind angle and
  gusts, color, ground splash or settle effects).
- **Fog and mist:** screen-space fog (layered scrolling noise), world-space ground fog tied to a
  height range that characters walk through, and distance fog that fades the far edge of the
  perspective view.
- **Color grading and tint:** full-screen tint, brightness, contrast, saturation and vignette, with
  smooth transitions (dusk, caves, swamps, night).
- **Lighting:** an optional darkness layer with additive point and cone lights (radius, color,
  flicker, soft falloff) attached to objects, characters or skills. Objects like torches carry a
  light automatically. A map can be lit, dim or dark.
- **Ambient particles:** fireflies, dust motes, pollen, bubbles, chimney smoke, floating spores,
  spread over the map or from placed emitters.
- **Scrolling overlays:** large tiling textures that move across the map (cloud shadows, light
  shafts, water caustics) with speed, direction, opacity and blend mode.
- **Local emitters:** placed objects such as campfires, waterfalls, steam vents, portals and torch
  flames, with a visibility radius so they cost nothing off-screen.

### 18.3 Placement, masking and triggers

- Each layer has a depth slot: below ground objects, ground level (under characters), between
  (depth-sorted), above characters, or a screen-space overlay.
- Region masks limit layers to painted regions: rain stops under roofs and indoors, fog hugs a
  swamp region, a cave region gets its own darkness. Region edges fade smoothly.
- **Overhead awareness:** weather particles hide where the overhead layer covers the player.
- **Triggers:** any layer can change when a player enters or leaves a region.

### 18.4 Time, weather and seasons

- **World calendar:** the server keeps a game clock with a configurable time scale (for example 1
  real hour = 1 game day), days, months and seasons. Four seasons by default, with names and
  lengths configurable. The calendar can follow real time or run on its own, and a GM can set or
  freeze it.
- **Day and night:** tint keyframes (dawn, day, dusk, night) linked to the world clock.
- **Seasonal map variants:** a map can have a visual variant per season, with swapped tile and
  object sprites (green trees in spring, orange in autumn, bare in winter with snow on the
  ground), tint and lighting presets, ambient particle sets and music. The editor marks tiles and
  objects as having seasonal variants and paints them with a season selector.
- **Weather tables:** each region and map sets weights for weather types per season, with smooth
  transitions.
- **Climate zones:** fixed climates (a desert with no snow, a permanently frozen zone),
  calendar-driven, or inverted (a southern region with opposite seasons).
- **Gameplay hooks** (optional, off by default): seasonal monster spawns and drops, seasonal events
  and quests, seasonal shop stock, gathering nodes that appear in a season, and weather-based stat
  modifiers. The `season is X` and `weather is Y` conditions serve spawners, drop tables, quests,
  shops and events.
- **Server-driven sync:** the server sends only the calendar state, weather preset, intensity,
  wind, start time and a random seed. Every client simulates particles locally from the seed, so
  all players see the same weather without the server sending particles. Seasonal tile variants
  resolve on the client.
- Events and scripts can set or clear weather, fog, tint and lighting for a map or one player with
  a duration (for example a boss fight turning the sky red), through the fx effect types.

### 18.5 Skill and combat visual effects

- Skills use the same emitters for cast effects, projectile trails, hit impacts, ground zones,
  auras and buff visuals, anchored to the caster, target or a world position.
- Effects follow the animation clock and can tie to specific frames. Buffs and statuses show
  persistent looping effects that end with the status.
- **Screen effects:** shake, hit-stop, flash, radial blur and a low-HP vignette pulse, with a player
  option to reduce or disable them.

### 18.6 Performance, data and editor

- **Budget:** a global particle budget and a per-emitter cap. When exceeded, the oldest particles
  of the lowest-priority effects are dropped first. Emitters outside the view are paused.
- **Quality presets:** Low, Medium, High and a Mobile preset for Android that scales particle
  counts, disables fog layers, lighting and tilt-shift, and shortens lifetimes. Creators set a
  minimum quality per effect, and players choose the preset in settings.
- **Target:** 60 FPS on a mid-range laptop with a heavy storm, ground fog, 100 visible characters
  and lighting enabled. Effects pause when the tab is hidden, and never run on the server.
- **Tables:** `fx_particle_presets`, `fx_emitters`, `fx_layers`, `fx_weather_presets`,
  `fx_light_presets`, `fx_overlay_textures`, `fx_map_layers`, `fx_map_season_variants`,
  `fx_weather_season_weights` (fx); `calendar_state`, `calendar_seasons` (calendar) (Review D15).
  Presets are reusable with per-map overrides.
- **Editor:** a particle editor with live P2D preview, play, pause, restart and slow-motion
  controls and a cost readout. A map effects panel with an ordered layer stack and region mask
  painting. Preview sliders for time of day, season, weather and quality. Weather, light and
  overlay editors. A calendar editor. A library of ready-made presets (light rain, storm, snow,
  blizzard, fog, swamp mist, sandstorm, falling leaves, embers, fireflies, torch flame, campfire).
- Validation warns when a map's total effect cost is too high for the Mobile preset.

### 18.7 Acceptance criteria

In the editor, with no code, a creator can: make an outdoor map with rain that stops under roofs
and splashes on the ground; add scrolling ground fog and distance fog; add a dark cave region with
flickering torch lights; set a day and night cycle with server-synced weather that every player
sees identically; define four seasons, make an outdoor map change its trees, ground and tint by
season with season-specific weather, run the calendar at accelerated speed, and see all clients
change in sync without a reload; trigger a boss-fight tint and lightning effect from an event;
build a new particle effect from scratch and attach it to a skill; and switch quality presets with
the Mobile preset holding 60 FPS.

## 19. Live events and daily systems (module: live-events)

- A server-side scheduler runs time-based content in the reset clock's timezone. Daily and weekly
  resets come from the core reset clock (2.19.4); live-events can override or add schedules.
  State is persisted in the database and can be overridden by GMs.
- **Included:** daily and weekly quests, daily dungeon entries with limits, a login attendance
  calendar with escalating rewards (by mail), scheduled field boss windows, scheduled battlefields
  and sieges (fired through the schedule trigger), and timed server events (double EXP or drops,
  seasonal events).
- Event definitions are data: schedule (daily, weekly, specific dates or cron-like), duration,
  conditions, announcements (a server-wide message and an in-game event board) and rewards. A GM
  panel can start, stop and edit events live.
- **Editor:** a calendar view of all scheduled events with a reward and condition editor.
- **Tables:** `live_events_defs`, `live_events_runs`, `character_daily_state`,
  `character_attendance` (Review D15).

## 20. Economy and other systems

- Currency (gold, through the characters gold helper), NPC shops, inventory tabs, storage, secure
  player-to-player trade with a confirm step, and cosmetic costumes.
- Quests with objectives (kill, collect, talk, reach a region), prerequisites, rewards, and
  repeatable or daily versions (2.12.4).
- A visual event system for NPC dialogue, triggers and conditions, with a sandboxed script command
  (2.11).
- Chat channels: map, whisper, party, guild, faction and system (2.14.2).
- Death: an editable EXP penalty, respawn at the map's return point. PvP deaths have no penalty.
- GM tools, bans and audit logs, and hot-reload publishing from the editor without restarting the
  server.

## 21. The editor (module: editor)

A web application served by the server, behind editor roles and two-factor sign-in in production
(2.26.7), sharing one P2D viewport (render-core) across modules, with an in-editor playtest. The
editor module works through kernel registries (content schemas, editor panels, the validation
runner) and depends on no gameplay module (Review D3).

- **Map editor:** tile painting (brush, rectangle, fill, autotile), height painting with a live
  perspective preview, object placement, collision painting, region drawing, spawner, NPC, portal
  and gathering node placement, layer toggles, undo and redo, copy and paste, zoom, minimap, and a
  map effects panel with a season selector.
- **Tileset importer:** slice a PNG into tiles, and mark collision, height, ramp, wall, autotile
  and seasonal flags per tile.
- **Sprite and paper-doll editor** with the live previewer and layer-order tables.
- **Database editors** (form-based, validated, searchable) generated from content schemas, for
  classes, skills, status effects, mobs, bosses with phase state machines, items and enhancement
  tables, crafting recipes, factions, battlefields, quests, shops, drop tables, EXP tables,
  formulas, common events, calendar and game config.
- **Event editor:** a visual command list with conditions, a switch and variable manager, and a
  script command editor with syntax highlighting.
- Skill and hitbox previewer, particle editor, and asset manager (upload, tag, preview and atlas
  packing).
- **Publish panel:** validate all content (missing references, unreachable maps, invalid formulas,
  effect cost warnings), diff against live with author and time per change, publish and roll
  back.
- All content is stored in the relational schema and can be exported to and imported from a
  project folder as JSON (an interchange format, Review D20).

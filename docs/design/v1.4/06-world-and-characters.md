# Part 6: World, characters, classes and combat (3 to 11)

[Contents](../design.md)

## 3. The world and the P2D map system

P2D (Perspective 2D) is required. Gameplay data is 2D (grid, collision, hitboxes, networking).
The renderer projects it with a tilted perspective camera for a pseudo-3D look.

### 3.1 Map data

- World units are pixels. Tile size comes from the game config (default 32x32, any multiple of
  16; questionnaire: design defaults). Maps are up to 256x256 tiles and have a name, BGM and
  tileset reference.
- **Ground layers:** up to 3 stacked tile layers with autotile support.
- **Height layer:** one integer per tile (0 to 255 pixel units). Raised areas render as terrain
  with generated cliff walls. A wall's texture comes from the tile on top (a wall tile per ground
  tile, falling back to the tileset's default wall tile), repeats once per tile of height instead
  of stretching, and can be animated (waterfalls).
- **Object layer:** trees, buildings and props, each with position, sprite, pivot, collision shape,
  height and an optional depth-sort override.
- **Overhead layer:** tiles drawn above characters (roofs, canopy) that fade to 40% opacity when a
  player is beneath them.
- **Collision layer:** a 16x16 pixel cell grid (4 cells per default tile), painted separately from
  visuals, plus per-object shapes (circle, AABB, convex polygon).
- **Region layer:** named areas carrying data (safe zone, PvP zone, faction zone, spawn area,
  music, weather, climate).
- **Entity layer:** spawn points, mob spawners, NPC placements, portals (target map and position,
  optional conditions), gathering nodes and event triggers.
- Storage: a `maps` row plus a `map_chunks` table of 16x16-tile chunks per layer, compressed
  (2.5). The format is in `packages/shared/src/map`.

### 3.2 Camera and rendering

- **Perspective camera:** FOV 30 degrees, pitch 50 degrees (configurable per map), smooth follow,
  distance computed to show about 28x16 tiles at default zoom, mouse-wheel zoom within 25
  percent. Clicks pick through a ray onto the ground plane.
- **Sprites** are upright, camera-facing quads with a bottom-centre pivot at the feet. The depth
  buffer with alpha testing handles sorting, with render order and depth bias overrides for the
  editor's depth-sort override. Flat objects (bridges, rugs) lie on the ground.
- **Raised terrain:** movement across a height difference above 8 pixel units is blocked (a
  cliff) unless the tiles are marked as a ramp, in which case visual Z interpolates smoothly
  across the ramp and stairs several tiles long slope without steps. There is no jumping and no
  climbing. Height affects rendering, cliff blocking and ramps only, and entities store a z field
  for rendering.
- **Chunked meshes** (16x16 tiles) with frustum culling, soft blob shadows under entities, and
  animated water tiles. Each chunk layer is one merged mesh (one draw call), which also carries
  per-vertex heights for ramps (implementation choice in [REVIEW.md](../REVIEW.md)).
- **Tilt-shift** depth of field is optional per map, and off on the Mobile preset.
- **Performance target:** 60 FPS on a mid-range laptop with 100 visible characters.

### 3.3 World layout

- The world is a graph of large, themed, tile-based maps connected by portals: safe towns (NPCs,
  shops, storage), open hunting fields and instanced dungeons.
- Fields are big and open, organized into level bands so players move onward as they level. Each
  region has a visual theme (forest, desert, snow, swamp, ruins, cave).
- Monsters sit in themed clusters scaled to the zone's level range, with landmarks, points of
  interest, and hidden or dead-end areas that hold elite spawns. The towns of each faction act as
  hubs.

## 4. Live paper-doll characters (module: paperdoll)

- Characters are layered parts: body, head, hair (back and front), facial hair, face overlay,
  legs, feet, hands, torso, belt, cape (back and front), hat, shield, main weapon, off weapon and
  accessories. Costumes can override the visible look of equipment.
- **Monster parts** (owner, 30 October): the LPC generator's non-human heads, skeleton and
  zombie bodies, tails, wings, horns, fins and furry ears are imported and credited like the
  human parts, for monster and NPC looks. Tails, wings, horns, fins, ears and ear skin are
  extra layers, after the others. Player creation offers them only when a game turns them on
  in its default sprite definition.
- The server sends only part ids and palette ids. Equipping or changing anything updates every
  nearby player's screen within one tick plus network latency, with no reload or flicker.
  paperdoll builds the look from its look-source registry (inventory, items for costumes);
  it never imports those modules.
- Sprite definitions (edited in the editor) hold frame size, the animation list (rows per
  direction, frame count, per-frame duration, loop flag), and a per-direction, per-animation
  layer-order table (for example a weapon behind the body when facing up).
- **Default preset:** 64x64 frames, four directions (up, left, down, right), animations walk (9
  frames), slash (6), thrust (8), spellcast (7), shoot (13), hurt (6) and idle, plus 192x192
  oversize frames for large weapons. All sizes and animation lists are configurable, and the list
  is open-ended (run, sit, emote, death). This is the LPC Universal layout.
- **Art:** LPC (Liberated Pixel Cup) community sprites, imported from the Universal LPC
  Spritesheet generator at a pinned commit with every artist credited. LPC art is
  CC-BY-SA 3.0 / GPL 3.0, so changed art stays share-alike. LPC art is the only art, in the
  game, the editor and the automated tests; nothing is drawn in code (owner, 30 October;
  Review D24, decided).
- **Baking:** the client never composites every frame. It bakes per (look hash, animation,
  direction set) lazily into a shared GPU texture atlas on first use, with an LRU cache and a
  128 MB budget. Identical looks share baked frames. Palettes are applied during baking through a
  palette lookup.
- Oversize weapons bake on their own larger frame and anchor to the body's hand point.
- **Weapon display** (owner, 30 October): an idle character shows no weapon, and walking
  shows none either. The weapon appears when the character attacks (slash, thrust, cast,
  shoot) and stays for 1 second after the attack ends, then goes away. Walking inside that
  second, or attacking while walking, shows it. Shields and other worn equipment always show.
  Every client draws it the same way from the attacks it sees; the server sends nothing extra.
- **Editor previewer:** equip any combination on a test character, scrub animations frame by
  frame, toggle layers, and see draw-order tables.

## 5. Characters and stats

The engine ships no stat keys, formulas or growth numbers; the sample game's are in Appendix A.

- **Level and EXP:** a level cap (sample: 200) and an EXP table from classes (a formula or a
  table). EXP is lost on death at an editable rate, and a protection item can prevent it.
- **Stats** are rows (5.2): base stats that hold a number and may be allocatable with ability
  points (AP), derived stats computed from formulas, and rating stats that only modifiers change.
  Each class names a primary and a secondary stat for damage.
- **Resources:** HP and MP are built in; a game can add more (5.2.2). Maximums are derived stats.
  Both regenerate slowly out of combat, and potions restore them.
- **Damage:** each hit rolls between a minimum and a maximum from formula slots in combat
  content; skills multiply the result by their damage percent. Hit chance and the level gap are
  formula slots too. The sample formulas are in Appendix A.3.
- **Fame:** an optional popularity stat that other players can raise or lower by 1 once per day
  per target. characters owns it (`characters.fame.adjust`, `character_fame_log`; Review D14).
- **Equipment requirements:** level, stat and class requirements, checked through the condition
  registry. Dropped equipment rolls its stats within a range, so two copies of the same item
  differ slightly.

### 5.1 HP and MP (classic style)

- Sources of max HP and MP: class growth per level, ability points, equipment, passive skills and
  buffs, all as modifiers on the derived maximum.
- **Per-level gain:** each level grants a roll inside a class- and tier-specific range
  (`classes_growth`). The sample profiles: Warrior highest HP and lowest MP, Magician lowest HP
  and highest MP, Bowman and Rogue in the middle.
- **Ability points into HP or MP:** a point spent on the HP or MP base stat raises the maximum by
  a class-specific range (`classes_ap_gains`), so classes get different value from the same
  point.
- **Passive boosts:** skills that raise max HP or MP by a flat amount or a percentage, and gear and
  buffs that do the same.
- **Recovery:** a regeneration tick every 10 seconds by default, scaling with level, class and
  passives, with faster recovery while resting (configurable). combat regenerates HP; characters
  regenerates MP and other resources; both read regen stats.
- **Potions and food:** instant fixed-amount restoratives, percentage-based ones, over-time
  food-style effects and combined HP and MP elixirs, with shared cooldown groups and hotkey slots
  (item use, 2.20.4).
- **MP cost:** skills spend MP (or HP through `combat.spendHp`) on cast. A skill cannot start with
  insufficient MP, and its button shows a shaded state.
- **Death:** at 0 HP the character dies, applies the editable EXP penalty (none in PvP), and can
  respawn or be revived by a skill or item.
- **Display:** HP and MP bars with numbers on the HUD, party member HP bars, a target HP bar, and
  a stats window that shows current and max with a breakdown tooltip (base, ability points,
  equipment, passives, buffs).
- All growth ranges, regeneration values and potion tables are data edited in the editor.

### 5.2 Character data model

A character is one row of fixed columns for identity, progress, position and currency, plus
data-driven stat rows. Every other one-to-many concern is its own table. Everything is SQL.

#### 5.2.1 The characters table

| Group        | Columns                             | Notes                                                                                                                                          |
| ------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity     | id, account_id, slot, name, game_id | Unique (account_id, slot) and unique (game_id, lower(name)) among live rows, where deleted_at is null (Review D27). Names are NFKC-normalized  |
| Progress     | level, exp, job_id, fame            | EXP is a bigint. job_id points to classes content                                                                                              |
| Points       | ap                                  | Free ability points. Skill points live with skills (5.2.4)                                                                                     |
| Resources    | hp, mp                              | Current values of the two built-in resources; null means full. Maximums are derived stats and are never stored. combat owns runtime HP (2.9.3) |
| World        | map_id, x, y, return_map_id         | Pixel units                                                                                                                                    |
| Currency     | gold                                | bigint, changed only through one transaction helper                                                                                            |
| Membership   | faction_id, guild_id                | Plain ids, no foreign key. Only the characters API writes them, called by factions and guilds. `character_faction` keeps points and rank only  |
| Housekeeping | last_login, created_at, deleted_at  | Soft delete                                                                                                                                    |

The creation choices are in `character_appearance` (one option key per category).

#### 5.2.2 Stat tables

| Table                      | Owner      | Holds                                                                                                                                                                                         |
| -------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `characters_stat_defs`     | characters | Content. One row per stat: key, label, abbreviation, description, kind, value type, default, min, max, formula, allocatable (AP cost and gain), scrollable flag, display group, tooltip order |
| `characters_resource_defs` | characters | Content. Resources beyond HP and MP: key, label, max stat, regen stat, color, HUD slot. HP and MP are built-in rows                                                                           |
| `character_stats`          | characters | Runtime. character_id, stat_id, base_value. Primary key (character_id, stat_id). Base stats only                                                                                              |
| `character_resources`      | characters | Runtime. character_id, resource_id, value, for resources other than HP and MP                                                                                                                 |
| `classes_growth`           | classes    | Content. Per class and tier, per stat: the minimum and maximum rolled each level                                                                                                              |
| `classes_ap_gains`         | classes    | Content. Per class, per stat: the minimum and maximum gained per AP spent                                                                                                                     |

#### 5.2.3 How stats work

- **Kinds.** A base stat holds a stored number (`str`, `hp_base`). A derived stat is computed from
  a formula over other stats (`weapon_attack`, `max_hp`, `accuracy`). A rating stat is a base stat
  that only modifiers change (crit rate).
- **Order,** recomputed once per tick when anything changed: base values, then each base stat's
  modifiers, then derived stats in dependency order (each formula, then its modifiers), then min
  and max clamps. Modifiers apply in three stages: flat add, percent add (summed), multiplier
  (product).
- Publish validation checks formula syntax and types, unknown stat keys, and cycles between
  derived stats.
- **Modifiers.** `stats.addModifier(entity, source, stat, stage, value, expiresAt)` and
  `stats.removeBySource(entity, source)`. Gear, buffs, passives, collection and set bonuses, and
  pets all use this one API. The owner of each source saves and reapplies its own modifiers on
  load.
- **Same definitions everywhere.** Characters, monsters, summons and pets use the same stat
  definitions, so one damage formula works for any attacker and defender. mobs stores
  per-monster values in `mobs_stat_values`.
- Maximum HP and MP are derived stats. Combat and skills read them by key.
- **Allocation.** A stat is allocatable when it has an AP cost. `characters.allocate(stat,
points)` checks AP, caps and the class override in `classes_ap_gains`. HP and MP growth are
  plain base stats (for example `hp_base`) that feed `max_hp`, so classes get different value from
  the same point with no special case.
- **Level-up.** characters raises the level and emits `character.leveled`. classes listens, rolls
  `classes_growth` for each stat, adds AP, and writes through the characters API. skills listens
  to the same event for skill points and reads tier data from classes when it is enabled. classes
  and skills never call each other.
- The engine ships no stat keys. The sample game defines STR, DEX, INT, LUK and the rest in
  Appendix A. A game with different stats changes rows and formulas only.

#### 5.2.4 Resources, death and skill points

- HP is written only by combat: damage, heal, shield, HP cost through `combat.spendHp`, and HP
  regeneration. characters saves the hp column from the value combat provides (Review D13).
  MP and other resources are written only through `characters.resources.spend` and `restore`,
  which skills, items and regeneration use.
- Regeneration runs on the configured interval (default 10 seconds) with a rest bonus.
- **Death.** combat marks the entity dead and emits `entity.killed`. characters listens for player
  deaths and applies, in order: death penalty modifiers (a registry: inventory registers the
  protection item check and pvp registers no penalty in PvP zones), the configured EXP loss rate,
  then the respawn choice (return point, town, or in place with a revive item).
  `characters.revive(entity, hpPercent, location)` is the one API skills and items call to revive.
- **Skill points.** `character_skill_points` (character_id, tier_id, points), owned by skills.
  skills grants points on `character.leveled` and `class.advanced` using the points-per-level
  values in classes tier data. Without classes, skills uses one default tier.

#### 5.2.5 Rules

- One writer per table, no cross-module reads, write-behind saving and the integrity rules of 2.5.
- **Account scope.** Data shared by every character on an account is keyed by account_id and
  owned by one module: shared storage (inventory) and the account-wide collection list (items).
  Each has a per-game config switch for character or account scope, default character. Modules
  reach it only through the owner's API.
- **Creation.** Name rules (length, allowed characters, reserved words, a blocked-word list) are
  content in `characters_name_rules`. Appearance choices (body, hair, face, palettes per body
  type) are content in `characters_creation_options`; paperdoll checks them against its parts at
  publish. A starting kit (map, position, gold, items) is content in `characters_starting_kit`.
  characters emits `character.created` with the kit's items, and inventory grants them.
- **Slots:** 3 free per account by default, a setting, and up to 3 more bought or earned
  (owner, 30 October; B3.3b): bought slots are account scope, and a grant with a payment key
  acts once.
- **Names (B3.3b):** Latin letters A to Z and digits, 3 to 12 (owner, character-names), with
  staff and offensive words blocked even when digits stand in for letters. A rename uses an
  item (a name change coupon) and holds the old name 30 days for the character that gave it
  up.
- **Starting stats (B3.3b):** base stats with a dice range start at a roll the server makes;
  the player re-rolls as often as they like and the character takes the last roll. Characters
  start classless and pick a class at level 10 (section 6).
- **Deletion.** The player types the character's name to confirm, and the character must not be
  in the game. Deletion is soft, with a configurable recovery window (default 7 days); the slot
  and the name are free at once (Review D27). A purge job then removes the row and emits
  `character.purged`, and every module drops its own character rows. The player (B3.3b) or a
  GM can restore a character inside the window: it gets its old slot or the lowest free one,
  and restore fails with a clear message if the name has been taken or held or no slot is
  free.
- **Services (B3.3b):** full reset scrolls (owner: MapleStory Classic): one gives back every AP
  spent, at what it cost, and takes each stat down by exactly what it bought; another gives
  back every skill point to the tier that paid it and lowers only the levels it bought, so book
  levels and master-level caps stay. AP can go to chosen stats by itself on level-up, through
  the same allocation. A salon changes hair, hair colour and face, and every player nearby
  sees it within a tick. Each is an API function, an effect for items and a GM command.
- **Indexes:** account_id, (game_id, lower(name)), guild_id, map_id, and character_id on every
  `character_*` table.
- **Migrations.** Adding a stat never needs one. Columns change only for the fixed groups above.

#### 5.2.6 Acceptance criteria

- A creator adds a new stat (for example Charisma) in the editor, uses it in a formula and a
  scroll, and it shows on the stats window, with no code and no migration.
- A character created in one session loads unchanged in the next, including every stat row.
- Max HP is never stored and always matches gear and buffs after load.
- A crash test loses at most 30 seconds of non-critical data and no level-ups or trades.
- A lint rule fails the build if any module other than characters writes `characters`,
  `character_stats` or `character_resources`.

## 6. Classes and job advancement (module: classes)

- Every character starts as a base class with a small skill set. At set levels (defaults 10, 30,
  70, 120) the player advances to a new job tier by completing a requirement: a quest, a trial,
  or automatically at the level, chosen per tier.
- A job can ask for base stat minimums (B3.3b; owner, 30 October: "Original MapleStory: rolled
  stats, pick at 10"): at level 10 the player picks a first job from its teacher if their base
  stats, not gear or buffs, meet it. The choice is permanent (owner, job-change-later).
- Tiers are data-driven and can branch (for example three first-tier jobs, each splitting into two
  or more second-tier jobs).
- Skill points are granted per level after the first advancement, spent in the current job's
  skill tree, and locked per tier (2.18).
- Skills have levels (1 to max level), prerequisites, and a master level per character: the
  level points can buy up to, which a mastery book (with a chance and a required skill level)
  or a quest can raise (Review D33, B5.4d).
- Each class defines usable weapon types, stat growth, primary and secondary stats, and its skill
  tree.
- A character's look, passive bonuses and available skills update immediately on advancement,
  which emits `class.advanced`.
- The class roster is sample content (Appendix A.2).

## 7. Progression and pacing

The grind is part of the game. The design target is a long climb to the level cap, in the spirit
of the reference games, with hunting, rare drops and slow gear progression as the core loop.

- **Target:** reaching the level cap takes hundreds of hours of play at base rates. This is a
  configurable target, not a hard-coded number.
- **EXP curve:** steeply exponential with an editable table. Each level band takes noticeably
  longer than the last.
- **Pacing calculator** in the editor: the creator sets target hours per level band. The tool uses
  mob EXP, spawn counts and respawn times on the maps of that band to recommend an EXP table and
  monster EXP values, and flags bands that are too fast or too slow.
- **Rare drops:** very low rates for top-grade gear and key crafting materials, with an optional
  pity counter that is off by default.
- **Server multipliers:** EXP, drop and gold multipliers for events and testing.
- **Death:** an editable EXP loss, preventable with a protection item.
- **No shortcuts:** daily events and bosses add rewards but do not replace hunting.

## 8. Controls and targeting

Controls follow a smartphone-style scheme that works the same on every platform. All of it is
configurable.

### 8.1 Controls

- **Movement:** analog-style. Keyboard (WASD and arrows), gamepad stick and a virtual joystick on
  touch all feed the same movement action. Free 360-degree movement on the 2D plane, with facing
  following movement.
- **Attack:** one large basic-attack action, repeated while held.
- **Skills:** a hotbar of skill buttons around the attack button (keys 1 to 9 on keyboard). Tap to
  cast. Ground-targeted skills show a placement indicator, and hold-and-release aiming is
  supported.
- **Interaction:** tap an NPC, portal, gathering node or loot to interact. A context button
  appears when something is in range. Loot is picked up automatically within a short radius, with
  a setting for manual pickup of rare items.
- **Auto-hunt** (config flag, off by default): the character fights and loots near a start point
  within a leash, uses configured skills, drinks potions at a set HP threshold, and stops when
  attacked by a PvP enemy, when out of supplies, or when idle too long. It is a client feature
  that issues normal inputs (2.26.8).
- Everything is rebindable, and touch layouts (joystick side, button size and position) are
  editable.

### 8.2 Tap-targeting selection

- **Manual selection:** tapping or clicking a monster or an enemy player places a colored
  selection oval beneath its sprite, drawn on the ground plane and projected by the P2D camera.
- **Colors by relation** (editable): red for an enemy monster or enemy-faction player, green for a
  party member or friendly player, yellow for neutral targets such as NPCs. An accessibility
  option adds different oval styles for color-blind players.
- **Target panel:** name, level, HP bar and active status effects of the selected target.
- **Clearing and switching:** tapping another target switches to it. Tapping empty ground does not
  clear the target by default; a clear-target button or key does. A key cycles through nearby
  valid targets.
- **Click picking:** a ray from the camera onto the ground plane with a generous pick radius.

### 8.3 Automatic targeting when nothing is selected

- Offensive attacks and skills target the closest valid enemy within range, preferring one in the
  facing direction. Valid enemies are monsters and enemy-faction players where PvP is allowed.
- Support skills (heals, buffs, cleanses, revives) target the closest ally in range: party members
  first, then other friendly players, then the caster. Self-only buffs need no target.
- **No valid target:** the basic attack swings in the facing direction, and ground-placed skills
  use a default offset in front of the character. With targeting disabled, this is how every
  attack works.
- **Target validity:** a target is cleared on death, on leaving the map, when it becomes invalid
  (invisible, untargetable, or out of a leash range of twice the skill range), or when PvP rules
  change.
- **Server validation:** the client sends its chosen target id with each action, and the server
  revalidates range, relation and status. If the target is invalid, the server picks the closest
  valid one or lets the action miss.
- Area skills use the target as their centre or aim point. All colors, ranges and clear behaviours
  are set in the game config.

## 9. Skill systems

All skills for players, monsters, bosses, summons, items and guilds run through one skill engine.
A skill is data, never code. The work is split across modules: skills (definitions, levels,
learning, cast pipeline), combat (execution, hit detection, damage), status-effects (buffs and
statuses), summons, and the skill-ui client part of skills (2.10).

### 9.1 Skill categories the engine supports

- **Melee:** sweeps, thrusts and slams with an arc, line or rectangle hitbox, single or multi-hit.
- **Ranged and projectile:** single shots, spreads, piercing, bouncing, homing, and shots that
  explode on impact or at the end of range.
- **Area:** self-centred novas and rings, ground-targeted areas with a delay and telegraph, and
  persistent zones that keep damaging or buffing.
- **Channelled and charged:** hold to charge for more damage, or hold to channel a beam or
  repeated pulses, interrupted by stun or movement if configured.
- **Chain and bounce:** hit a target, then jump to up to N nearby enemies within a range, with
  damage falloff.
- **Buffs:** self, party or aura buffs that raise stats or add effects for a duration.
- **Debuffs and crowd control:** stun, freeze, root, slow, silence, blind, knockback, pull, taunt.
- **Heals and support:** instant heals, heal over time, MP restore, shields, cleanse, revive.
- **Passives:** permanent stat bonuses, weapon mastery, resistances, regeneration, proc effects.
- **Summons:** turrets, followers and decoys that cast their own skills.
- **Movement skills:** dashes, blink or teleport, and charges that hit things along the path, on
  the 2D plane. Dashes stop at walls and cliffs; blink can cross entities but not walls or cliffs.
  There is no jumping.
- **Stances and toggles:** an ongoing state that changes stats or skills and optionally drains MP
  per second.
- **Transformations and ultimates:** a temporary state that replaces the skill bar or modifies
  skills.
- **Counter and reaction skills:** trigger when hit, when blocking, or after a dodge.
- Guild, faction and item skills use the same system, granted by guild points, faction rank, or
  equipped and consumed items.
- Monster and boss skills use the same system with extra AI conditions.

### 9.2 Skill definition (what a creator fills in)

- **Identity:** id, name, description template, icon, class and tier, category, tags (physical,
  magic, fire, projectile and so on).
- **Learning rules:** SP cost per level, level and job requirements, prerequisite skills, max
  level, the starting master level (for example 10 of 30, or 0 so a book comes first; Review
  D33), and whether it comes from a skill book.
- **Per-level table:** a spreadsheet-style table where each row is a skill level and each column
  can change per level (damage percent, hit count, MP cost, cooldown, range, duration, chance,
  buff amounts, summon count, ammo cost, max targets), with fill-down and formula support.
- **Cast data:** windup time, animation, which animation frames are active, whether movement is
  allowed while casting, interruption rules, and the cancel window.
- **Cost data:** MP, HP, ammo, or a class resource, optionally as a percentage of max.
- **Timing:** cooldown, shared cooldown group, charges (maximum stored uses and recharge), and
  whether attack speed scales cast time.
- **Targeting:** target filter, hitbox shape and size, max targets, pierce, falloff and range.
- **Effects:** an ordered list of effects from the effect registry, each with its own conditions.
- **Presentation:** effect sprites with anchors (cast, projectile, hit, ground), sounds, screen
  shake, hit-stop and damage number style.

### 9.3 Execution pipeline (server-authoritative)

1. **Request:** client input requests a skill (slot, facing, optional ground position, chosen
   target).
2. **Validate:** the skill is learned, the player is alive and not stunned or silenced, the
   cooldown or a charge is ready, costs pass their checks, the target is in range, and the cast
   is not locked by the previous animation.
3. **Cast begins:** the server charges costs, starts the cooldown and broadcasts a cast-start
   message. The local client has already started its animation.
4. **Active frames:** at each active frame skills calls `combat.attack` with an AttackSpec, or
   applies its effect list.
5. **Hit detection:** combat tests hitboxes against valid targets with up to 200 ms of lag
   compensation.
6. **Resolve:** damage and effects resolve in order, and the server broadcasts hit results
   (damage, crit, miss, effects) to nearby clients.
7. **Cancel and chain rules** decide when the next skill can start. Interrupts (stun, large
   knockback, death) cancel the cast and apply any refund rule.

### 9.4 Effect building blocks

Effects are effect-registry entries (2.19.3):

- **Damage:** physical, magical or true damage, element tag, damage percent per level, hit count,
  critical rule, defense-pierce percent, bonus against specific monster types.
- **Heal, restore MP, shield** (absorbs damage), lifesteal, damage reflect.
- **Apply status effect** (chance, duration, power, stack rules), cleanse, and dispel by category.
- **Movement:** knockback, pull, push, dash along a path, teleport.
- **Stat modifier:** add or multiply any stat for a duration.
- **Aggro:** taunt or add threat, drop aggro.
- **Spawn:** summon, ground zone, projectile or monster. **Chain:** jump to the next target.
- Trigger another skill, consume or add counter stacks, set or reset cooldowns.
- **Conditions:** on hit, on critical, on kill, on being hit, on skill use, when HP is below a
  threshold, on buff expiry, or when the target has a specific status.
- Passives and procs use the same effects with a chance and an internal cooldown to prevent loops.

### 9.5 Hitboxes and projectiles

- **Shapes:** circle, rectangle (oriented to facing), cone or arc, line, ring, and a union of
  several.
- **Projectiles:** speed, range, lifetime, size, pierce count, bounce count, homing strength, spawn
  offsets and spreads, wall collision (stop, bounce or pass), and an on-end explosion.
- **Ground zones:** a delay, a telegraph shown to players, a duration, tick rate and per-tick
  effects.
- **Hit rules:** one hit per target per swing, or repeating at an interval, plus a hit limit per
  target.
- Hitboxes follow animation frames, so the editor lets the creator draw them over the sprite frame
  by frame.

### 9.6 Status effects, buffs and auras

- **Categories:** crowd control (stun, freeze, root, slow, silence, blind, sleep), damage over time
  (poison, burn, bleed), healing over time, stat buffs and debuffs, and special states (invisible,
  invincible, taunted).
- Each effect defines duration, tick interval, stacking rule (refresh, add stacks to a maximum,
  replace if stronger, or independent), dispel category, icon, visual and sound, and which actions
  it blocks (move, cast, attack, use items).
- **Resistances:** monsters and bosses can be immune or resistant, with diminishing returns on
  repeated crowd control and a status resistance stat. PvP duration scaling is configurable.
- Buffs appear as icons with timers and can be cancelled by the player. They persist through map
  changes, can persist through logout, and can be set to expire on death.
- Party buffs apply to members in range (through the group registry) and update as members enter
  or leave. Auras apply continuously within a radius around the caster. A stack limit and a
  same-effect overlap rule prevent abuse.

### 9.7 Summons

- **Types:** stationary turrets, followers that stay near the owner, and decoys that draw aggro.
- Each defines lifespan, HP or invulnerability, a skill list used automatically, targeting rules,
  the percentage of the owner's stats inherited, and a cap per owner. Summons are cleaned up on
  logout, map change or owner death as configured.

### 9.8 Monster and boss skills

- Monsters use the same skill definitions plus an AI layer: a weighted skill pool, range and HP
  conditions, cooldowns, a cast telegraph (ground markers or a visual windup that players can
  react to), phase-specific skill pools, add summoning, and enrage timers (2.24).
- Bosses are state machines whose states pick skills. Telegraphs, safe zones and positional
  mechanics are built from ground zones and projectiles, so a creator can author a new boss with
  no code.

### 9.9 Damage and targeting rules

- **Target filters:** enemy, ally, self, party, guild, faction, neutral, monster, player or any.
  Friendly fire is off by default.
- **PvP:** each skill has a PvP damage modifier and a PvP crowd-control duration modifier, so
  balance is separate for players and monsters. Skills can be flagged as disabled in PvP.
- **Elements:** physical, magic, and elements (fire, ice, lightning, poison, holy, dark), with a
  resistance table per monster and class. Level-difference and defense adjustments follow the
  formula slots (5).

### 9.10 Progression, UI and networking

- The skill window shows tabs per job tier, tree connections, current and next-level tooltips
  generated from the per-level data, and a skill reset item.
- A hotkey bar with drag and drop, cooldown overlays, MP-insufficient shading, charge counters and
  a buff bar. Damage numbers have distinct styles for normal, critical, miss, heal and damage over
  time.
- Skill messages (cast request, cast start broadcast, hit results, effects applied, effect ended)
  are batched per tick and limited to nearby clients. The server rejects casts that break
  cooldown, range, resource, status or rate limits and logs repeat offenders. The client never
  decides hits or damage.

### 9.11 Skill editor

- Panels for identity, learning, cast, cost, targeting and presentation, plus the per-level
  spreadsheet with formulas and fill-down.
- An animation timeline for marking active frames, projectile spawn frames, effect and sound
  triggers and movement keyframes, and a visual hitbox editor drawn over sprite frames.
- An effect list and condition editor, a status effect editor, a summon editor, and a previewer
  that casts the skill against a dummy mob with hitboxes and numbers shown, plus a DPS and cost
  calculator across levels.
- Validation for missing references, and duplicate, import and export tools.

### 9.12 Acceptance criteria

Using only the editor, with no code, a creator can create and test in a live game: a melee sweep,
a piercing projectile, a ground-targeted area with a telegraph, a chain skill, a self buff and a
party aura, a heal, a crowd control with a status effect, a passive mastery, a proc passive, a
turret summon, a dash, a charged skill, a toggle with MP drain, and a boss with three phases that
uses telegraphed skills. Each works in PvP with the correct modifiers and appears correctly on the
skill bar and tooltips.

## 10. Combat, monsters, mini-bosses and bosses

### 10.1 Combat feel

Combat is real-time. Skills have cast time, cooldown, MP cost, a hitbox, active animation frames,
knockback and status effects. Players use hotkey bars for skills and items.

### 10.2 Monster behaviour (all values are data)

- **States:** idle, wander within a leash radius of the spawn, chase, attack, flee, return and
  heal.
- **Aggro type** per monster: passive until hit, or aggressive on sight within a set radius.
  Nearby monsters of the same group can join an attacked ally (assist radius).
- Chasing has a leash distance. Past it, the monster resets, returns and regenerates.
- **Types:** melee, ranged (keeps its distance), caster with telegraphed skills, and swarm.
  Monsters can have knockback resistance, status immunities, elemental weaknesses, and a level
  that scales accuracy and damage.
- Spawners define area, count and respawn timer, with a per-region cap. The module spec is 2.24.

### 10.3 Mini-bosses

Stronger elite variants that spawn in fields and dungeon side areas on a timer inside a random
window. They have large HP, one or two special skills, a distinct look, a minimap marker and
better drops. They have no scripted phases.

### 10.4 Bosses

- **Field bosses:** open-world, spawning on scheduled windows with a server-wide announcement,
  built for parties or groups. Loot goes by damage contribution.
- **Dungeon bosses:** at the end of party instances with a time limit. They have phases at HP
  thresholds, telegraphed ground-marked attacks, summoned adds, enrage timers and unique drop
  tables.
- Boss behaviour is authored in the editor as a state machine with phases (2.24.4).

### 10.5 Drops and dungeons

- **Drops:** per-monster drop tables with chance, quantity and level limits. Loot is owned by the
  top damage dealer or the party for a short time, then becomes free for all.
- **Party dungeons:** instanced maps for a party, with an entry requirement, a timer, a boss and
  rewards (2.23).

## 11. Factions and PvP

The module boundaries are in 2.13. The player-facing rules:

### 11.1 Choosing a faction

- Characters are created with no faction. Everyone starts neutral and plays in neutral zones and
  towns.
- The faction choice unlocks later, at a configurable level (sample: 30). A faction quest line
  begins at a neutral NPC. The player picks a faction by completing its entry quest and
  confirming the choice. The confirmation shows what is gained and what changes (home town,
  quests, enemies, name color, emblem).
- Before choosing, a player is neutral: they cannot be attacked in faction PvP zones and cannot
  attack in them. Faction-only shops, quests and PvP rewards stay locked.
- Changing faction later is allowed only through an expensive, cooldown-limited quest or item
  (editable), and it resets faction rank and faction points.
- A guild's faction is set by its master's choice. Members of the other faction cannot join. If a
  guild master changes faction, an alert is shown and members of the other faction are removed.
- A has-chosen-faction condition is available to quests, events and zones. Names, colors, unlock
  level, change rules and quest lines are configurable.

### 11.2 Zones, battlefields and rules

- **Zone types:** neutral areas (towns and designated safe maps) have no PvP at all. In every
  non-neutral area (open fields and each faction's territory), enemy-faction players can attack
  each other freely. Battlefield instances are separate scheduled matches.
- **Battlefields:** scheduled or queued team matches between factions in dedicated maps with
  objectives (capture points, kill score, or a structure to destroy), a timer and team scoring.
  Winners earn faction rewards.
- **Rules:** friendly fire is off within a faction. Members are marked by name color and emblem.
  PvP deaths cost no EXP or items and use a short respawn timer. Repeated kills of the same
  player give diminishing rewards.
- **Progression:** kills and objectives earn faction points, which feed a faction rank with
  titles and a faction shop. Rankings show on a leaderboard.
- **Guild sieges** (module sieges): a scheduled event where guilds fight over a fortress map. The
  winning guild holds it until the next siege and receives bonuses. Sieges start from the
  schedule trigger.

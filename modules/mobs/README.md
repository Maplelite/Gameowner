# mobs

Monsters (design 2.24, 10.2, 10.3): their definitions and stat values, the AI behaviour
registry and states, a 5 Hz AI tick, spawners, sleeping maps, steering round walls and
cliffs, and touch damage. Gameplay layer; requires `characters`, `core-world` and
`movement`; uses `combat`, `skills` and `status-effects` when they are enabled (Review
D38). combat owns HP, damage, threat and death: mobs decides and asks.

Monsters are the only things that walk on their own. Players never auto-walk, auto-hunt or
tap to move (owner, 30 October).

## Monsters

`mobs.mob` content rows (numeric `id`, the `mobId` in `entity.killed`):

- `name`, `description` (text keys), `sprite` (the look clients draw, B5.9b: see
  [Monsters on screen](#monsters-on-screen-b59b)), `level`, `hp` (maximum HP), `radius`
  (size for hits, walking and touching), `type`, `speed` (pixels a second). The type
  (design 10.2): `ranged` keeps its distance (half its basic attack's reach, unless
  `keep_distance` says), `caster` uses a pool skill whenever one fits and its basic attack
  only otherwise; `melee` and `swarm` have no rule of their own.
- `aggro_area` (B5.6c; schema version 3, migration 0004, which turns 0003's `aggro_from_home`
  into it): where its aggro area is. `around_self` (the default, the old way) is a circle of
  `aggro_radius` round where it stands, with the leash. `around_home` is a circle of
  `aggro_radius` fixed round its home spot; `region` is a core-world region of its map
  (`aggro_region`; the radius is not used). A fixed area (the last two) is the limit of a fight:
  it stands idle at home, attacks what enters (the nearest, by threat first), follows while the
  target stays inside and lets go when it leaves; the leash is not used but `reset_ms` still is.
  If the one with the most threat is outside the area, it fights the next one inside it, and goes
  home only when nobody is. A spawner (`aggro_area`: `map`, or one of the three) or a map rule
  (`monster`, or one of the three) can set another, resolved like `aggro` (spawner, then map
  rule, then the monster).
- `return_home` (default on): after a fight it walks home, heals and idles. Off, it stays where
  the fight ended, heals there and idles; that spot becomes its `post` (where it wanders round
  and counts its leash from), while a fixed aggro area stays where it was set. A spawner or map
  rule can set it (`return_home`: `map`/`monster`, `yes`, `no`). The editor words all of it:
  the Monsters tab ("Aggro area", "Walks back home when a fight ends"); the spawner and map-rule
  forms are the generated forms with the choices explained.
- A monster killed mostly (over half the damage) by NPCs (town guards, escorts) drops nothing and
  gives no gold (loot's `Kill.noDrops`), so tagging a monster and leading it to the guards is no
  safe farm; the EXP is still split by damage.
- `aggro` (`passive` fights once hit, `aggressive` attacks a player it sees within
  `aggro_radius`), `assist_radius` and `pack` (monsters of the same pack, or the same id,
  join a fight within that radius), `leash` (farther from home it gives up), `reset_ms`
  (with nobody fighting it for this long it gives up: TWOM's five-second reset on field
  mini-bosses), `wander_radius`, `keep_distance` (a ranged monster steps back from a
  target nearer than this), `flee_hp_percent` (below it, it runs once for `fleeMs`).
- `exp` and `loot_table`: as a monster dies mobs calls loot's `killed` (B5.7, B5.7b), which
  splits the EXP by damage and drops the table (and the shared tables of its `pack`, its
  family) around the body. Publish checks that the table exists. Without loot a monster with
  a table or EXP gives nothing, with a warning at publish and once in the log. `boss`,
  `mini_boss`.
- `weapon` (a `combat.weapon-type`: the basic attack's reach, shape, speed and damage
  formula; bare hands when empty), `touch_damage` (percent of that damage a touch deals;
  0 for none) and `touch_ms`.
- `stats`: values by `characters.stat-def` key, the same definitions players use, so one
  damage formula works for both. Derived stats follow the monster's level
  (`stats.createBlock`); a derived stat written here keeps the value written, and stats
  that read it see that value. Knockback resistance is the `knockback_resist` stat (the one
  combat's `stats.knockbackResist` names); crowd control resistance is `status_resist`
  (status-effects reads it through combat).
- `resistances` (percent by `combat.element` key, or `physical` or `magic`) and
  `immunities` (status keys or categories, through status-effects' `setImmune`).
- `skills`: the skill pool (design 9.8): skill, level, weight, range band (`min_range`,
  `max_range`; 0 is the skill's own range), `hp_below`, the pool's own `cooldown_ms`, and a
  boss `phase` (B8.4). `basic_weight` is the basic attack's share. Pool skills are cast
  with skills' `castAs(..., { ignoreCooldown: true })`; without skills monsters use basic
  attacks only.
- `behaviours`: state name to behaviour names, tried in order until one decides; a state
  not listed runs the built-in behaviour of its own name. A state with nothing to run (a
  behaviour sent it to a state no list or behaviour covers) sends the monster back to
  `idle`, with one warning in the log.

Stat values, resistances, immunities and the pool are lists on the row (jsonb), as skills
keep their level tables. Publish refuses a stat, weapon type, element, skill, behaviour,
immunity (a status key or category), map, region or condition that does not exist, and
warns about a `behaviours` state that is not a built-in state or a behaviour's name.

## Monsters on screen (B5.9b)

A monster's `sprite` says how clients draw it:

- `sheet:<name>`: a whole LPC monster sheet the client knows (`sheet:slime`, `sheet:bat`;
  the list and frame layouts are client-web's `public/assets/lpc-monsters/monsters.json`).
- Paper-doll layers, `layer=part` or `layer=part@palette`, separated by spaces: LPC parts
  and the monster parts of B2.20, for example
  `body=lpc.male.body_skeleton head=lpc.male.heads_skeleton` or
  `body=lpc.male.body@body.green head=lpc.male.heads_orc_male@body.green`.
- Empty: a stand-in.

Publish refuses a `sprite` it cannot read (a word that is not `layer=part`, a layer that
is not a paper-doll layer, a layer twice, a bad sheet name). Parts the art lacks are left
off on the client.

`mobs.info` tells each client which monster an entity is the first time the entity comes
into its view, and again after it left view and came back: `entity`, `mob` (the row's id), `name` (a text key), `level`, `look` (the `sprite`
text), `rank` (index into `MOB_RANKS`: normal, mini-boss, boss), `radius`, and `hp` and
`maxHp` as combat has them then (later HP comes with `combat.hit` and `combat.healed`). It is sent in the
replicate phase after movement's snapshot (system `mobs.info`, order 11), so a monster
arrives with its look. Players are never told about. The client half (`./client`) holds
the message for client-web. The name tag's text is the string `mobs.tag`
(`Lv.{level} {name}`).

## Spawners and map rules

The editor places spawners with the map editor's Spawner tool (B5.10): drag an area, pick the
monster; count and respawn seconds are edited in the side list. A monster's drops and stats are
edited on its Monsters screen (the drops are its loot table). See packages/editor/README.md.

`mobs.spawner` rows (placed with the map, leased with it): a `map`, a `mob`, a `region` of
that map (or 0 and an area `x`, `y`, `width`, `height`), `count`, `respawn_ms` plus a random
part of `respawn_window_ms`, `region_cap` (at most this many monsters in the region from
all its spawners), `aggro` (`map`, `passive` or `aggressive`), `spawn_if` (a condition
from the registry: a season, the time of day, a quest; unknown names fail publish and
count as false), and `marker` (the world map shows where its monster is: mini-bosses).

`mobs.map-rule` rows, one per map (owner, monsters-aggression-respawn: a mix set per map):
`aggro` (`monster` keeps each monster's own; `aggressive` for danger maps, dungeons and
faction lands), `respawn_percent` (scales every respawn time on the map) and `cap` (past
it spawning pauses). A monster's aggression is its spawner's, else its map rule's, else
its own.

Monsters appear when a player first comes to the map, at random open points of the region
or area. A dead monster's body stays `corpseMs`, then goes; its spawner makes another
after the respawn time. Live monsters are runtime state only.

## AI

States (design 2.24.2): `idle` (stands, then wanders), `wander` (a point within
`wander_radius` of home), `chase`, `attack`, `flee`, `return` (walks home, ignoring
everyone) and `heal` (full HP, then idle). Each is a behaviour of the same name in the
registry (`behaviours.register(name, fn)`); another module adds its own there and lists
it in a monster's `behaviours` (guards in B7.1b and bosses in B8.4 can plug in the same
way). A behaviour gets the monster, the time, the players on its map and the service, and
returns whether it decided.

- **Guards and escorts** (B7.1b): with npcs on, an aggressive monster looks at npcs' guards
  and escorts (`npcs.fightersIn(space)`) as it looks at players: the nearest within its aggro
  radius. It still fights only what `relations` calls an enemy (npcs registers a relation: a
  monster is an enemy of an escort and of a guard set to attack monsters).
- **Targets**: the most threat among living enemies on its map that are not hidden
  (combat's `threat`, so a taunt puts its giver first; `hidden` skips stealth), else the
  one it has, else for an aggressive monster the nearest player in sight. Relations come
  from `characters.relations` (monsters are friendly to each other). A player it gave up
  chasing because it could not reach them (in a walled box, on a plateau) is passed by
  while they stay within 64 px of where they stood, for `unreachableMs`; hitting it still
  starts a fight.
- **Giving up**: past the `leash`, after `reset_ms` without a fight (a hit given or taken
  counts, and so does its own attack on a target nothing hurts, such as an invulnerable
  decoy), when no target is left (it died, hid, or left the map through a portal), or
  when a chase is stuck. It forgets the fight (combat's `reset` clears its threat and the
  damage shares), walks home, heals fully and stands. A step back or a flight that is
  stuck only stops, and it fights on where it stands.
- **Attacks**: in reach of its basic attack it picks, by weight, the basic attack or a
  ready pool skill whose bands fit, faces the target and attacks on the main tick. Its
  target is hit first, not a nearer player in the swing (combat's `basicAttack` with
  `focus`, skills' `castAs` with `target`).
- **Held**: while combat says it is flinching (B5.1c) it neither decides nor walks; while
  it casts it stands; a stun or root (`status-effects.blocked`) stops its walking or
  attacks. Time held does not count towards being stuck.
- **Touch damage** (owner's pick): a player touching a monster takes a combat hit
  (`attack` with a circle the monster's size, source `touch`), so combat's rules apply:
  the player blinks, is pushed and flinches, and a touch inside the blink does nothing.
- **Steering** (monsters only): straight at the goal when that goes most of a step that
  way; otherwise it turns 45, 90 or 135 degrees to one side and keeps following the wall
  on that side until the straight line to the goal is open again. Walls are collision
  cells, object shapes (movement's `obstaclesOf`) and the map's edge; with p2d, cliffs too
  (movement's `tryMove` stops it as it stops players). Neither nearer the goal nor 32 px on
  from where it last was for `stuckMs` (pushing at a wall), or going round for four times
  as long without getting nearer (a target it cannot reach), it tries the other side once,
  then gives up; a walk home that takes longer than `returnMs` puts it home.

## The AI tick and sleeping maps

Two systems run per map space in the simulate phase. `mobs.think` makes decisions: each
monster decides on one tick in four at 20 Hz (`aiHz`, 5), staggered by its entity id, and
it is marked `shed: 'ai'`, so under sustained overload the kernel skips it while walking
and attacks already chosen go on. `mobs.step` runs every tick: spawners (on the AI
cadence), walking, attacks, touches and bodies.

A map space with no player on it sleeps (the done-when: a map with no players uses no AI
time). Both systems look only at whether it has players and stop there: no decisions, no
steps, no spawns. As the last player leaves, monsters are put home with full HP, no
statuses (status-effects ticks on every map, so a poison would hurt them while nobody is
there; immunities stay), no cast and nothing remembered, and bodies go. Respawn times keep running as times; when a player
comes back every one that came due is made at once, not one by one. A field map with a
newer content version loses its monsters when it sleeps (or at the publish, if nobody is
on it), so core-world can switch it (Review D18). `aiWork(spaceId)` counts the monsters a
space decided or stepped for; the metric `mobs_ai_decisions` counts decisions.

## API

`spawn(spaceId, mobId, at, { aggressive?, spawner? })`, `spawnAround(entity, mobId, count, spread)`, `despawn(entity)`,
`mobsIn(spaceId)`, `mobOf(entity)` (state, target, home, goal), `def(mobId, spaceId?)`,
`awake(spaceId)`, `aiWork(spaceId)`, `behaviours`, and for the world map (design 2.15.2):
`markers(spaceId)` (mini-boss markers: where the monster stands, else the area's middle
or the region's middle tile), `mobsOnMap(mapId)` (the monsters of a map, for info cards)
and `search(text, locale?)` (monsters whose name has the text, with the maps their
spawners are on).

**Hot reload** (design 2.26.5, `stateVersion` 1): the new version takes the respawn timers
and the behaviour registry (with its own built-in behaviours put in again, so what other
modules registered stays), and at start takes on every monster the ECS still holds.

## Commands and effects

`mobs.spawn` (`mob`, `count`, and a field `map` with `x`, `y`; an event's own spot when
run from an event: the "Spawn mob" event command) and `mobs.clear` (a field map's
monsters; its spawners fill it again), permission `gm.mobs`. The effect `mobs.spawn`
(`mob`, `count`, `spread`) makes monsters round its target, or its source: adds for skills,
items, events and bosses.

## Settings

`aiHz` (5), `corpseMs` (1000), `stuckMs` (3000), `unreachableMs` (30000), `returnMs`
(10000), `fleeMs` (3000), `bossBarMs` (250), `bossBarRange` (960) and `spawnTries` (16). They apply at once when saved.

## Bosses (B8.4)

A boss is a monster with a `mobs.boss` row (table `mobs_bosses`, keyed by the monster's id): the
state machine of design 2.24.4 in a row. A monster placed by a spawner, a dungeon or a field boss
window fights the same way.

- `phases` (1 to 8): each starts when the boss is at or below `hp_below` percent of its HP (the
  first is 100, the others fewer, each below the one before), with a `shout` (a string key),
  `effects` (effects of the registry, run on the boss: a status, a tint) and `adds`: monsters
  called with `mob`, `count`, `spread` and `hp_below` (100 calls them as the phase starts, 40
  calls them when HP passes 40 percent). A `wave` keeps calling `count` monsters every `every_ms`
  while the phase lasts, never more than `max` of the boss's adds alive. A hit big enough to
  pass several thresholds enters each phase in turn, and calls the adds of each.
- **Attacks.** The pool entry's `phase` (the phase's number, counted from 1) says when it is
  used; 0 is every phase. Telegraphed attacks are the skills' own ground zones with a delay
  (`delay_ms`), so the warning the players see is the skill's; nothing else draws one.
- `enrage`: after `after_ms` of the fight, the `shout` and `effects` run once (a status that
  raises damage, a tint).
- `adds_vanish`: its adds go when it dies or gives up. `helper_effects`: effects run for every
  player that hurt it when it dies (a token for everyone who helped), with `characterId` in
  their data. Loot and EXP go by damage through loot, as for any monster.
- **Giving up.** When the boss gives up the fight or its map sleeps it starts over whole: phase
  1, no adds, the enrage clock reset, its statuses cleared.
- **What players see.** `mobs.boss-bar`: the HP bar for every player within `bossBarRange`
  (960 px) of a boss in a fight, with the phase, how many there are and the enrage clock,
  sent every `bossBarMs` (250) when something changed, with `shown` false when the player walks
  out of range or the fight ends; `mobs.shout`: what the boss shouts. client-web draws both at
  the top of the screen (`ui/BossBar.tsx`).

**Field bosses** (`mobs.field-boss`, table `mobs_field_bosses`; owner, field-bosses): a boss that
appears at one of its `spots` in a field map at set `times` of day (UTC `HH:MM`, the public
windows), or `respawn_ms` plus a random part of `respawn_window_ms` after it was killed. It
shouts server-wide `warn_ms` before (`warn_text`), when it comes (`spawn_text`) and when it falls
(`defeat_text`): the message `mobs.announce` with the boss's name and the map; the texts may use
`{boss}` and `{map}`. `spot_order` is `rotate` (a public order) or `random`; `stay_ms` makes it
leave if nobody kills it. When it is due is kept in `mobs_field_boss_state`, so a restart
changes no window. The schedule trigger `mobs.field-boss` (`{ id }`) brings one now (live events,
a GM). A boss still standing at its next window is left alone.

The condition `mobs.hp` (`mob`, `min_percent`, `max_percent`) is true while a living monster of
that kind on the caller's map has HP in the range: an NPC's HP as a condition (opening gap 3).
Publish checks the monster, the adds, the effects, the pool's phases and the field boss's map and
spots.

## Later

Loot (B5.7) drops from `loot_table`; EXP (B5.7b) reads `exp`; dungeons' instances (B7.2) spawn
through `spawn`, and a dungeon's boss is a monster with a boss row. Pathfinding past dead ends,
flying monsters and splitting on death are not built.

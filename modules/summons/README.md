# summons

Turrets, followers and decoys that fight for their owner (design 2.10.3, 9.7): their
definitions, lifespans, inherited stats, caps per owner and per kind, their AI, and cleanup
on logout, map change and owner death. Gameplay layer; requires `characters`, `combat`,
`core-world`, `movement` and `skills` (Review D39); uses `status-effects` when it is
enabled. Summons cast their skills through skills and attack through combat; combat owns
their HP, damage, threat and death, and characters their relations, decided for the owner.
Live summons are runtime state only and are never saved.

Summons and monsters are the only things that walk on their own; players never auto-walk
(owner, 30 October).

## Summons

`summons.summon` content rows (numeric `id`):

- `name`, `description` (text keys), `sprite` (the look clients draw, written as a
  monster's: `sheet:<name>` or paper-doll `layer=part@palette` words; publish refuses what
  it cannot read),
  `kind`: `turret` (stands where it was put and attacks), `follower` (walks after its
  owner and fights) or `decoy` (draws monsters' threat).
- `lifespan_ms` (0: until it is cleaned up), `hp` or `hp_percent` (a share of the owner's
  maximum HP as it appears), `invulnerable` (nothing hurts or pushes it; combat's
  `invulnerable`), `radius`, `speed` (a follower's).
- `weapon` (a `combat.weapon-type` for its basic attack; empty: the owner's),
  `inherit_percent` of the owner's stats (`inherit_stats` names them; empty: every stat
  the owner has), and `stats` added on top. The values are taken as it appears: a buff the
  owner gets later does not change it. `primary` and `secondary` carry the owner's class
  stats (Review D16), so the owner's weapon formulas work for it unchanged. A monster's
  summon (a boss's adds) with no stats named inherits every stat the game defines. Its
  combat level (level-gap rules) is the summoning effect's `level`, or the owner's.
- `target` (whom it attacks): `nearest` (the enemy nearest to it), `near_owner` (the enemy
  nearest to its owner: a guard) or `lowest_hp`, among enemies within `range`. A turret
  or decoy, which never walks, only takes an enemy it can hit from where it stands (its
  basic attack in reach, or a skill of its list whose range fits).
- `follow_distance` and `leash` (a follower walks back past the first and is put next to
  its owner past the second, or when it gets no nearer for `stuckMs`).
- `taunt_radius`, `taunt_ms`, `taunt_extra`: every `taunt_ms` each enemy within the radius
  puts it first on its threat table (combat's `taunt`), so monsters go for it. A decoy
  needs a radius; any kind may have one.
- `skills` (a list used on its own, design 9.7): skill, `level` (0: the summoning skill's
  level, `skillLevel`),
  `weight`, a range band (`min_range`, `max_range`; 0 is the skill's own range) and its own
  `cooldown_ms`; `basic_weight` is the basic attack's share. Skills are cast with skills'
  `castAs(..., { ignoreCooldown: true, target })`, free of MP.
- `cap` (at most this many of it per owner) and the cleanup flags `cleanup_logout`,
  `cleanup_map_change` and `cleanup_owner_death` (all on by default).

Publish refuses a stat, weapon type or skill that does not exist, a decoy with no taunt
radius, a summon with no lifespan that does not end on logout and on a map change (it would
never end), and a skill whose `summons.summon` effect names a summon that does not exist,
directly or in any level of a level column (`@summon_id`); it warns about a turret or follower that never attacks.

## Summoning

The effect `summons.summon` (params `summon`, `count`, `level`, `skill_level`,
`distance`) summons for its source: a skill lists it with `self` targeting, and its level
columns can feed it (`count: '@count'`, `summon: '@summon_id'`). From a skill, its level-0
skill entries cast at the summoning skill's level (`skill_level` overrides it; 1 from an
item or an event), apart from its combat level. Items (B6.3) and events use the same
effect. `summon(owner, id, options)` is the API; the commands `summons.spawn` and
`summons.clear` (permission `gm.summons`, also for events) summon for a character on a map
or end its summons.

A summon appears where the player picked (`skills.cast-at`; skills brings the spot within
the skill's `range`, so a client's spot alone is never taken), else in front of its owner
along its facing (several fan out), on open ground inside the map, else on the owner's
spot. The owner must be a living combatant on a map: a refusal says `not_on_map`,
`not_a_combatant`, `dead`, `unknown_summon`, `map_full` or `no_owner` (a summon left
alone casting a summoning skill). A summon's own summoning skill summons for its owner.
When the effect makes nothing, its cost is already paid: the owner's client gets
`summons.refused` with a string key (`summons.error.*`) to show.

**Caps.** Per summon (`cap`), per kind (`turretCap` 3, `followerCap` 2, `decoyCap` 1) and
per owner (`ownerCap` 5). Past a cap the owner's oldest of that group goes, so a cast that
paid its cost is never wasted (MapleStory's re-summon). One call makes no more than its
caps allow, so it never replaces what it made itself. Caps count by the owner's
character, so a new entity after a login counts the same. Dead and ended summons free
their place at once. `mapCap` (200) keeps a crowded map, such as a battlefield, inside
the tick: past it no summon is made, unless the new one only takes the place of one of the
owner's own on that map.

## Behaviour

Decisions run on an AI tick (`aiHz`, 5), staggered by entity and shed first under overload
(`summons.think`); walking, attacks and taunts run every tick (`summons.step`), and only on
a map with a player. Monster AI is not used.

- A **turret** never moves (a knockback can push it unless it has `knockback_resist`); it
  attacks its target with its basic attack while in reach, or a skill whose range fits.
  A target that steps out of its basic attack's reach makes it choose again (a skill
  that reaches it).
- A **follower** walks to its target until in reach, else back to its owner; walls slide
  it along (movement's collision).
- A **decoy** taunts on its interval. Monsters pick their target from their threat table
  first (mobs), so they leave its owner for it, and each pulse takes them back from whoever
  hit them since. With HP it can die; invulnerable it cannot, and a monster that keeps
  swinging at it is fighting, so its reset time does not send it home.

Relations are the owner's (combat's `owner`, characters' `relations.get`): a summon fights
monsters and, where pvp says so (zones, battlefields), enemy players, and never its owner
or the owner's friends. Statuses work on it as on any combatant: a stun stops its attacks
and walking. Auras treat it as its owner's, and its crowd control on a player is scaled
as PvP (status-effects).

## Cleanup (the done-when)

A summon ends, off its map and out of combat (every threat table), statuses and casts:

- on **logout**: `character.left-world`, after the combat-logout linger, so a session that
  drops in a fight and resumes keeps its summons; also on the next tick when the owner's
  entity is off every map before the event comes;
- on a **map change**: on the next tick the owner is on another map (core-world's refresh
  moves every entity, so nothing is removed while it runs). A stale field it was on can
  retire once it is gone;
- on **owner death**: at once, in `entity.killed`;
- at the end of its **lifespan**, on its **own death** (the next tick; its place in the caps
  is free at once), when its **space closes** (an instance, a test play), and on a stale
  field with nobody on it.

With a cleanup flag off it stays: through its owner's death, or alone after a logout or a
map change (no owner, fighting where it stands) until its lifespan ends.

Every end emits `summons.ended` (`entity`, the `owner` key, `reason`: `dismissed`,
`replaced`, `expired`, `died`, `logout`, `map_change`, `owner_death`, `stale` or
`closed`). A summon is gone from every module as it ends, after a hot reload too (the new
service takes on the summons the maps still hold).

`dismiss(entity)` and `dismissAll(owner)` end summons on demand; `summonsOf(owner)`,
`summonOf(entity)`, `summonsIn(spaceId)` and `ownerOf(entity)` read them. Damage a live
summon did is its own share in `entity.killed`, so loot (B5.7), EXP (B5.7b) and PvP kill
logs (B8.2) give it to `ownerOf(entity)`; as a summon ends its shares pass to its owner
(combat's `handOver`), so a kill made after it is gone credits the owner directly.

## Settings

`aiHz`, `ownerCap`, `turretCap`, `followerCap`, `decoyCap`, `mapCap` and `stuckMs`; saved
settings apply at once.

## Summons on screen (B5.9b)

`summons.info` tells each client which summon an entity is the first time the entity comes
into its view, and again after it left view and came back, as mobs' `mobs.info` does for
monsters: `entity`, `summon` (the row's id), `owner` (its owner's entity, 0 for none),
`name`, `level`, `look` (the `sprite` text), `radius`, and `hp` and `maxHp`; later HP comes
with combat's hits and heals. It runs in the replicate phase after movement's snapshot, and
does nothing while no summon lives. client-web draws summons as monsters (a name tag
`summons.tag`, an HP bar once hurt) and does not count them as players nearby. Tests:
`test/sight.test.ts`.

## Later

Not built: followers that cross portals with their owner, refreshing inherited stats when
the owner's change, a summon count on the HUD.

Tests: `test/summons.test.ts` (cleanup, caps, kinds, target rules, relations and auras,
the effect, publish checks, hot reload), `test/sessions.test.ts` (logout, the
combat-logout linger and resume with real sessions, the refusal message) and
`test/degrade.test.ts` (without status-effects and mobs).

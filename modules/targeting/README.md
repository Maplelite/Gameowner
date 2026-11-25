# targeting

Who the player's attacks, skills and heals go to (design 8.2, 8.3, 2.10.3): each player's
chosen target on the server, tap selection, cycling, auto-target when nothing is chosen,
the validity rules, and the server's own check of the target on every action. The owner's
pick is TWOM's (combat-targeting-input): tap a monster, a player or a party icon to select
it; one tap and the character keeps hitting it until it dies or the player walks away;
skills and heals go to it; the player does all the walking. Gameplay layer; requires
`characters`, `combat`, `core-world` and `movement` (Review D37). Nothing needs it: with
targeting disabled every attack goes along the facing (the done-when of B5.5).

## How it plugs in (Review D37)

combat owns an aim registry, `combat.aims`; targeting registers its `resolve` there when it
starts. combat's basic attack and skills' casts ask it where to aim, so neither depends on
targeting. With no aimer nothing is chosen: a basic attack swings along the facing the
client sent, and a ground-placed skill goes `spawn.offset` ahead of the caster (design 8.3).

`resolve(entity, filter, range, { facing, rewindMs })` answers with a target and where it
stands (where it stood `rewindMs` ago, as the hit will test it), or nothing. Only players
are aimed: a monster's, an NPC's or a summon's target is its AI's and its threat table's
(design 2.24.2, mobs B5.6), so they go along the facing they are given.

1. `self`: the caster.
2. The chosen target, while it is valid (below), fits the filter and is within `range`
   (plus its size).
3. With `autoTarget` (on), one picked for it, found as an attack would find it (combat's
   `findTargets`: alive, same map, stealthed enemies passed by): for enemies, the nearest
   within `facingArc` degrees of the facing first, else the nearest in reach. The enemy
   picked **becomes the player's selected target** (B5.5b), so its ring shows as if it had
   been tapped; nothing starts hitting it by itself (`attackOnSelect` keeps its meaning). A
   skill for `ally`, `party`, `guild` or `faction` goes to the caster (B5.5b) unless a
   friend is the selected target, valid and in reach. A selected friend out of the skill's
   reach is **dropped as the target** (the ring goes) and the skill goes to the caster, or,
   when its `can_target_self` is off, to the nearest friend in reach it can hit (party
   members first); `missing` refuses it (`no_target`, told as `no_friend` by skills) when
   there is none, but only with `autoTarget` on (off, a projectile goes along its facing as
   before). The enemy picked is selected even when it stands beyond `range` (the action's
   own reach found it) and a refusal of that pick is never told. A request with `defer`
   (skills send it) leaves these selection changes until `settle(entity)`, which the cast
   calls once its cost is met, so a cast refused for MP or items changes no selection.

**No target, no use (B5.5b).** With `requireTarget` (on), `missing(entity, filter, range)`
tells combat and skills when an action at enemies found nobody and must be refused before
any cost: `no_target`, or `too_far` when the selected enemy is out of reach. Combat's
basic attack answers `{ ok: false, reason }` before ammo, cooldown and the swing, and
tells the client once a second at most (`combat.attack-refused`); skills refuse the cast
(`no_target`, `far`) before MP, items and cooldown when the skill needs a target
(`targeting.needs_target`). Monsters, summons and guards are never asked.

Filters are design 9.9's: `enemy`, `ally`, `self`, `party`, `guild`, `faction`, `neutral`,
`monster`, `player`, `any`. Relations come from `characters.relations` (pvp fills it,
B8.2: until then players are friends and monsters enemies); groups from
`characters.groups` (parties come with B7.5). Who may actually be hit is still combat's:
a heal never hurts, an attack never hits a friend.

What the aim does: the swing or the cast turns to the target, and the target goes first in
the shape (`AttackSpec.focus`), before nearer ones; a chain starts there; a ground zone
with an offset is placed on it (on the caster when the caster is the target); an instant
heal aimed at the caster runs on the caster; a teleport behind the target lands behind it.
A dash is never aimed: it goes where the player faces, since the player does all the
walking. A ground spot the player picked (`skills.cast-at`) wins over any target: the cast
faces it and nothing is aimed. A target out of the action's reach is not hit: the
nearest valid one in reach is, or the action goes along its facing and may miss (design
8.3: "the server picks the closest valid one or lets the action miss").

## Selecting

A tap or click on a friendly player selects them (the ring is the friend colour; B5.5b);
a second tap on the selected player opens the player menu. Tab still cycles enemies only.

- `select(selector, target)`: the target must be on the selector's map, known to combat,
  alive, not a stealthed enemy, and within `range` pixels (plus its size). Refused, the
  old target stays and the client is told why (`targeting.error.not_found`, `dead`, `far`,
  `cannot`). An unknown or foreign id is simply refused: lag makes that normal. Entity ids
  are never reused, so a stale id never names another entity. Selecting an NPC works (its
  ring is yellow, for its panel); attacking it never does (NPCs are neutral, design 2.12.2).
- A tap from a client (`targeting.select`) selects; 0 is a tap on empty ground, which
  clears the target while `tapGroundClears` is set (on: owner, 14 November, "just tap where
  there is no target to cancel current, like the ground"; this replaces design 8.2's "tapping
  empty ground keeps it"), and is answered either way. A tap on the target already chosen
  clears it too (the client sends `targeting.clear`).
  `targeting.clear` clears. Each request is answered on the connection that sent it.
- `cycle(selector, back)` (the cycle key): the next enemy within `range`, nearest first,
  at most `cycleCount`, or the one before. It selects without starting an attack; landing
  on the enemy already chosen changes nothing, so hitting it goes on.
- Selections live in memory, keyed by the selector's entity. A character that drops in a
  fight stays in the world for the combat logout (sessions, B3.10b): it keeps its target
  (and keeps hitting it), and when it comes back its new connection is told. One that left
  the world comes back as a new entity with no target.

## The rules each tick (design 8.3)

A selection is dropped, and its client told why (`targeting.lost.*`), when the target
dies, leaves the map (`left`), is gone from combat (`gone`, a despawn), turns stealthy
(`hidden`), is farther than `leashFactor` times `range` (`far`, the leash: twice by
default), or its relation changes (`relation`, "when PvP rules change"). The selector's
own selection goes quietly when it dies, changes maps or leaves. `entity.killed` and
`map.changed` clear at once; the rest is checked each tick (no event says that a monster
despawned or a relation changed). A blinking or invincible target stays chosen: only its
hits do nothing (Review D35, D36).

## Keep hitting (owner, combat-targeting-input)

Selecting an enemy (with `attackOnSelect`, on) starts hitting it: each tick, while the
target is within the weapon's reach, targeting calls combat's `basicAttack`, which keeps
combat's attack time, status blocks and ammo. It never moves the player: an enemy out of
reach is waited for (it may walk up), and one past the leash is dropped. Walking to it, or
around it, goes on. Walking away stops the attack and keeps the target (tap it again to go
on): once the player's own walking has taken it more than 8 pixels farther from the target
(less what it walked back), measured to where the target is now, so a target that moves
off is not the player walking away. Only walking counts: movement's `walks` (commands
applied that walked, each once however often it is resent), not a push (combat's push
count) or a cast's own dash or blink. A running skill cast holds the swings
(`skill.cast.started` to `skill.cast.ended`); out of ammo it stops
(`targeting.error.no_ammo`). The swings are marked as the server's (`basicAttack` with
`server`), so a client attack refused for cooldown in the wait of one is not counted as
early (B3.1b); one refused after the client's own swing still is, so a client that spams
is flagged. The condition `targeting.attacking` says the attack is on (for content). The
server's swings do not count as player input, so the idle timeout still applies to a
player who only stands and hits.

## Messages

From clients (each with its own rate limit): `targeting.select` (`entity`, 0 for empty
ground; 10 a second, a burst of 20), `targeting.clear` (5 a second, a burst of 10),
`targeting.cycle` (`back`; 10 a second, a burst of 20). To the player:
`targeting.target` whenever the target changes and as the answer to each request: the
entity (0 for none), its relation (0 none, 1 enemy, 2 friendly, 3 neutral), the ring's
colour (from the settings) and size, whether the character is hitting it, its level, HP
and maximum HP (the target panel, B5.9), and a string key saying why a request was refused
or the target lost (empty when neither).

## The client half (`@mmorpg/module-targeting/client`)

The messages, `TargetClient` (keeps what the server last said and counts its answers;
`select`, `clear`, `cycle`), and `pickTarget(point, entities, { radius, lift })`: of the
entities drawn, the
one whose body is nearest a ground point a tap hit (design 8.2: a ray onto the ground plane
with a generous pick radius). client-web draws the selection oval with render-core's
`TargetRing` (a plain shape: owner, engine-drawn-shapes) in the colour the server sends and
the player's ring style (`comfort.target_rings`: `standard`, `patterns`, `high-contrast`;
the colour-blind styles give each relation its own shape).

## Settings

`colors` (`enemy` `#e5484d`, `friendly` `#46a758`, `neutral` `#ffc53d`), `range` (448
pixels: how far a target can be selected or cycled to), `leashFactor` (2), `autoTarget`
(on), `requireTarget` (on: "Attacks and skills need a target"), `facingArc` (180 degrees), `attackOnSelect` (on), `tapGroundClears` (on), `targetPanel` (off: the HUD's target panel
with its big HP bar, and on a phone the Clear button beside it; owner, 14 November, "it is
unnecessary", the monster's own name and HP bar already show; `targeting.target` carries it as
`panel`, and switching it sends `targeting.target` again to every player holding a target),
`cycleCount` (12). They apply at once when saved in the settings screen.

## What a client cannot do

- Choose a target the server cannot see: it sends only an entity id, checked on the server
  (map, life, stealth, range); a hidden enemy reads as not there.
- Make a hit land: the target is checked again on every swing and cast, against server
  positions (rewound at most 200 ms for the client's tick), and combat decides the hits.
- Pick a far ground spot: `skills.cast-at` is brought within the skill's own reach.
- Walk for the player, or hunt: nothing here moves anyone (no auto-hunt or auto-walk, owner).

Not built here: the target panel (B5.9), monster HP bars (B5.9b), the touch attack button
and skill ring (B5.9c, in client-web: the attack button sends `targeting.select` for the
chosen enemy, or for the nearest after a `targeting.cycle`, so the server keeps hitting it),
party icons (B7.5; they will send a member's entity), PvP relations
(B8.2), and NPCs that are not combatants (B6.6; a tap on one means talk).

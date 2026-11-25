# combat

Who gets hit and for how much (design 2.10, 9.4, 9.5, 9.9): hit shapes, lag-compensated hit
detection, weapon types with their own damage formulas, crits, accuracy and defense,
MapleStory-style damage rules (elements, defense ignore, boss damage, a damage cap, block,
damage reduction, reflect, lifesteal, mana shield, attack speed), hit reactions (knockback,
flinch and the blink), every HP change, death, threat and the in-combat condition.
Gameplay layer; requires
`characters`, `core-world` and `movement` (Review D30); uses `classes` when it is enabled.
combat never knows what a skill is: skills (B5.4b) build attacks and call `attack`.

## Weapon types (Review D29)

`combat.weapon-type` content rows, one per type, each with its own formulas in the
`combat.damage` context (Appendix A.3 has the sample set):

- `damage_max`, and `damage_min` (empty means `damage_max * mastery_percent / 100`);
  `a.stat(key)` reads the attacker, `d.stat(key)` the defender, with `level` and
  `target_level`. `a.stat(primary)` and `a.stat(secondary)` name the stats of the
  weapon type in hand (B5.1e): its `primary_stat` ("Main stat") and `secondary_stat`
  ("Second stat"), schema version 4, both empty by default. A weapon type that names none
  leaves it to the wearer's job (its own, then the jobs it branches from); with neither the
  word reads 0 and the hit shows 1. A monster or summon that carries `primary` or
  `secondary` among its own stats reads those, else its weapon type's. `d.stat(primary)`
  is the defender's own (its weapon type's, else its job's). Outside a damage formula (heal
  power, skill bonuses, `statOf`) the words mean the job's alone. Publish warns (`combat.weapon-stats`) of a job that
  may wear a weapon type whose formula reads a word that nothing names.
- `kind` (physical or magic: which defense applies), `hands`, `ammo`, `attack_ms` (time
  between basic attacks before attack speed), and the basic attack's `range`, `shape`
  (arc, rectangle, line or circle), `width` (degrees for an arc) and `max_targets`.
- `animation` (B5.9b, schema version 2): what every client plays for the basic attack,
  `slash`, `thrust`, `shoot` or `spellcast` in the LPC art; empty lets the client choose
  (`slash`). Version 1 rows get an empty one.
- `animations` (B5.11, schema version 3): the animations the weapon's art has. A skill whose
  animation is not listed plays the weapon's own `animation` instead (skills'
  `animationFor`: a bow has no slash, so a slash skill shows the shot). Empty: all of them.
- A row keyed `bare_hands` is required once any row exists: it is used with nothing
  equipped, or without items. combat learns the equipped type from characters'
  `equipment.weapon(characterId)` registry, which items fills.

## Attacks

`attack(attacker, spec)` takes an `AttackSpec`: a shape (circle, arc, rectangle, line,
ring, a box around the origin given as left, top, right and bottom along and across the
facing, or a union), origin and facing (the attacker's by default), damage percent, hits per
target, element, defense ignore percent, max targets, falloff per extra target, effects to
run on each hit through the effect registry, costs (checked and spent first) and stat
bonuses for that one attack. B5.4c adds a `chain` (instant attacks: after the nearest target
the hit jumps up to `jumps` times to the nearest enemy within `range` of the one before
that it has not hit, jump n `falloff` times n percent weaker; each jump a hit of its own,
pushing away from the target before, never to the blinking or the invincible, never back),
a `pushAngle` (the way its hits push, such as a dash's) and `triggered` (made by a skill
trigger: its hits and evasions say so, so they set off no other trigger).
`spawn` makes it an instant hit (default), a projectile or a ground zone. A damage
percent of 0 deals no damage: on friends it only runs the effects (a heal or a buff); on
an enemy (a stun with no damage) it still rolls to hit, shows as a hit or a miss and puts
the attacker on the target's threat table.

- **Targets.** Entities near the shape that combat knows, alive, on the same map, and the
  relation it asks for (`characters.relations`: enemies by default). An enemy in stealth (a
  status-effects state, below) is passed by. Each is tested at
  where it was `rewindMs` ago (movement's `rewind`; clients get at most 200 ms), so a hit lands where
  the attacker saw it. The nearest `maxTargets` are hit.
- **Rolls.** See damage rules below. Each hit of a multi-hit attack is rolled, shown and
  counted on its own (owner: a stack of numbers).
- **Basic attacks** (`combat.attack` from the client, or `basicAttack` for monsters) use
  the held weapon type: its reach plus the `attack_range` stat (`basicReach(entity)`), its
  shape, its attack time (below), and one ammo when the type names one and an `ammo` cost
  handler exists. The client sends the snapshot tick it was showing; the server turns it
  into a rewind time (at most 200 ms). A monster passes the target its AI chose as
  `focus` (mobs, B5.6): that target is hit first when the shape holds it, and aims are not
  asked.
- **Aims (B5.5, Review D37).** `aims` is a registry where targeting registers its
  `resolve`; combat and skills never depend on it. A basic attack asks it for an enemy
  within its reach (the player's chosen one, or one picked for it, design 8.3): the swing
  turns to it, and `AttackSpec.focus` puts it first in the shape, before nearer ones (a chain
  starts there). An aimer may also say, through `aims.missing`, that nobody in reach means
  the action is refused (targeting's `requireTarget`, B5.5b): the basic attack then returns
  `{ ok: false, reason: 'no_target' | 'too_far' }` before ammo, cooldown and the swing, and
  `combat.attack-refused` tells the client (at most once a second). With no aimer, or
  nobody in reach and no such rule, the swing goes along the facing: with
  targeting disabled every attack works that way. `actorOf(entity)` and `levelOf(entity)`
  give who an entity is for `relations.get` and its level (targeting, the target panel);
  `statOf(entity, key)` a stat of a player or a monster (status-effects reads crowd control
  resistance with it).

## Damage rules (B5.1b)

MapleStory's rules, every number a setting, a stat or content. Stats are read by the keys
in the `stats` setting (a game without one reads 0), so gear, passives and buffs from
status-effects (stat modifiers) change them; combat does not depend on status-effects.

**One hit, in this order.** Hits come from `attack`, projectiles, zones and explosions.

1. **Miss:** the `hitChance` formula over accuracy, avoid and the level gap.
2. **Block** (owner: normal, critical or miss, plus block): a landed hit is blocked with a
   chance of `blockRate` plus the target's `block_rate` stat, in percent. A block does
   nothing: no damage and no effects, a stun included. It still angers the target.
3. **Damage:** rolled between the weapon type's min and max, times the attack's percent.
4. **Crit:** `critRate` plus the `crit_rate` stat; it adds `critDamage` plus the
   `crit_damage` stat, in percent. Heals never crit (owner). The character window shows
   the `crit_rate`, `crit_damage` and `block_rate` stats with `critRate`, `critDamage` and
   `blockRate` added, as the line "Game base" (B5.1f), so the numbers on screen are the
   ones a hit uses.
5. **Boss damage:** on a target added with `boss: true`, the attacker's `boss_damage`
   stat adds its percent.
6. **Defense:** the `mitigation` formula over defense (or magic defense, for magic hits)
   and the level gap. Defense ignore lowers the defense first: the attacker's
   `ignore_defense` stat and the attack's `ignoreDefense` multiply, as in MapleStory
   (50 and 50 leave a quarter). Only defense above 0 is ignored: a debuffed target's
   negative defense stays.
7. **Resistance:** the target's resistance to the hit's kind (`physical` or `magic`) and
   to its element, each in percent and multiplied: 100 is immune, 50 half, -50 weak (one
   and a half times). A monster's comes from `resistances` in `add(entity, options)`
   (mobs fills it, B5.6); anyone's from the element's resist stat; the two add up.
   **Tip ring** (B5.11): an attack with `tip: { from, percent }` (skills' `damage.tip`) does
   `percent` more damage to a target whose centre is `from` pixels or more from the
   attacker, measured when it is hit (a projectile, from where the attacker stands then).
   The hit is told as a tip hit (`entity.damaged.tip`), which class bars can fill on.
8. **Falloff** for targets after the nearest; a hit does at least 1, unless the target is
   immune (0: it lands, angers and runs its effects, but deals nothing).
9. **Cap:** at most `damageCap` (199,999, classic MapleStory; 0 for none).

**Special states** (design 9.6, B5.4c; Review D36). A status of status-effects can put its
holder in a state, which combat asks through the condition `status-effects.state` (as it
asks `status-effects.blocked`; without that module nobody is in one):

- **Invincible:** a hit on it does nothing, as in the blink (`Hit.invincible`, no roll,
  damage, effects, threat or message), damage that is not a hit takes no HP, and
  `knockback` and `pull` leave it. Heals and buffs from friends still land. Unlike the
  blink it ends with its status (time, cancel, dispel) and works on monsters too.
- **Stealth:** hostile target searches pass it by (attacks, projectiles, zones, homing,
  chains, `findTargets`); friends still find it. `hidden(entity)` asks, for monster AI
  (B5.6) and PvP.

`invincible(entity)` is true for the blink or the state.

**Damage that is not a hit**: the `combat.damage` effect, damage over time (status-effects)
and `damage(entity, amount, { kind, element })`. It has no roll, defense, block, cap,
lifesteal or reflect. Physical and magic damage (physical when no kind is given) meets the
target's resistance to its kind and element, as in step 7; true damage meets none.

**Damage taken, in this order.** Every damage: hits, damage that is not a hit, and
reflected damage.

1. **Reduction:** the target's `damage_reduction` stat takes its percent off, at most
   `maxReduction` (90).
2. **Shields** (`shield`) absorb.
3. **Mana shield** (players): the `mana_shield` stat's percent of what is left is paid from
   MP (`manaShieldResource`, through characters' `spend`, one MP a point) instead of HP;
   what MP cannot pay falls to HP. Monsters and NPCs have no MP.
4. **HP** takes the rest.

**After a hit that did damage** ("what the hit did" is HP, shield and MP together, never
more than the target had):

1. **Lifesteal:** the attacker's `lifesteal` stat heals it that percent, through `heal`
   (up to its maximum; never a crit; `entity.healed` with the attacker as source). A hit
   that kills still pays it.
2. **Reflect:** a living target's `reflect` stat sends that percent back to the attacker as
   true damage from the target. It is taken like any damage (the attacker's reduction,
   shields and mana shield), but it never reflects again and steals no life, so two
   reflectors cannot loop. The dead reflect nothing. An attacker killed by a reflect dies
   once and makes none of the other hits of that attack.

Neither reaches an attacker that has left the map since: a zone or projectile it left
behind still hits there, but nothing comes back across maps. Projectiles and zones of an
attacker that died still land, as they were made (B5.2): a dead priest's heal zone heals.

Threat counts what the hit did (MP and shields included); loot and EXP shares (`damageBy`,
`entity.killed`) and `entity.damaged.amount` count HP only.

**Elements** are `combat.element` content rows: `key`, `name` and `resist_stat` (the stat
holding a target's resistance to it; empty for none; publishing one that is not a stat is
an error). `AttackSpec.element` and skills' `damage.element` name them. Rows keyed
`physical` or `magic` give a resist stat for every hit of that kind.

**Attack speed.** `attackTime(entity)` is the time between basic attacks: the `attackTime`
formula (`combat.attack-time`: `attack_ms`, `attack_speed`; the sample is
`attack_ms * 100 / (100 + max(attack_speed, -50))`) over the weapon type's `attack_ms`
and the `attack_speed` stat, never below `minAttackMs` (100) unless the weapon type's own
time is shorter. The next swing waits the time fixed at the last one, or the attack time
now when that is longer: a haste that ends mid-gap leaves no shorter wait, and one that
starts mid-gap (or a quicker weapon) does not cut it short. Skills that follow attack speed
scale their cast times by it.

## Swings on screen (B5.9b)

Every basic attack that goes off (a player's, a monster's, a summon's, one the server makes
for targeting) is broadcast to the attacker's map as `combat.swing` (`attacker`, `facing`
in radians, the weapon type's `animation`), so every client plays it; a refused attack (too
soon, dead, stunned) sends nothing. Hits, reactions, deaths, projectiles and telegraphs were
already broadcast. A revive (or a wake-up) sends `combat.revived` (`target`) to the map and
to the entity's own client, so clients stand the body up again; until then it lies dead on
every screen, even while it moves. A client that sees a body only after the death (a
monster's corpse, a player waiting to wake up, someone who just came into view) is told
`combat.died` then, once per sight (`DeathSight`, replicate phase, nothing to do while
nobody is dead). The client half (`./client`) holds these messages for client-web, which
draws them (B5.9b: sparks, shake, blinks, flinches, deaths, projectiles and telegraphs).

## Projectiles and ground zones (B5.2)

Both carry the attack's strike (weapon type, percent, bonuses, effects) and step with the
map each tick.

- **Projectiles** (`spawn: 'projectile'`, `projectile`): speed, range, lifetime, radius,
  start offset, `count` fanned across `spread` degrees, `pierce` (targets passed through
  after the first), `homing` (degrees a second towards the nearest target in
  `homingRange`), walls (`stop`, `bounce` with a number of `bounces`, or `pass`; the map's
  edge always stops it) and an `explosion` at the end (radius and damage percent). They move
  in steps no longer than their radius, so nothing is skipped between ticks. Clients get
  `combat.projectile` when one is set off or changes course and `combat.projectile-end`.
- **Ground zones** (`spawn: 'zone'`, `zone`): the attack's shape placed `offset` ahead,
  telegraphed at once (`combat.telegraph`: shape, size, delay and duration), first hitting
  after `delayMs`, then every `tickMs` for `durationMs`, at most `maxTargets` a tick.
- **Hit rules** (`repeatMs`, `hitLimit`): a projectile hits each target once by default; a
  zone hits each target every tick. `repeatMs` sets how soon the same target can be hit
  again and `hitLimit` how many times in all.

## Hit reactions (B5.1c)

MapleStory's: a hit knocks its target back and makes it flinch, unless a stance or
resistance stops it, and a player who is hit blinks for a moment in which hits do nothing.
Every number is a setting or a stat. The defaults are a starting point to tune in the
settings screen; MapleStory's own numbers are not in this repository.

- **What reacts.** A hit that did something (HP, a shield or MP) and did not kill. A miss,
  a block, an immune target (0 damage), a killing hit, damage that is not a hit (`damage`,
  damage over time, the `combat.damage` effect) and reflected damage make no reaction. The
  hits of one attack on one target react once, with the first that did something.
- **The blink.** A player hit that way cannot be hit for `blinkMs` (1500); after a revive
  (`revive`, which respawn will call, B5.9) for `reviveBlinkMs` (3000). A hit inside the
  blink does nothing at all: no roll, damage, effects (a stun or a push included), threat,
  in-combat time, `combat.hit` or `entity.damaged`, and it does not make the blink longer.
  The attack's result shows it as a hit with `invincible: true`. The other hits of the
  attack that started the blink still land: its `hits`, the other projectiles of its fan
  and their blasts. A projectile otherwise passes through a blinking target (and may hit
  one behind it), and touching it again (`repeatMs`) is a hit of its own; each tick of a
  zone is a hit of its own, and the zone tries it again on its next tick. Heals and buffs
  from friends still reach it. Damage that is not a hit (damage over time, reflect) still
  takes HP and starts no blink, as MapleStory's blink stops hits, not a poison ticking; a
  skill's `combat.damage` comes with its hit, so the blink stops it.
  Monsters and NPCs never blink from a hit. A death ends a blink; leaving the world ends it
  too, and coming back starts none. `blink(entity, ms)` starts one or makes it longer (for
  invincible skill states, B5.4c); `blinking(entity)` and the condition `combat.blinking`
  ask.
- **Knockback.** The target is pushed `knockback` (24) pixels, or the attack's own
  `knockback` (0 for none), away from the attacker (the way the attacker faces when it
  stands on the target). A projectile pushes along its flight, a zone away from its
  middle, an explosion away from the blast. The push goes through movement's `tryMove`:
  walls, the map's edge, object shapes and cliffs (with p2d) stop it as they stop walking,
  and at a slant it slides along a wall. A mover is pushed at its own size, anything else
  at its size for hits. No push goes more than 512 pixels. An attack whose effects hold
  `combat.knockback` pushes by that effect's `distance` instead: the hit's reaction is
  that push (once for all its hits, with one roll of resistance, also on a player whose
  blink the hit starts), and the effect does not push again. On a hit that does no damage
  (a push with no damage, an immune target) the effect runs as effects do, the way the hit
  came.
- **Large knockback.** A push of at least `largeKnockback` (64) pixels cancels the
  target's cast (skills, design 9.3); 0 makes no push large. A smaller push moves a caster
  without cancelling, even a cast that does not allow moving. `knockbacks(entity)` counts
  the pushes an entity took (not resisted) and the large ones, for skills.
- **Resistance.** The target's `knockback_resist` stat (the `stats.knockbackResist`
  setting) is a percent chance not to be pushed or flinch, like MapleStory's stance: 100
  never. A stance or a buff gives it to players as a stat modifier (status-effects, or a
  skill); monsters and bosses have it in the `stats` of `add(entity, options)` (mobs fills
  it from its knockback resistance, B5.6). A resisted hit still does its damage, and a
  player still blinks.
- **Flinch.** A target that is not resisting flinches for `flinchMs` (300), even when the
  push is 0: movement holds a flinching player's walking input (acked, so its client snaps
  to where the push left it), and monster AI waits (B5.6). A flinch does not stop attacks
  or casts; only a large knockback cancels a cast (above). `flinching(entity)` and the
  condition `combat.flinching` ask.
- **Clients** get `combat.reaction` on the map: the target, where it stands after the push,
  and how long its flinch and its blink still last, for the hurt animation and the blink
  (drawn in B5.9b). Positions still come from movement's snapshots. A resisted push with no
  blink sends nothing.
- `knockback(entity, angle, distance)` pushes with the same rules (resistance, walls, at
  most 512 pixels, a flinch); the dead, the blinking and the invincible are not pushed. It
  returns where the target ended and whether it resisted.
- **Pulls** (B5.4c): `pull(target, source, distance)` brings the target towards the source
  with the same rules, never past it (they end side by side). An attack whose effects hold
  `combat.pull` pulls instead of pushing in a damaging hit's reaction.

## Moves and aggro for skills (B5.4c)

Skills move their casters through combat, which uses movement's collision, so skills never
needs movement: `dash(entity, angle, distance)` moves along an angle, stopped by walls, the
map's edge, object shapes and cliffs (not by other entities; no resistance: the entity
moves itself), and `teleport(entity, point)` puts it there at once, crossing entities but
stopping where the straight way meets a wall or cliff, and drops its client's prediction
(movement's `teleport`). Both go at most 512 pixels and return where the entity started
and ended. `taunt(target, source, extra)` puts the source first on the target's threat
table, `extra` above whoever was first. `findTargets(attacker, shape, options)` lists the
targets an attack of `attacker` would find (stealth included), nearest first.
`facingOf(entity)` and `radiusOf(entity)` give the facing attacks use and an entity's size
for hits.

Blink and flinch times are server time (`Date.now`), never saved. A pushed target is found
where it now stands by the next tick's interest index; within the same tick, a second
attack searches around its old place (64 pixels around the shape).

## HP (Review D13)

combat is the only code that changes HP: `damage` (damage taken, above), `heal`,
`shield`, `spendHp` (refused when it would kill) and `revive` (a player then blinks,
above). Players' HP starts from characters' `hp` resource and every change is saved
through `characters.stats.saveHp`, so characters writes the column. Monsters, NPCs and
dummies join with `add(entity, options)`: max HP, level, stats and weapon type.
Regeneration runs every `regenIntervalMs` (10 s): the `hp` resource's regeneration stat,
times `restBonus` out of combat.

- `entity.damaged`, `entity.healed`, `entity.killed` (killer and the damage each attacker
  dealt, for loot and EXP shares) and `entity.revived` are emitted. `entity.damaged` says
  `hit` when the damage came from a hit (not damage over time, an effect or a reflect) and
  `triggered` when a skill trigger made the attack (B5.4c); its hit's `combat.hit` goes out
  first. A hit that misses or is blocked emits `entity.evaded` (`dodged` or `blocked`),
  for counter skills. Damage that kills marks its target dead before `entity.damaged`
  goes out, and `entity.killed` follows once: what a listener does then (a proc, a counter,
  a low-HP trigger, B5.4c) finds no living target, cannot heal it back and cannot kill it
  again. Respawn and the EXP loss are characters' (below).
- Clients get `combat.hit` (damage numbers and the target's HP: `amount` is the HP taken,
  `absorbed` what shields and MP took, and `critical`, `missed`, `blocked`, `reflected` and
  `hit`, false for damage that is not a hit, for the number's style), `combat.healed`
  (`source`, `target`, `amount`, the target's HP: a heal's number, never critical;
  regeneration and a level-up's refill send none: `heal(..., { quiet: true })`),
  `combat.died` and their own `combat.health` (on entering the world, after every change,
  and when a stat change moves the maximum; `dead` until the player wakes up).

## Death and waking up (B5.9)

combat only marks a death and emits `entity.killed` (design 2.10.2 point 7); the EXP loss
and the respawn are characters' (its README). A dead player stays on the map, dead, until it
wakes up: the condition `combat.dead` holds, so movement drops its input, core-world refuses
it portals and skills its casts, and `basicAttack` refuses `dead`. A player saved with no HP
(it left while dead) comes back dead, and characters wakes it up in town at once.

combat registers characters' life provider (`deaths.life`, Review D40) at start:

- `revive(characterId, hpPercent, place)`: for a dead player in the world, moves it first
  (`town`: core-world's `returnPoint`, the spawn point of its map's return map, in the same
  copy of the world during a test play; `spawn`: its map's spawn point; `here`: nowhere), on
  the same map with movement's `teleport` and to another with core-world's `moveTo` (the
  client gets `sessions.map`), then `revive`s it there: the HP share, the revive blink and
  `entity.revived`.
- `refill(characterId)`: a living player's HP to its maximum, quietly (a level-up).
- `dead(characterId)`: whether the player is in the world and dead.
- `wakesAt(characterId, place)`: where that revive really puts it, for the death box: `town`
  on a map with no town to go to (no return map, or one that cannot open) is `spawn`.

`isDead(entity)` and `sendHealth(characterId)` are public for the HUD and tests.

## Owners and invulnerable combatants (B5.8)

`add(entity, options)` takes an `owner` (an `Actor`): a summon acts for its owner, so
`actorOf` gives `{ kind, id, owner }` and `relations.get` decides for the owner. It fights
its owner's enemies, never its owner or the owner's friends, and pvp and faction rules see
the owner, on battlefields as anywhere. `invulnerable` makes a combatant that nothing hurts
or pushes, hit or not (a summon with no HP, design 9.7); `invincible(entity)` is true for
it, enemies may still attack it, and `remove` still takes it away. `handOver(from, to)`
moves what `from` did to others (its damage shares) to `to`: a summon that ends gives its
shares to its owner, so loot and EXP for a later kill still credit the owner.

## Threat and in-combat

Damage adds threat on the target towards the attacker (`threatPerDamage`); healing someone
adds threat towards the healer on whoever fights them (`threatPerHeal`). `threat(entity)`
lists it, most first, for monster AI (B5.6); while a status taunts the entity
(status-effects' `taunted` state, asked through `status-effects.state` with its `source`,
B5.4c) whoever gave it comes first, whatever the numbers. `reset(entity)` clears a
monster's threat table and the damage each attacker did: mobs calls it when a monster gives
up a fight (its leash or reset time, B5.6). The condition `combat.in-combat` is true for
`inCombatSeconds` (10) after any hit given or taken (Review D11): sessions uses it for
combat logout; without combat it is absent and reads as not in combat.

## Effects

`combat.damage` (`amount`, `kind`: true by default, and `element`; damage that is not a
hit, above), `combat.heal` (`amount`, `percent` of max HP, or both; with `over_ms` the heal
is spread over that time, one part a second from a second after it starts, the parts adding
up to the whole, and stopping when the target dies or leaves: potions and food, B6.3),
`combat.shield` and
`combat.knockback` (`distance`, at most 512: pushed the way the hit came, or away from the
source when run on its own, with resistance, walls, cliffs and a flinch; on a hit that does
damage it is the hit's push; see hit reactions). B5.4c adds `combat.pull` (`distance`:
towards the source, as above), `combat.taunt` (`extra`, 1) and `combat.blink`
(`duration_ms`: a moment no hit lands, as the blink after a hit). The
conditions `combat.flinching` and `combat.blinking` ask about hit reactions, and
`combat.dead` about death (B5.9). Lifesteal,
boss damage or defense ignore for one skill's hits are stat bonuses on the attack (skills'
`damage.bonuses`); reflect is a stat, so a buff gives it through status-effects.

## Heal power (B5.13)

`combat.heal` and `combat.shield` take a `formula` (context `combat.power`) added to their
amount: `service.power(source, caster, target, data)` works it out with the caster's stats
(`heal_power` is the stat of `settings.stats.healPower`, `tick_power` of `stats.tickPower`,
both `spirit` by default; `data.healStat` and `data.tickStat` override them for a skill),
`skill_level` (`data.skillLevel`), the levels and the target's maximum HP. A formula that does
not compile counts 0 and is logged; the result is never negative. `AttackSpec.data` joins the
data of the strike's effects (skills puts the skill and its level there).

## Settings

`hitChance`, `mitigation` and `attackTime` formulas, the stat keys combat reads (`stats`:
accuracy, avoid, defense, magic defense, crit rate and damage, range, attack speed, ignore
defense, boss damage, block rate, reduction, reflect, lifesteal, mana shield, knockback
resist, and `mastery`: points a weapon mastery passive adds to the weapon type's
`mastery_percent`, at most 100), `critRate`, `critDamage`, `damageCap`, `blockRate`, `maxReduction`,
`manaShieldResource`, `minAttackMs`, the hit reactions (`knockback`, `largeKnockback`,
`flinchMs`, `blinkMs`, `reviveBlinkMs`), `threatPerDamage`, `threatPerHeal`, `inCombatSeconds`, `regenIntervalMs`,
`restBonus`, `maxTargetSpeed` (widens the target search when rewinding), `maxRewindMs` and
`earlyAttackFlag` (below). A save in the settings screen applies at once (the formulas are
checked first, and a stored one that does not compile keeps the one before;
`regenIntervalMs` applies after a restart); `reloadSettings()` reads them now.

## What a client cannot do (B3.1b)

- **Ask for more lag compensation.** `rewindFor(tick)` is at most `maxRewindMs` (200, design
  2.6): an old or made-up tick counts as 200 ms ago, so it cannot widen the target search
  without bound. Ticks from the future count as now.
- **Attack faster than its weapon.** `combat.attack` sent before `attackTime` has passed
  is refused for cooldown and does nothing. Attack speed is a server stat: a buff raises
  only the rate the server allows, never below `minAttackMs`. `earlyAttackFlag` (20) such refusals flag the
  connection for staff (`combat.early-attacks`), never a kick: lag does this too. Only a
  clean turn (a swing with no early one before it) ends the streak, so a script sending
  at the message's rate limit, where one swing still lands per cooldown, is flagged too.
  The cooldown is kept when a character leaves the world and comes back, at the slower of
  the time fixed at the swing and the attack time as it leaves. A refusal in the wait of a
  swing the server made for the player (`basicAttack` with `server`: targeting keeps
  hitting a chosen enemy, B5.5; `waitsForServerSwing`) is not counted: the server's own
  swing took the turn. One in the wait of the client's own swing still is.
- Name a target or a position: the client sends only its tick and facing (masked to 0 to 3);
  the server builds the shape and finds the targets. A chosen target (targeting) is held
  on the server and checked again on every swing.

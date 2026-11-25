# skills

Skill definitions, learning, skill points, master levels, the cast pipeline and the skill
kinds (design 9.1 to 9.4, 9.10, 2.10, 2.18, 5.2.4). Gameplay layer; requires `characters`, `combat` and `core-world` (Review
D32); uses `classes` when it is enabled. skills never changes HP: every hit, heal, shield
and status goes through `combat.attack` and the effect registry, and HP costs are paid
with `combat.spendHp`. Basic attacks stay in combat.

## Skills

`skills.skill` content rows (schema version 6):

- **Identity and learning:** name, description, icon, the job whose tab it sits in,
  category (active, passive, buff, toggle), tags, `max_level` (the true maximum, for
  example 30), `master_level` (the starting cap points stop at, for example 10, or 0 so a
  book comes first; unset for no cap), `sp_per_level`, `required_level`, prerequisites,
  `book` (taught by its skill book, never bought with points). See Master levels below.
- **Per-level table** `levels`: one row per level, any number columns. A column missing
  from a row takes the value of the row above (`levelValues(skill, level)` fills down), and
  a level past the last row keeps it. Columns named like a cast field override it at that
  level (`castValues`): `windup_ms`, `recovery_ms`, `mp_cost`, `mp_percent`, `hp_cost`,
  `hp_percent`, `ammo_cost`, `cooldown_ms`, `charges`, `recharge_ms`, `range`, `width`,
  `left`, `top`, `right`, `bottom` (a box, design 2.18), `max_targets`, `falloff`,
  `pierce`, `damage_percent`, `hits`, `ignore_defense`, `duration_ms`, and the skill kinds'
  and healer kit's columns below. Any other column can feed an effect or a damage bonus: a
  param or value written `@column` takes that column's value at the cast level.
- **Level columns (E19).** `CAST_COLUMNS` (`src/columns.ts`, which the editor imports as
  `@mmorpg/module-skills/columns`; the game's `/client` has its naming helpers) lists every
  column `castValues` reads (its `pick` takes only these), `COLUMN_FIELDS` the skill field
  each one stands for when a level leaves it out, and `ALWAYS_SHOWN` the ones the editor's
  Levels table always has. Each has a plain name in the Text table, `skills.column.<key>`
  (`Damage (%)`, `Monsters hit`, `Cast time`...); columns kept in milliseconds (`*_ms`) are
  named without a unit and shown in seconds (`skills.ui.seconds`). The editor's own columns
  for a skill's effects have names too: `buff_ms` and `buff_percent` (a status's length and
  amount, the `duration_ms` and `potency` params of its `status-effects.apply`), `debuff_ms`
  and `debuff_percent` for a harmful status, `heal_amount` and `shield_amount`, and from the
  second of a kind on `buff2_ms` and so on (`skills.column.buff_n_ms`, with `{n}`;
  `effectColumn` and `columnNameKey`). A buff that grows with the level is
  `{ "type": "status-effects.apply", "params": { "status": "rage", "duration_ms": "@buff_ms", "potency": "@buff_percent" } }`
  with `buff_ms` and `buff_percent` in the table (potency 150 gives half again of each stat
  bonus the status has); a heal, `{ "amount": "@heal_amount" }`. Publish refuses an `@column`
  that a level, level 1 included, does not have.
- **`casting`:** `windup_ms` (to the first active frame, the release), `active_ms` (active
  frames, after the windup), `recovery_ms` (after the last frame, before another skill),
  `cancel_ms` (the cancel window: from then on another skill may cut the cast short),
  `move_allowed`, `interrupted_by_damage`, `refund_percent` (resource given back when
  cancelled before the release), `attack_speed_scales` (cast times follow combat's
  `attackTime`: the weapon type's speed and attack speed buffs, against `baseAttackMs`),
  `weapons` (weapon type keys the skill needs), `animation`.
- **`cost`:** `mp`, `mp_percent` (of the maximum), `resource` (`mp` or a class resource),
  `hp`, `hp_percent`, and `extra` cost registry entries (ammo, design 2.16). An
  `ammo_cost` column adds one ammo entry for the held weapon type's ammo when an `ammo`
  cost handler exists.
- **`timing`:** `cooldown_ms`, a shared cooldown `group` and how long a cast locks it
  (`group_ms`, or the skill's cooldown), `charges` and `recharge_ms`.
- **`targeting`:** `filter` (enemy, ally, party, any, self), `shape` (arc, circle,
  rectangle, line, ring, box), `range`, `width`, `box` (`left`, `top`, `right`, `bottom`:
  pixels from the caster as if it faced right, turned with the facing; negative is behind
  or up), a `union` of more shapes, `max_targets`, `falloff`, `pierce`. `ally` is one friend:
  the selected friend in reach, else the caster (a selected friend out of reach is
  dropped as the target); with `can_target_self` off (a checkbox shown on `ally` skills,
  "Can be used on yourself", default on; a projectile never hits its caster, so it is
  always off for one) the nearest friend it can hit, and the cast is refused (`no_friend`,
  "Nobody to help in range") with nobody. `party` is the caster and the members
  of the caster's real party (the `party` group) within the skill's distance of it (at most
  `max_targets` people, the caster first, then the nearest), as an instant buff or heal; with no party it is the caster alone. A party skill that spawns a
  zone or a projectile keeps spawning it. `needs_target` (a checkbox in
  the Skills tab): the cast is refused before MP, items and cooldown when there is no enemy
  to aim at (`no_target`; `far` when the selected one is out of reach), with the game
  setting `targeting.requireTarget` on. The checkbox is shown for skills at enemies only
  (not for toggles or transformations, which never need one).
  Left out: on for an `enemy` skill, off for a zone (ground), dash, teleport, toggle or
  transformation; a skill that is not at enemies never needs one.
- **`damage`:** `percent` of the weapon's damage, `hits`, `element` (a `combat.element`
  key), `kind` (weapon, physical, magic), `ignore_defense` (percent of the target's
  defense its hits ignore, on top of the caster's; level column `ignore_defense`) and
  `bonuses` (stat bonuses for its hits alone, such as `lifesteal` for a drain or
  `boss_damage`; a value written `@column` takes that level column's value, and a column
  the table does not have is an error at publish). 0 deals no damage and only runs the
  effects (heals and buffs on allies, or a stun with no damage, which must still land on
  an enemy). Unset, it is 100, or 0 for ally and party skills: friendly fire is off (design
  9.9), so a publish with an ally or party skill that deals damage is an error.
- **`spawn`:** instant (default), projectile (speed, lifetime, radius, bounces, homing,
  offset, count and spread, walls, explosion) or zone (delay, duration, tick), and hit
  rules (`repeat_ms`, `hit_limit`). combat makes and steps them.
- **`effects`:** registry entries run on each target hit, or on the caster for `self`. On
  the caster their `data` also holds `skill`, `level` and, for a cast at a picked spot
  (`skills.cast-at`), `at`: the spot brought within the skill's `range` of the caster (a
  turret placed there, B5.8).
- **`toggle`:** the `status` a toggle keeps on its caster and its `interval_ms`.
- **`presentation`** (design 9.2): effect `sprites` with an anchor (cast, projectile, hit,
  ground) and a delay, `cast_sound`, `hit_sound`, `screen_shake`, `hit_stop_ms` and
  `damage_style`. Asset keys; clients play them (the skill bar and effects, B5.9). The
  casting animation is `casting.animation`.
- **Skill kinds** (B5.4c, below): `passive`, `trigger`, `movement`, `chain`, `charge`,
  `channel` and `transform`. Their numbers are level columns too: `distance`, `jumps`,
  `jump_range`, `jump_falloff`, `charge_ms`, `charge_bonus`, `pulse_ms`, `channel_ms`,
  `transform_ms`, `trigger_chance`, `trigger_cooldown_ms`, `hp_below`, `tip_from`, `tip_percent` and `bar_percent`.

At publish, an effect or cost whose handler is missing (its module is off) is a warning:
the skill still casts and the entry is skipped and logged (design 2.10.5). Bad parameters,
an `@column` the level table does not have, a toggle with no status, no active frame,
charges with no `recharge_ms`, damage on an ally or party skill, a box whose sides are
the wrong way round, a level table longer than `max_level` and a `master_level` above
`max_level` are errors.

Schema version 4 rows get no kinds (the defaults). Schema version 3 rows are read through a
migration and never rewritten (design 2.26.5):
their master levels were free levels past `max_level` that a book gave, so `max_level` 10
with `master_level` 20 becomes `max_level` 30 with a starting cap of 10, and points buy the
same levels as before. A `book` skill's book taught all of its levels, so it becomes
`max_level` 30 with no cap and the book still teaches all 30. A row with no master levels
gets no cap. The new numbers come from `max_level`, `master_level` and `book` together, so
a version 3 sheet row that has only some of them (one of the two, or master levels without
`book`) is refused with a message instead of guessed.

## Casting (design 9.3)

`cast(characterId, skill, { facing, rewindMs, at })` for players (the `skills.cast` and
`skills.cast-at` messages do this), and `castAs(entity, skill, level, { facing,
ignoreCooldown, target })` for monsters, bosses, summons and item skills: free, with no
learned row, MP or connection needed. `target` is one the caster chose itself (a monster's
AI, B5.6): the cast goes to it as to an aimed one.

**Aiming (B5.5).** A cast asks combat's `aims` for its target, which targeting answers
(Review D37): the player's chosen target when it fits the skill's filter and is within the
skill's reach (its shape; a projectile's range; a zone's offset and size), else one picked
for it (design 8.3: the nearest enemy ahead first; for `ally`, the caster unless a friend
is selected, B5.5b; a `party` skill is not aimed: it reaches the caster and its party within
its distance). Only players are aimed (a monster's skills
go the way its AI faces them). The cast faces it (and `skills.cast-start` says so), it goes
first in the shape (`AttackSpec.focus`), a chain starts there, a ground zone with an offset
is placed on it (on the caster when the caster is the target), and an instant heal aimed at
the caster runs on the caster; a zone or a projectile still goes out. A dash is never
aimed: it goes the way it is cast (the player does all the walking). Without targeting, or
with nobody in reach, everything goes along the facing as before. `at` is a ground spot the
player picked (`skills.cast-at`): every skill faces it and nothing is aimed; a teleport goes
there and a ground zone is placed there, each brought within the skill's `distance` or
`spawn.offset` of where the caster stands when the frame lands, along the same line (so
walking in the windup stretches nothing).

1. **Checks, before anything is spent:** the skill exists and is not passive, it is
   learned, the caster is a living combatant on a map, `status-effects.blocked`
   (`{ action: 'cast' }`) is false (absent without status-effects: nothing blocks), no
   cast is running (or the running one is past its cancel window), the cooldown, group
   and charges allow it, the weapon fits, and every cost can be paid: MP or the resource
   (`characters.stats`), HP (more than the cost, through combat) and registry costs.
2. **Start:** the costs are paid, the cooldown, group and charge start, `skill.cast.started`
   is emitted and players nearby get `skills.cast-start`; the caster gets `skills.cooldown`.
3. **Active frames:** after the windup, at each frame skills calls
   `combat.attack(caster, AttackSpec)` built from the skill and level (shape, facing,
   spawn, damage percent, hits, targets, falloff, effects, bonuses from costs), or runs the
   effects on the caster for `self`. An instant skill hits in the same call, with lag
   compensation for the client's tick; later frames hit targets where they are then.
4. **End:** after the last frame and the recovery, `skill.cast.ended` (`cancelled: false`)
   and `skills.cast-end`.

A cast is cancelled by death, a stun (checked each tick), a large knockback (combat's
`largeKnockback`, design 9.3), leaving the map or logging out, moving when `move_allowed`
is off, damage before the release when `interrupted_by_damage` is on, the player
(`skills.cancel`), or another skill in its cancel window. Moving is measured from where
the caster stands on the first tick after the cast, so input the client sent before
casting (applied in that tick's movement step, which runs first) does not cancel it. A
smaller push is not the caster moving: it stands still again from where the push left it
(combat's `knockbacks` tells a push from a step). Cancelled before the release, registry costs are
refunded and `refund_percent` of the resource comes back; after the release nothing comes
back, and the caster stays busy until the cast's cancel window or end, as if it had run:
cancelling never lets the next skill in sooner. Cooldowns stay. `skill.cast.ended` comes
once for every `skill.cast.started`.

Refusals reply `skills.refused` with a string key (`skills.error.*`), the parameters its
text fills in (`resource` for 'Not enough {resource}.') and the wait for a cooldown.
Clients that keep casting early are logged and flagged for staff
(`skills.early-casts`, B3.1b) every `earlyCastLog` refusals for cooldown with no clean
cast (one with no early one before it) between, so casting at the rate limit counts too;
not disconnected: lag does the same. A client sends only the skill, its tick and its facing: the server
checks learned, alive, status, busy, cooldown, group, charges, weapon and costs on its own
tick time, and builds the hit shape itself, so no message can skip a cooldown (the cast
message passes only the facing and lag compensation of at most 200 ms; `ignoreCooldown`
is a server option for monsters). Cooldowns stay with the character when it leaves the
world.

## Cooldowns and charges

Kept in memory on tick time: a player's by character, so logging out and back in does not
reset them; anything else's by entity. They are lost on a server restart or a module
reload (not saved; casts and toggles end too). A charged skill uses one charge a cast and
gets one back every `recharge_ms`; its `cooldown_ms` then only spaces casts out. Charges
are kept with the level they were used at, and reading them (`charges`, `readyIn`) changes
nothing; once all are back they are forgotten, so a level with more charges starts full.
A client entering the world, or taking over a character still in it, gets
`skills.cooldown` for every learned skill that is not ready, and `skills.toggle` for every
toggle that is on.

## Toggles

A toggle cast turns the skill on: it pays its cost, applies `toggle.status` to the caster
for two intervals (`status-effects.apply` with the holder `skills.toggle:<id>`) and pays
again every `interval_ms`, renewing the status. Held, the status is the toggle's own copy:
renewing only extends it (no stacks, no diminishing returns), and copies from others stay
apart. Casting it again turns it off (free, even when stunned) and removes that copy only
(`status-effects.remove` with the holder). It also goes off when the cost cannot be paid,
on death and on logout; if skills stops (a reload) the status ends by itself. Without
status-effects it still goes on, drains and goes off; the status entry is skipped and
logged.

## Skill kinds (B5.4c)

The owner's pick (30 October): every kind the design names (9.1, 9.4, 9.6) is content. A
creator makes each in the editor, with no code; `modules/skills/test/kinds.test.ts` makes
one of each and plays it. skills decides what happens, combat who is hit and how much, and
status-effects what lingers; skills still never changes HP. Kinds that need a status
(stealth, invincible, a stance, a form's stats) skip it with status-effects off and are
flagged at publish; the skill still casts (design 2.10.5).

The owner's fight rhythm (combat-fight-rhythm, MapleStory classic) is content too: the main
attack is an ordinary skill with no cooldown and an MP cost, cast again the moment its
recovery ends while the key is held (the client asks; the server lets one through per
recovery). Few skills need cooldowns: the kinds lean on MP, charges, internal cooldowns and
states.

- **Passives that apply** (design 9.1, 5.2.3): `passive.modifiers` (stat, stage, value or
  `@column`) are on the character while the skill is learned, at its level, under the
  modifier source `skill:<id>`. skills puts them on as the character's stats load
  (characters' `stats.onLoad`: the load waits, so combat takes HP at spawn against the
  maximum with passives, and HP above the base maximum survives a logout), again on
  entering the world (and on a takeover, once), after a learn, after an SP reset (a skill no
  longer learned loses them, a lowered one applies at its new level, such as the level a
  book taught), on a new content version, and when the weapon changes (`item.equipped`,
  `item.unequipped`): with `casting.weapons` set they hold only with those weapon types
  (weapon mastery; combat's `mastery` stat raises the lowest roll).
  They leave with the character's stats at logout. A change of `move_speed` reaches walking
  speed (characters emits `character.stats-changed`; sessions sets it). Casting a passive is
  still refused (`passive`).
- **Triggers** (design 9.4): `trigger.on` is `hit`, `critical`, `kill`, `hurt` (being hit),
  `block`, `dodge` or `low_hp` (HP falls below `hp_below` percent, once each time it
  crosses). It holds on any learned skill, for characters in the world. When its event comes
  and `when` (a condition tree on the holder, such as `status-effects.has` a stance; null
  for always) holds, the server rolls `chance` (percent) and the trigger then waits
  `cooldown_ms` (the internal cooldown, tick time, per character and skill) before it can
  fire again. It runs `trigger.effects` on the holder (`target: self`) or the other side
  (`other`: the one hit or killed, or the attacker), and casts `trigger.skill` at the other
  side when one is given: that skill's first frame hits at once, free, at the trigger's
  level (up to that skill's maximum), with no cast time, cooldown or cast events, and
  nothing for a dead or stunned holder. Players near see `skills.triggered`. A `when` whose
  condition's module is off counts as false (under a `not`, as true), as the registry reads
  it; publish warns.
  - **A hit that kills is final:** combat marks the target dead before it tells anyone of
    the damage, so the one killed sets off nothing (no counter, no low-HP save) and a proc on
    the killing hit finds no living target; the kill is told once (`entity.killed`).
  - **No loops:** hits a trigger makes are marked (`triggered` in `entity.damaged` and
    `entity.evaded`) and set off no trigger; damage that is not a hit (damage over time, a
    damage effect, a reflect) sets off no hit, critical, hurt or counter trigger; a trigger
    may not cast its own skill (publish error); and at most 4 triggers fire inside one
    another (kills and low HP after a trigger). Each of a trigger's effects starts at once,
    before its skill, so all of them count inside that limit.
  - On hit and on kill are procs; low HP is a save for what comes next (a shield, a heal, a
    buff), never against the hit that kills; `hurt`, `block` and `dodge` with a `when` on a
    stance are counters (below).
- **Dashes** (design 9.1): `movement.kind: dash` moves the caster `distance` pixels (at most 512) along its facing at each active frame, through combat's `dash` (movement's
  collision: walls, the map's edge, object shapes and cliffs stop it; other entities do
  not). The frame's hit then covers the path: a rectangle from where it started to `range`
  past where it stopped, `width` across, hitting each target once and pushing along the
  dash. Its shape must be `rectangle` or `line`, and `move_allowed` on.
- **Teleports** (design 9.1): `movement.kind: teleport` puts the caster `distance` along its
  facing at once (combat's `teleport`): it crosses entities but not walls, cliffs or object
  shapes, stopping where the straight way is blocked, and its client drops its prediction.
  A picked ground spot (`skills.cast-at`, B5.5) is where it goes, at most `distance` from
  where the caster stands as it lands.
  With `behind_target` it lands just past the chosen target (B5.5), else the nearest enemy
  in the skill's shape, as seen
  from the caster, facing it, then the frame hits; with nobody there the cast is refused
  (`no_target`) before anything is spent.
- **Pulls** (design 9.4): the effect `combat.pull` (`distance`) on what a skill hits brings
  it towards the caster, never past it (they end side by side), with the push rules:
  knockback resistance, walls and cliffs, a flinch. On a hit that does damage the pull is the
  hit's reaction instead of a push.
- **Taunts** (design 9.4, 9.6): the effect `combat.taunt` (`extra`, 1) puts the caster first
  on the threat table of what it hits, `extra` above whoever was first. To keep it first for
  a time, the skill also applies a crowd-control status with `states: ['taunted']`: while it
  lasts combat's `threat` lists whoever gave it first, whatever the numbers; as crowd control
  it meets status resistance, diminishing returns and immunity, so a boss immune to crowd
  control is not taunted and takes only the threat. A taunt with no damage
  (`damage.percent: 0`) must still land on an enemy. Monster AI reads the table (B5.6).
- **Chain hits** (design 9.1): `chain.jumps` on an instant enemy skill: after the nearest
  target the hit jumps to the nearest enemy within `chain.range` of the one before that it
  has not hit, again and again; jump n deals `100 - n * falloff` percent of the hit. Each
  jump is a hit of its own through combat (rolls, block, crit, defense, reflect, lifesteal),
  never to a friend, the dead, the blinking, the invincible or the stealthed, and never
  back.
- **Charged skills** (design 9.1): `charge.max_ms` above 0. Held from the cast: the client
  lets go with `skills.release`, or it lets go by itself at `max_ms`; `windup_ms` is the
  least hold (an earlier release fires when it ends). Its damage percent rises in step with
  the time held, up to `charge.bonus_percent` more at `max_ms`. The server times the hold on
  its own clock; the release message carries only the skill, a tick (lag compensation) and
  the facing (aim at the release). Held, it is before its release: a stun, damage (with
  `interrupted_by_damage`), moving (without `move_allowed`) or a cancel cancels it and the
  refund rule applies. Clients near see `skills.cast-release` with the time held.
- **Channelled skills** (design 9.1): `channel.pulse_ms` above 0. After the windup it hits
  every `pulse_ms` while held, for at most `channel.max_ms`; each pulse after the first pays
  the skill's cost again. It ends, not cancelled, when let go (`skills.release`; in the
  windup, one pulse still comes), at its longest, or when a pulse cannot be paid. An
  interrupt (a stun, a large push, moving without `move_allowed`, a map change) or a
  cancel stops it, cancelled; either way the caster is then held only for the recovery from
  that moment, never to the channel's longest time. With `interrupted_by_damage`, damage in
  the windup cancels it and damage after the first pulse stops it as if let go. Fixed
  several frames (`active_ms`) stay for casts that are not held.
- **Transformations** (design 9.1): `transform` with a `status` or `replaces`. At its first
  frame the caster takes the form for `duration_ms` (one form at a time) and keeps `status`
  on it under the holder `skills.transform:<id>` (stats, the buff icon). In the form each
  `skill` of `replaces` casts its `with`, at the form's level (up to that skill's maximum);
  the `with` skills cast by their own ids too, and nowhere else. With `locked` every other
  skill is refused (`transformed`), except a toggle that is on, which can still be turned
  off (its drain stops). The owner's hotbar shows the swap (`skills.hotbar`, a
  view: the stored bar never changes) and the real bar when the form ends: on its time,
  casting the skill again (free, even when stunned), its status going early (a dispel, the
  player cancelling it), death, logout or an SP reset. Map changes keep it. Without
  status-effects the form still swaps skills.
- **Counters** (design 9.1): a trigger on `hurt`, `block` or `dodge`, usually with `when` on a
  stance's status: a buff skill puts the stance on, and while it lasts a hit taken (or one
  blocked or dodged) casts the counter skill back at the attacker, with the trigger's
  internal cooldown. combat tells blocks and dodges with `entity.evaded`.
- **Stealth** (design 9.6): a status with `states: ['stealth']` (status-effects): enemies'
  attacks, projectiles, zones, chains and searches pass the holder by; friends still reach
  it. `ends_on: ['hitting']` ends it when the holder's hit damages something. Monster AI
  (B5.6) and PvP (B8.2) read combat's `hidden`; other players' screens draw the holder
  faded, never hidden (B5.9b).
- **Invincible states** (design 9.6): a status with `states: ['invincible']`: hits on the
  holder do nothing (`Hit.invincible`, as in the blink), damage that is not a hit takes no
  HP, and nothing pushes or pulls it; heals and buffs still reach it. Unlike the blink after
  a hit it can end early (cancel, dispel) and works on monsters too (Review D36). The
  effect `combat.blink` (`duration_ms`) gives a short blink instead (a dodge roll).

An SP reset ends what skills no longer learned keep on: their passives, their forms, their
toggles and the statuses their self skills gave the caster (`status-effects.remove` with
`from_source`: only the copies the caster gave itself, so the same buff from someone else
stays). Buffs given to others run out in their own time. Internal cooldowns, forms, charges and channels are kept in
memory, like cooldowns, and lost on a restart.

Publish errors: a trigger with no effects and no skill, one that casts a skill that does not
exist or its own, a passive with a cast kind, a skill both charged and channelled, a charged
or channelled toggle, a channel with several active frames, a chain that is not an instant
enemy hit, a dash whose shape is not a rectangle or line, a move that does not allow
moving, `behind_target` without a teleport or on a skill that is not an enemy skill, a
transformation that replaces a skill that does not exist, replaces one with itself or swaps
in itself, a locked one that replaces nothing, a passive modifier or trigger effect with an
`@column` the table does not have, and bad trigger effect or condition parameters. A kind
given by level columns (`jumps`, `charge_ms`, `pulse_ms`) is checked at every level, as the
cast reads it. A
trigger effect or condition whose module is off, and a form status without status-effects,
are warnings.

Not built here: PvP damage and crowd-control modifiers per skill and the "disabled in PvP"
flag (design 9.9) wait for pvp (B8.2); monsters' procs come with their skill pools (B5.6);
the triggers on skill use and on buff expiry, a `when` on the other
side, counter stacks and cooldown resets (design 9.4) came with Class kit II (below). An HP cost
(`spendHp`) sets off no low-HP trigger, as it is not damage.

## Class kit (B5.11)

Mechanics that many jobs share, each built once as content fields (jobs.md section 7.1).
`modules/skills/test/classkit.test.ts` makes each one and plays it.

- **Tip ring.** `damage.tip { from, percent }` (level columns `tip_from`, `tip_percent`): a
  target `from` pixels or more from the caster takes `percent` more damage. Combat does it
  (see its README) and tells the hit as a tip hit.
- **Charge stages.** `charge.stages: [{ ms, skill }]`, rising in `ms` and none past
  `charge.max_ms`. A release held at least `ms` is that stage (the highest counts); a stage
  with a `skill` casts that skill in place of the charged one, at the level held (up to its
  maximum), with its own numbers, shape and effects. The charge bonus of the hold still
  adds. The cast stays the one the player pressed (`skill.cast.ended` names it, and
  `skills.release` finds it). The owner hears each stage as it is reached
  (`skills.charge-stage { skill, stage, stages }`, the HUD shows I, II on the slot), and
  `skills.cast-release` names the stage reached and the animation.
- **Chains of forms.** `follow { skill, window_ms }`: casting the skill opens a window that
  runs `window_ms` from the end of the cast; casting it again inside the window (by its own
  id or the next form's id) casts the next skill at the same level, and that skill's own
  `follow` goes on, so a skill can run through any number of forms. The next form needs no
  learning. The owner's bar shows the next form in the first skill's slot, as for a
  transformation (`skills.hotbar`), and the first skill is back when the window runs out,
  after the last form, on death, on an SP reset of the first skill and on leaving the world.
  A cast refused (busy, cooldown, cost) leaves the chain where it was; another skill cast
  between leaves it too. Only an active or buff skill can have a next form.
- **Weapon animations.** `casting.weapon_animations { <weapon type>: animation }` over
  `casting.animation`. `skills.cast-start` and `skills.cast-release` carry the animation
  for the caster's weapon (`animationFor`): when the weapon type lists its animations
  (combat's `animations`) and lacks that one, the weapon's own attack animation plays
  instead, so no cast shows the idle pose. Clients use it before the skill's look.
- **Fire on spears.** The skills README did not call it missing, and none is: the element
  belongs to the skill (`damage.element`), not to the weapon, so a spear skill with
  `damage.element: fire` burns and meets the target's fire resistance like any other
  (tested with a spear).

## Class bars (B5.12)

The resource rows of characters (see its README) say which job has the bar, how it starts and
how the HUD draws it. skills runs the rest (`ClassBars`, on tick time, for characters in
the world that have the bar):

- **Fill rules** `rules: [{ on, amount, per?, skills?, cooldown_ms? }]`: `hit` (the holder's
  hit damages something), `tip_hit`, `crit`, `kill`, `hurt` (a hit damages the holder),
  `dodge`, `skill` (a skill started; `skills` narrows it), `moved` (`amount` for each `per`
  pixels walked), `still` (`amount` a second standing still) and `timer` (`amount` a second).
  `cooldown_ms` is the least time between two firings of one rule. Hits made by triggers
  fill nothing, so procs cannot loop. The amount may be negative.
- **Decay** `decay { when, after_ms, per_second, all }`: the bar drains once it has been
  quiet for `after_ms`: `out_of_combat` (no hit given or taken), `still` (the holder has not
  moved) or `no_gain` (nothing was added). `all` empties it at once instead.
- **Swing** `swing { period_ms }`: the bar runs empty to full and back in the period. The
  effect `skills.bar-flip { resource }` turns it round.
- **Effect** `skills.bar-add { resource, amount }` gives or takes points of the caster's
  bar (on each target hit, or once on a `self` skill).
- **Spent by skills.** `cost.resource` names the bar (with `mp` points per cast, or
  `mp_percent`); `cost.all` takes the whole bar and needs at least `mp` (and above 0).
  A character without the bar cannot pay.
- **Read by skills.** `damage.bar { resource, percent_per_point }` (level column
  `bar_percent`) adds that much damage percent for each point the bar holds when the skill is
  cast, before the cast spends it (with `cost.all`, what it spent). The condition
  `characters.resource` reads a bar in `trigger.when`, shops and quests.
- **Death** starts a character's empty bars again. The level-up refill skips bars with
  `level_refill: false`.
- Values live in characters (`character_resources`, saved with the character); decay and
  swing do not run while it is offline. What the rules remember (last fight, last gain) is
  memory only and goes when the character leaves.

Publish errors: charge stages on a skill that is not charged, stages out of order or past the
longest hold or naming a missing skill or the skill itself, a `follow` that is missing or
itself or on a passive or toggle, `cost.all` on MP, a tip ring with no distance, `damage.bar`
with no bar, and a bar named in `cost.resource`, `damage.bar` or `skills.bar-add` and
`-flip` that is not a resource row (checked once the game has any resource rows).

## Class kit II (B5.11b)

The first block of Class kit II: ending waits, and a free next cast. Both are content, with a
switch in the editor (a game that never uses them is unchanged).

- **`skills.reset-cooldowns`** `{ skills: string[] = [], groups: boolean = true }` ends the
  caster's waits at once. It runs on `data.characterId` (a skill's effects and a trigger's both
  give it; without one it fails). For each skill named (ids as text, like `'51'`; none named:
  every skill of the caster) it removes the cooldown and brings the charges back to full, and
  with `groups` it removes the shared wait (`timing.group`) of the skill's group (every group
  when none is named). The caster's client hears `skills.cooldown` for each skill that
  changed, so the hotbar clears at once. A key that names no skill is a publish error ("Effect
  skills.reset-cooldowns in skill 70: there is no skill 999"). It never touches the internal
  cooldown of a trigger (`trigger.cooldown_ms`), so one dodge chain cannot fire it twice. With
  no skill named, the skill whose own effect is running keeps the cooldown, charge and shared
  wait its cast just started, so a skill that resets everything cannot be cast endlessly.
- **The state `free_cast`** (a status row with `states: ['free_cast']`, status-effects): the
  holder's next skill costs no MP (`mp`, `mp_percent`; HP, items and a class bar a skill spends
  are paid as before) and ignores the shared wait of its group (the skill's own cooldown and
  charges still apply). Once that cast is paid, one status in the state is removed
  (`status-effects.end-state`, the oldest). A refused cast (no target, too far, not enough HP,
  the wrong weapon) keeps it; a toggle turned off, a trigger's free strike (`strikeNow`, or
  `ignoreCooldown`) and a monster's cast do not use it; and the cast that applied the status
  (Lull itself) does not either, as the status is only there after its effects run. The cast
  still starts its own cooldown and its group's wait for the skills after it. Without
  status-effects nobody is in the state.
- **Still Pond** (stance; one perfect dodge resets all waits): a toggle skill whose status is
  `pond` (`category: 'toggle'`, `toggle: { status: 'pond' }`), and a passive skill with
  `trigger: { on: 'dodge', target: 'self', when: { condition: 'status-effects.has', params: {
status: 'pond' } }, effects: [{ type: 'skills.reset-cooldowns', params: {} }] }`. With the
  stance off, a dodge ends nothing.
- **Lull** (the next skill costs no MP and ignores shared waits): a skill on its caster
  (`targeting.filter: 'self'`) whose effect is `status-effects.apply` of a status with
  `states: ['free_cast']`.

## Healer kit (B5.13)

The editor's Skills tab (B5.10) also sets a skill's `job`, its `damage.percent`, `damage.hits`
and `damage.kind`, and adds a damage over time or a buff as a `status-effects.apply` effect
with a status of its own (`skill_<id>_dot`, `skill_<id>_buff`) made on save. See
packages/editor/README.md.

Owner, 5 November: heals "Grow". Three things, all content, none hard-coded:

- **Heal power.** `combat.heal` and `combat.shield` take a `formula` of the `combat.power`
  context, added to their `amount` (and `percent`): `20 + heal_power * 1.5 + skill_level * 5`.
  `heal_power` is the caster's stat that combat's `stats.healPower` names (`spirit` by
  default); a skill can name another in `power.heal_stat`. Also `skill_level` (the level the
  skill was cast at), `level`, `target_level`, `target_max_hp`, `tick_power`, `c.stat(key)` and
  `t.stat(key)`. The formula is read when the heal lands. Skills sends `skillLevel`,
  `healStat` and `tickStat` in the effect data (`AttackSpec.data`, also on the caster for `self`
  skills); a heal cast by a monster or an item has no skill level (0). Publish refuses a
  formula that does not compile.
- **Tick power.** Statuses have `tick_damage_formula` and `tick_heal_formula`
  (status-effects, context `status-effects.tick`), see that README. A skill's
  `status-effects.apply` passes its level and `power.tick_stat`. A bleed that grows with the
  skill's level is `skill_level * 3`; a heal over time that grows with Spirit is
  `tick_power * 0.5`.
- **Revive.** `revive.hp_percent` (level column `revive_percent`; 0 is no revive) makes a skill
  wake a fallen ally: a dead player waiting to respawn. The target is the player named in
  `skills.cast-on` (`target` is the dead player's entity), else the nearest fallen friend in
  `range`. Refused before anything is paid, with `skills.error.*`: `no_fallen` (nobody down in
  range), `not_fallen` (alive, already woke up, a monster, or the caster), `not_ally` (an
  enemy), `other_map`, `far`. The frame checks the ally again (it may have woken up or left
  during the windup): then it wakes nobody, tells the caster why, and the cost stays paid.
  A revive calls characters' `deaths.revive(id, percent, 'here')`: the ally stands where it
  fell with that share of its HP and the revive blink, its respawn wait is over (no walk to
  town), the EXP the death cost stays lost. The skill's other `effects` then run on the woken
  player (a shield, a buff). Both players get `skills.revived` (role 0 the caster, 1 the woken;
  the other's name and the skill's name key): the strings `skills.revive.done` and
  `skills.revive.woken`. The client stands the body up on combat's `combat.revived` (fight.ts)
  and prints both notices. A revive must target `ally` or `party` (publish checks it).

Schema version 7 (migration 0008: `power`, `revive`). Tests: `test/healer.test.ts`.

## Hotbar (design 9.10)

`character_hotbar`: a skill or an item in each of `hotbarSlots` (15: the touch screen's three
bars of five) slots. Skills must be
learned; items are stored by item id as given (skills knows no items), and an id outside 1
to 2147483647 is refused (`bad_ref`). An item's key or touch slot is used through
inventory (`inventory.use-item`, B6.3): the first stack of that item in the bag. Clients get `skills.hotbar` (the filled slots, and `size`: how many slots the bar has,
`hotbarSlots`, for the phone's skill pages) on entering the world (or
taking a character over after a disconnect) and after `skills.hotbar-set` or
`skills.hotbar-swap`; HTTP has `GET /api/skills/:id/hotbar` and `PUT /api/skills/:id/hotbar`
with `{ slot, kind: 'skill' | 'item' | 'empty', ref }` (limited as the message: a burst of
20, then 5 a second, per account). A purged character's rows go. `swapHotbar` (the skill
bar's drag, B5.9) moves what is stored in two slots in one transaction. In a form the
player sees the form's skills in the slots it swaps, so `setHotbar` refuses those slots
(`form_slot`) until the form ends: the stored skill under them is never lost.

With every `skills.hotbar` comes `skills.bar` (B5.9): what the client's skill bar shows of
each skill on it, at the learned level (`barView`): its name (a string key) and icon key,
the level, what a cast costs (`cost` of `resource`, `costPercent` of its maximum, `hpCost`),
`cooldownMs`, `charges`, the shared `group`, `hold` (0 a press casts, 1 hold to charge and
let go, 2 hold to channel) and `category`. A level learned sends both again. The client
shades a slot whose cost the player lacks, sweeps its cooldown, and repeats an active
skill's cast while its key is held, at the server's pace: again after `skills.cast-end`, a
`busy` or `cooldown` refusal's wait, or the cooldown's end (owner, combat-fight-rhythm: the
main attack is a skill with no cooldown and an MP cost, held down). Level-up listeners
return their promise, so characters runs a level's rewards after the skill points.

## Skill points (design 5.2.4)

Points are kept per job tier in `character_skill_points` and learned levels in
`character_skills`. A skill is paid for only from its own job's tier, so points from one
tier cannot be spent on another.

- Each level gained adds the current job's `sp_per_level` (classes) to that job's tier; each
  advancement adds the new job's `sp_on_advance` to its tier.
- Without classes there is one tier, 0, and `pointsPerLevel` (3) a level.
- `learn(character, skill)` checks the job (the character's job or one it advanced from),
  the level, the prerequisites, the maximum (`max_level`) and the master level
  (`master_level`), then spends the points in one transaction and emits `skill.learned`.
  `learn(..., { fromBook: true })` (a `book` skill's book, the `skills.teach` effect) is
  free, one level a use, and stops at the master level too.
- `grant(character, tier, points)` adds points (GM, events).
- A purged character's rows go (`character.purged`; characters waits for it and keeps the
  character to try again if it fails).

## Master levels (B5.4d)

The classic MapleStory way (owner, 30 October: "Use the classic MapleStory way with mastery
books for last job"; Review D33). Each character has a master level per skill: the cap
points stop at. It starts at the skill's `master_level` (for example 10 of 30; 0 locks the
skill until a book or a quest opens it; unset is no cap). At the cap a learn is refused as
`master_level` (`{ master, max }`, so the window can say a book is needed) and nothing is
spent; at `max_level` it is `max_level`. The engine has no numbers of its own: the classic
10 of 30, 20 book at 70% needing level 5 and 30 book at 50% needing level 15 are content.

`raiseMasterLevel(character, skill, { to, successPercent, requiredSkillLevel }, { source })`
raises it. The caller gives the book's rule: the book is an item (B6.3), and skills touches
no inventory. Before any roll, using nothing, it is refused when the skill does not exist,
the job cannot learn it (`wrong_job`), `to` is above `max_level` (`target_too_high`), the
master level is already `to` or more (`master_level_reached`) or the skill's level is below
`requiredSkillLevel` (`skill_level_too_low`). Then the server rolls (`random() * 100` below
the chance): `{ outcome: 'raised' }` sets the master level to `to`, `{ outcome: 'failed' }`
leaves it. Raised or failed, the book is used up. The skill's level never changes, and the
order 10, 20, 30 comes from each book's required level (a book may also go 10 to 30). A
quest that opens a locked skill uses a chance of 100 and no required level.

- **One at a time.** A raise takes the same lock as learning and the SP reset, and checks
  inside it, so two books used at once raise the cap once: the second is refused as
  `master_level_reached` (kept), or rolls on its own if the first failed.
- **Logged.** Every roll, raised or not, is a row in `character_skill_master_log`: the
  skill, its level, the master level before and the target, the chance and required level,
  the roll, the outcome and the `source` (`item:<id>`, `quest:<id>`, `command`). A refused
  try is not a roll and is not logged. Each roll emits `skill.master-rolled`
  (`{ skillId, from, to, raised }`).
- **Stored.** `character_skills.master_level` holds a raised cap; a skill not learned yet
  gets a row at level 0 (not learned, not castable, not on the hotbar until points buy
  level 1). NULL follows the content: a later edit of a skill's starting cap moves every
  character who never raised it. A raised cap never falls below the starting cap, and no
  cap is ever below the level a character holds, so a content edit takes no level away.
- **Kept.** An SP reset never lowers it (owner, skill-stat-resets: books are not
  refunded), and the job path is permanent (owner, job-change-later), so nothing moves or
  refunds a cap. When only the level held kept a cap up (a content edit lowered the
  starting cap below it), the reset stores that level as the cap first, so the refunded
  points buy every level back; it still follows later content edits up. A purged
  character's rows and log go.
- **From before.** Rows learned before B5.4d keep working: with no stored cap, a skill's
  cap is its starting cap plus the levels books gave then (`book_levels`, now read only),
  so points fill what they could before.

Items (B6.3) and quest rewards list the effect `skills.raise-master-level`
(`{ skill, to, success_percent = 100, required_level = 0 }`, the character from
`data.characterId` and the log's source from `data.source`). A refusal throws, so the
item is kept; a raise or a failed roll returns, and the item is used up. Without skills
the effect has no handler and items keep the book (design 2.20.4). The effect does not
hand the outcome back (the SDK effect result has none); the reader's client gets
`skills.master-rolled` (`skill`, its `name` key, `raised`, the `master` level now; the
strings `skills.master.raised` and `skills.master.failed` say it, B6.3), and other modules
hear `skill.master-rolled`. `skills.teach { skill }` is a skill book: one free level of the
skill, up to its master level. GMs use `skills.raise-master-level { id, skill, to,
success_percent?, required_level? }` (permission `skills.edit`; sure by default).

Used from the bag, these effects (and `skills.reset-sp`) join the item use's transaction
(the effect context's `transaction`): `learn`, `raiseMasterLevel` and `resetSp` take it as
`{ transaction }`, write and read through its `tx`, and update memory, emit their events and
tell the client in its `afterCommit`. So the book and the level, the roll's log line or the
refund commit together, and a refused use undoes them.

## SP reset scroll (B3.3b)

The owner's pick (MapleStory Classic, full reset scrolls): one scroll gives back every skill
point. Each level bought with points is recorded with what it cost and which tier paid
(`character_skill_spent`), so `resetSp(character)` gives each tier back exactly what it paid,
at the price of the day it was bought, and lowers each skill by the levels it bought. Levels
from a skill book stay, and the skill's row stays at level 0: a reset only lowers levels, so
the master level a mastery book raised (B5.4d) is never lowered and the refunded points can
buy the levels back up to it (a cap only the level held kept up is stored first, see
Master levels). A book whose required level the reset took away waits until points buy it
again. A cast of a skill that is no longer learned ends, its toggle goes off, its form ends, its
passive ends and the statuses its self skills put on the caster end (B5.4c); the hotbar
keeps its slot (casting it is refused until it is learned again). It emits
`skill.points-reset`. The job stays. Nothing bought: `nothing_to_reset`, and nothing changes, so the scroll is not used up.
Points spent before B3.3b cannot be given back, and their levels stay (the open beta is
wiped at launch).

Items (B6.3) and the cash shop list the effect `skills.reset-sp`, which takes the character
from `data.characterId`; GMs use `skills.reset-sp { id }` (permission `skills.edit`).

`GET /api/skills/:id` is the skill window's data for the caller's own character: the
points per tier and `skills: [{ skill, level, master, max }]` for every skill of its job and
the jobs it advanced from (level 0 when not learned, master 0 when locked) and any other it
holds. `POST /api/skills/:id/learn` with `{ skill }` learns one level (a burst of 40, then
10 a second, per account). `GET /api/skills/:id/window` (B6.12, changed by B5.4e) is what the client's skill
window draws: `{ level, tabs }`, a tab for each job of the lineage, oldest first (one tab,
job 0, without classes; a skill the character holds a row of from another job gets a tab of
its own), each with `points` (left in the tab's tier) and its skills: name, description, icon,
category, level, master level, maximum, `spPerLevel`, `requiredLevel`, `book`, the
prerequisites with their names and whether each is `met`, `blocked` (why a level cannot be
bought now, a learn error code: `book_only`, `level_too_low`, `prerequisite`, `max_level`,
`master_level`, `not_enough_points`; null when it can) and `next`: the level the next point
buys and each level column that changes (`{ key, from, to }`, `from` null when it was unset),
null at the maximum. The window's strings are `SKILL_WINDOW_STRINGS` (`skills.ui.*`,
`skills.column.*`, exported with the client half). No route raises a master level: only the server does, from an
item, a quest or a GM.

## Lent skills (a trial kit)

`lend(characterId, skills, entity?)` gives skills to a character in the world for a while
(opening gap 3, the level-10 trial kit): they count as learned at level 1 for casting, show on
the first keys of the bar for their owner (the stored bar is not changed), are never saved and
cost nothing. A skill the character really learned keeps its level. `unlend` takes them back
(and any cast or toggle of them ends); leaving the world forgets them. `lentTo(characterId)`
lists them. The commands `skills.lend { skills, character? }` and `skills.unlend { character? }`
(permission `skills.edit`) work from events, the console and GMs.

## Messages

From clients: `skills.cast` (`skill`, `tick`, `facing` 0 up, 1 left, 2 down, 3 right),
`skills.cast-at` (`skill`, `tick` and a ground spot `x`, `y` the player picked, B5.5; 10 a
second, a burst of 20), `skills.cast-on` (`skill`, `tick`, `facing` and `target`, the entity of
a fallen player a revive is for, B5.13; same limits),
`skills.release` (the same three: lets go of a charged or channelled skill; 10 a second, a
burst of 20), `skills.cancel`, `skills.hotbar-set` (a kind other than 0 empty, 1 skill or 2
item changes nothing and sends the hotbar back), `skills.hotbar-swap` (`a`, `b`: two slots
change places; a refusal sends the hotbar back). To clients: `skills.cast-start` and
`skills.cast-end` (players near the caster, for animations and telegraphs; a charged skill's
`windupMs` is its longest hold; it carries the animation for the caster's weapon),
`skills.charge-stage` (to the caster: a held charge reached a stage, B5.11), `skills.revived` (to the caster and the woken player after a revive, B5.13),
`skills.cast-release` (a charge let go, with the time held, the stage and the animation)
and `skills.triggered` (a proc or counter fired, with the other side) to players near,
`skills.cooldown`, `skills.toggle`, `skills.refused`, `skills.hotbar` and `skills.bar` (the
caster; in a form, as swapped), and `skills.master-rolled` (a mastery book's reader). `@mmorpg/module-skills/client` has the messages a browser
uses (B5.9).

How skills look (B5.9b): `GET /api/skills/looks` (no sign-in; content is the same for
everyone) gives `{ version, looks }`, one entry per skill with a casting animation, effect
sprites or a screen shake: `skill`, `animation` (`casting.animation`), `sprites`
(`presentation.sprites`: an effect key of the client's effect art and its anchor `cast`,
`projectile`, `hit` or `ground`), `screenShake` (pixels) and `hitStopMs`. Casts, hits and
projectiles name no skill on the wire, so clients tie a hit or a projectile to its source's
last cast. Publish warns about a sprite the client has no effect art for (shared's
`EFFECT_ART`), and about art that plays once named as a `projectile` (it would go out of
sight in flight; the client flies the bolt instead). The client half (`./client`) holds
the cast messages for client-web.

### The skill window like MapleStory classic (B5.4e)

A tab shows only its own job's skills: Beginner first, then each job of the lineage. What
shows is set by `showUnlearned` (Settings); a skill with a level always shows. A skill with
`lend_only` (the opening's trial kits: no book or points teach it) shows only while it is
lent (`lend`), under the tab of its `job` (the base job the trial is for), at level 1, and is
gone after `unlend` or leaving the map, whatever the setting says. Each skill carries
`current` (`{ level, values }`, null when not learned) and `maxLevel` (`{ level, values }`):
the level table's numbers with fill-down, keyed by column name; `next` stays for the Raise
button's hover. Content version 8 adds `lend_only` (column in migration `0009_lend_only`).

## Settings

`showUnlearned` (B5.4e, which skills the skill window lists that the character has not
learned: `hide`, the default; `raisable`, those it can buy a level of now; `all`, every skill of
the jobs it has reached; a skill it holds always shows), `pointsPerLevel`, `hotbarSlots`, `baseAttackMs` (the attack time at which skills that
scale with attack speed cast at their written times), `nearbyRadius` (who gets cast
messages) and `earlyCastLog`. A save in the settings screen applies at once; `reloadSettings()` reads them now.

# status-effects

Buffs, debuffs, crowd control, damage and healing over time, auras and party buffs (design
9.6). Gameplay layer; requires `characters` and `core-world`; uses `combat` and `movement`
when they are enabled (Review D31). It never writes HP: ticks ask combat.

## Statuses

`status-effects.status` content rows: category (crowd control, damage over time, heal over
time, buff, debuff, special), duration, tick interval, stacking (`refresh`, `stack` up to
`max_stacks`, `replace_stronger` by remaining time, `independent`), dispel category,
whether the player can cancel it, the actions it blocks (move, cast, attack, items), stat
modifiers per stack, damage or healing per stack and tick (damage has a `damage_kind`,
true by default, and a `damage_element`, a `combat.element` key: combat's resistances to
both apply, so a fire-immune monster takes no burn), whether death ends it, and an aura
(`aura_radius`, `aura_status`, `aura_targets`: party, friendly or enemy). Schema version 3
(B5.4c) adds special `states` and `ends_on` (below); version 2 rows have neither.

- **Crowd control** is shortened by the target's `status_resist` stat (percent, at most
  90; a monster's from its stat values, through combat's `statOf`, B5.6), scaled by `pvpDurationPercent` between players (a player's summon counts as its owner,
  B5.8), and diminishes: within `drWindowMs`
  (15 s) of the last one each lasts the next of `drSteps` (100, 50, 25 percent), then the
  target is immune until the window passes. `setImmune(entity, [...])` makes monsters
  ignore categories or statuses.
- **Stat modifiers** go on players through `characters.stats` (source
  `status:<key>:<id>`); a changed `move_speed` reaches movement.
- **Blocking.** The condition `status-effects.blocked` (`{ action }`) is what combat (basic
  attacks), movement (input) and skills (casts) ask. Without this module the
  condition is absent and nothing is blocked. `status-effects.has` (`{ status }`) is a
  condition too.
- **Special states** (design 9.6, B5.4c; Review D36): `states` puts the holder in
  `stealth` (enemies' attacks and searches pass it by), `invincible` (nothing hurts it:
  hits do nothing, damage over time takes no HP, nothing pushes it) or `taunted` (combat's
  `threat` lists whoever gave the status first while it lasts; give it a `crowd_control`
  category, so resistance, diminishing returns and immunity apply). combat asks the
  condition `status-effects.state` (`{ state }`, and `source` for a status that entity
  gave); without this module nobody is in one. A special state is an ordinary status: it
  ends on time, cancel, dispel or death.
- **Free cast** (B5.11b): the state `free_cast` means the holder's next skill costs no MP and
  ignores shared waits (`timing.group`; the skill's own cooldown still applies), and that
  cast uses the status up. skills reads it through `status-effects.state` when a cast
  begins; a refused cast keeps it, and a toggle turned off, a trigger's free strike and the
  cast that applied the status do not use it up. The effect `status-effects.end-state`
  (`{ state }`) removes one status of the target in that state (the oldest; the others
  stay) and is what skills runs after a free cast is paid; `endState(entity, state)` is its
  service call. A skill like Lull applies a status with `states: ['free_cast']`.
- **Ending early** (B5.4c): `ends_on` lists `hitting` (a hit of the holder damages
  someone: stealth that breaks on attacking) and `hit` (a hit damages the holder: sleep).
  Damage over time and damage effects are not hits.
- **Auras** look around every `auraIntervalMs` (1 s) and keep their status on whoever is in
  range for twice that; party auras use `characters.groups` (`party`). Friendly and enemy
  auras ask relations with combat's actors, so a summon counts as its owner's (B5.8).
- Statuses end on time, on death (unless `expire_on_death` is off), when the entity leaves
  its map, by cleanse or dispel, or when the player cancels a cancellable one
  (`status-effects.cancel`). Keeping statuses through logout is not stored yet.

## Tick power (B5.13)

A status's tick is `tick_damage` (or `tick_heal`) plus its formula, `tick_damage_formula` or
`tick_heal_formula`, per stack (context `status-effects.tick`: `tick_power`, `skill_level`,
`level`, `c.stat(key)`). `tick_power` is the source's stat that `settings.tickPowerStat` names
(`spirit` by default), or the skill's own (`power.tick_stat`); `skill_level` is the level of the
skill whose `status-effects.apply` put it on. Both are worked out when the status is applied
and kept: a later change of the caster's stats or level does not change ticks already running,
and applying again (a refresh, another stack) takes the new numbers. Without a source (an aura
of nobody) the stat and the skill level are 0. Publish refuses a formula that does not
compile.

## Effects

`status-effects.apply` (`status`, optional `duration_ms`, `stacks` and `potency`),
`status-effects.cleanse` (removes harmful statuses: optional dispel `category` and
`count`), `status-effects.dispel` (removes beneficial ones) and `status-effects.remove`
(one status by key, whatever its rules; `removeKey` in the API).

**Potency (E19).** `potency` (`potency` in the API's apply options) is the percent of the
status's stat modifiers this copy gives: 100, or none, is the status's own numbers; 150
gives half again of each flat and percent bonus and of a multiplier's part above 1 (x1.2
becomes x1.3), per stack (`modifierValue`). Ticks are not scaled (their formulas read the
skill's level). A skill passes a level column (`"potency": "@buff_percent"`, and
`"duration_ms": "@buff_ms"` for its length), so a buff grows with the skill's level. The
copy keeps the potency it was applied with: a refresh, a stack or a held copy's renewal
takes the new one (a higher level replaces a lower one, and the other way round), and
`replace_stronger` counts a higher potency as stronger, then a longer time left.

A `holder` (on `status-effects.apply` and `status-effects.remove`, `holder` in the API's
apply options) marks the copy something keeps on, such as a toggle skill: applying again
with the same holder only renews its time (no stacks, no diminishing returns), other
copies of the status never merge into it, and removing with the holder takes off that
copy alone (`removeHeld`). `status-effects.remove` with `from_source: true` takes off only
the copies the effect's source applied (the last to refresh one counts) and no holder
keeps (`removeFrom`, B5.4c): skills' SP reset ends a self buff, not the same buff someone
else gave.
With the module disabled, an attack that lists `status-effects.apply` still hits; the
entry is skipped and logged, and the effect registry flags it at publish.

## Clients

`status-effects.list` tells a player their statuses (key, stacks, time left) whenever they
change: the buff bar.

How statuses look (B5.9b): each status has a `look` (schema version 4; version 3 rows get
none): `tint`, a colour laid over the holder (`#rrggbb`; empty: its category's colour on
the client, `special` none), and `effect`, a looping effect from the client's effect art
(`poison`, `burn`, `stun`, `sleep`, `curse`, `shield`; empty: none). Publish warns about an
effect the client has no art for, or one that plays once (shared's `EFFECT_ART`, which
client-web's art test keeps equal to its `effects.json`).
`status-effects.looks` tells every client that sees an entity how its statuses look (the
holder's own client too): each status's key, category, tint, effect, and whether it is
stealth (drawn faded for everyone; stealth never hides its holder from other players'
screens) or invincible. It is sent when the entity comes into view with statuses and
whenever they change (an empty list once the last one ends), in the replicate phase after
movement's snapshot (system `status-effects.looks`, order 12). The client half (`./client`)
holds the messages for client-web.

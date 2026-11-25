# factions

The sides a character belongs to (design 2.13 and 11, B8.1; owner answers faction-separation,
faction-switching and W1 to W7; opening.md 1.6 and B5). The sample game has two: Aurenhold
and Solmara. The engine takes any number. Gameplay layer; requires `characters` and
`core-world` (Review D55). `parties` and `mail` take it as an optional dependency (Review D56),
the opening writes the two sides through it (D57). PvP between the sides is B8.2 (`pvp`
reads a character's side from here).

## Content

- `factions.faction` (`factions_defs`): `id`, `name` (string key, shown on the name tag),
  `color` (`#rrggbb`), `emblem` (an art key; empty for none) and `capital_map` (where
  return scrolls and respawn go, owner W6).
- `factions.mark` (`factions_marks`): a map or a portal marked by side. `side` is a side's id,
  or `0` for shared land. A place with no mark is open to everyone (the island). A marked
  place refuses anyone who does not fit: another side, and players with no side yet.
  Publish refuses a mark that names a missing map, portal or side, and a place marked twice.
- Character sides are rows of `factions_members` (`character_id` is the primary key, so a
  side is set once). All of them are held in memory, so rules answer at once for characters
  in the world or not.

## The choice (set once)

The event command `faction.choose { faction }` (usable from events, the console and GM) sets
the player's side. It is refused with a plain message when the side does not exist, the level
is under `minLevel` (10; owner: choose at 10 once you have a family, the questline leads
there), or the character has a side already (two choices at once give one side: the database
holds the rule). There is no switching in this block (the costly switch of faction-switching
comes later and will reset rank and points). The choice emits `faction.changed` and updates
the `faction` group and the name tags at once.

**Smaller side (owner, W7).** Before the new member counts, factions counts the members of
each side who played in the last `smallerSide.playedDays` (14). A side at least `gapPercent`
(10) smaller than the biggest gives the chooser `smallerSide.gold` (2000) and the effects in
`smallerSide.effects` (for example `inventory.give`). Nothing is given when the sides are
close or all are empty. The opening's Fair Wind Satchel by mail is content for later.

## Rules

- **Maps and portals** (core-world `addEntryRule`): using a portal is refused when the
  portal's own mark or the target map's mark does not fit the character. The client is told
  `factions.side_barred` (another side's land) or `factions.side_needed` (no side yet). A
  refusal moves no one. Bodies that are not players are never stopped.
- **Capital** (core-world `addReturnRule`): a character with a side on any marked map (a
  kingdom's or shared land) returns to its side's `capital_map` spawn point, for the return
  scroll (`movement.return-to-town`) and for respawn. An unmarked map, a character with no
  side, or a side with no capital use the map's own `return_map`. No frontier camps act as
  towns (W6).
- **Chat, party invites, mail, trade, guild invites** (characters' guards plus the parties and
  mail checks): the same side may, and two characters with no side may. Across sides, only
  the kinds not listed in `separated` pass (whispers, the auction house). The kinds in
  `sharedLandMixes` (chat and party invites) also pass when both stand in shared land. Mail
  and trade never cross. Settings `separated` and `sharedLandMixes` list the guard kinds.
- **Conditions** for quests, shops, NPCs, portals and events: `factions.side { faction }` and
  `factions.chosen`. A shop's `conditions`, a quest's `prerequisites.when`, an NPC placement's
  `show_if` and a portal's `requirement` take them.
- **Group** `faction`: the characters of a side who are in the world. Chat's faction channel
  reads it (and `/f` speaks there).

## The name tag

factions sends the sides (`factions.sides`) as a character enters and when content changes, and
`factions.tag { entity, faction }` for every body in view whose side the client has not been
told, in the replicate phase after movement. A body that leaves view is sent side 0, since its
entity number may be a monster's next. client-web draws the side's name in its colour over each
tagged body (see its README). `@mmorpg/module-factions/client` holds the messages and the
`FactionClient`.

## Settings

`minLevel`, `separated`, `sharedLandMixes`, `smallerSide { gapPercent, playedDays, gold,
effects }`, all live (`ctx.settings.watch`).

## Tests

`test/factions.test.ts` (choice and its refusals, the race, restart and purge, the group, the
smaller-side gift and its limits, portals and maps by side, the capital for scrolls and
respawn, the guards, chat lines in two real clients, party invites, mail, shops, quests,
conditions, the name tag and the content checks), `test/client.test.ts`. core-world's
`world.test.ts` covers the two rule hooks; `modules/opening/test/factions.test.ts` the seed.

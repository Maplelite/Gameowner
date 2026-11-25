# pvp

Players fighting each other (B8.2, first part; design 11): each
map's PvP rule, and who may attack whom there. Gameplay layer; requires `characters` and
`core-world`, takes `factions` as an optional dependency (a character's side). It changes no
combat or targeting code: it answers into characters' relations registry
(`chars.relations.register('pvp.zones', …)`), which every attack asks for every target (basic
attacks, area skills, projectiles and ground zones on each tick) and targeting asks for a
selection. Summons are decided for their owner by the registry.

## Who may attack whom

`relationIn(zone, attacker side, target side)` (src/zones.ts) is the whole rule (the owner's
rules of 16 November, docs/issues-own-game.md item 9):

| Rule                             | Answer                                                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `safe`                           | `friendly`                                                                                                                   |
| `normal`, `contested`, `lawless` | `neutral` when either has no side; else `enemy` when the sides differ, `friendly` when they are the same (your side is safe) |
| `home` (side H)                  | `neutral` when either has no side; `friendly` for one side; `enemy` when the attacker is H; `neutral` when the target is H   |

Name colours (src/colours.ts): attacks and kills turn names pink and red in `normal` zones (and
for the side not controlling a `contested` one); `home` and `lawless` change no colour.
Contested control: every `contestHours` (default 4) the side whose players earned the most EXP
on a contested map takes it (a tie or no EXP keeps the controller), announced to players there;
`controllerOf`, `decideContests`.

A region of a map can carry its own rule (b82f): a region (map editor, Regions) of kind `pvp`
with data `rule` (one of the five) and, for `home`, `side`. Where the attacker and the target
stand under different rules, the stricter answer wins (`strictest`): nobody hits into or out of
a safe corner of a PvP map. The provider answers only for two players on the same space, with
the switch on; otherwise the Characters `relations` setting decides.

## PvP deaths, the kill log and honor

- **Deaths (b82c)**: a player killed by another player outside safe land loses
  `pvpDeathExpPercent` of the usual death EXP loss (default 0: none); a red name loses
  `redDeathExpPercent` instead (default 100: as to a monster, an outlaw penalty). Nothing drops.
- **Kill log (b82d, b82e)**: every such kill is a row of `pvp_kills` (killer, victim, map, rule,
  both colours, honor moved); `killLog(id)` and `recentKillers(id)` (the wanted board's last
  five) read it. The killer is told "You defeated {name}." and the victim "{name} defeated you."
  as chat system lines (chat reads `onNotice`; pvp names no social module).
- **Honor (B8.1b)**: a kill gives `honorPerKill` at full share (victim up to 10 levels lower;
  50% at 11 lower down to 10% at 15, none from 16: `honorShare`); the victim loses
  `honorLossPercent` of that, a red one `redHonorLossPercent`, never below 0.
- **Ranks (B8.1b)**: `pvp.honor_rank` rows (one side or every side, the honor needed); a player
  holds the highest its honor reaches and loses it when honor falls. The rank gives the badge id
  `honor.<rank id>` beside the name (players' badge registry); its look (picture, mark, colour)
  is set in Settings, players, Badges under that id, so each side's ranks look their own.
- **The warning on entering PvP land (B8.2b)**: a chat line when a player's rule turns from safe
  or home to one where the other side can attack (another for lawless), and one on leaving
  (`warnOnEnter`).
- **Damage over time (b82g)**: status-effects holds the damage of a status a player (or their
  summon) put on another player once the two may no longer fight: the target went to safe land,
  the caster left the map or the world. The status runs on; monsters' damage over time is not
  affected.

## Content

- `pvp.zone` (`pvp_zones`, keyed by `map`, under the map's edit lock): `rule` (`safe`, `home`,
  `normal`, `contested`, `lawless`; default `safe`) and `side` (for `home`: the side whose home it is). A map with no row is safe;
  Map properties sets the rule.
- Publish refuses a rule for a missing map, a home with no side and (with factions) a home whose
  side does not exist; without factions, any rule but `safe` publishes with a warning that
  nobody has a side there. `pvp.honor_rank`: the honor ranks (above). A `pvp` region needs a
  known rule, a home its side, and a side that exists.

## Settings

Also `pvpDeathExpPercent`, `redDeathExpPercent`, `warnOnEnter`, `honorPerKill`,
`honorLossPercent`, `redHonorLossPercent` (above).

`enabled` (default on): players can fight each other where a map's rule allows it. Off, no
player can attack another anywhere, whatever the maps say. With it on and no rows, every map is
safe, so a game plays as it did until a game maker picks a rule. While it is on, the Characters
relations setting's player-against-player answer (playerPlayer) no longer applies between two
players on one map: the map's rule decides, and a map with no row is safe. Players and monsters,
and two monsters, keep the Characters settings.

## Client and editor

- The PvP window (client-web `PvpWindow`, key H and the menu): honor, rank and the last 20
  fights (who defeated whom, where, when, honor moved), sent as `pvp.state` on arrival and
  after each kill or death. The character window shows honor and rank. The warning on entering
  PvP land and control news show on screen (`pvp.notice`) as well as in chat.
- The editor's Database, PvP tab: honor ranks in plain fields (name, side, honor needed, badge
  id). The PvP settings read as sentences in Settings, pvp. Each map's rule is in Map
  properties; a region's in the map editor's Regions (kind `pvp`, data `rule`, `side`).

## Not built yet

Duels, guild wars and the siege map (C2, with guilds); the wanted board (B8.2c, after the gold
tax, C4); honor from battlefields and bosses and bought honor up to a middle rank; drops at
death and outlaw penalties beyond EXP and honor (waiting on the owner); the opening's maps
getting their rules.

## Try it

1. Make two sides (Content, `factions.faction`) and a character in each (the `faction.choose`
   command at level 10).
2. Set a map's rule to `normal` in Content, `pvp.zone`, and publish; stand the two on it.
3. Each hits the other; a monster there is still hit by both.
4. Set it to `safe` and publish (players on it switch when the field empties): no player hits
   another, area skills included.
5. Set it to `home` for side 1 and publish: side 1 hits side 2; side 2 cannot hit back.

Tests: `test/zones.test.ts` (the rule), `test/rules.test.ts` (honor shares, ranks, regions),
`test/kills.test.ts` (PvP deaths, the kill log, honor and badges, a safe region, the warning, damage over time across a portal), `test/pvp.test.ts` (with real combat: every rule, area
attacks and ground zones, the switch, a test play of drafts, a publish, a hot reload, parties,
and the publish checks with and without factions).

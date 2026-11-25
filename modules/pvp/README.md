# pvp

Players fighting each other (B8.2; design 11; owner, 24 November): **a map is a PvP map or it is
not**, and who may attack whom there. Gameplay layer; requires `characters` and `core-world`,
takes `mobs` and `npcs` as optional dependencies. It changes no combat or targeting code: it
answers into characters' relations registry (`chars.relations.register('pvp.zones', …)`), which
every attack asks for every target (basic attacks, area skills, projectiles and ground zones on
each tick) and targeting asks for a selection. Summons are decided for their owner by the registry.

## Who may attack whom

`relationIn(zone, a, b)` (src/zones.ts) is the whole rule:

| Rule   | Answer                                                                     |
| ------ | -------------------------------------------------------------------------- |
| `safe` | `friendly`: nobody fights (a village, a town, the tutorial)                |
| `pvp`  | `enemy` for any two different players; `friendly` for a player with itself |

Party and guild members are never enemies on a PvP map (owner, 25 November): pvp asks
characters' `groups` registry, which parties and guilds fill (`party`, `guild`), before it
answers `enemy`, so a party or a guild stays together and everyone else is fair game. The group
check comes before the name colours are read, so a red name cannot be attacked by its own party
or guild, and cannot attack them either (owner, 25 November: "you cant attack red name guild or
party members"); its outlaw hour reaches guards and strangers only.

Name colours (src/colours.ts): on a PvP map an attack turns the attacker's name pink for ten
minutes, and killing a player who was not fighting turns it red for an hour of time online (a
pink victim is mutual combat: the killer stays pink). Safe maps change no colour. Pink rose, red
means an outlaw.

A region of a map can carry its own rule (b82f): a region (map editor, Regions) of kind `pvp`
with data `rule` (`safe` or `pvp`). Where the attacker and the target stand under different
rules, the stricter answer wins (`strictest`): nobody hits into or out of a safe corner of a PvP
map. The provider answers only for two players on the same space, with the switch on; otherwise
the Characters `relations` setting decides.

## Red names and the guards (B8.2b)

A red name is registered as an outlaw with `npcs`' `fighting.outlaws`. A town guard asks that
registry whether a player it sees is an outlaw, and attacks one on sight. The check reads the name
colours kept above, so it follows the same hour of online time: when the red runs out, the player
is no longer an outlaw. With `npcs` off, nothing registers and nothing asks.

## PvP deaths, the kill log and honor

- **Deaths (b82c)**: a player killed by another player on a PvP map loses
  `pvpDeathExpPercent` of the usual death EXP loss (default 0: none); a red name loses
  `redDeathExpPercent` instead (default 100: as to a monster, an outlaw penalty). Nothing drops.
- **Kill log (b82d, b82e)**: every such kill is a row of `pvp_kills` (killer, victim, map, rule,
  both colours, honor moved); `killLog(id)` and `recentKillers(id)` (the wanted board's last
  five) read it. The killer is told "You defeated {name}." and the victim "{name} defeated you."
  as chat system lines (chat reads `onNotice`; pvp names no social module).
- **Honor (B8.1b)**: a kill gives `honorPerKill` at full share (victim up to 10 levels lower;
  50% at 11 lower down to 10% at 15, none from 16: `honorShare`); the victim loses
  `honorLossPercent` of that, a red one `redHonorLossPercent`, never below 0.
- **Ranks (B8.1b)**: `pvp.honor_rank` rows (the honor each needs; no sides any more); a player
  holds the highest its honor reaches and loses it when honor falls. The rank gives the badge id
  `honor.<rank id>` beside the name (players' badge registry); its look (picture, mark, colour)
  is set in Settings, players, Badges under that id.
- **The warning on entering PvP land (B8.2b)**: a chat and on-screen line when a player steps from
  a safe map (or safe region) onto a PvP one, and one on leaving (`warnOnEnter`).
- **Damage over time (b82g)**: status-effects holds the damage of a status a player (or their
  summon) put on another player once the two may no longer fight: the target went to safe land,
  the caster left the map or the world. The status runs on; monsters' damage over time is not
  affected.

## Content

- `pvp.zone` (`pvp_zones`, keyed by `map`, under the map's edit lock): `rule` (`safe` or `pvp`;
  default `safe`). A map with no row is safe; Map properties sets the flag.
- `pvp.honor_rank`: the honor ranks (above).
- Publish refuses a rule for a missing map, and a `pvp` region whose data rule is not `safe` or
  `pvp`.

## Settings

Also `pvpDeathExpPercent`, `redDeathExpPercent`, `warnOnEnter`, `honorPerKill`,
`honorLossPercent`, `redHonorLossPercent` (above).

`enabled` (default on): players can fight each other on maps marked PvP. Off, no player can
attack another anywhere, whatever the maps say. With it on and no rows, every map is safe, so a
game plays as it did until a game maker marks a map. While it is on, the Characters relations
setting's player-against-player answer (playerPlayer) no longer applies between two players on
one map: the map's flag decides, and a map with no row is safe. Players and monsters, and two
monsters, keep the Characters settings.

## Client and editor

- The PvP window (client-web `PvpWindow`, key H and the menu): honor, rank and the last 20
  fights (who defeated whom, where, when, honor moved), sent as `pvp.state` on arrival and
  after each kill or death. The character window shows honor and rank. The warning on entering
  PvP land shows on screen (`pvp.notice`) as well as in chat.
- The editor's Database, PvP tab: honor ranks in plain fields (name, honor needed, badge id).
  The PvP settings read as sentences in Settings, pvp. Each map's flag is in Map properties; a
  region's in the map editor's Regions (kind `pvp`, data `rule`).

## Not built yet

Duels and guild wars (C2, with guilds); the wanted board (B8.2c, after the gold tax, C4); honor
from battlefields and bought honor up to a middle rank; drops at death and outlaw penalties
beyond EXP and honor (waiting on the owner); map rules for the opening's maps; an outlaw check
that survives a module reload of `npcs` alone (the registry is handed over with npcs' state).

## Try it

1. Set a map's rule to `pvp` in Map properties and publish; stand two players on it.
2. Each hits the other; a monster there is still hit by both.
3. Set it to `safe` and publish (players on it switch when the field empties): no player hits
   another, area skills included.
4. Kill a player who has not attacked: the killer turns red, and a village guard (an NPC with a
   Fights section) attacks it on sight.

Tests: `test/zones.test.ts` (the rule and the content migrations), `test/rules.test.ts` (honor
shares, ranks, regions), `test/kills.test.ts` (PvP deaths, the kill log, honor and badges, a safe
region, the warning, red names as outlaws, damage over time), `test/pvp.test.ts` (with real
combat: safe and PvP maps, area attacks and ground zones, the switch, a test play of drafts, a
publish, a hot reload, and the publish checks).

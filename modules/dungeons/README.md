# dungeons

Dungeon maps as instances (design 2.23, B7.2): a copy of a map made on entry for a party, or
for one player alone, with entry limits on the reset clock, a timer, a reward chest for each
player, the way back out, and event commands for instance counters and for counting
monsters. Gameplay layer; requires `core-world` and `characters`; uses `mobs`, `items` and
`inventory` when they are enabled (Review D54). Parties are not a dependency: a party is
`characters.groups.of(character, 'party')`, whoever provides it.

## Content

`dungeons.dungeon` rows (table `dungeons_defs`, numeric `id`):

- `name` (a text key), `map`: the template, a core-world map of kind `instance`. A portal whose
  target is that map is the dungeon's door (the portal's target point is where the player
  arrives). A map is one dungeon at most.
- `min_level`, `max_level` (0: no limit on that side), `party_required`, `min_party` (a party
  of at least this many may start a run) and `max_party` (at most this many are in one run),
  `entry_if` (any condition of the registry).
- `time_limit_s` (0: no clock), `grace_s`, `linger_s`.
- `entry_limit`: `period` (`none`, `day` or `week`, from the reset clock's last reset),
  `count`, and `counts`: `entries` (every run the character started or joined) or `clears`
  (only runs that were cleared: the owner's rule for the weekly limit).
- `boss`: the monster whose death clears the run (0: an event clears it, `dungeons.clear`).
- `exit_map`, `exit_x`, `exit_y`: where the run sends players, a field map and a point (the
  map's spawn when the point is 0). With no exit map, the template map's `return_map`.
- `rewards`: the chest: `gold`, `exp`, `items` and `effects` (the effects of the registry, run
  for each player: a token, a title).

Publish checks: the map exists and is an instance map; a portal leads into it (a warning);
there is an exit; the boss, the chest items, the effects and `entry_if` exist; a dungeon that
needs a party needs a module that provides parties.

## Runs

A run is a copy of the template map (a core-world instance space) for one group: the entering
player's party, or the player alone. Runs live in memory; the table `dungeons_runs` keeps a
line for each (the outcome), and a run still open when the server stopped is closed as `lost`
at the next start.

- **Entering.** core-world's portal route (`addPortalRoute`) sends a player who uses the door to
  the party's copy, made when there is none. The checks run in this order, and the first that
  fails refuses with `portalRefused` and the string key `dungeons.refused.<reason>`:
  `level`, `condition`, `party_required`, `too_small`, `too_big`, then (for a copy that exists)
  `removed` (the player lost the place), `closed` (the run is cleared or over, and the player is
  not in it) and `full`, then `limit`. A refusal costs nothing: the entry is written only once
  the copy is made or joined. Entries run one after another, so two party members at the door
  together make one copy.
- **Joining.** A party member who enters later joins the party's copy. Coming back to a copy
  the player belongs to costs no second entry.
- **Leaving.** The way out is an ordinary portal on the dungeon map to a field map. A player
  who leaves, or whose connection drops, can come back within `grace_s` seconds; away longer,
  the player loses the place in the run (it stays lost: the door refuses with `removed`).
  A character that logs in saved inside a copy (core-world's entry route) goes back into it
  where it stood while it is still open and the place is not lost; else it wakes at the exit.
- **Closing.** A copy with nobody inside for `grace_s` seconds closes (the run is
  `abandoned`). When the time limit ends the run is `timed_out`, and an event can end it as
  `failed`: the players are sent to the exit and the copy closes with its monsters.
- **Dying** puts the player back at the entry hall, the template map's spawn point, while the
  clock runs (a respawn rule in characters).
- **Entry limits.** The daily or weekly count is read from `dungeons_entries` against the
  reset clock. A limit that counts clears counts only the members of a cleared run.

## The clear and the chest

The run is cleared when its `boss` dies in the copy (the standard event `entity.killed`) or
when an event runs `dungeons.clear`. The copy stays open for `linger_s` seconds, so players
can pick up their drops and leave, and closes at once when everyone has taken the way out.

Each member who kept the place gets the chest once: the row in `dungeons_rewards` is written
in the same transaction as the gold and the items, so a clear that is seen twice (the boss and
an event, two processes) pays nothing the second time. Items go to the bag, or by mail when it
is full (inventory's overflow, Review D9 and D48); a member who is out of the copy at the
clear gets the items by mail and the gold; EXP and the effects go to the members inside. A
member that lost the place gets nothing. The player is told the chest with `dungeons.chest`.

## Event commands and conditions

These are kernel commands marked for scripts, so the events module needs no change and the
editor lists them (opening gap 3). They work on the run the event's map space belongs to and
fail the event anywhere else.

| Command                | Does                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `dungeons.counter-set` | Sets an instance counter (`key`, `value`)                                                                                    |
| `dungeons.counter-add` | Adds to one (`key`, `amount`, 1 by default)                                                                                  |
| `dungeons.count-mobs`  | Counts living monsters into a counter: `region` (0: the map), `mob` (0: any kind)                                            |
| `dungeons.clear`       | Clears the run (a puzzle solved): the chests are paid                                                                        |
| `dungeons.fail`        | Ends the run as failed: everyone is sent out                                                                                 |
| `dungeons.set-fog`     | Changes the copy's fog for everyone in it (`color`, `density`, `ground`, `fade_ms`); an empty colour puts the map's own back |

The condition `dungeons.counter` (`key`, `min`, `max`) reads a counter, for a page condition or
an `if`. Counters are the run's: each copy has its own, and they go when it closes. The fog
change is told to everyone inside and to a player who arrives later (`dungeons.fog`).
`mobs.hp` (the mobs module) is the NPC HP condition: a living monster of a kind on the map is
within a percent range.

## Messages

To the client: `dungeons.status` (the name, the state, the time left, how many are in the
run; sent on arrival, on a change and every `statusSeconds`; an empty name when the player is
not in a run), `dungeons.chest` and `dungeons.fog`. The client half
(`@mmorpg/module-dungeons/client`) has the messages and the strings; client-web draws the
name, the clock and the chest (`ui/DungeonHud.tsx`) and applies the fog.

## API

`defOfMap`, `def`, `runOf(spaceId)`, `run`, `list`, `runFor(character, dungeon)`, `inside(run)`,
`clear(run)`, `end(run, state)`, `counter`, `setCounter`, `countMobs`, `setFog`, `chest`,
`exitOf`, `sweep`, `closeAll`, `idle` and `useClock` (tests move time by hand).

## Settings

`statusSeconds` (5) and `sweepMs` (1000). They apply at once when saved.

## Tables

Content: `dungeons_defs`. State: `dungeons_runs`, `dungeons_entries` (one row for each
character in a run: the limits count these) and `dungeons_rewards` (the chests paid). A purged
character's entries and rewards go.

## Not here

Difficulty tiers, party-size scaling, revive limits, boss lockouts, multi-part bosses, raids and
the party finder are B8.4b. A run is not saved across a restart (its players wake at the exit).
The fog changes at once on the client; `fade_ms` is sent for a later fade.

# events

The engine's no-code scripting layer, modelled on RPG Maker MZ (design 2.11; the owner picked
MZ as the model): events placed on maps with pages, page conditions, triggers, switches and
variables in the whole server's and each player's scope, self switches, and the interpreter
that runs command lists within a tick budget. Gameplay layer; requires `core-world`,
`characters` and `movement` (Review D45). Other modules add commands without depending on
events (kernel commands marked for scripts, Review D10); npcs runs an event when an NPC that
names one is spoken to (Review D44).

## Content

- **Events** (`events.event`, the design's `events_map_events`): `name` (a text key for the
  context button: "Check Chest"; empty for a plain "Check"), `map`, `x` and `y` (the middle
  of its square, in pixels; an object's foot is drawn there), `size` (its square, 32 by
  default) and `self_scope`: whom its self switches A to D belong to, `player` (each
  player's own: a chest each player opens once) or `global` (everyone's: a gate opened for
  the whole server). Leased with its map, like portals.
- **Pages** (`events.page`, `events_pages`): `event`, `page` (its number), `conditions`,
  `look`, `solid`, `priority`, `trigger`, `runs_for`, `range` and `commands`.
  - `conditions` (all that are set must hold): `switch` and `switch2` (on), `variable` with
    `variable_min` (at least), `self_switch` (one of A to D on), `item` (carried: inventory's
    condition `inventory.has`), and `when`, any condition of the registry (design 2.12.5:
    quests registers quest state there, B7.1).
  - `look`: `object:<set>/<object>` (an object of a core-world object set: the client's
    atlas has an LPC chest, an open chest, a door and an open door from the repository's
    packs), a sprite written as an NPC's (`sheet:<name>` or paper-doll layers), or empty
    (nothing drawn: a hidden trigger).
  - `solid`: blocks the players it is active for. `priority`: `below` (drawn flat on the
    ground), `same` or `above` (drawn over characters).
  - `trigger`: `action` (the context key, a click or a tap within `range` pixels of its
    square; 0 is the `actRange` setting), `touch` (stepping into its square, or against it
    when solid), `autorun`, `parallel`, or `none` (only an NPC runs it). `runs_for` (autorun
    and parallel): `player` (each player for whom the page is active) or `map` (once, with
    everyone's values only).
  - `commands`: a list of `{ command, params }`, at most 1000.
- **Common events** (`events.common`, `events_common`): a command list not tied to a map. An
  NPC can name one; B6.9 calls them and starts them on a switch.
- **Switches** (`events.switch`, `events_switch_defs`) and **variables** (`events.variable`,
  `events_variable_defs`, with an `initial` value): a name and a `scope`, `player` or
  `global`. Switches start off.

All of it is edited in the editor's generated forms, or in the RPG Maker-style event editor
(B6.9b, below). Publish checks (`events.references`): an event stands inside a map that exists; a
page names an event that exists and a number of its own, a look that reads (an object set
and object that exist), switches and variables that exist and known conditions (an `item`
needs inventory); every command of every list is one a module that is on offers, with good
parameters (a transfer's map exists and the point is on it). An event with no pages, and a
map page that waits on a player's self switch, are pointed out.

## Pages and scopes

The active page is the highest-numbered one whose conditions hold, worked out for each
player apart: a chest one player opened stays shut for another. A player's values are
theirs; the map (`runs_for: map`) sees everyone's only, so a page that needs a player's own
value, an item or a condition about a player is never active for it. Values:

| Scope             | Kept                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------- |
| Global            | `events_state_global` (and self switches in `events_state_self` as character 0), read at start                 |
| Player            | `events_state_player`, `events_state_self`, read as the character enters the world; its events wait until then |
| Test play (B4.8b) | A copy's whole-server values stay in memory with the copy and never reach the live game                        |

A write changes memory at once (the next look at a page sees it) and is saved in order with
that owner's other writes and loads, so a player who leaves mid-save finds it on coming
back. Writes to one value that wait for their save are saved once, with the last value (a
script that sets a variable in a loop writes one row). A write made while the character's
values are being read goes over what the read finds, and a resumed connection keeps the
values in memory (a read would race the writes made meanwhile). Instance scope (one value per dungeon run, design 2.11.2) is the dungeons module's instance counters (B7.2): kernel commands `dungeons.counter-set`, `dungeons.counter-add` and `dungeons.count-mobs` and the condition `dungeons.counter`, which an event uses like any other command and condition.

## On the map

A map space's events are put there on its first tick with a player on it, from the content
version the space runs on (a test play's copy uses the drafts), as entities with a position
(clients get them through movement's snapshot and the interest index). A map nobody is on
does no event work; a stale map loses its events once empty so it can switch versions, and
an event from another version is made again.

- **Solid pages** block each player they are active for through movement's blocker
  (`addBlocker`, Review D45): a door is a wall for a player without its key and open for one
  with it. A square the player already stands in does not block them, so a page that turns
  solid around them never traps them. The client gets the same squares for its prediction.
- **What players see**: `events.info` per player, the first time an event comes into view
  and whenever its page, look or collision changes for them (worked out again every five
  ticks, at once after a value of theirs changed, and when they pick up an item).

## Triggers

- **Action** (`events.act { entity }`, 4 a second): the event on the player's map, its active
  page for them answers the action key, within its range of their feet, alive, no other
  event of theirs running. Refusals come back as `events.refused` with
  `events.error.not_here`, `too_far`, `busy` or `dead`. A page with nothing to run answers
  with nothing (an open chest), and the client offers no button for it.
- **Touch**: once each time the player steps into the square (or against it, when solid);
  standing there does not start it again.
- **Autorun** and **parallel**: started every five ticks while the page is active and not
  running, for the map or for each player on it. A player's autorun holds their other
  events (action, touch) while it runs; parallel runs beside them. Both start again when
  their run ends, until their page goes (a self switch, a switch).
- **NPCs**: a placement that names an event or a common event (npcs) runs it for the player
  in place of the greeting (`runForNpc`); the map event's active page runs whatever its
  trigger. With nothing to run (no page, an empty page, the player busy) the greeting shows.

## The interpreter

One run per list being run (design 2.11.5): its player (or the map), its map space, its
event, and a call stack of lists with program counters. Every tick each run that is not
waiting gets a slice of at most `budget` commands (100), and of scripts that took `scriptMs`
in all (100 ms: a loop of short scripts with no wait cannot hold the server for a hundred
scripts a tick); one with more goes on next tick.
One that used its whole budget `runawayTicks` ticks in a row without waiting is stopped and
logged. Before each slice the run is checked: it ends when its player left the world, the
map or the connection (`left`), died (`dead`), or its event or space went (`gone`). Within a
slice commands run one after another, so an item given and the self switch after it are
never split by a player leaving. A command that fails ends the run (`failed`) and its player
is told why (`events.refused` with the command's words): a chest whose item does not fit in
the bag stays shut.

Commands come from two places:

- **The interpreter's own** (`commands.register(def)`, an optional dependency on events):
  those that wait, prompt or move the program counter. `def` has a `name`, `module`,
  `description`, `params` (zod: checked at publish and before each run of it; the editor
  builds forms from it), `run(ctx, params)` and an optional `check` (more publish checks).
  `run` gives a `Step`: nothing (the next command), `{ wait: ms }`, `{ prompt: true }` (wait
  for the run's player to answer with `events.answer`, read as `ctx.answer` by the next
  command; unanswered after `promptMs` the run ends), `{ goto: index }`, `{ call: commands }`
  (run a list on this interpreter, then come back; 32 deep at most) or `{ end: true }`.
- **Kernel commands marked for scripts** (`contexts` with `script`, Review D10): run once
  with the run as the caller (`caller.script`: run id, source, character, entity, map space),
  so their module needs no dependency on events. A refusal (`ok: false`) fails the run.

Commands in B6.8:

| Command              | Does                                                                                             | Registered by |
| -------------------- | ------------------------------------------------------------------------------------------------ | ------------- |
| `events.wait`        | Waits `ms` milliseconds                                                                          | events        |
| `events.self-switch` | Turns one of this event's self switches on or off, the player's or everyone's as the event says  | events        |
| `events.look`        | Changes this event's look (and `solid`) while its page lasts, for the player or the map          | events        |
| `events.transfer`    | Takes the player to a point of a map (the same map: a step there; a test play stays in its copy) | events        |
| `inventory.give`     | Puts items in the player's bag (the ledger says `event`)                                         | inventory     |
| `inventory.take`     | Takes items out of the player's bag; too few refuses                                             | inventory     |

Added in B6.9 (all registered by events):

| Command                                                                       | Does                                                                                                                                      |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `events.show-text`, `events.choices` (+ `events.when`), `events.input-number` | Messages, a question with 2 to 6 branches, a number kept in a variable                                                                    |
| `events.if`, `events.else`, `events.end`                                      | Conditional branch                                                                                                                        |
| `events.loop`, `events.repeat`, `events.break`                                | Loop and leave it                                                                                                                         |
| `events.label`, `events.jump`, `events.exit`, `events.comment`                | Labels and jumps, stop the whole event, a note                                                                                            |
| `events.call-common`                                                          | Runs a common event, then comes back (`callDepth` deep at most, 32)                                                                       |
| `events.control-switch`, `events.control-variable`                            | Switch on, off or over; variable set, add, sub, mul, div, mod from a number, variable, random range or game data (level, gold, map, x, y) |
| `events.self-switch`                                                          | Now also another event's self switch (`event`)                                                                                            |
| `events.change-gold`                                                          | Gives gold, or takes it (too little fails the run)                                                                                        |
| `events.script`                                                               | The sandboxed script                                                                                                                      |

## Messages

Message commands show their player a dialogue box and wait (`prompt`): the command sends
`events.dialog` and takes the answer in its `resume`. The player answers with
`events.answer`: 0 for text read, the number of the choice, the number entered, or -1 for the
box closed (it ends the talk, or takes a choice's cancel branch). An answer that does not fit
is ignored (`accepts`) and the run keeps waiting; the box closes when the run ends, however
it ends (`events.dialog-close`).

- **Speaker**: the NPC that was spoken to, else the event itself (`speaker: none` for no one;
  `name` replaces its name). client-web draws the speaker's own sprite larger beside the text
  (owner, dialogue-portraits), as in B6.6's greeting box; an event with no sprite shows its
  name only.
- **Text**: a page is a string key (the string table has it in each language) or plain text.
  `{player}`, `{gold}`, `{level}` and `{v12}` (variable 12) are filled in by the server and
  sent beside the text; the client puts them in.
- All messages of one run share one box (`dialogue.add` and `goTo`); a new speaker opens a new
  one.

## Flow

The commands of a branch stand one `indent` deeper than the one that opens it (RPG Maker's
way, which B6.9b's editor draws); the openers move the program counter (`goto`), and the
closers send it on or back. Publish checks the shape of every list: each opener has its
closer in order, the indents are right, a `break` is in a loop, labels are unique and every
jump has its label.

A branch tests a switch, a variable (against a number or another variable), a self switch
(this event's or another's), gold, level, an item (inventory) or any registered condition
(`kind: condition` with `when`: the player's class is `classes.job`, a quest is quests').

## State

Switches, variables and self switches are set in the scope their definition says and the
run's realm, so a test play's whole-server values never reach the live game. A player's value
in a run with no player (a map run) fails the run. Gold goes through characters' gold helper.

## The script command

`events.script` runs JavaScript in a QuickJS sandbox (the `quickjs-emscripten` package, Review
D25). The world is new for each script, with no host access at all except these names, which
mirror RPG Maker MZ:

| Name                                           | Does                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| `$gameSwitches.value(id)`, `.setValue(id, b)`  | Reads and sets a switch                                                   |
| `$gameVariables.value(id)`, `.setValue(id,n)`  | Reads and sets a variable (whole numbers)                                 |
| `$gameSelfSwitches.value(l)`, `.setValue(l,b)` | This event's self switch A to D                                           |
| `$gamePlayer`                                  | Read only: `name`, `level`, `classId`, `x`, `y` (pixels), `gold`, `mapId` |
| `$gameMessage.add(text)`                       | Queues a message page, shown after the script                             |
| `command(name, params)`                        | Queues any event command or kernel command marked for scripts             |
| `log(...)`                                     | Writes to the server log                                                  |

Values a script sets take effect at once (and are saved, once each with the last value, after
the script). Messages and commands it queues run
after it, in order, on the interpreter, so they can wait and prompt. Caps: `scriptMs` of CPU
(an interrupt handler on the clock; 100 ms), `scriptMemoryMb` of memory (8), a small stack, at
most `scriptCommands` queued commands (100), 8000 characters of code. A script that runs over
a cap (an endless loop, a memory bomb) is cut off, logged (`a script was cut off`, with the
reason) and the run fails with a short message to the player; a script cannot catch the
cut-off. There is no `process`, `require`, `fetch`, timer or file, and constructor tricks reach
only the script's own world.

## API

`eventOf(entity)`, `eventsIn(spaceId)`, `entityOf(spaceId, eventId)`, `pageOf(characterId,
entity)`, `mapPageOf(entity)`, `act`, `runForNpc`, `runCommon(characterId, id)`, `runs`,
`answer`, `refresh(characterId?)` (a module whose condition changed for a player: quests),
the values (`switchOn`, `setSwitch`, `variable`, `setVariable`, `selfSwitchOn`,
`setSelfSwitch`; the published definitions say whose they are), the `commands` registry,
the `state` and the `interpreter`.

## Conditions it registers

`events.switch` (`id`, `on`) and `events.variable` (`id`, `min`, `max`): a switch or a variable
as a condition for the player, so an NPC placement's `show_if` or a shop entry can use them
(B7.1b). Every change of a value emits the standard event `events.value-changed`, which npcs
listens to.

## Commands (GM, permission `gm.events`)

`events.set-switch`, `events.set-variable`, `events.set-self-switch` (a character's when the
value is each player's) and `events.runs`.

## Settings

`budget` (100 commands a run a tick), `runawayTicks` (200), `actRange` (32 pixels),
`promptMs` (120 000), `callDepth` (32), `scriptMs` (100), `scriptMemoryMb` (8) and
`scriptCommands` (100).

## Messages

To the client: `events.info`, `events.refused`, `events.dialog` and `events.dialog-close`. From
the client: `events.act` and `events.answer`. The client half (`@mmorpg/module-events/client`, no server code) has the
messages, the strings and `EventClient`, which keeps the events this player sees, finds
the nearest one the action key reaches with no new objects per frame, and hands the dialogue messages on (`onDialog`, `answer`). client-web draws them
(its README, "Map events"). A dialogue message that comes before anything listens (an autorun
starts as the character enters, while the game still loads the map) is kept and given to the
first listener, unless its run closed meanwhile: the player sees the text and the run, which
waits for the answer, goes on (`test/client.test.ts`).

## The event editor (B6.9b)

The editor web app edits all of this like RPG Maker: the **Events** tab lists common events
(a name and a command list), switches and variables (names, scope, where each is used); the
map editor's **Event** and **NPC** tools place events and NPC placements on the canvas (click
to place, drag to move, Shift-click or Delete to remove, double click to open). An event
opens with its pages as tabs (new, copy, delete, earlier and later, which swap page
numbers), each page's conditions (switches, variable, self switch, item, any registered
condition), look (an object of an object set, a sprite, or nothing; with a picture), solid,
priority, trigger and who it runs for, and its command list: an indented list with insert
(a picker grouped Message, Flow, State, Items, Movement, Script and each other module's own
name), edit (a form from the command's parameter schema), copy, cut, paste, delete, move up
and down, undo and redo. A branch is inserted with its closer (a choices command with one
`events.when` for each choice) and moves, copies and deletes whole; changing the number of
choices adds or removes branches. Show Text and Show Choices show a preview of the dialogue
box with the speaker's picture. Dialogue can be a **string key**: "Use a string key" makes
`events.text.page<id>.<n>`, saves the text in the default locale and shows the key, so the
Text panel translates it (`commandTextKeys` finds keys in pages and common events; the
publish check finds a key with no text). Publish problems show on the command they concern
after **Check**. **Test run** starts a test play at the event's tile.

The picker and the forms are driven by `GET /api/events/registry` (`editor.view`): the
interpreter's commands, the kernel commands marked for scripts and every registered
condition, with parameters as form fields (`describeRegistry`), so quests' commands and
conditions appear with no change to the editor.

## Hot reload

The command registry (with other modules' commands), the values, the runs and the touches
go to the new version (`stateVersion` 1); live events stay in the ECS.

## Tables

Content: `events_map_events`, `events_pages`, `events_common`, `events_switch_defs`,
`events_variable_defs`. State: `events_state_global`, `events_state_player` and
`events_state_self` (a purged character's rows go on `character.purged`).

## Not here

Moving events (move routes), region and game-event and schedule triggers, common events
started by a switch, the player freeze and single-user lock options,
timers, and shops, quests and other modules' commands (they register their own).

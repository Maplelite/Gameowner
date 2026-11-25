# npcs

Who an NPC is and where it stands (design 2.12.2, Review D7, D44): NPC definitions and
placements on maps, the idle walk inside an area, turning to the player who speaks to them,
the talk (range checked, rate limited) with the greeting and role buttons, markers over
their heads, and the standard event `npc.interacted`. Gameplay layer; requires
`core-world` and `movement`; uses `events` when it is on (B6.8), and `combat` and `characters`
for guards and escorts (B7.1b, Review D65). npcs depends on no module
that offers a service through NPCs: those register a role here and open their window on
`npc.interacted` (inventory's storage keeper, shops' shopkeeper, mail's mailbox and quests' quest giver).

## Content

- **NPCs** (`npcs.npc`, the design's `npcs_defs`): `name` (a text key), `sprite` (the look,
  written as a monster's in mobs: `sheet:<name>` for a whole LPC sheet, or paper-doll layers
  `layer=part@palette` separated by spaces, as a player looks; empty draws a stand-in),
  `greeting` (a text key; a blank line starts a new page), `roles` (each `{ role, params }`:
  a service a module offers, with that role's parameters), `marker` (`none`, `talk`,
  `in_progress`, `available` or `ready`), `radius` (size in pixels), `speed` (pixels a
  second while wandering), `talk_range` (0: the `talkRange` setting), `talk` (false for an
  animal, a goat or a cat: it is not clickable, opens no dialogue, the server refuses a talk to it
  with `npcs.error.silent`, and it needs no greeting; `npcs.info` carries it), and the two sections of
  B7.1b below: `fight` (null: it never fights) and `escort` (null: it cannot be escorted).
  Schema version 4; older rows read `fight` and `escort` as null (migration
  `0004_npc_fight_escort`) and `talk` as true (`0005_npc_talk`). An animal is an NPC with a
  `sheet:<name>` look, `fight: null` and `talk: false` (the NPCs tab has an "It talks" checkbox). Publish warns when an NPC with `talk: false` has a greeting or roles, and quests refuses one as giver, turn-in or talk step.
- **Placements** (`npcs.placement`, `npcs_placements`): `npc`, `map`, `x` and `y` (pixels),
  `facing` (up, left, down, right), `movement`, `wander_radius`, `path`, `path_mode`,
  `idle_animation` (all below) and `show_if` (a
  condition tree the player must meet to see it and speak to it; B7.1b uses it for NPCs
  that show at a quest step). One NPC can stand on many maps. A placement is part of its
  map: saving one takes the map's lock, as spawners and portals do. Placements are edited
  on the map editor's canvas (the NPC tool: click to place, drag to move, double click for the
  form, Shift-click or Delete removes; B6.9b) or by map and coordinates in the generated form.
  `event` or `common_event` (B6.8, schema version 2; null before): a map event on the same
  map, or a common event, that runs when the NPC is spoken to (below).

Publish checks (`npcs.references`): a placement names an NPC and a map that exist and
stands on the map, its `show_if` is known, a role a module offers has good parameters (a
role no module that is on offers is a warning: it is skipped), the look reads, no role is
listed twice, and an NPC with no greeting and no roles is pointed out. A placement names an
event or a common event, not both; the event exists and stands on the placement's map, the
common event exists; with events off it is a warning (the greeting shows).

## Town guards: the Fights section (B7.1b)

An NPC with `fight` is a combatant (combat's `add`, kind `npc`; with `combat` off it stays a
peaceful NPC). Owner answers: faction-separation, and player-killing-penalties ("town guards
attack red names on sight"). The fields, which the editor's NPCs tab words plainly:

- `level`, `hp`, `attack` (the `attack` stat its weapon type's formula reads), `defense` (the
  `defense` stat) and `weapon` (a `combat.weapon-type`; bare hands when empty). So one damage
  formula works for players, monsters and guards.
- `aggro_radius`: how near an enemy must come before it goes for it.
- `aggro_area` (owner, 7 November; schema version 3, which turns the first form's `fixed_area`
  into it): `around_self` (the default, the old way) is a circle of `aggro_radius` round where
  the guard stands, with the leash. `around_post` is a circle of `aggro_radius` fixed round its
  post; `region` is a core-world region (`aggro_region`: the region number on the map it stands
  on; the radius is not used). A fixed area (the last two) is the limit of a fight: the guard
  stands idle at its post, attacks what its rules allow when it enters the area, follows while
  that stays inside and lets go when it leaves; an enemy near the guard but outside the area is
  not picked, wherever the guard stands. The leash is not used.
- `return_to_post` (default on): when the fight ends it walks back to its post, heals and stands
  idle. Off, it stays where the fight ended, forgets the fight, heals there and stands idle; its
  leash then counts from that spot (a fixed area stays where it was set), and when it dies it
  stands up at its post as ever.
- `attacks`: `monsters` (on by default), `outlaws` (on by default) and `factions` (a list of
  sides whose members are enemies on sight).
- `leash` (how far from its post it chases, with the old area; 0 for no leash, as monsters), `speed` (how fast it runs while it fights or
  walks back) and `respawn_ms` (how long it lies dead).

**Who is an enemy** is `characters.relations`, as for every fight. npcs registers one provider
(`npcs.fighters`): a monster is an enemy of a guard whose `attacks.monsters` is on and of every
escort; a player is an enemy of a guard only when the guard's rules call them one. Everyone else
stays neutral, so a guard never attacks, and cannot be attacked by, a peaceful player. The
rules for players:

- **Outlaws.** `fighting.outlaws` is a registry: a module that makes outlaws (player killing,
  B8.2b) calls `outlaws.register(name, characterId => boolean)`. With nobody registered, nobody
  is an outlaw.
- **Sides.** A player is an enemy when `factions.side` (factions' condition, read through the
  condition registry so npcs names no module) holds for one of the guard's `attacks.factions`.

**What a guard does** (`fighting.ts`; it thinks every `thinkMs`, swings and walks every tick):

- It picks the most threat among valid enemies that hurt it, else the nearest valid enemy
  inside its aggro radius and its leash, and runs at it until the weapon reaches. It hits its
  target first (combat's `basicAttack` with `focus`). Monsters it hits fight back (mobs'
  aggressive monsters also look at guards, see mobs' README); two guards on one target both
  hit it, and the kill is made once.
- A target that dies, hides, stops being an enemy or leaves the map is dropped; with a fixed
  area, so is one that leaves the area, and the next enemy still inside is taken. Past its leash
  (the old area only), or stuck for 1.5 s (that target is then passed by for 5 s), it gives up: it
  forgets the fight (combat's `reset`), walks back ignoring everyone, and at its post is whole
  again (with `return_to_post` off it stays, heals and idles where it is instead).
- A stun or root stops its walking, a flinch holds it, as for monsters.
- Dead, it lies still for `respawn_ms`, then stands up whole at its post (combat's `revive`).
  A fallen guard cannot be spoken to (`npcs.error.fallen`).
- A map nobody is on sleeps: nothing moves there (only escorts, below, still watch their
  player). A guard whose target left with the last player picks up at the next player's first
  think.

## Escorts: the Escort section (B7.1b)

An NPC with `escort` is one a quest step can ask a player to bring to a place. The step
(quests' `escort` objective) says the NPC and the goal; the NPC's section says how it behaves:

- `mode` `follow` (it walks after the player and stops `follow_distance` from them) or `path`
  (it walks `path` and waits for a player farther than `wait_distance`).
- `speed`, `hp` and `defense` (used only when the NPC has no Fights section; with one, its own
  HP and stats count and the escort also swings at monsters in reach, never chasing them).
- `leave_distance` and `left_behind_ms`: the player farther than this, or on another map, for
  this long, has left it behind.

An escort is made by `escorts.start(characterId, { source, key, npc, goal })` (quests call it;
`sync(characterId, source, wanted)` makes a source's escorts match a list, which is what quests
use). It appears beside the player on an open spot, and only that player is sent it as shown
(everyone else gets `shown` false); monsters attack it (they look at it and the relation says
enemy). It ends one of three ways, each told once by a standard event:

- **Arrived** (`escort.arrived`): it is within the goal's radius on the goal map; a follower
  also arrives when the player stands at the goal and it stands beside them. It stays
  `escortLingerMs`, then goes.
- **Died** (`escort.failed`, `died`): it lies `escortBodyMs`, then goes.
- **Left behind** (`escort.failed`, `left_behind`): it goes at once.

A player who leaves the world takes their escorts away with no event, but npcs keeps each as it
stood (`escorts.parked`, by character, source and key: its map, spot, HP, path point and the
time they left). When the asker starts it again (quests do, on the player's return), it comes
back as it was: where it stood, as hurt, as far along its path, not beside the player at full
HP. If the player was away for `left_behind_ms`, is on another map, or is farther than
`leave_distance` from where it stood, it was left behind: `start` answers `failed` and
`escort.failed` (`left_behind`) is sent, so leaving and returning cannot skip the walk or heal it
(the parked list is lost with a server restart, when nobody is left in the world). An escort
whose map has no player still notices that its player is away, so a player who takes a portal
and stays away fails it; a map replaced by a new content version under an escort fails it as
left behind too. `escorts.of(characterId)` lists a player's escorts.

An NPC with an Escort section that merely stands in town (a placement) is not a combatant:
monsters cannot hit or kill it. It becomes one (HP and defense from the section) when a player
starts escorting it.

Publish checks: `escort.mode` path needs a path; a leash shorter than the aggro radius is a
warning.

## Movement and idle animation

A placement chooses how its NPC moves (`movement`, schema version 3; older rows read as
`stand` with radius 0 and `wander` above 0):

- `stand`: it stays at its spot, whatever `wander_radius` says.
- `wander`: the idle walk inside `wander_radius` around the spot (below).
- `path`: it walks `path`, a list of points `{ x, y, wait_ms }` in map pixels, in order, at
  the NPC's `speed` with the same collision as the idle walk, waits `wait_ms` at each point,
  then takes the next. `path_mode` `loop` goes from the last point to the first;
  `back_and_forth` turns round at each end. It first walks from its spot to the first point.
  A point it cannot reach for a second is skipped. When a player talks to it, it stops and
  faces them as the idle walk does, and after the talk it walks on to the point it was heading
  to (a wait that was running keeps running).

`idle_animation` (`stand`, `idle` or `combat_idle`, default `stand`) is the animation it plays
while it is not walking: the stand pose, the idle and the combat stance of the default sprite
definition. A whole LPC monster sheet has only `idle`, and plays that for all three. The server
sends it in `npcs.info` (`idle`) and the client plays it (client-web's `Npcs.idleOf`). The
sprite definition and the LPC sheets have no sit or emote animation yet.

Publish checks for a path (`npcs.references`): `movement` `path` needs at least one point, and
every point must be on the map and open for the NPC's body (`radius`), else the error names the
point: `path point 2 (500, 500) is blocked: the NPC cannot stand there`. The editor draws and
edits paths with its Path tool (see the editor module's README).

## On the map

A map space's NPCs are put there on its first tick with a player on it, from the content
version the space runs on (a test play's copy uses the drafts, B4.8b), at their spot and
facing. A map nobody is on does no NPC work. A map that has a newer version (Review D18)
loses its NPCs once nobody is on it, so it can switch; the next visit brings the new ones.
NPCs are entities with a position and a mover (so clients see them through the interest
index and the snapshot), never combatants: nothing can attack them (guards that fight are
B7.1b, which adds them to combat).

- **Idle walk**: an NPC with `movement` `wander` and a `wander_radius` stands for a random time between
  `idleMinMs` and `idleMaxMs`, then walks to a random open point of its area at `speed`,
  with movement's collision (walls, the map's edge, cliffs with p2d), facing its way. A
  step that would leave the area (sliding along a wall) ends the walk, so it never leaves
  it; a walk blocked for a second ends too.
- **Turning**: spoken to, it turns to the player and stands while anyone speaks to it, and
  `faceMs` after, then walks on; one that stands still turns back to its own facing.

## Talking

`npcs.talk { entity }` (4 a second, a burst of 4; more are dropped). The NPC must be on the
player's map, shown to the player (`show_if`), within its talk range of the player's feet,
and the player alive (combat's `combat.dead` when combat is on). A refusal comes back as
`npcs.refused` with `npcs.error.not_here`, `too_far` or `dead`. Then:

1. the NPC turns to the player and stands;
2. the player gets `npcs.dialogue`: the NPC's name and look (for the portrait), its
   greeting and its role buttons, those of its roles that a module offers now, in the NPC's
   order (a role whose module is off is skipped; one registered with `button: false` is a
   tag, never a button);
3. `npc.interacted` goes out with the player, the map space, the NPC and placement, and
   `roles` (its roles that are offered), with no `role` (quests count a talk, B7.1).

A placement that names an event (B6.8, design 2.12.2): with events on, the talk runs it for
the player in place of the greeting and the role buttons (events' `runForNpc`: the map
event's active page for the player, whatever its trigger, or the common event); the NPC
turns to the player and `npc.interacted` goes out as above, and no dialogue box opens until
B6.9's message commands speak through it. With nothing to run (no page active, an empty
page, the player busy with another event) the greeting shows as usual.

`inReach(characterId, npc)` says whether a player still stands within an NPC's talk range
plus the leave slack, for a window that stays open after the talk ended (shops, B6.7).

A talk to another NPC ends the one before. `npcs.role { entity, role }` chooses a button of
the NPC the player speaks to: checked again (still there, seen, in range, alive, a role it
lists that a module offers with a button; `not_talking`, `no_role`), then `npc.interacted`
goes out with `role`, `roles: [role]` and that role's `params`, and the conversation ends:
the module that offers the role opens its window (inventory: storage, shops: the shop). A refused role ends
it too (the client's box closed when the button was chosen); the player speaks again.
`npcs.close` ends it from the dialogue box. The server ends it, and tells the client
(`npcs.closed`), when the player walks `leaveSlack` past the talk range, changes maps,
leaves the world or dies, or the NPC goes. A closed connection ends its talks at once, even
while sessions keeps a character that just fought in the world.

## Roles, markers and conditions (the hooks other modules use)

- **Roles** (`roles.register({ role, module, label, params?, button?, closed? })`): a service
  a module offers through NPCs. `label` is its button's string key; `params` (zod) checks the
  role's parameters at publish; `button: false` makes it a tag with no button (town guards,
  B7.1b: `withRole(spaceId, 'guard')` finds them). The window a chosen role opens lasts while
  the player stays near the NPC, as a talk does: `closed(characterId)` is called when they
  walk past the talk range and `leaveSlack`, change maps, die, leave, speak to another NPC, or
  the NPC goes (`windowOf(characterId)` says what is open). Register at start, unregister at
  stop (the function returned). inventory registers `storage` (B6.6), quests `quests` (B7.1);
  shops `shop` and mail `mail` follow.
- **Markers** (`markers.register(name, (viewer, npc) => marker | undefined)`): what one
  player sees over an NPC. The highest of the NPC's own marker and every provider's shows,
  in `MARKERS` order (`ready` over `available` over `in_progress` over `talk`). A provider
  whose answers changed calls `markers.changed(characterId?)`. quests registers one (B7.1: ready, available, in progress).
- **Conditions to show**: a placement's `show_if`, evaluated for each player with the
  player's entity and `data` holding `characterId`, `npc` and `placement`. A module whose
  answer changed for a player (a quest step) calls `refresh(characterId?)`; npcs also refreshes
  on its own when the player levels or changes job and when a switch or variable of events
  changes (the standard events `character.leveled`, `class.advanced`, `events.value-changed`),
  so a placement can show only at a level, a job, a switch or a quest step (B7.1b: the
  conditions `characters.level`, `classes.job`, `events.switch`, `events.variable`,
  `quests.state`).

## Messages

To the client: `npcs.info` (which NPC an entity is as this player sees it: id, name, look,
size, talk range, marker, shown, and HP and maximum HP for a guard or an escort; once per sight,
in the replicate phase after movement's snapshot and mobs' info, and again when the marker or
`shown` changes; later HP comes with combat's hit and heal messages, which client-web feeds to
`NpcClient.setHp`), `npcs.dialogue`,
`npcs.closed` and `npcs.refused`. From the client: `npcs.talk`, `npcs.role` and
`npcs.close`. The client half (`@mmorpg/module-npcs/client`, no server code) has the
messages, the strings and `NpcClient`, which keeps the NPCs this player sees, finds the
nearest in talk range with no new objects per frame, and asks to talk, choose and close.
client-web draws them and the dialogue box (its README, "NPCs and the dialogue box").

## API

`npcOf(entity)`, `npcsIn(spaceId)`, `withRole(spaceId, role)`, `npcsOnMap(mapId)` (the
world map's info cards), `talkingTo(characterId)`, `talk(characterId, entity)`,
`chooseRole`, `close`, `end`, `refresh`, `despawn`, the `roles` and `markers` registries,
`fighting` (the guards' brain, relation and `outlaws` registry), `escorts` (`start`, `sync`, `of`,
`drop`), `fightersIn(spaceId)` (the guards and escorts that live, which mobs asks for) and
`dataOf(entity)`.

## Settings

`talkRange` (96 pixels), `leaveSlack` (64), `faceMs` (3000), `idleMinMs` (2000), `idleMaxMs`
(6000), `thinkMs` (200: how often a guard or escort looks around), `escortLingerMs` (4000) and
`escortBodyMs` (3000).

## Hot reload

The role, marker and outlaw registries and the conversations go to the new version
(`stateVersion` 1); live NPCs (guards and escorts too) stay in the ECS and are taken on as they
are. The relation provider is registered again by the new version at start.

## Tables

Content only: `npcs_defs`, `npcs_placements`. Live NPCs and conversations are runtime state.

## Not here

What an NPC says beyond its greeting (events: dialogue with choices, B6.8 and B6.9, which
drive the same dialogue box); shops (B6.7) and quests (B7.1), which register their roles
and markers; per-placement greetings; escorts shared by a party (an escort belongs to one player);
guards that fight with skills (they use their weapon type's basic attack); player killing
and its outlaws (B8.2b registers them).

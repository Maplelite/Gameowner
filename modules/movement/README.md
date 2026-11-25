# movement

Server movement from client input, with collision, cliffs and ramps, a speed check, and
position history for lag compensation (design 2.6, 3.2). Foundation layer; requires
`core-world`; uses `p2d` when it is enabled.

## Input

`movement.input` (client to server) carries the newest snapshot tick the client holds and
every command the server has not acked yet, one per client frame: `seq`, the move vector,
`dtMs` (how long the frame lasted), `facing` (0 up, 1 left, 2 down, 3 right) and the action
bitmask. Repeating unacked commands survives lost frames; the server skips ones it applied.
The session layer binds a connection to its entity with `attach(conn, entity)`.

- Vectors longer than 1 are cut to 1; frames longer than `maxInputMs` (100) are cut. A
  message with more than `maxCommands` (32) commands is a violation and only its newest 32
  are read (B3.1b); the client sends at most 30.
- **Speed check.** Each mover earns input time as real time passes, banking at most
  `slackMs` (500) for lag. A command whose time the client has not earned is refused and
  reported with `conn.reportViolation`; the kernel disconnects repeat offenders. Clients
  that send too many inputs, or claim long frames, therefore move no faster than the
  server's speed.
- Input is applied in the simulate phase at the mover's own speed (`setSpeed`, default
  `baseSpeed` 150 px/s); the last applied `seq` is kept for reconciliation (B3.9). The
  mover's `walks` counts the commands applied that walked (each once, however often it is
  resent): targeting tells the player's own walking from a push (B5.5).
- **Held still.** While a stun or root holds a mover (the condition `status-effects.blocked`
  with `move`), a hit makes it flinch (`combat.flinching`, B5.1c) or it is dead until it
  wakes up (`combat.dead`, B5.9), its input is dropped and acked, so the client snaps back
  to where it stands. Each condition is asked only while its module is enabled.

## Collision

Movers are circles (`radius`, 8 px). `moveCircle` in `@mmorpg/shared` (also used by client
prediction) moves them in short steps, sliding along solid collision cells, the map's edge,
object shapes (`setObstacles`) and, with p2d, cliffs: steps of more than 8 pixel units.
Ramps rise smoothly, and core-world sets the ground height (z) after each move.

- `tryMove(entity, dx, dy, radius?)` moves with collision for dashes and knockback,
  sliding along what stops it. `radius` sizes an entity that is not a mover (combat passes
  its hit size); a mover always uses its own.
- `teleport(entity, x, y)` places an entity with no path and clears its queue and history.
- `returnToTown(entity)` and the effect `movement.return-to-town` (B6.3, the return scroll;
  owner, town-travel: return scrolls to the nearest town, no free teleports): the target
  goes to core-world's `returnPoint`, the spawn point of its map's return map (in the same
  copy during a test play), or its own map's spawn point on a town. Another map is a map
  change; the same map a teleport.
- `setFacing(entity, facing)` turns a mover, and `obstaclesOf(spaceId)` gives a space's
  object shapes: mobs steers monsters with them (B5.6).
- **Blockers** (B6.8, Review D45): `addBlocker((entity, spaceId) => shapes)` adds shapes that
  block one entity and not another; every step of every mover asks each blocker. events
  blocks each player at the event pages solid for them (a door shut for a player without its
  key). It returns the function that removes it. The client's prediction takes the same
  shapes with `MovementClient.setObstacles`, so it stops where the server does.
- Hot reload (`stateVersion` 1): the connections, the shapes and other modules' blockers go
  to the new version; movers stay in the ECS.
- On `map.changed` from another map (a portal) the mover's queue and history are cleared and
  the teleport counter bumped, so the client drops its prediction and takes the new map's
  grid (`MovementClient.setGrid`).

## History and rewind

Each tick records every mover's position. `rewind(entity, ms)` returns where it was up to
`historyMs` (250) ago, interpolated between ticks; combat uses it for hit checks and keeps
no history itself.

## Replication (B3.9)

Each tick, every client that controls an entity gets a `movement.snapshot`: the entities it
can see (kernel interest management, which follows the entity through portals) with
positions in eighths of a pixel and facing. A snapshot is a delta on the newest snapshot the
client acked: only entities that changed, plus the ids gone since. A client that acked
nothing recent gets everything. The snapshot also carries the last input seq applied, the
client's speed and a teleport counter.

`MovementClient` (from `@mmorpg/module-movement/client`, for client-web and bots; no server code) is the client half:

- `input(moveX, moveY, facing, dtMs)` predicts the move at once with the same `moveCircle`
  the server uses; `flush()` sends unacked commands and the ack about once per tick.
- On each snapshot it rebuilds the full state from the delta, starts from the server's
  position for its own entity and replays the commands the server has not applied yet
  (reconciliation). A teleport drops the prediction.
- `remote(id)` draws other entities 100 ms behind the server, interpolated between snapshots.

`SimulatedTransport` in client-core adds latency and loss. The acceptance test runs two bots
at 100 ms round trip and 3% loss each way: each sees the other move without stepping back,
and both settle on the server's position.

# sessions

Entering and leaving the world, and the session rules of design 2.26.2 (Review D28).
Foundation layer; requires `characters`, `core-world` and `movement`. No tables: the kernel's
`character_sessions` holds the one live session per character.

## Messages

| Message            | Way    | Carries                                                                                                                                                         |
| ------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions.enter`   | client | The character picked on the select screen                                                                                                                       |
| `sessions.resume`  | client | The resume token of a dropped connection                                                                                                                        |
| `sessions.entered` | server | Character, entity, map, position, the map's hash (`mapHash`), a fresh resume token, and how long a dropped client may come back with it (`resumeMs`)            |
| `sessions.map`     | server | The character arrived on another map (a portal, a warp): the map, its hash and the position; the client loads it in place, from the device when it has the hash |
| `sessions.refused` | server | A reason (`not_signed_in`, `not_found`, `already_in_world`, `already_online`, `no_map`, `bad_token`, `device_busy`) and a string key                            |

`mapHash` is core-world's hash of what draws the map on the version the character's space
runs on (`WorldApi.mapHash`); the client keeps maps on the device by it (B3.10b).

Sessions closes a playing connection with `idle`, `logged_in_elsewhere`, `one_per_device`,
`replaced` (the same client came back over a new connection) or `test_play_ended` (B4.8b),
each with its string.

The browser imports the messages and strings from `@mmorpg/module-sessions/client`, which
holds no server code.

## Rules

- **Entering.** The connection must be signed in and own the character. The kernel session
  is claimed (a character online in another process is refused), the character loads, and
  it appears on its saved map and position (the map's spawn point when it has none; core-world's
  entry routes may send it elsewhere, B7.2: a dungeon copy it belongs to, or the exit when the
  copy is gone) with a
  mover at its `move_speed` stat. `character.entered-world` is emitted. While it is in the
  world its walking speed follows that stat: each `character.stats-changed` (a buff, a
  passive skill, gear) sets it again (B5.4c).
- **Leaving.** Its position and resources are saved, it leaves its map, the session is
  released and `character.left-world` is emitted with the reason. The presence goes as the
  leave starts, so nothing takes it over midway; an entry before the event is refused with
  `already_online`, and a rejoining client tries again. The character has left when the
  event comes (tests wait for it, not for `presence()` to go).
- **Second device.** A login on another device ends the first session after it saves; the
  first connection closes with `logged_in_elsewhere` and the new one continues from there.
- **One character per device** (owner, 30 October: several accounts, one at a time). Another
  character entering from the same device (`Session.deviceId`, from accounts' device
  cookie), of any account, closes the first connection with `one_per_device`, but only
  once the new entry is certain: a refused entry ends nothing. That character then leaves
  as any dropped client does, combat logout included, so switching does not dodge a fight.
  Entries from one device run one at a time; a second that comes while the first is under
  way (two tabs at once) is refused with `device_busy`. Without a device id there is no
  such rule.
- **Reconnect token.** `sessions.resume` with the token from `sessions.entered` brings a dropped
  client back without the select screen, within `reconnectGraceSeconds` (30) of the drop
  (owner, phone-interruptions: "It can come back in place within 30 seconds"), in a fight
  too: a fighter lingers 10 seconds but the 30 run from the drop. The token belongs to the
  account that played (another account's connection gets `bad_token`), and every entry
  gives a new one. A refusal that passes (`device_busy`, `already_online`) leaves the token
  for the next try. Once back in, the token the client came back with stays good until it
  comes back with the new one: the reply that carries the new one may never reach a phone
  whose link died again. Every other token of the character is spent then. An idle close
  and a login on another device end them; entering again from character select starts a
  new session that can come back like any other. Tokens live in memory, so a restart ends
  them all and the player goes through character select.
- **Coming back over a new connection** (B3.10b). A phone that loses its signal sends no
  close, so the server may still think it is connected when it comes back. A resume with
  the token of the connection still bound takes the character over in place, as after a
  drop: the old connection closes with `replaced`, nothing leaves the world, and
  `character.entered-world` comes with `resumed: true`. The kernel drops a connection that
  sends nothing for `connectionTimeoutMs` (10 seconds), so a dead link also ends on its own.
- **Combat logout.** A character in combat (the `combat.in-combat` condition; never, without
  combat) stays in the world for `combatLogoutSeconds` (10) after a disconnect, then saves and
  leaves. The time counts from the last word from the client: after a lost signal, heard of
  only at the connection timeout, the character already stood still that long (owner,
  phone-interruptions: "it stands still for 10 seconds and can die, then leaves"). Coming back in that time takes over the same entity, and `character.entered-world`
  is emitted again with `resumed: true` so modules can send the new client what they sent
  the first (no `character.left-world` came between).
- **Idle timeout.** No movement or action for `idleTimeoutMinutes` (30) closes the connection
  with `idle`. Coming back after a drop does not reset it: the last input goes with the
  token.
- **Shutdown.** Every character saves and leaves before the kernel flushes and disconnects;
  every test play ends.

## Test plays (B4.8b)

The editor's **Play from here** runs the game on its unpublished drafts, in a private copy
of the world (core-world's copies) that only the person who started it and the staff they
invite can enter. Live players never see it, the live content version and live fields do
not change, and nothing done in it reaches a live character.

| Route (under `/api/sessions`)          | Does                                                                                                                                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /test-plays` `{ map, x, y }`     | Starts a test play at a point of a draft map: the drafts as saved now, a copy, and a test character for you. Answers `testPlay` (id, invite `code`, your `characterId`, `start`) and `issues`, every problem publish would find |
| `POST /test-plays/:id/join` `{ code }` | Joins with the invite code: a test character of your own in the same copy. A wrong code or an ended test play is 404 `not_found`                                                                                                |
| `GET /test-plays`                      | The test plays you are in                                                                                                                                                                                                       |
| `DELETE /test-plays/:id`               | Ends your test play (403 `not_owner` for one you joined)                                                                                                                                                                        |

Each needs `editor.play` (designers and publishers by default; players and moderators do
not have it), the app's own page for changes (403 `bad_origin`), and answers carry
`cache-control: no-store`. Refusals: `no_map` (not in the drafts), `bad_spot` (outside the
map), `spot_blocked` (in a wall), `map_invalid` (its layers do not load), each with
`messageKey` `sessions.test_play.<code>`.

- **Drafts.** A test play reads the drafts once, as saved when it starts (the content
  registry's `draftSnapshot`); a draft that does not fit its schema is left out and listed.
  It plays even when publish would refuse the drafts. Maps, layers, regions, portals,
  tilesets and objects come from the drafts; other content (skills, stats, classes,
  sounds) is the published version for now.
- **Test characters.** Each tester plays a character made for the test play (characters'
  `createTest`): the starting kit, the first look of each kind, at the start point; it
  enters with `sessions.enter` as any character does and lands in the copy. Its own row
  saves as usual and goes when the test play ends. A test character whose test play is
  gone enters nowhere (`not_found`).
- **Start spot.** In pixels; a fraction counts as the pixel it is in. It must be inside the
  map and off its walls, or the start is refused (`bad_spot`, `spot_blocked`).
- **One per person.** Starting a new test play ends your last one, once the new one can
  start: a refused start leaves the last one running. A test play is not play
  in the live world: entering one does not end your live character on the same device,
  and a live entry does not end it.
- **Ending.** Stopped, `testPlayIdleSeconds` (300) after the last tester left (a dropped
  tester comes back within the grace window as anyone does), or at shutdown. Its players'
  connections close with `test_play_ended`, the copy closes and its test characters go.
  An entry or a join still under way is refused (`not_found`) and leaves nothing behind.
  While a test play is open its characters stay, also for a tester who stepped out:
  every half minute the sweep tells characters they are in use (`keepTests`). Characters
  a stopped server left behind go at the next start (and every 10 minutes).
- **Audit.** `sessions.test-play.started`, `.joined` and `.ended`, by `account:<id>`.
- **The game client** opens with `#test-play=<id>.<code>`, joins once signed in, plays the
  test character and shows a banner while it lasts.

Maintenance mode (`server.maintenance { on }`, only configured roles may log in) and tick
overload shedding (logins pause and `shed` systems are skipped in the configured order) are
kernel features configured in the server config.

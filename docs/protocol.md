# Wire protocol

Binary WebSocket protocol (design 2.6, 2.8). It is platform-independent: the browser,
PC and Android clients and the headless bot all speak it through `@mmorpg/client-core`.
Source: `packages/shared/src/protocol.ts`.

## Transport

- One WebSocket at `/ws` on the server's HTTP port. Binary frames only; a text frame is a
  protocol violation.
- Maximum frame size: 64 KiB (`maxPayloadBytes`).
- All integers are little-endian.

## Frame

Every WebSocket message is one frame holding one or more messages.

| Field    | Type     | Notes                                                  |
| -------- | -------- | ------------------------------------------------------ |
| version  | u8       | `PROTOCOL_VERSION`, currently 1                        |
| flags    | u8       | Reserved, 0                                            |
| count    | u16      | Messages in this frame, at most 1024                   |
| messages | repeated | `u16 typeId`, `varuint length`, `length` payload bytes |

The server sends at most one frame per connection per tick, after the replicate phase.

## Type ids

Ids 0 to 15 are reserved for the core. Module messages get ids from 16 upward, assigned by
the server when a module registers them. The client learns the table from `core.welcome`.
A module that is hot-reloaded keeps its ids, so connected clients stay valid.

| Id  | Name            | Direction        | Payload                                                                                                                          |
| --- | --------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 0   | core.hello      | client to server | `u16 protocolVersion`, `u32 clientBuild`, `u32 contentVersion`, `string token`                                                   |
| 1   | core.welcome    | server to client | `string sessionId`, `u32 contentVersion`, `u8 tickRate`, `u16 worldId`, `u16 channelId`, `array<{u16 id, string name}> messages` |
| 2   | core.disconnect | server to client | `string reason`, `string messageKey`                                                                                             |
| 3   | core.ping       | client to server | `f64 t` (client clock, ms)                                                                                                       |
| 4   | core.pong       | server to client | `f64 t` (echoed), `f64 serverTime`                                                                                               |
| 5   | core.updated    | server to client | `u32 contentVersion`, `u32 minClientBuild`                                                                                       |

`core.updated` is the design's `content.updated` (2.26.4, B3.10b). The kernel sends it to
every connection when content is published or rolled back, and when the settings screen
changes the oldest client build allowed. The client takes new strings at once and the rest
at the next map change (maps by their hash); a build below `minClientBuild` shows a refresh
prompt and plays on until the player refreshes. A client that does not know id 5 ignores it.

## Value encodings

Module payloads are built from the codecs in `@mmorpg/sdk` (`c.*`):

| Codec                                   | Encoding                                             |
| --------------------------------------- | ---------------------------------------------------- |
| `u8`, `u16`, `u32`, `i32`, `f32`, `f64` | Fixed width                                          |
| `varuint`                               | Unsigned LEB128, up to 2^53                          |
| `bool`                                  | u8, 0 or 1                                           |
| `string`                                | varuint byte length, then UTF-8                      |
| `bytes`                                 | varuint length, then bytes                           |
| `position`                              | i32 of the pixel value times 8 (1/8 pixel precision) |
| `array(x)`                              | varuint count, then items                            |
| `optional(x)`                           | u8 present flag, then the value                      |
| `object({...})`                         | Fields in declaration order, no names on the wire    |

## Handshake

1. The client opens the socket and sends `core.hello` as the first message.
2. The server checks the protocol version and the minimum client build, then calls the
   auth hook (implemented by the accounts module) with the token. With no auth hook, the
   connection is anonymous.
3. The server replies with `core.welcome`. Only then may the client send module messages;
   anything else before the welcome closes the connection with `handshake_required`.
4. No hello within 10 seconds closes the connection with `handshake_timeout`.

## Staying connected (B3.10b)

- The server drops a connection that sends nothing for `connectionTimeoutMs` (10 seconds;
  env `CONNECTION_TIMEOUT_MS`, the settings screen; 0 never). It ends the socket at once
  instead of waiting for a closing handshake a dead phone never sends, so the session layer
  hears of the drop. `core.connection.closed` says how long the client had been silent
  (`silentMs`), and sessions count that toward the combat logout time: a fighter whose
  phone lost its signal stands still 10 seconds in all, not 10 more after the timeout.
- `GameClient` pings when it sent nothing for `keepAliveMs` (default 4 seconds; the browser
  uses 3), also when a frame arrives, since a tab in the background runs timers rarely. A
  ping is not input: the idle timeout does not see it.
- With `silenceMs`, the client gives up on a server it heard nothing from for that long (the
  browser uses 8 seconds) and its close listeners hear `timed_out` at once.

## Disconnect reasons

`core.disconnect` carries a stable reason code and a localized string key
(`core.disconnect.<reason>` unless a module chose another). The WebSocket then closes with
code 4000.

| Reason                                          | When                                            | The client comes back |
| ----------------------------------------------- | ----------------------------------------------- | --------------------- |
| `client_outdated`                               | Client build below `MIN_CLIENT_BUILD`           | No: refresh prompt    |
| `protocol_mismatch`                             | Wrong protocol version                          | No: refresh prompt    |
| `auth_failed`                                   | The auth hook refused the token                 | No                    |
| `logins_closed`                                 | The server is shutting down                     | Yes                   |
| `maintenance`                                   | Maintenance mode, and the role may not log in   | Yes                   |
| `server_busy`                                   | Logins pause under overload                     | Yes                   |
| `handshake_required`, `bad_handshake`           | Handshake errors                                | No                    |
| `handshake_timeout`                             | No hello in time                                | Yes                   |
| `timed_out`                                     | Nothing heard for `connectionTimeoutMs`         | Yes                   |
| `protocol_violation`                            | Too many violations (see below)                 | No                    |
| `too_many_connections`                          | Too many from one address (see below)           | No                    |
| `shutdown`                                      | Graceful shutdown                               | Yes                   |
| `idle`, `logged_in_elsewhere`, `one_per_device` | The sessions module ended play (its README)     | No                    |
| `test_play_ended`                               | A test play from the editor ended (B4.8b)       | No                    |
| `replaced`                                      | The same client came back over a new connection | (an old connection)   |

"The client comes back" is `REJOIN_REASONS` in client-core (B3.10b): after those, and after
a socket that just ends (`closed`), the client tries again on its own with a new ticket
and the resume token, one try at a time, with waits that double up to 8 seconds, each a
random time between half of it and all of it, until it is back in or the server's window
(`resumeMs`) is over, offline or not. Any other reason, a module's own included (a kick),
ends play. `too_many_connections` is not tried again: the gateway counts every try from
the address, so trying again would keep it refused.

## Validation and rate limits

The core checks framing and rate limits only; the module that owns a message validates its
content (design 2.9.3). Server config sets the limits (`packages/core/src/config.ts`).

- **Per message type.** A token bucket per connection: the message's own `rateLimit`, or
  `defaultRateLimit` (30 per second, a burst of 60). Every built-in client message sets its
  own (`tests/integration/security-audit.test.ts` checks). Ping is limited to 2 per second.
- **Per connection.** One more bucket over every module message type together,
  `connectionRateLimit` (100 per second, a burst of 200), so a client cannot use every
  type's limit at once.
- **Per address.** New connections from one remote address are limited by
  `connectRateLimit` (5 per second, a burst of 20) and at most `maxConnectionsPerAddress`
  (64; 0 is no cap) are open at once. Over either, the socket is closed with
  `too_many_connections` before the handshake.
- **From the environment.** Each limit has an env variable for production (`main.ts` reads
  them with `configFromEnv`): `MAX_VIOLATIONS`, `FLAG_VIOLATIONS`,
  `VIOLATION_DECAY_PER_SECOND`, `MAX_CONNECTIONS_PER_ADDRESS`, and the rate limits as JSON
  (`{"perSecond":5,"burst":20}`) in `DEFAULT_RATE_LIMIT`, `CONNECTION_RATE_LIMIT` and
  `CONNECT_RATE_LIMIT`.
- **Behind a proxy.** `trustProxy` (env `TRUST_PROXY`, default 0) is how many proxies in
  front of the server to trust for the client address in `X-Forwarded-For`, for HTTP and the
  WebSocket alike. Behind one TLS proxy it is 1; otherwise every player would share the
  proxy's address.

A message over a limit is dropped: the action never happens, so a flooding client is
slowed to the limit. Each malformed frame, unknown or server-only type id, undecodable
payload, rate-limited message and `conn.reportViolation` from a module adds 1 to the
connection's violation score. The score falls by `violationDecayPerSecond` (0.5), so an
honest lag burst fades. At `flagViolations` (10) the connection is flagged for staff
(`core.flood` when mostly rate limits, else `core.violations`; the `core.connection.flagged`
event, which the security module stores), once until its score falls below half of that. At `maxViolations` (20) it is flagged again,
closed with `protocol_violation` and logged. Once signed in, all of an account's
connections share one score, kept after they close until it fades, so neither reconnecting
nor opening a second connection starts clean. Nothing is banned automatically.

Modules flag a suspicion that must never disconnect (lag does it too), such as a long streak
of early casts, with `conn.flag(kind, detail)`. `core.connection.closed` carries the
disconnect reason, or `closed` when the client went away.

HTTP routes may declare a `rateLimit` too. A public route counts per address, whatever
session cookies come with the request, and before the session is looked up. A route that
needs a session counts per account; tries without a valid session count per address, so
made-up cookies get 429 too. Over it the answer is 429 `{ error: 'rate_limited',
messageKey: 'core.http.rate_limited' }` with `Retry-After`. The config `routeRateLimits`
(env `ROUTE_RATE_LIMITS`, JSON by `METHOD /api/<module><path>`) replaces a route's own
limit, for a school behind one address or a load test.

## Dispatch timing

Module messages are queued on arrival and handed to their handlers at the start of the
input phase of the next tick, so every handler runs inside the deterministic tick order.

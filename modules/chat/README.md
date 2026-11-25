# chat

The only module that carries messages (design 2.14.2, B7.3): the map, world and whisper
channels, system notices, a channel per group kind (party, guild, faction), channels and
slash commands other modules add, rate limits and flood checks, the word filter, GM mutes,
recent history for players who join, and the bubbles over the speaker's head. Social layer;
requires `characters` only (Review D4), so a game of the foundation modules and chat is a
chat-room game (design 2.9.5; `test/chat-only.test.ts`).

## Channels

| Channel    | Who hears it                                                                   | Pace (settings)           | History |
| ---------- | ------------------------------------------------------------------------------ | ------------------------- | ------- |
| `map`      | Everyone on the speaker's map space (a test play's copy is a space of its own) | 1 a second, 5 at once     | Yes     |
| `world`    | Everyone in the world (players and test play characters apart)                 | 1 per 10 s, 2 at once     | Yes     |
| whisper    | One player by name, while online; the sender sees it back ("To Ana")           | 1 a second, 5 at once     | No      |
| `system`   | The server's notices; nobody speaks there                                      |                           | No      |
| a group    | The members of the speaker's group of that kind (online ones)                  | `group`: 1 a s, 5 at once | No      |
| a module's | Whoever the module's `audience` names                                          | its own, else `group`     | No      |

- **Map lines** carry the speaker's entity: the client draws a bubble over its head for
  `bubbleMs` (6 s; owner, overhead-and-damage-numbers: MapleStory style).
- **Whispers** go by character name, in any case, to a player with an open connection
  (offline mail is B6.4): otherwise `chat.error.offline`. `/r` answers whoever whispered
  last. Each whisper is logged in `chat_whisper_log` for reports (B7.4b) and deleted after
  `whisperLogDays` (30; design 2.26.7).
- **Factions** (owner, faction-separation; B8.1): whispers are shared across the two sides, so
  friends on different sides can still talk. Lines in the map, world and group channels reach
  only the speaker's own side, except in shared land: `factions` registers a guard of kind
  `chat` with characters (chat names no faction; the `separated` setting of factions lists
  the kinds). Faction chat is just the `faction` group channel (Review D4); parties, guilds,
  trades and mail stay within a side in their own modules.
- **Test plays** (B4.8b): a test play's characters hear only each other in world chat and
  group channels and whisper only each other; the live world never hears them.

## Group channels (Review D4)

Every group kind in characters' group registry (`characters.groups`) is a channel, with no
dependency between chat and the module that provides it: parties register `party` (B7.5),
guilds `guild` (B7.7), factions `faction` (B8.1). A player in a group of that kind sees the
channel in the chat box and may speak there; its members hear it. The `groupChannels`
setting gives each kind its slash command and colour (`/p`, `/g`, `/a`, `/f` by default; a
kind not listed gets `/<kind>`). When a group comes or goes, the module emits its standard
event (`party.joined`, `party.left`, `guild.joined`, `guild.left`, `faction.changed`), and
chat sends the player's channel list again; a module with no such event calls
`refresh(characterId)`.

## What other modules can add

- **Channels**: `channels.register({ id, module, label, color, command?, rateLimit?,
joined?, canSpeak?, audience })`. `audience(speaker)` names the characters who hear (a range
  is the module's to work out from `speaker.spaceId` and `speaker.entity`); `canSpeak`
  returns a `ChatRefusal` or null. Ids `map`, `world`, `whisper` and `system` are chat's.
- **Slash commands**: `commands.register({ name, aliases?, module, usage, permission?,
run })`. `run({ speaker, args, say, reply })`: `say(channel, text, { to?, emote? })` speaks
  as the player (mute, pace, filter and length apply), `reply(key, params)` answers the
  player alone with a system line; throw a `ChatRefusal` to refuse. A command with a
  `permission` exists only for players whose roles grant it: everyone else gets "there is no
  command", and `/help` lists only what the player may use.
- **Notices**: `notice(to, key, params)`: a string key to some characters, to a map space
  (`{ spaceId }`), or to everyone (`'all'`).
- **Hooks for reports and blocks (B7.4, B7.4b)**: every line has an id and the speaker's
  character id (`chat.line`); `lineById(id)` and `recent({ characterId?, channel?,
spaceId? })` give the last 1000 lines said (memory only). Blocks come from characters'
  guards: a line is not delivered (nor shown as history) to a player whose guard refuses
  `guards.check(sender, listener, 'chat')`, and a whisper is refused when
  `guards.check(sender, target, 'whisper')` says no (friends registers its block list as a
  guard, B7.4). With no guard, everything is allowed.

## Slash commands built in

| Command                                       | Does                                                 |
| --------------------------------------------- | ---------------------------------------------------- |
| `/w name message` (`/whisper`, `/tell`, `/t`) | Whispers                                             |
| `/r message` (`/reply`)                       | Answers the last whisper                             |
| `/me action`                                  | An emote on the map: `* Ana waves`                   |
| `/help` (`/h`, `/?`)                          | The commands and channel commands the player may use |
| `/map`, `/world`, `/p`, `/g`…                 | Speaks in that channel                               |
| `/mute name minutes reason`                   | GM (`gm.chat`): mutes the player's account           |
| `/unmute name`                                | GM: ends a mute                                      |

A line starting with `/` is always a command, whatever channel the player picked.

## Moderation

Each line goes through, in order: the mute; the length (`maxLength`, 120 letters, a letter
beyond the basic plane counting once); the channel (it exists, the player may speak there);
the channel's pace for that player (a token bucket per channel); the repeat check (the same
line, in any case, more than `repeatLimit` times in `repeatSeconds`); the word filter. The
text is cleaned first: NFKC (one spelling for look-alike forms, as names have), no control
or direction marks, runs of spaces as one.

- **Floods** reuse the gateway's flood score (security, B3.1b): `chat.say` has its own rate
  limit at the gateway (3 a second, 6 at once), and messages past it count as violations,
  which flag the connection `core.flood` for staff and close it at the maximum. Within that,
  chat's own paces refuse politely (`chat.error.too_fast` with the wait); a player refused
  `floodFlag` (10) times in a minute is flagged `chat.flood` once (security stores it). A
  flag never mutes: a GM decides. A client sending absurd sizes (over 2000 characters) is a
  violation.
- **The word filter** is content: `chat.word` rows the editor edits (`word`, `action`
  `mask` or `block`, `match` `word` or `part`). Masked words become `*` per letter; a
  blocked word refuses the line (`chat.error.filtered`). A `word` match needs no letter or
  digit on either side, so a name holding it is left alone. Words are matched as plain text
  (signs are signs), compiled once per content version. Publish refuses one word twice.
- **GM mutes** (`chat_mutes`, one per account, so another character of the account is
  muted too): the slash command or the console commands `chat.mute { name, minutes,
reason? }`, `chat.unmute { name }`, `chat.mutes`. A muted player cannot speak in any
  channel or whisper, but reads everything; it is told for how long. Each mute and unmute
  is in the audit log (`chat.mute`, `chat.unmute`, by the GM's account), and so is
  `chat.announce { text }` (a system line to everyone). Ended mutes are swept every hour.
- **Ages** (owner, minimum-age): players are 13 and up with no further limits, so there is
  no separate chat mode for younger players.

## History

The last `historyLines` (20) lines of each map space and of the world, no older than
`historyMinutes` (10), are kept in memory and sent to a player who enters the world (the
world's and its map's) or arrives on another map (that map's), as `chat.history`, without
lines from senders the player blocks. Whispers are never history. A map space's lines go
when the space closes.

## Messages

| Message         | Direction | Payload                                                                                                 |
| --------------- | --------- | ------------------------------------------------------------------------------------------------------- |
| `chat.say`      | client    | `channel`, `to` (a whisper's target), `text` (3 a second, 6 at once)                                    |
| `chat.line`     | server    | `id`, `channel`, `from`, `name`, `entity` (map), `to` (whisper), `text`, `key`, `params`, `emote`, `at` |
| `chat.history`  | server    | Recent lines for a player who joins                                                                     |
| `chat.channels` | server    | The player's channels (id, label, colour, command, may speak), `maxLength`, `bubbleMs`                  |
| `chat.refused`  | server    | A string key and its parameters                                                                         |

The `./client` entry has the messages, the strings and `ChatClient` (each line once, history
in time order, the channels, `say`), for client-web.

## Tables

`chat_words` (content), `chat_mutes`, `chat_whisper_log`. A purged character's whispers
(either side) and mute go with `character.purged`; an account's mute with `account.purged`.

## Client (client-web)

A chat box at the bottom left above the HUD bar on a computer (Enter to type, Enter to send
and give the keys back, Escape to leave; tabs; a channel picker; colours per channel; a
speaker's name clicked starts `/w name `), bubbles over speakers' heads for live map lines,
and on a phone the Chat button in the world bar opening a phone-sized window. Keys
typed in the box are text, never game actions. See the client-web README, "Chat".

## Tests

`test/chat.test.ts` (each channel, whispers to the offline, /r, group channels, a module's
channel and commands, GM-only commands, notices, test plays apart, paces and repeats, the
flood flag and the gateway's flood score, mutes across channels, characters and time, the
audit, the filter, lengths and cleaning, blocks, history, purges), `test/chat-only.test.ts`
(the done-when's chat-only game), `test/text.test.ts`, `test/client.test.ts`,
`packages/client-web/test/chat.test.ts`, `tests/e2e/chat.test.ts` (two players on PC with a
bubble and a whisper, and a phone).

## In the player menu (B7.6b)

The player menu's Whisper entry (`chat.menu.whisper`) fills the chat input with `/w name ` and
focuses it; sending it is the usual whisper, so a block still stops it.

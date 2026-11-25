# guilds

Players' guilds (design 2.14.5 and 16, B7.7; this is its first block): a guild is founded,
players are invited and join, leave, are removed by a higher rank, and the master disbands
it. Social layer; requires `characters`; `chat`, `factions`, `players`, `classes` and `inventory` are
optional and depend on nothing from here (Review D84 gives it `players` and `classes`). With
`inventory`, founding tells it the founder's gold changed, so the client shows the fee taken.

## Owner's rules

- **guild-growth**: a new guild has `startSlots` places (10); the master buys `slotStep` more
  (5) at a time up to `maxSlots` (100), each purchase `slotFee` (100,000) gold times how many
  were bought before plus one (b77e).
- **faction-switching**: a member who changes side leaves a guild of the old side; a master
  passes the guild on as when deleted (b77d).
- **faction-separation**: guilds stay within a side. A guild's side is its master's (design 06):
  with factions loaded, an invite to a player the master's side may not invite
  (`factions.allows(master, target, 'guild.invite')`) is refused `wrong_faction`, before the
  block guard, so the refusal says why.
- **character-names**: guild names follow the game's name rules (`characters.name-rule`: the
  reserved words, the GM prefix and blocked words), with their own length and letters.
- **worlds**: guilds are per world (`game_id`); names are unique in a world without case.

## Membership

- `create(me, name)`: refused `off`, `test_play` (a test play's character founds nothing),
  `in_guild`, `level` (`minLevel`), `name_invalid` (trimmed and NFKC-normalised; `nameLength`
  letters and digits with one space between words; the game's name rules), `name_taken` (no
  gold is taken), `fee` (`createFee`, taken with the rows in one transaction). The founder is
  rank 1, the master.
- `invite(from, name)`: refused `off`, `no_guild`, `not_found` (no such character, or a test
  play's on either side), `self`, `not_allowed` (rank above `inviteRank`), `offline`,
  `wrong_faction`, `blocked` (characters' guards, kind `guild.invite`: friends' block list),
  `in_guild`, `full` (`slots`), `already_invited`. Invites last `inviteSeconds` and live in
  memory only.
- `accept(me, id)`, `decline(me, id)`: only the invited player ends an invite; on accept
  everything is checked again (`invite_gone`, `inviter_away`, `in_guild`, `full`, the side and
  the guard). A member who joins is rank 5.
- `leave(me)`: refused `master_leaves` for a master while anyone else is in the guild; a master
  alone ends the guild.
- `kick(me, target)`: refused `not_member`, `not_allowed` (rank above `kickRank`), `outranks`
  (the member's rank is not below the remover's).
- `disband(me, name)`: the master only (`not_allowed`); the guild's name typed again, without
  case (`confirm_name`). Every member leaves, the rows go, the log keeps `disbanded`, and the
  name is free.
- A character deleted or purged leaves its guild: a master passes rank 1 to the member of the
  best rank, then the longest in (log `master`); a guild left empty ends. A purge also deletes
  every log line naming the character. The tables are mended alone (a guild written behind
  the running server too), then the guild is read again.
- Ranks are strings (`guilds.rank.1` Master, `.2` Jr. Master, `.3` to `.5` Member); a guild
  can name its own (b77c).

## Ranks, rights and the notice (b77c)

- Rights (`rights.ts`): invite, kick, promote, notice, symbol, skills, one bit each; the master
  has all. A guild's rights are the game's defaults (from `inviteRank`, `kickRank`,
  `promoteRank`, `noticeRank`; symbol and skills the master's only) until its master sets them.
- `setRank(me, target, rank)`: the promote right; refused `outranks` (the target's rank is not
  below mine), `bad_rank` (not 2 to 5, or not below mine).
- `handOver(me, target)`: the master only; the target becomes rank 1, the master rank 2, in one
  transaction (log `master`). A master may then leave.
- `setRanks(me, names, rights)`: the master only; five names ('' keeps the game's; rank 1's is
  always the game's), each 1 to 16 letters and digits through the game's name rules
  (`rank_name_invalid`); rank 1's rights stay all.
- `setNotice(me, text)`: the notice right; one line, at most `noticeLength` (`notice_long`),
  through chat's word filter as mail is (`notice_blocked`, masked words masked). Told to the
  guild as news.

## Places (b77e) and the master away (b77d)

- `buySlots(me)`: the master only; refused `max_slots`, `slot_fee` (the gold is taken with the
  row in one transaction).
- `checkAway()` (every hour and at start): a master not in the world whose last entry is older
  than `awayDays` (30; 0 never) passes rank 1 to the member of the best rank, then the longest
  in, who entered within that time (log `away`, news `master_away`); with none, nothing
  changes. A character never entered (no last entry) is not away.
- `faction.changed` with a previous side: the member leaves (as `deleted`), news `side`.

## Notices and announcements

A refusal of a player's own action comes back as `guilds.notice` with `refused: true`, or,
for a slash command, as the command's reply. News (founded, invited, joined, left, removed,
disbanded, declined) goes to the characters it concerns as a chat system line when chat is
on, and as `guilds.notice` with `refused: false` when it is not, never both. Every join emits
`guild.joined` and every leave, removal and disband `guild.left`, so chat shows and hides the
guild channel.

## What other modules see

- characters' group kind `guild` (`{ id, members }`, away members too; none while off): chat's
  guild channel (`/g`), combat's `guild` aim and targeting's `guild` filter.
- players' fact `guild` (the guild's name; none while off): the second line under a name tag
  and the profile.
- The api (`GuildsApi`): `guildOf(id)` (`{ id, name, slots, rank, members }`), `all()`,
  `create`, `invite`, `accept`, `decline`, `leave`, `kick`, `disband`, `latestInvite(to)`,
  `idByName(name)`.

## Chat commands

`/gcreate name` (alias `/gfound`), `/ginvite name`, `/gaccept`, `/gdecline` (the newest
invite), `/gleave`, `/gkick name`, `/grank name rank`, `/gmaster name`, `/gnotice text`,
`/gdisband name` (the guild's name typed again).

## Messages

To the client: `guilds.state` (the switch, the guild, the player's rank, places, the ranks
that may invite and remove, the founding fee, level and name length, and each member's name,
level, job name key, rank and whether in the world; `id` 0 for none), sent on entering, to
every member in the world when the guild changes (a level or presence change at most every
500 ms) and to everyone when the settings change; `guilds.invited`, `guilds.invite-gone`,
`guilds.notice`. From the client, each with its own pace: `guilds.create`, `guilds.invite`,
`guilds.accept`, `guilds.decline`, `guilds.leave`, `guilds.kick`, `guilds.disband`,
`guilds.rank`, `guilds.master`, `guilds.set-notice`, `guilds.ranks`, `guilds.buy-slots`. The
state also carries the notice, the rank names, each rank's rights, and the next purchase of
places (its size, price, 0 at the most, and the most).

## Settings

`enabled` (on), `minLevel` (10), `createFee` (50,000 gold), `startSlots` (10), `slotStep` (5),
`maxSlots` (100), `slotFee` (100,000), `noticeLength` (200), `awayDays` (30), `inviteSeconds`
(60), `nameLength` (3 to 16), `inviteRank` (2), `kickRank` (2), `promoteRank` (2), `noticeRank`
(2). All are read again on save.
Off, nothing can be founded, joined or left, and the guild line, channel and group go; guilds
and members stay in the tables and come back when it is on again.

## Tables

`guilds_defs` (id, game, name unique without case per game, places, when founded, the notice,
rank names, rights),
`guilds_members` (character, guild, rank 1 to 5, when joined; one master per guild, held by
the database), `guilds_log` (what happened: founded, joined, left, kicked, disbanded, master).
Purged with the character, as the game’s data safety list says.

## The client (b77b)

`GuildClient` (`@mmorpg/module-guilds/client`) keeps the state, the invites (on its own clock)
and the notices; `mayInvite(me)` and `mayKick(me, target)` only hide buttons, the server checks
again. client-web: the guild window (`G`, rebindable; the Menu's Guild entry) with the founding
form or the roster (rank, level, job, Away), invite, Remove with a confirmation, Leave with a
confirmation (a master with others in the guild cannot), Disband with the name typed again;
the invite prompt, shown only while no party invite is, below everything along the top edge
(as the party's is); Guild invite in the player menu when the player may invite and the other
is in no guild. Guilds off: no window, entry or menu line. b77c and b77e add the notice and
its editor, a rank choice per member for a rank with the right, Make master with a
confirmation, the rank editor (names and rights) and Buy places with a confirmation.

## Not here

Guild points and skills (b77f, b77g); the symbol
(b77h to b77k); halls, alliances and wars (B7.8, B7.8b); rankings (B7.13).

Tests: `test/guilds.test.ts`; `tests/integration/privacy.test.ts` (the purge) and
`tests/integration/security-audit.test.ts` (the messages' paces).

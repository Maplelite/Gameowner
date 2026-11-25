# friends

Friends and blocks (design 2.14.3, 16.1, B7.4): a friend list with requests, groups and
notes, the block list as the one guard other modules ask, and online state, map and level
shown to friends only. Social layer; requires `characters`. `chat` and `core-world` are
optional (Review D63): chat only adds the slash commands, core-world gives the map's name.
Nothing depends on friends: whisper, party invites and mail already ask `characters.guards`,
and trade and guilds will.

## Owner's rules

- **marriage-partners**: no. Friends, parties and guilds are the social ties, so there is no
  partner link here.

## Friends

- `request(from, name)`: by name, to a player who may be away. Refused: `not_found` (a test
  play's character finds nobody), `self`, `already_friends`, `you_blocked`, `blocked` (the
  other side blocked you), `already_requested`, `you_full`, `their_full`,
  `too_many_requests` (`maxRequests` waiting for one player), `too_many_sent` (`maxSentRequests`
  waiting for an answer from one player, to stop a flood) and `ask_later` (after a player
  took a request back or was turned down it waits `reaskSeconds`, 60, before it asks the same
  player again; in memory). If the other side asked first, both become friends at once.
- `accept(me, from)`, `refuse(me, from)`, `cancel(me, to)`: a request waits until it is
  answered, taken back or older than `requestDays` (14; the hourly sweep ends it and both
  windows change). It is kept for a player who is away, and an accept works after the asker
  left the world. Capacity is checked again on accept, on both sides.
- `remove(me, friend)`: either side, the other window changes and the removed friend hears
  `friends.notice.removed`.
- `setGroup(me, friend, group)`, `setNote(me, friend, note)`: each side keeps its own. Text
  is one line (trimmed first, then cut by letters, never in the middle of one) to
  `groupNameLength` and `noteLength`; at most `maxGroups` groups. The window gets both limits
  with the state, so its fields stop at them.
- Capacity is `maxFriends` (20) plus what `expand(characterId, places)` added, never more
  than `maxExtraFriends`. The effect `friends.expand` (`places`) is listed in the editor for
  an item's use row: it writes in the item use's transaction (memory changes once the use
  commits) and refuses with `list_at_max` when nothing can be added, so the item is kept.
- Every change runs one after another and is one database transaction, written at once
  (never write-behind), so two accepts at once cannot pass the capacity. Everything is read
  at start and kept in memory. The name lookups and the names for the windows are read
  before a change enters the queue, so no player's database round trips hold up the others.
- A deleted character shows in no list until it is restored (`character.deleted` and
  `character.restored`); its ties are kept. A player's window is only sent in its newest
  version.

## Presence

Online state, the map (its id and the string key of its name) and level go to a character's
friends only: the whole window when it enters, and `friends.presence` when a friend comes in,
leaves, changes map or levels. A request or a block shows a name and nothing else. Other
modules read it with `presence(viewer, target)`, which is undefined for anyone who is not a
friend. It is never polled from the database.

## The block guard

`block(me, name)` ends the friendship and every request between the two, and registers the
blocked player in the block list (`maxBlocked`, 50). friends registers one guard in
characters' `guards`: `check(from, to, kind)` is false when `to` blocked `from` and `kind` is
in the setting `blockKinds` (`whisper`, `party.invite`, `trade`, `mail`, `guild.invite` and
`chat`, which hides the blocked player's lines from the blocker; the choices are fixed in
`BLOCK_KINDS`). The block is one way: the
blocker can still reach the blocked player. Friend requests are always stopped. A module that
adds a new kind adds it to `BLOCK_KINDS`.

## Friends channel (design 16.1, friend chat)

friends registers the group kind `friends` in characters' `groups`: a character with friends
is in a group of itself and its friends, so chat offers a `friends` channel (`/friends text`)
that the character's friends hear. A deleted friend is left out.

## Faction separation

Friends across the two sides work (owner, faction-separation): requests, presence and
whispers have no side check. Parties and mail between friends on different sides are still
refused by factions' own checks. `modules/friends/test/factions.test.ts` loads factions and
shows all of it.

## Slash commands (when chat is on)

`/friend name`, `/unfriend name`, `/faccept name`, `/frefuse name`, `/block name`,
`/unblock name`.

## Tables

`friends_links` (one row per side: `character_id` is the owner, `other_id` the friend, with
`group_name` and `note`), `friends_requests` (`character_id` asked, `other_id` was asked),
`friends_blocks` (`character_id` blocked `other_id`), `friends_extra` (places bought). A
purged character is deleted from all of them in either column and the other players' windows
change.

## Client

`@mmorpg/module-friends/client` has the messages, the strings and `FriendClient`, which keeps
the window's state and sends the player's actions. The game's friends window (B, or the menu
on a phone) lists friends by group with level, online state, map and note, the requests
waiting and sent, the block list, and whisper and party-invite buttons.

## Settings

`maxFriends`, `maxExtraFriends`, `maxBlocked`, `maxGroups`, `groupNameLength`, `noteLength`,
`maxRequests`, `maxSentRequests`, `reaskSeconds`, `requestDays` and `blockKinds` (a list of
choices: `whisper`, `party.invite`, `trade`, `mail`, `guild.invite`, `chat`, so a typo is
refused when it is saved), all live, in the editor's Settings section. A saved setting
reaches the windows that are open.

## In the player menu (B7.6b)

A click or tap on another player offers Add friend (not when they are a friend or a request
is pending), Remove friend, Block and Unblock; the client half adds them to the menu's
registry in `packages/client-web/src/game/friends.ts` and the menu names no module. Friends
get their own name colour (a setting of players). With `players` loaded, friends tells it
that two friends may look at each other's profile from another map (Review D77).

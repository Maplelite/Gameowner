# parties

Groups of players who hunt together (design 2.14.4, 16.2, B7.5): a persistent party with a
leader, invites that expire, the group provider of kind `party` (so chat's party channel
works with no change in chat), EXP shared among members on a map within a level range, the
loot rule and the gold split, the offline rules, and the state the party window shows.
Social layer; requires `characters` and `core-world` (Review D46); `chat` and `loot` are
optional and depend on nothing from here.

## Owner's rules

- **party-sharing** (modern MapleStory): like MapleStory classic, a stronger friend can carry
  a weaker one within a level range, with bonus EXP; gold is split too, the picker a little
  more and the rest evenly. Six members at most (design 16.2, a setting).
- **loot-ownership-pickup**: whoever did the most damage, or their party, owns the drops for
  a few seconds (loot's `ownerSeconds`), then anyone may take them.
- **faction-separation**: parties stay within one side, except in shared land. `factions`
  (B8.1) is an optional dependency (Review D56): at start parties adds an invite check that
  refuses an invite across sides with `wrong_faction`, unless both players stand in shared
  land. The checks run before the block guard, so the refusal says why. The hook is
  `addInviteCheck(name, (from, to) => refusalCode | undefined)`.

## Membership

- `invite(from, name)`: by name, to a player in the world. A test play's character (B4.8b)
  finds nobody (`not_found`), and live players cannot find it, so no party crosses between a
  test play and the live world (chat's party channel also keeps to the speaker's realm).
  Refused: `not_found`, `self`,
  `offline`, `blocked` (characters' guards, kind `party.invite`: friends' block list), the
  invite checks, `in_party`, `not_leader` (only the leader invites, unless `membersCanInvite`),
  `full`, `already_invited`. The party does not exist until the first invite is accepted.
- `accept(to, id)`, `decline(to, id)`: an invite waits `inviteSeconds` (30). Everything is
  checked again on accept (the inviter may have left, joined another party, or the party filled
  while others accepted). `invite_gone`, `inviter_away`. Only the invited player can end an
  invite: another player's accept or decline of it is refused and leaves it waiting.
- `leave`, `kick(leader, target)`, `passLead(leader, target)` (to a member in the world),
  `disband(leader)`, `setLootRule(leader, rule)`.
- A party of fewer than two ends: when a member leaves or is removed and one is left, the
  party disbands (everyone hears `party.left` with the reason `disbanded`). A leader who leaves
  passes the lead to the member who has been in longest, one in the world first.
- Every change runs one after another (so two accepts at once cannot pass the size cap) and is
  one database transaction, written at once (never write-behind). A character is in one party:
  `parties_members.character_id` is the primary key. A member that leaves the world while its
  join is being written is away from the moment it is in (memory and table), so the offline
  rules count for it.
- Parties are all read at start (a game has thousands, not millions; the design's lazy load
  can come with a count that needs it). Invites are memory only; a restart ends them.

## Offline rules (settings `offline`, minutes; 0 turns a rule off)

A member who leaves the world stays a member, shown away, and counts for nothing (no EXP, no
share, no ownership) until it comes back. `memberMinutes` (14 days): then it leaves, and on its
next login it hears so (`parties.notice.removed_away`, kept in `parties_notes` until said).
`leaderMinutes` (1 day): then the lead passes to the most recently active member in the world
(the last to come into a map, earn EXP or act in the party; if nobody is in, the next sweep
that finds one). The clock is saved (`parties_members.offline_since`); at a start, members not in the
world start theirs from then. `sweep()` runs every minute and takes `now`, for tests. The design
says these rules are off by default; the block asks for them, so they are on (set to 0 to turn
them off).

## EXP, loot, gold

- **EXP** (characters' distributor `parties`): for sources `exp.sources` (`mob`, so kills; not
  quests) the EXP a member earns is shared among the members on its map whose level is within
  `exp.levelRange` (15) of it, itself included: `amount * (1 + bonusPercentPerMember/100 *
(n - 1))`, split evenly, the odd remainder to whoever earned it. loot hands each damage dealer
  its own share, so a kill's total is the sum. An EXP coupon (loot's rates) multiplies what its
  holder receives after the split, never what the others get. A member on another map, away, or out of range
  gets nothing from that share; a member alone passes to the normal award.
- **Ownership** (loot's `ownership` registry): the top damage dealer's party owns each drop by
  its loot rule: `shared` (all members on the map; the default `defaultLootRule`), `free` (anyone
  at once), `leader` (the leader, or all when the leader is not on the map), `round-robin` (each
  drop to the next member on the map in character id order, the turn kept per party). A dealer
  with no party passes to loot's rule.
- **Gold** (loot's `goldShares`): picked up gold is split among the members on the pile's map; the
  picker's share is `gold.pickerBonusPercent` (25) bigger. loot makes the shares whole.

## What others read

`partyOf(characterId)`, `members(entity)` and `inRange(entity, radius)` (bodies on the same map;
buffs, quests and dungeons B7.2 use them), `isOnline`, `all()`, `addInviteCheck`. The group
provider gives `{ id, members }` with every member, away ones too. Events (standard events):
`party.joined`, `party.left` (reason `left`, `kicked` or `disbanded`), `party.leader-changed`,
`party.disbanded`.

## Chat commands (when chat is on)

`/invite name` (`/pinvite`), `/paccept`, `/pdecline` (the newest invite), `/pleave`,
`/pkick name`, `/plead name`. A refusal comes back as a system line. `/p text` is chat's own.

## Messages

To the client: `parties.state` (the party: id, loot rule, size cap, members with name, level,
class id, map, HP percent, online, leader, entity; id 0 when none; sent when it changes, at most
every `refreshMs`, and at once on joining or entering), `parties.invited`, `parties.invite-gone`,
`parties.notice` (a string key with parameters, `refused` for a refusal). From the client:
`parties.invite`, `accept`, `decline`, `leave`, `kick`, `lead`, `disband`, `loot-rule` (rate
limited). The client half (`@mmorpg/module-parties/client`, `PartyClient`) keeps the state, the
invites (on its own clock) and the notices.

In client-web (`src/game/party.ts`, `src/ui/PartyWindow.tsx`): the window (P by default,
rebindable; the Party button at the top right on a phone) with each member's name in the party
colour, level, HP bar and away mark, the invite field, leave, disband, the loot rule, and for the
leader remove and make leader; the invite prompt (accept, decline) at the top of the screen; and
members' names with a small HP bar over their heads in the party colour. Notices show as HUD
lines.

## Settings

`maxMembers` (6), `inviteSeconds` (30), `membersCanInvite` (false), `defaultLootRule` (shared),
`exp` (`enabled`, `levelRange`, `bonusPercentPerMember`, `sources`), `gold` (`enabled`,
`pickerBonusPercent`), `offline` (`memberMinutes`, `leaderMinutes`), `refreshMs` (500; read at
start). They apply at once when saved, except `refreshMs`.

## Tables

`parties_defs`, `parties_members`, `parties_log` (creation, joins, leaves, kicks, lead changes),
`parties_notes` (what a member hears on its next login). A purged character leaves its party
and its log lines and notes go; a party only the tables hold (written behind this server) is
mended there: the lead passes to its longest member, and one left with fewer than two ends.
Hot reload hands over who is in the world, the invites, the checks other modules added and the
names read so far.

## Not here

Requests to join (design: "players can request to join"; the leader's invite covers the block's
done-when), party quests and buffs (they read `members` and `inRange`), dungeon entry (B7.2),
party icons on the minimap, the faction check itself (B8.1 registers it).

## In the player menu (B7.6b)

With `players` loaded, parties adds the fact `party` (the party's id) to every player, so
the menu hides Party invite for a player who is in a party, and for the player when they are
in a party they do not lead or that is full. Party members get the party colour on their name
tag. The invite itself is still checked by the server.

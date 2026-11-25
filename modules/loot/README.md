# loot

What a kill gives and what lies on the ground (design 2.10.3, 10.5): drop tables and rolls,
items and gold on the ground, owned by the top damage dealer (or a party) for a few seconds
and then free for all, the pick-up key, the drop handler inventory uses (Review D5), and
the kill rewards of B5.7b: EXP split by damage dealt with a level-gap rule, gold drops, and
server and personal (coupon) rates. Gameplay layer; requires `items`, `inventory`,
`characters` and `core-world`; asks `summons` (when it is enabled) who owns a living summon
(Review D41). mobs calls it, pets will call `pickup` and parties will register its rules: loot
depends on none of them.

## Drop tables

Editor (B5.10): a monster's screen edits its table (item lines with a chance and an amount, and
gold); a monster with drops and no table gets `mob_<id>`, made when the monster is saved.

`loot.table` content (`loot_tables`), keyed by name:

- `entries`: an item, its `chance` in percent, how many (`min` to `max`, evenly), a `grade`
  every one gets (empty: items picks one by drop weight, so a drop may pass a grade; owner,
  gear-random-stats) and the monster levels the line is for (`min_level`, `max_level`, 0 for
  no limit). A unique item (stack size 1) drops one per piece, each made by items' `roll`
  with its own stats; a stack drops once.
- `gold_chance`, `gold_min`, `gold_max`: the table's gold.
- `includes`: other tables rolled with it.
- `shared`, `families`, `min_level`, `max_level`: a shared table is rolled for every kill of
  a monster in one of its `families` (mobs' `pack`; none listed: any) and its level band
  (0: no limit). So one table serves a whole family or level band (B5.7b).

A kill rolls the table its monster names, what that includes (each once; a loop stops), then
every shared table that fits, by name. Each line rolls on its own; gold from every table adds
up into one pile. Publish checks: items and grades exist, `min` is not above `max`, levels
and gold in order, included tables exist and no table includes itself. mobs checks that a
monster's `loot_table` exists.

## Kills

mobs calls `killed(kill)` as a monster dies (the kill's map and spot, the monster's level,
EXP, table and family, and `entity.killed`'s damage shares). Any module may call it (bosses,
B8.4).

- **Credit**: the damage of each contributor goes to its character: a player's own, a living
  summon's owner's (`summons.ownerOf`; an ended summon's shares are already its owner's,
  combat's `handOver`). Only characters on the kill's map count. Everyone's damage counts in
  the total, monsters' too, but only characters get anything.
- **EXP** (the done-when): each character gets the monster's `exp` times its share of all the
  damage, so two players' EXP matches their damage. Then the level gap: full within `free`
  levels either way, `percentPerLevel` less for each level past that, never below
  `floorPercent`. It is given with characters' `progress.award`, which applies the server's
  `expRate`, lets a distributor (parties, B7.5) share it, and then multiplies each share by
  its receiver's own EXP rate (loot passes `rate`). Rounded to a millionth, so 70 percent of
  100 is 70.
- **Drops**: rolled with the server `dropRate` and `goldRate` times the top damage dealer's
  own drop and gold rates. They land in rows of up to seven around the body, `spread` pixels
  apart.
- **Ownership** (owner, loot-ownership-pickup): the first rule in `ownership` that answers
  names who may pick each drop up (parties registers the party's rule, B7.5: see modules/parties/README.md); without one the
  top damage dealer does (a tie goes to the killer, then the lowest id). After `ownerSeconds`
  anyone may. A kill nobody damaged drops free for all.

## The ground

Ground items are runtime state (design 2.14.4): an item with its instance data (rolled
stats, grade, binding, its instance id when it came from a bag) or a pile of gold, its map
and spot, its owners until it is free, and when it goes (`groundSeconds`). A map holds at
most `maxPerMap`; past that the oldest goes. A closed map takes its items with it. They are
not ECS entities, so movement never sends them as bodies; clients hear of them through loot's
own messages.

**Expiring items** (B6.3b): a dropped item keeps its `expiresAt`, so its clock runs on the
ground; each tick `expire` also removes a ground item whose stack inventory says has run
out (`inventory.expired`, which also catches an item whose date has passed before anyone
held it). Picking up an expired item is refused (`expired`); a one-of-a-kind item a
character already holds is refused (`unique_held`) and stays for someone else.

**Pickup** (`pickup(characterId, id, { at? })`): the item must be on the character's map,
within `pickupRange` of the character (16 px more, for steps still on their way) or of `at`
(a pet picks up near itself for its owner, B7.9), the character alive (combat's condition
`combat.dead`, B5.9), and the character's or free for all. An item goes into the bag with
inventory's `add`
(reason `pickup`, from `ground`, a request id of its own; bound on pickup binds), so a full
bag refuses and the item stays; gold goes through characters' gold helper. Two players who
press at once: one gets it, the other `gone`. Gold is shared as the first rule in
`goldShares` says (owner, party-sharing: the picker a little more, the rest evenly; parties,
B7.5); without one the picker gets it all. A rule's shares are made whole (`wholeShares`:
rounded down, what is left to the picker; more than the pile gives the picker all of it)
and the characters' rows change in id order, so two members picking two piles at once
never deadlock. Refusals: `loot.error.gone`, `too_far`, `not_yours`, `not_here`, `dead`,
and inventory's (`bag_full`); a pickup that fails for another reason is logged and answered
with `loot.error.failed`, so the client always hears back. inventory's `add` resolves once
it has committed, even if telling the bag afterwards fails, so a sword in the bag never
stays on the ground for someone else (tested).

A hot reload of loot hands the ground, who is where and the registries (with what other
modules registered) to the new version (`serialize`, `restore`; tested).

**Dropping from the bag** (Review D5): loot registers inventory's drop handler. The item
leaves the bag in inventory's transaction and lands at the player's feet once that
transaction has committed (loot asks Postgres for the transaction's status), so a rollback
leaves nothing on the ground. It is the dropper's alone for `droppedOwnerSeconds` (0:
anyone's at once, as in MapleStory). The ledger shows the drop and the pickup; an item that
lies too long is gone with no line of its own.

## Rates (B5.7b)

Server rates: loot's `dropRate` and `goldRate`, characters' `expRate`. Personal rates
(`rates`): a character's EXP, drop or gold multiplier until a time, saved in `loot_rates`
(it lasts while the character is away); the highest of a kind applies, so two coupons of a
kind do not stack, and it is the holder's alone: a 2x EXP coupon doubles its holder's share
after the split, never the others', in a party too: it doubles what the holder receives from
a member's kill, and the holder's own kill shares the EXP before the coupon (tested). Other modules add rates with
`rates.sources.register` (an event's double EXP); they multiply. Set one with:

- the effect `loot.rate` (`{ kind, multiplier, minutes, source }`), for coupon items (item use
  is B6.3), on `data.characterId`;
- the GM command `loot.rate` (`{ character, kind, multiplier, minutes }`); `loot.rates`
  lists a character's.

A multiplier of 1 takes a rate away. Ended rows leave the table within an hour.

## Settings

`ownerSeconds` (5), `droppedOwnerSeconds` (0), `groundSeconds` (120), `pickupRange` (48 px),
`spread` (20 px), `maxPerMap` (500), `dropRate` and `goldRate` (1), `levelGap` (`enabled`,
`free` 5, `percentPerLevel` 10, `floorPercent` 10). They apply at once when saved.

## Messages

To the client: `loot.ground` (what lies on the player's map: all of it as the player enters
a map or comes back, `reset`, then each new drop; each with its spot, item, amount, grade
colour, name, icon and look part, whether it is the player's (`mine`) and how long until it
is free for all, and `fresh` for a new drop; plus the pickup range), `loot.gone`,
`loot.refused` (a string key) and `loot.gained` (EXP, gold or an item, for a notice). From
the client: `loot.pickup` (`{ id }`, the pick-up key, rate limited). The client half
(`@mmorpg/module-loot/client`, `LootClient`) keeps the ground and finds the nearest item the
player may take.

In client-web (`src/game/loot.ts`): each item stands on the ground with its own icon, or one
frame of its LPC sheet, gold as the money bag from the LPC items sheet and an item with no art
as a box from it (artist art only; credits in `public/assets/lpc-items`); a drop hops as it
lands; the player's own drops have a plain ring under them until anyone may take them. The
HUD offers the nearest with the pick-up key (`pickup`, Z by default, rebindable in the
settings window; held down, it takes one after another), and notices say what was gained.

## Commands (GM, permission `gm.loot`)

`loot.rate`, `loot.rates`, and `loot.drop` (`{ table, map, x, y, level }`: rolls a table and
what it includes, but no shared table, onto the ground, free for all; also an event
command, for chests).

## Tables

Content: `loot_tables`. Player data: `loot_rates` (purged with `character.purged`).

## Not here

pets collecting (B7.9:
they call `pickup`); coupon items themselves (B6.3 uses the `loot.rate` effect); drop
conditions on season or weather (fx, B8.5); a pity counter for rare drops; boss loot rules
(B8.4).

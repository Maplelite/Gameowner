# items

Item definitions, grades, stats rolled per item, weapon types and the equipped weapon,
flags, ammo types, use definitions, set bonuses, the collection list and costumes with the
shared wardrobe (design 12, 2.16, 2.20.4). Gameplay layer; requires `characters`; uses
`combat` to check weapon type names at publish, `classes` for the weapon types each job can
use (Review D29) and `paperdoll` to draw costumes, when they are enabled. Bags, item instances, equipping, using and spending are
inventory's (B6.2, B6.3): items says what an item is and rolls it; inventory keeps it.

## Content

- **Grades** (`items.grade`): name, colour (`#rrggbb`), rank (one grade per rank; the
  lowest is the default), `drop_weight`, and the bonus line fields B6.5b uses
  (`bonus_lines_min` and `_max`: how many extra stat lines; `bonus_percent_min` and `_max`:
  how strong). A new game gets Normal, Magic, Rare, Epic and Legendary in The World of
  Magic's colours (owner, gear-random-stats). The colour tints the item's name and icon:
  one icon recoloured per grade (owner, icons).
- **Ammo types** (`items.ammo-type`): arrow, bolt and throwing star; bullet comes off
  (`enabled`), with recharging (`rechargeable`, `recharge_gold`) for B6.3. A weapon whose
  ammo type is off, or a game with no ammo types, needs no ammo.
- **Items** (`items.item`, numeric `id`, as the standard item events carry it):
  - `kind`: equipment, costume, consumable, ammo, material, quest, setup or misc; `tab` (an
    inventory tab), `equip_type` (what slots take it: weapon, hat, ring...; equipment needs
    one), `tier` (gear tier, about one per 10 levels), `icon` (an asset id; no art is drawn
    in code).
  - `grade`: the grade every one gets; empty, gear rolls one by drop weight and the rest
    get the lowest.
  - Requirements (owner, equip-stat-requirements: MapleStory): `level`, `jobs` (a job and
    the jobs that branch from it), `stat_minimums` (gear and buffs count) and a
    `requirement` condition.
  - `stats`: each a `stat`, a `base` and a `variance` (default 0, a fixed stat).
  - `weapon_type`: a `combat.weapon-type` key. A weapon spends its weapon type's ammo
    (design 2.16). `ammo_type`: for ammo only, the type it is. `ammo_attack` is added to
    the attack the ammo is spent on (B6.3).
  - Flags: `max_stack` (1 does not stack; arrows and bolts to 2000), `bound_on_pickup`,
    `bound_on_equip`, `tradable`, `auctionable` and `storage` (any, the character's own, or
    none). Quest items are bound and neither tradable nor auction-listable.
  - `value` (gold; 0: worth nothing) and `sellable` (`auto`, `yes`, `no`): what shops pay
    a share of, and whether a shop takes the item (B6.7). `auto` refuses quest items and
    items that cannot be traded; `yes` takes any, `no` none.
  - `use`: a use definition. `look`: parts on paperdoll layers (an empty part hides the
    layer), for equipment (inventory draws it) and costumes (items draws it).
- **Uses** (`items.use`, the design's `items_use_defs`): `conditions`, `cooldown_group` and
  `cooldown_ms`, `consumed`, and an ordered list of effects from the effect registry. A
  percent potion, a buff scroll (`status-effects.apply`), a skill book (`skills.teach`) and
  a mastery book (`skills.raise-master-level` with `to`, `success_percent` and
  `required_level`) are all rows. Effects read the user from `data.characterId`; an effect
  that refuses keeps the item. inventory runs them (B6.3; its README lists every item
  effect: percent and over-time potions, return scrolls, gift boxes, reset scrolls).
- **Sets** (`items.set`): `pieces` and `bonuses`, each for a number of pieces worn and
  adding up (the 3-piece bonus comes on top of the 2-piece one).
- **Collection categories** (`items.collection`): `items` and the small `bonuses` a
  completed category gives for good.

Every content field that names a row is marked with `ref()`, so the editor's sheets,
templates and "where is this used" cover items (B4.2b).

## Rolls

`roll(itemId, { grade?, random? })` makes one item: its grade and each stat rolled once.
Every value from base minus variance to base plus variance is equally likely (owner, 30
October), never below 0: attack 17 with variance 5 gives 12 to 22. A range that would go
below 0 starts at 0, so 0 is no likelier than any other value. Whole numbers, or hundredths
for a decimal stat. inventory keeps the rolled values (`inventory_item_stats`, B6.2); loot,
crafting, rewards and GM gives call `roll`. The `items.roll` command shows rolls (GM
permission `gm.items`).

## What is worn

inventory tells items what a character wears: `wear(characterId, { slot: itemId })` as it
enters the world, then the standard events `item.equipped` and `item.unequipped` (or
`equip(characterId, slot, itemId | null)`). `item.unequipped` empties a slot only while
that item (and that instance, when known) is on it, so a swap works in either order. From
that:

- **The weapon** (Review D29): items fills characters' `equipment.weapon`, the weapon type of
  the first worn item that names one. combat reads it; with nothing worn, or without items,
  everyone is bare-handed.
- **Set bonuses** go on as stat modifiers with the source `set:<key>`, follow every change,
  a new content version, and come back when the stats load. Each piece counts once.
- **Costumes** draw over equipment: items registers the look source `items.costumes` with
  paperdoll at priority 200 (`COSTUME_PRIORITY`; inventory's equipment goes below it, GM
  looks above). Costumes carry no stats at all (owner, costume-stats).

## Requirements

`requirementOf(def)` turns an item's requirements into one condition: `characters.level`,
`classes.job`, `items.job-weapon` (`{ weapon_type }`, registered here) for a weapon when
classes is on, and `items.stat` (`{ stat, min }`, registered here) for each minimum, with
the item's own condition. inventory checks it at equip and use; `meets(characterId,
itemId)` evaluates it. A job's weapon types are classes' `weapons`: a job that lists none
uses those of the job it branches from, and with none listed up the tree any weapon goes.
Without classes the job condition is unknown, so no one meets a job requirement (publish
warns), and no job limits weapons.

## The collection list and the wardrobe

`collection.collect(characterId, category, itemId, { tx })` records an item handed in.
The item is used up (owner, collection-uses-items: as in The World of Magic): inventory
removes it in the same transaction, so a refusal (an unknown category, an item it does not
list, one already handed in), thrown before anything is written, keeps it. With `tx` only
the database changes: inventory calls `collection.reload(characterId)` after the commit,
and then every loaded character on the list gets the bonus and every client the list and
the wardrobe. A transaction that rolls back needs nothing. A completed
category's bonuses go on with the source `collection:<key>` and come back when the stats
load. The list is each character's, or the account's when the setting `collectionScope` is
`account` (design 5.2.5); hand-ins are kept for both. The condition `items.collected`
(`{ category }`) says whether a category is complete.

Costumes handed in go to the account's wardrobe as well (`addToWardrobe` puts one in
without a category). Any character of the account wears them as looks:
`collection.wearCostume(characterId, itemId, on)`, or the client message
`items.wear-costume`; a costume takes off a worn one that shares a layer. Clients get
`items.collection` and `items.wardrobe` as they enter the world and after each change.

## Item services (B6.3b)

Four optional fields on an item, all off by default (a migration adds them, so old items
keep behaving as they did):

- `expires_after_s`: seconds after a player gets it that it goes (it counts from when it
  reaches a bag, not from when the drop was rolled). `expires_at`: a date and time (ISO,
  such as `2027-01-31T23:59:00Z`) when every one of it goes. One or the other, never both.
  `expiryFor(def)` works out the moment for a new one; inventory stamps it on the instance, so
  changing the definition later never moves an item a player already holds.
- `one_of_a_kind`: a character holds at most one (bag, body and storage together). It cannot
  stack.
- `bind_to`: `character` or `account`. With `bound_on_pickup` or `bound_on_equip` it says
  what binding means. A character-bound item never leaves its character; an account-bound
  one moves between the account's characters (shared storage, mail to their own characters)
  and never by trade, mail to anyone else or drop.

**Tokens** (`items.token`, table `items_tokens`) are currencies other than gold: `key`, `name`,
`description`, `icon`, `cap` (0: no cap), `source` (where it comes from, in the player's
words) and `sort_order`. `token(key)` and `allTokens()` read them. The balances are
inventory's.

## Publish checks

Each part's own rows, and across them (`items.references`): stats exist (whole-number stats
take whole bases and variances); grades, uses and ammo types exist; equipment has an
`equip_type`; only ammo names an ammo type; a weapon type exists when combat is on (and is
not `bare_hands`); a weapon's ammo comes from some ammo item (a warning); combat's weapon
types name ammo types that exist (a warning); jobs exist when classes is on; every
condition in a tree has a handler and good parameters (errors), and `items.stat` names a
stat; effects exist (a missing handler is a warning: the item is kept and the player told)
and their parameters parse; set pieces are equipment in one set; collection items exist
(a quest item warns); starting kits name item ids (a warning). A costume with any stat,
weapon type, ammo or use is refused.

## Tables

Content: `items_grades`, `items_ammo_types`, `items_defs`, `items_use_defs`, `items_sets`,
`items_collections`, `items_tokens`. Player data: `items_collected` (character scope),
`items_account_collected` (account scope), `items_wardrobe` (per account) and
`items_wardrobe_worn` (per character), dropped on `character.purged` and `account.purged`.

## Not here

Bags, instances, equipping, the use request, cooldowns and ammo spending (B6.2, B6.3);
loot and drop rates by monster (B5.7); bonus stat lines and their reveal and reroll scrolls
(B6.5b); scrolls and upgrade slots (B6.5); the book items themselves (B6.3). There is no
enchant level or star track (scrolls only), no marriage items, and no mounts.

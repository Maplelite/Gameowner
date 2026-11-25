# inventory

Bags, worn gear and storage (design 2.20, 2.16): bag tabs and equipment slots as content,
item instances with their rolled stats, every change as one transaction with a request id
and locks in a fixed order, the item ledger, equipping through the condition registry and
stat modifiers, the equipment look, ammo spending, the drop-handler registry, collection
hand-ins, storage and item use (potions, scrolls, books, gift boxes; B6.3). Gameplay
layer; requires `items` and `characters`; uses `paperdoll` to show gear on the character
and `npcs` for storage keepers (Review D44) when they are enabled. items says what an item
is and rolls it; inventory keeps it.

## Content

- **Tabs** (`inventory.tab`, the design's `inventory_tab_defs`): `start_slots`,
  `expand_step`, `max_slots` and the item `kinds` that go there when an item names no
  `tab`. A new game gets Equip, Use, Etc and Setup, 24 slots each, 4 more per expansion
  item, up to 96 (appendix A.4; owner, storage-sharing: tabs grow with expansion items).
- **Equipment slots** (`inventory.slot`, `inventory_slot_defs`): `kind` (equipment or
  costume), `accepts` (the items' `equip_type`s; empty takes any) and `blocks` (an item of
  these equip types in this slot empties those slots). A new game gets weapon, shield, hat,
  top, bottom, gloves, boots, cape, belt, necklace, two rings and an earring, plus six
  costume slots. A two-handed weapon blocks the shield and an overall the bottom.

Publish checks (`inventory.references`): an item's `tab` exists, and every wearable item
fits some slot (a warning).

## Items and stacks

An instance is a row of `inventory_items`: a unique item (equipment, `max_stack` 1) is one
row each with its stats rolled once by items' `roll` (`inventory_item_stats`, kept for
good; ten swords given at once are ten rolls); a stack is one row with a quantity up to the item's `max_stack`. Each instance keeps
its grade, whether it is bound, and its scroll slots and upgrades for B6.5 (owner,
gear-upgrade-system). Bound on pickup binds as it comes in, bound on equip as it is worn.
Stacks of the same item, grade and binding merge.

## Operations

Every operation is one transaction (design 2.20.3). It locks the bag row of each character
in id order, then their item rows in instance id order (character id, then slot), checks
everything against what it locked, writes the ledger, then commits. A request id (each
client message carries one; other modules pass `request`) is written in the same
transaction: the same id for the same character applies once, even from two servers at
once. A refused request writes nothing, so its id may try again. In one process the
operations of a character also run one at a time, so its bag in memory follows the
database in order. Two requests that move the same stack at once leave exactly one valid
result (the done-when, tested in `test/inventory.test.ts`, also across two servers).

- **Player operations** (client messages, rate limited): `move` (to an empty slot, onto
  the same item to merge up to the stack size, onto another item to swap), `split`,
  `sort` (see "Sort order" below), `drop`, `equip`, `unequip`,
  `hand-in`, `deposit`, `withdraw` and `storage-gold`. A refusal comes back as
  `inventory.refused` with a string key, followed by the bag as it is.
- **The API other modules call** (they never write inventory tables): `add` (a pickup, a
  shop buy, a mail claim, a reward; all of it or none, so a full bag refuses with nothing
  lost), `remove` and `removeInstance` (returning what was taken, with its instance data,
  so it can go somewhere else), `has`, `count`, `contents`, `worn` and `transfer` (between
  two bags, both locked in id order; bound items stay). Pass `tx` to join a caller's
  transaction (mail claiming gold and items together): inventory's part runs in a
  savepoint, so a refusal undoes only that part, and the caller calls
  `changed(characterId)` when its transaction ends, after a commit or a rollback (else
  inventory takes it as called after 30 s and logs a warning).
- **Drop** goes through the drop-handler registry (`dropHandlers.register`, Review D5):
  loot (B5.7) puts the item on the ground in the same transaction. Without a handler
  dropping is refused with a message; bound items are never dropped. The client drops
  only an item let go over the world, and asks how many of a stack.
- **Expansion**: `expand(characterId, tab, slots?)`, and the effect `inventory.expand`
  (`{ tab, slots? }`) for expansion items; `tab_maxed` at the maximum.
- **Starting kit**: on `character.created` the kit's items go in the bag, once (request id
  `starting-kit`), with `item.obtained`; then those the kit marks `equip` are worn, each
  once (B9.0: a new player starts with a weapon in hand). A repeat of the event gives and
  wears nothing; an item that cannot be worn stays in the bag.

## Sort order

`sort` works on one tab. Stacks of the same item, grade and binding merge (a stack never goes
over `max_stack`; the rest stays a stack of its own). Then every item is packed from slot 0
with no gaps, in this order, like MapleStory and TWOM group a bag:

1. the item's kind: equipment, costume, consumable, ammo, material, quest, setup, misc
   (the order of items' `KINDS`);
2. gear by the equipment slot that takes its type, in the slots' order (weapon, shield,
   hat, top...); other items all count the same here;
3. the item id;
4. the better grade first (grades' `rank`);
5. bound before unbound;
6. the bigger stack first.

An unknown tab is refused with `unknown_tab`, and a refusal reaches the player as
`inventory.refused`, which the bag window shows under the slots.

## Equipping

`equip` puts a bag item in the slot asked for, or the first fitting slot that is free,
else the first that fits. Its requirements are items' `requirementOf` through the
condition registry: level, job, weapon type for the job and stat minimums (owner,
equip-stat-requirements: MapleStory), with gear and buffs counted. What it replaces, and
what it blocks or is blocked by, goes back to the bag (the replaced item takes the freed
slot); no room refuses. After the commit:

- Its rolled stats, and what equip modifier sources add (`equipModifiers.register`, for
  enhancement's scroll bonuses, design 2.17.1), go on as flat modifiers with the source
  `item:<instanceId>`; `unequip` takes them off by that source. Costumes carry no stats
  (owner, costume-stats). They come back as the stats load (characters' `stats.onLoad`)
  and on a new content version.
- `item.unequipped` then `item.equipped` go out. items follows them: it fills
  `equipment.weapon` (Review D29, so combat hits with the weapon type), set bonuses and
  costumes. As the stats load inventory calls items' `wear` with everything worn.
- The look is built again. inventory registers the look source `inventory.equipment` with
  paperdoll at priority 100 (`EQUIPMENT_PRIORITY`, below items' costumes at 200): each
  worn equipment item puts its `look` parts on their layers, `{body}` becoming the
  character's body type, and an empty part empties a layer. Players nearby see it within a
  tick. Weapons show only from an attack until 1 s after it; shields, armour and
  accessories always show (owner, shields-when-not-attacking): the client's sprite
  definitions do that.

Points given back (`character.stats-reset`) take off gear the character no longer meets.

## Ammo (design 2.16)

The client is told what the held weapon shoots and how many shots are left
(`inventory.ammo`: the ammo type, its name as a string key, the count; an empty type for a
weapon that needs none). It is sent with the bag and with every shot, for the count by the
skill bar (PC) and under the attack button (phone). inventory reads the weapon type's ammo
from combat's content (optional: with no combat nothing is sent). A basic attack with no
ammo is refused, and combat tells the client (`combat.out-of-ammo`, "No arrows."): there is
no melee fallback with a bow (owner, 8 November).

inventory registers the cost `ammo` (`{ ammo, amount }`), which combat and skills add to a
weapon type that names an ammo type. Ammo is not worn (owner, ammo-or-quiver: MapleStory):
shots take from the stack the player picked (`inventory.active-ammo`), then from the first
stack in the bag the player can use. `check` spends nothing; `commit`, as the shot is
released, takes one per shot (or the skill's amount) and returns the ammo's `ammo_attack`
as a bonus to `ammoAttackStat` for that attack; `refund` gives it back when a cast is
cancelled before its release. Out of ammo, the attack is refused before any MP or cooldown
is spent. Counts change in memory at once (the client gets `inventory.quantity`) and are
saved write-behind, on a map change, on leaving the world, and inside the transaction of
every other bag change, on the rows it locked, before it counts anything (a split or a sale
never counts arrows already shot). While a change that can take stacks out is saved (a
move, split, sort, drop, sale, trade, deposit or hand-in; with a caller's `tx`, until
`changed`), the check refuses with `inventory.error.busy`. Shots saved in a caller's
transaction that rolls back are spent again, unsaved. A crash can lose shots but never
makes ammo. A game with no ammo types, or a turned-off type, needs none.

## Using items (B6.3, design 2.20.4)

`use(characterId, at, { reason?, request? })` uses one item: `at` is a bag slot (`{ tab,
slot }`, the bag window's double-click) or an item (`{ item }`, a skill bar key or a touch
quick slot: the first stack of it in the bag, in tab and slot order, as MapleStory's quick
slots do). The item's use row is items' (`items.use`: conditions, cooldown group and time,
consumed, effects). One transaction, like every operation (the bag row, then the item rows,
a request id once):

1. The character must be in the world (a connection with an entity): `not_in_world`.
2. The slot: `empty`, or for an item id `none_left`. No use row, or ammo (shots spend it):
   `not_usable`.
3. Who may use it: not dead (combat's `combat.dead`; `dead`) unless the use's conditions
   ask for `combat.dead` (a revive item, `characters.revive`: only the dead may use it, and
   items warns at publish about a revive use without it), not stopped by a status
   (`status-effects.blocked` with `items`, a stun; `blocked`), the item's own requirements
   (items' `requirementOf`: level, jobs, stats; `requirements`) and the use's `conditions`
   (`conditions`). Conditions of modules that are off are not asked.
4. The cooldown group: `cooldown_group`, or the item's own (`item:<id>`). Items of one group
   share the wait (`cooldown`, with the seconds left: tenths under a second, so the demo
   potions' 0.15 s reads 0.2 s and not 1 s). Potions have none by default (owner,
   combat-potions: no wait; a boss room's short wait is data on its use rows). The wait is
   in memory per character and stays while it is away, so leaving skips none.
5. Every effect must have a handler with good parameters, or nothing runs and the item is
   kept: `no_effect`, naming the effect (a module that is off; publish warns).
6. One is used up when `consumed`, then the effects run in order through the effect
   registry, with the character's entity as source and target and `data` holding
   `characterId`, `item`, `instance`, `source` (`item:<id>`), `actor`, `reason` and `tx`,
   and the effect context's `transaction` (the SDK's `EffectTransaction`: the use's `tx`
   and `afterCommit`). An effect that writes the database writes in the use's transaction
   (skills' `teach`, `raise-master-level` and `reset-sp`, characters' `reset-ap` and
   `add-slot`, loot's `rate`) and leaves its memory, events and messages to `afterCommit`,
   so the item and what it did commit together, and a use never waits for a second pooled
   connection (ten uses at once with a pool of ten went on for ever before; tested).
   An effect that refuses rolls the use back: the item is kept, the cooldown not started,
   and what the effects before it wrote is undone with it (a skill taught, a gift box's
   items; tested). Effects that only change memory (a heal, a status, a return to town)
   stay done, so a use that can refuse lists those last. inventory's own refusals stay as
   they are (a gift box in a full bag: `bag_full`); another module's coded refusal keeps
   its own string key when that module has one (`skills.error.master_level_reached`,
   `characters.error.nothing_to_reset`), else `effect`.

After the commit `item.used` goes out and a client request hears `inventory.used` (the
request, the item, its group and wait), with the bag. Two uses of the last potion at once
use it once (tested). The ledger writes `used` with the reason `use`.

What item uses run (all content rows; the done-when made in the editor):

| Item                    | Effect                                                                     |
| ----------------------- | -------------------------------------------------------------------------- |
| HP potion, percent      | `combat.heal { amount, percent, over_ms }` (combat; `over_ms`: food)       |
| MP potion, elixir       | `characters.restore { resource, amount, percent, over_ms }`                |
| Buff scroll             | `status-effects.apply { status }`                                          |
| Skill book              | `skills.teach { skill }`                                                   |
| Mastery book (B5.4d)    | `skills.raise-master-level { skill, to, success_percent, required_level }` |
| Return scroll           | `movement.return-to-town` (the map's return map; owner, town-travel)       |
| Gift box                | `inventory.give { items: [{ item, quantity, grade? }] }`                   |
| AP and SP reset scrolls | `characters.reset-ap`, `skills.reset-sp` (owner, skill-stat-resets)        |
| Bag and storage growth  | `inventory.expand { tab, slots? }`, `inventory.expand-storage { slots }`   |
| Revive item             | `characters.revive { hp_percent, at }`, conditions `combat.dead`           |
| EXP coupon              | `loot.rate { kind, multiplier, minutes }`                                  |

inventory's own effects join the use's transaction when `data.tx` is one (`joining`), so a
gift box and its items, or an expansion item and its slots, go together, and a full bag
keeps the box. Any other effect that changes the same bag must pass `tx: data.tx` too, or
it would wait for the use that runs it.

The client (`InventoryClient.use`, `useItem`) sends no use while the item's cooldown group
waits, or while a use of the group is on its way (for at most a second): a quick second
press of a potion key would only meet the wait the first one starts, and say so.

## Protection charms and level gifts (B6.3)

- **Protection charm** (owner, pve-death-respawn; design 5.2.4: inventory registers the
  protection item check). Setting `deathCharms`: items that, kept in the bag, save the EXP a
  death costs. inventory registers characters' death penalty `inventory.charm`: a character
  that dies with one (the first listed it has) uses one up and loses no EXP; with no EXP to
  lose it uses none.
- **Gift boxes at milestone levels** (owner, level-up-rewards: up to about 30). Setting
  `levelGifts`: `[{ level, items: [{ item, quantity }] }]`. inventory registers characters'
  level reward `inventory.gifts`, after the refill: reaching a level with a gift notes it in
  `inventory_level_gifts` and puts its items in the bag in one transaction with the row, so
  it is given once. A bag too full keeps it waiting until the character next enters the
  world with room. The rows go when the character is purged.

## Collection hand-ins

`handIn(characterId, tab, slot, category?)` uses up one of the item in that slot and
records it with items' `collection.collect` in the same transaction (owner,
collection-uses-items); with no category a costume goes to the account's wardrobe
(`addToWardrobe`). items' refusals (an unknown category, an item it does not list, one
already handed in) keep the item. After the commit inventory calls `collection.reload`.

## Tooltips (B6.12)

Each item view in `inventory.bag` and `inventory.storage` also carries `description` (a string
key), `stats` (what the definition gives before any roll), `minimums` (the base stats needed
to wear it) and `value` (what it is worth in gold), so the client can write a tooltip. A stack's own `stats` are what it rolled and
win over the definition's. The client compares equipment with the worn piece of the same kind
and equip type (`packages/client-web/src/game/item-tooltip.ts`).

## Item services (B6.3b)

**Expiring items.** Every instance has `expiresAt` (epoch ms, or null), stamped when it is
made from the definition's `expires_after_s` or `expires_at` (items' `expiryFor`) or carried
from the stack it came from (a mail, the ground, storage), so the time keeps running
wherever the item is. An item whose time is up is never seen by an operation: `open` removes
it first (ledger line `expired`, to `gone`), so a move, a use, a trade or an equip meets an
empty slot. A refused operation undoes that removal, so a clean-up of its own follows at
once. A character in the world has a timer for its next expiring item, so an item goes on
the second; the sweep (`expiry.sweepSeconds`, default 10) clears storage and the bags of
players who are away. A worn item that expires comes off the body (its modifiers and look
with it). A player is told with `inventory.expired` (the client says "X ran out and is
gone"). Stacks merge only when they go at the same moment, so a stack never loses time.
`expired(stack)` tells mail and loot whether a stack on its way has run out. Handing out
an item whose date has passed is refused (`expired`).

**One of a kind.** `add`, a pickup, a mail claim and a transfer refuse with `unique_held`
when the character already has the item in its bag, on its body or in its storage (the
account's when storage is shared, so a second character of the account cannot take one in
either). The storage row is locked for the check, as a deposit locks it.

**Binding.** An instance is `bound` (to its character) and, with it, `boundAccount` (to the
account instead). `transfer` and mail refuse a bound item unless it is account-bound and the
two characters share an account; `drop` refuses any bound item; shared storage takes
account-bound items but not character-bound ones. Bound on equip binds when the item is
worn, to the account when the definition's `bind_to` says so.

**Tokens.** `tokens.add(characterId, token, amount, options)` (amount at least 1) adds up
to the token's `cap` and stops there; `options.upTo` is a ceiling for one source alone
(coins buy honor only up to a middle rank). `lost` says how much the cap or the ceiling
refused, and the player is told in `inventory.tokens` once the change has committed (also
when it was made in a caller's transaction: the player is told after `changed`, and only if
the caller committed). `tokens.spend` needs the balance (`not_enough_tokens`); with
`clamp: true` it takes what there is, down to nothing (deaths lose honor), in one
operation, and `changed` says what was taken. `tokens.balance` and `tokens.all` read. Each
is one operation, so a request id applies once, a caller's `tx` joins its transaction and
ten adds at once never pass the cap. Every change is a line in `inventory_token_ledger`.
Tokens belong to the character and go with it. The effect `inventory.token`
(`{ token, amount }`) gives them from an item use, a quest reward or an event; the console
and event commands `inventory.give-token` and `inventory.take-token` do too. The tokens the
owner's answers ask for (faction honor that rises and falls, event coins) are tokens with
caps and sources. Guild points belong to the guild, not to a character, so they are not
tokens: the guild module (B7.7) keeps its own pool.

**Dates.** An item whose definition has an "expires at" date goes at that date wherever it
is, also when players held it before the date was set: the expiry sweep brings held
instances to the definition's date once per change of the dates (and a date moved later
extends them). An "after a time" expiry is stamped when the item is made and never moves.

**One of a kind** is checked on every way in: a give, a pickup, a mail claim, a transfer and
a withdraw from storage. A deposit is not refused (it cannot make one character hold two);
the withdraw is, for a character that already holds one. A dungeon chest still pays when a
one-of-a-kind or past-dated item is refused: that item goes by mail, and mail's claim-all
passes over a mail whose item the player cannot take.

Cash-shop items (owner, paid-items-tradable) stay tradable for gold unless their definition
says otherwise: expiry and binding do not change that.

## Storage

Storage is opened by a storage keeper (B6.6, Review D7): with npcs on, inventory registers
the NPC role `storage` (button "Storage", string `inventory.role.storage`, no parameters),
and when a player chooses that button of an NPC that lists it, npcs checks the talk and
emits `npc.interacted` with `role: 'storage'`; inventory then calls `storage.open`. No event
is needed. The GM command `inventory.storage` opens it too. While it is
open the client may `deposit`, `withdraw` and move gold (`storage-gold`); closing it, a map
change, leaving the world or walking away from the keeper (npcs calls the role's `closed`)
closes it. By default storage is the account's, shared by all
its characters (owner, storage-sharing: MapleStory; setting `storage.scope`, or
`character`). Each deposit costs `storage.fee` gold (default 10), taken with characters'
gold helper in the same transaction; not enough gold refuses with nothing moved. Items
whose `storage` flag is `none` never go in; `character` items and bound items only in a
character's own storage. Storage has `storage.slots` slots (24), growing with the effect
`inventory.expand-storage` up to `storage.maxSlots` (96). The account's storage row is
locked after the bag row, so two characters of one account never both take the same stack
or the last free slot (tested).

## The ledger (design 2.20.3)

`inventory_ledger` has a line for every change of owner or amount: the instance, item,
quantity, from, to, reason, transaction id and time. Owners are `character:<id>`,
`storage:account:<id>`, `storage:character:<id>`, `ground`, `made`, `gone`, `gm` or the
module that took or gave it. Following a unique item's instance id gives its whole history
(`ledger.history(instanceId)`; `ledger.of(owner, limit)` for an owner's latest lines,
oldest first; the GM
command `inventory.ledger`; admin reads it through these, Review D3). Stacks below the
grade `ledgerStackGrade` (rare) are summed up per transaction without instance ids
(Review D19); ammo shots are summed up per save.

## Settings

`storage` (`scope`, `slots`, `maxSlots`, `fee`), `expiry` (`sweepSeconds`),
`ammoAttackStat` (attack) and `ledgerStackGrade` (rare).

## Messages

To the client: `inventory.layout` (tabs, equipment slots, grade colours, on entering the
world and with each new content version), `inventory.bag` (every item with its stats, each
tab's size and the item views: a usable item says so, with its cooldown group and wait),
`inventory.quantity` (a stack after a shot), `inventory.storage` (while open),
`inventory.used`, `inventory.refused`, `inventory.expired` (what ran out) and `inventory.tokens`
(every token with balance, cap and source, and what a cap refused). From the client: the operations above, each with
its request id (at most 64 characters), `inventory.use` (a bag slot) and
`inventory.use-item` (an item id; both 20 a second, a burst of 40: potions are pressed
fast), plus `inventory.close-storage` and `inventory.active-ammo`. The client half (`@mmorpg/module-inventory/client`) keeps
what the server says and makes the request ids; client-web's bag and equipment windows use
it.

## Commands (GM, permission `gm.inventory`)

`inventory.give` (rolled as it is made, an optional grade), `inventory.take`,
`inventory.give-token`, `inventory.take-token` (also event commands), `inventory.expand`, `inventory.storage` and `inventory.ledger`. A GM give or take is a
normal operation in the ledger (design 2.26.8). `inventory.give` and `inventory.take` are
event commands too (B6.8, Review D10: kernel commands marked for scripts): in an event the
character is the run's player and the ledger names the event (`event:<source>`); a full bag
or too few items refuses, which ends the event's run, so a chest stays shut.

## Conditions and effects

The condition `inventory.has` (`{ item, quantity }`) for quests, uses and dialogue; the
effects `inventory.expand`, `inventory.expand-storage`, `inventory.token` (tokens up to their
cap) and `inventory.give` (a gift box or any reward: all the items or none); the cost `ammo`.

## Tables

Content: `inventory_tab_defs`, `inventory_slot_defs`. Player data: `inventory_bags` (one
row per character, locked first, with its tab expansions), `inventory_items`,
`inventory_item_stats`, `inventory_storage`, `inventory_requests` (request ids, cleared
after a day), `inventory_ledger`, `inventory_level_gifts` (levels reached that have a
gift, and whether it was given), `inventory_tokens` (a balance per character and token) and
`inventory_token_ledger`. `character.purged` removes a character's items, bag, own
storage, request ids and level gifts, `account.purged` the account's storage; the ledger
keeps the history with the owner replaced by `deleted`.

## For enhancement (B6.5)

enhancement runs one attempt in one transaction of its own and calls inventory inside it with
`{ tx }` (then `changed` after the end): `inspect(characterId, spots, options)` reads the
instances at some places with their rows locked (the first call takes the request id),
`setUpgrades` sets the scroll slots left and the scrolls applied, `destroy` removes one
instance in the bag or worn (ledger `gone`), and `removeInstance` spends a scroll. Two
registries: `equipModifiers.register` adds scroll bonuses to worn gear's modifiers, and
`upgradeSlots.register` tells how many slots gear that was never scrolled has (the bag view's
`upgradeSlots`). `reapply(characterId?)` puts the modifiers on again for one character.

## Not here

Scroll rules (enhancement, B6.5, which uses `inspect`, `setUpgrades`, `destroy`, `equipModifiers` and `upgradeSlots` below); ground items and pickups (loot, B5.7, which calls `add` and is the
drop handler); the storage keeper's dialogue (npcs, B6.6); trade (B7.6), mail (B6.4) and
shops (B6.7), which call the API above. Pets drinking for their owner (B7.9b) will call
`use`. A gift waiting for room is not mailed (mail, B6.4, could carry it).

## For a content module's seed

`seedSettings(partial)` on the inventory API stores inventory settings for a new game (the opening sets `levelGifts` and `deathCharms`); fields left out keep what is stored.

## Copies players hold (E22a)

Each copy of an item is a row of `inventory_items` and keeps what it was made with: its rolled
stats and grade (an item one to a slot), its expiry after a time (`expires_at` on the row), its
binding (bind on pickup, what it binds to, and a binding from being worn), and, for a copy in a
bag, the tab it went into (Tab and Kind place new copies only). An edit to those in the editor
reaches only copies made after the publish. An expiry date reaches every copy (the sweep
restamps them), but a date removed is kept by the copies, which still go at the old date; bind
when worn turned on reaches an unbound copy the next time it is worn. Every other field of the
item is read live. `src/copies.ts` says which of those a draft changes (`keptChanges`: stats, grade,
expiry, binding) and counts the copies players hold, for two editor routes (signed in with
`editor.view`):

- `GET /api/inventory/copies?items=12,40` (1 to 500 ids): for each id, in that order, the copies
  held (the sum of the stacks), the holders (characters, and accounts' shared storages) and what
  its draft changes that they keep.
- `GET /api/inventory/copies/changed`: every item whose draft changes what held copies keep and
  that has a copy held.

They count bags, worn gear and storage (the character's and the account's shared one), of every
character, including those in a test play and those waiting for deletion; copies in mail, in a
shop's buy-back and on the ground are other modules' data and are not counted.
Migration `0004_items_by_definition` adds the index on `item_id` that keeps the count cheap.

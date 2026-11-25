# shops

Shops (design 2.12.3): what is for sale, at what price and in what currency, with stock and
restocks and conditions, and buying, selling and buying back. Gameplay layer; requires
`items`, `inventory` and `characters` (a purchase takes gold through characters' gold helper
in the same transaction as the item; Review D47); uses `npcs` when it is on, for the shop
role and the shopkeeper's reach.

## Content

- **Shops** (`shops.shop`, `shops_defs`): `name`, `conditions` (a shop for one side or one
  class: a player who fails them is refused, with `locked_text`), `buys` (whether players may
  sell here), `sell_percent` (the share of an item's value paid; empty: the setting's),
  `buyback_size` (how many sold items the shop keeps for a player; 0 keeps none) and
  `hide_locked` (hide entries a player fails instead of showing them greyed).
- **Entries** (`shops.entry`, `shops_entries`): `shop`, `item`, `bundle` (items in one
  purchase, for ammo sold in packs), `grade` (empty: gear rolls its grade like a drop), `price`
  for one bundle, `currency` (`gold`, or `item` with `currency_item`: tokens), `stock_kind`,
  `conditions` with `locked_text` (shown greyed: "Needs level 30"), and `sort`.
- **Stock:** `unlimited`; `player` (`stock_limit` bundles for each player until the daily
  reset on the reset clock); `shared` (one count for everyone; it refills in full at the
  daily reset or `restock_minutes` after it first ran down, by `restock`).
- **Conditions** are any registered condition: `characters.level`, `classes.job` (a job and
  the jobs that branch from it; gear and shop lists go by first job), `inventory.has`, and
  the faction conditions that come with B8.1.
- Items gained `value` and `sellable` (items, B6.7).

Publish checks (`shops.references`): an entry's shop, item, grade and payment item exist,
conditions are known, limited stock has a limit, a timer has minutes and stock for each
player is daily; an NPC's shop role names a shop that exists (while npcs is on).

## Opening a shop

The NPC role `shop` has one parameter, `shop` (the shop's id). When a player chooses the
Shop button, npcs sends `npc.interacted` with the role and shops opens that shop at that NPC
(`shops.window` to the client). `shops.open { shop, character? }` opens one for an event (the
script command Open shop; the run's player) or a GM, with no shopkeeper to stand near. A
shop with conditions the player fails is refused. The window closes on `shops.close`, a map
change, leaving the world, or walking past the NPC's talk range and leave slack (checked once
a second and at every request: `too_far`).

## Buying, selling, buying back

Each is one database transaction with a request id (the client's own, kept apart from other
modules'), and one player's requests run one after another.

- **Buy** (`shops.buy { request, entry, quantity }`): the request id, stock, payment and item.
  Gold goes through characters' gold helper; tokens are taken from the bag through inventory
  (`not_enough_tokens`); the item is added through inventory and rolls its stats like a drop.
  Refused with nothing changed: no shop open, too far, a failed condition (`locked`, with the
  entry's text), out of stock, too little gold or tokens, a full bag (inventory's refusal), a
  bad amount. A request id that applied already changes nothing (`repeated`), even two sent at
  once, and a refused request does not use its id up.
- **A double click cannot buy twice:** the client sends one request at a time and holds the
  next back until the first is answered; and the server refuses a second buy of the same
  entry and amount within `repeatGuardMs` (400) of the first, whatever its request id
  (`too_fast`). The ledger shows each buy as reason `shop-buy` from `shop:<id>`; gold as
  `shop-buy` in the gold log.
- **Sell** (`shops.sell { request, tab, slot, quantity }`): from the bag, never worn gear, at
  `value` times the share (whole gold, at least 1). Refused: a shop that does not buy, an empty
  slot, too many, an item the shop does not take (`sellable`), one worth nothing.
- **Buy back** (`shops.buyback { request, id }`): what the player sold goes in a list of up to
  `buyback_size`, newest first, kept in `shops_buyback` with the whole stack (grade, rolled
  stats, binding, instance id, so its ledger history goes on). Buying back costs what the shop
  paid. The list goes at logout and after `buybackMinutes` (30); a row bought back is gone, so a
  double click gets it once.

The client (`@mmorpg/module-shops/client`, `ShopClient`) keeps the window the server sent;
`shops.refresh` asks for it again (the bag changed, so prices may have), `shops.done` and
`shops.refused` answer a request. client-web's `ShopWindow` has the Buy, Sell and Buy back
tabs, a quantity box, prices, stock and the refusal under the list; it is the same window on a
phone, sized to the screen with larger buttons.

## Settings

`sellPercent` (25), `maxQuantity` (999), `buybackMinutes` (30), `repeatGuardMs` (400).

## Tables

`shops_defs`, `shops_entries` (content); `shops_stock` (shared stock: what is left, when it
refills), `shops_player` (what a character bought today), `shops_buyback`, `shops_requests`
(request ids, forgotten after a day). The character tables go at `character.purged`.

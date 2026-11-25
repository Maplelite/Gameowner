# Worker block drop1, next step: dropped items on the ground or thrown away, as the game and each item say

Branch `worker/drop1`. You continue from the partner's step 0 (commit 7a03acc on that branch). The
builder's workflow starts you on `worker/drop1` with the admin's branch merged in; if that merge had a
conflict, the run's page says so: fix it in your own files first. You may change only the files
listed for `drop1` in docs/admin/worker-blocks.json (the guard refuses anything else):

- `modules/inventory/src/settings.ts`, `modules/inventory/src/service.ts`,
  `modules/inventory/src/index.ts`, `modules/inventory/src/messages.ts`,
  `modules/inventory/src/client.ts`, `modules/inventory/src/errors.ts`,
  `modules/inventory/src/strings.ts`, `modules/inventory/README.md`;
- `modules/inventory/test/drop.test.ts` (new), `modules/inventory/test/support.ts`;
- `modules/items/src/content.ts`, `modules/items/src/migrations.ts`, `modules/items/README.md`,
  `modules/items/test/content.test.ts`;
- `modules/loot/src/service.ts`, `modules/loot/src/settings.ts`, `modules/loot/README.md`,
  `modules/loot/test/loot.test.ts`, `modules/loot/test/client.test.ts`;
- `packages/client-web/src/ui/InventoryWindows.tsx`, `packages/client-web/src/game/inventory.ts`,
  `packages/client-web/src/game/loot.ts`, `packages/client-web/src/ui/ItemInfo.tsx`;
- `packages/client-web/test/drop.test.ts` (new), `packages/client-web/test/item-tooltip.test.ts`;
- `packages/editor/src/items/ItemsTab.tsx`, `tests/e2e/items-editor.test.ts`;
- `tests/e2e/drop-items.test.ts` (made in step 0).

`modules/inventory/test/support.ts`, `modules/loot/src/service.ts` and `modules/loot/test/loot.test.ts`
are yours only if a fix needs them (0b, or a shared helper); this brief asks no change in them.
`packages/client-web/README.md` is yours too, only to update lines 676-677 (how the bag drops: "let go
over the world to drop (a stack asks how many ...)") to what the block makes true.

## The problem (docs/PLAN.md, The list, item 8 at PLAN.md:38: "Dropping items: on the ground or destroyed")

The owner, 12 November: "when dropping an item it shouldn't just get thrown away. It should be
dropped on ground." Then: "Editor should have options for dropping items- throw away or drop to
ground." And at 11:30 pm: "you should be able to drop items from your inventory and they appear on
the ground. Or you can drop them and they get destroyed. It can be set in editor as rule for game
and per item."

## What step 0 proved (keep it)

The partner's report (the message of 7a03acc) says, for a sword dragged from the bag onto the
canvas at 1280 x 720 on a fresh character:

- the server: the bag lost it and `loot.groundIn(space)` has it within a second (candidate 2, the
  commit poll, does not fail: `pg_xact_status` said `committed` on the first poll);
- the client: `mmorpgDebug.world.ground.shown()` lists it with `art: true` (candidate 3 does not fail);
- the screen: the sword is drawn in front of Ana's legs, plainly visible. The brief's check "a third
  of the box's pixels changed" gave 0.28 (drop-items.test.ts:254) only because a sword is a thin
  diagonal in a square box. Moved 12 px in front of the feet the same check gave 0.10. The measure
  follows the art's shape and the ground's colour, not what hides the item.

The admin's decision: that line is a wrong measure, not a found bug. Replace it with the measure in
step 0 below. This is not weakening a test: the new check still fails if the dropper's body, a
window or the HUD hides the item. Keep everything else step 0 wrote (the `z` and `size` it added to
`shown()` in game/loot.ts, and the test's server and client checks).

Step 0 did not look at a stack, a small item without art, the phone, or a bound item. One of those
may be what the owner met. Step 0b tests them first.

## What to build

### 0. The visibility check that follows what hides the item (game/loot.ts, drop-items.test.ts)

- In `GroundLoot` (packages/client-web/src/game/loot.ts) add `hide(hidden: boolean): void`, which sets
  `this.group.visible = !hidden`. Doc comment: for tests, so a test can see what the ground items
  paint. Nothing else in the class changes.
- In tests/e2e/drop-items.test.ts add a helper `paints(page, id)`: read the item from `shown()`, find
  its box with the existing `boxOnPage`, hide the ground, wait until two more frames are drawn,
  take `page.screenshot({ clip: box })`, show the ground, wait two drawn frames, take it again, and
  return the share of changed pixels (the existing `changed`). That share is what the item itself
  paints over whatever is behind it now. Count drawn frames with `mmorpgDebug.stage.drawnFrames`
  (as tests/e2e/frame-rate.test.ts:508-513 does), not animation frames: the pacer skips refreshes
  (packages/client-web/src/render/stage.ts:229-232). `hide` hides every ground item, so when a test
  measures one item, no other ground item may lie in its box (drop the next one after picking up,
  or after walking, or measure before the next drop).
- The check, for every item a test drops (wait 600 ms first, the hop is 420 ms; close the bag so
  no window covers the world):
  - `atFeet = paints(item)` right after the drop, with the dropper standing on it;
  - the box's centre is on the canvas: `document.elementFromPoint(cx, cy)` is the game's canvas,
    `mmorpgDebug.stage.canvas` (`#stage`; no window or HUD button over it);
  - later, when the dropper has walked 2 to 3 tiles to the side (past `pickupRange`, 48 px, with the
    item still on the screen), `apart = paints(item)`;
  - require `apart > 0.02` (it paints something) and `atFeet >= 0.6 * apart` (the dropper hides
    less than 40% of it).
- Replace the `1 / 3` line with this check. The step 0 test must pass on today's code.

### 0b. Where step 0 did not look: test these first, before step 1

Write these parts of drop-items.test.ts and run them on the code as it is now, before any change in
steps 1 to 5. For each, write in the report whether it passed, or its first failing line:

1. **A stack and a small item, PC (1280 x 720).** Ana has 10 potions (no art: the ground draws the
   items sheet's box cell, 30 px). Click the potion, the card's Drop (`#item-card
[data-action="drop"]`), type 4 in the how-many (`#inventory-drop`), its Drop. The server: 6 in the
   bag, one ground item with `stack.quantity` 4. The client: `shown()` lists it with `art: true`. The
   screen: the check from step 0.
2. **The phone (844 x 390, `isMobile`, `hasTouch`).** The same with taps, for the sword (card's Drop,
   no how-many) and for 4 of 10 potions. The phone opens the bag from `#menu-button` then
   `#menu-inventory` (tests/e2e/inventory-items.test.ts:94-98). A finger cannot drag to the world (InventoryWindows.tsx
   `onPointerUp`, :292-307, only finds slots): the card is the phone's only way, so test the card.
   Before closing the bag, also record whether the bag window covers the item's box (the
   `elementFromPoint` test). Covered while the bag is open is not a failure; write it in the report.
3. **A bound copy, PC.** Add to the test's content an item bound on pickup (a quest letter:
   `kind: 'quest', bound_on_pickup: true, tradable: false, auctionable: false`, so the publish has
   no error); `inventory.add` gives it bound (service.ts:1208). Dragged over the world it stays in
   the bag and the bag's note line (`#inventory-bag [role="alert"]`, set at
   InventoryWindows.tsx:446-453, shown at :613-616) shows "That item is bound to you." within 3
   seconds (the note goes after 3 seconds, so wait for it right after the drag).

If one fails, keep its first failing line. If the fix lies in your files, fix it with that test and
put it first in your report. If it lies outside them, leave that test failing with a comment that
names the cause, put it first in your report, and go on with steps 1 to 5: they do not depend on it.

### 1. The game's rule (inventory, settings.ts)

Add to `settingsSchema` (modules/inventory/src/settings.ts):

```ts
dropping: z
  .enum(['ground', 'throw_away'])
  .default('ground')
  .describe(
    'What dropping an item from the bag does. ground: it lies on the ground where the player stands and can be picked up again (the loot settings say for how long and who may take it first). throw_away: it is gone for good, after the player confirms. Each item can choose otherwise (When dropped, in Items). Bound items are never dropped.',
  ),
```

The editor's Settings tab shows it from the schema under inventory, with no editor work. It is read
live: `load` in index.ts:627-632 runs on `ctx.settings.watch`. When `dropping` changes, send every bag
in the world again (the loop of `contentChanged`, service.ts:2713-2719, calling `send(id)`, without
`reapply`), so each client's item views say the new rule at once.

### 2. Each item's rule (items, content.ts and migrations.ts)

A new field on `items.item` (content.ts:168), next to `sellable` (:223):

```ts
/** What dropping it from the bag does: the game's rule, or this item's own. */
on_drop: z.enum(['game', 'ground', 'throw_away', 'never']).default('game'),
```

(Not `drop`: that is an SQL word.) Migration `0004_item_drop` after `0003_item_services`
(migrations.ts:106-122): `ALTER TABLE items_defs ADD COLUMN on_drop text NOT NULL DEFAULT 'game';`. A
publish warning in the validator (next to the bind checks, content.ts:273-283), plainly: "on_drop does
nothing on an item bound on pickup: a bound item is never dropped", when `bound_on_pickup` and
`on_drop` is `ground` or `throw_away`.

### 3. The drop (inventory: service.ts, index.ts, messages.ts, client.ts, errors.ts, strings.ts)

The rule for a copy: bound first, then the item's `on_drop`, then the `dropping` setting when it is
`game`. In `drop` (service.ts:1656-1676):

- a bound copy is refused `bound`, whatever the rules;
- `never`: refused with a new code `cannot_drop`, "This item cannot be dropped.";
- `throw_away`: the message must say the player confirmed. `dropItem` (messages.ts:213) gains
  `away: c.bool`, passed through index.ts:421 as an option of `drop`. Without it the drop is refused
  with `throw_away_unconfirmed`, "Confirm first: this item would be thrown away for good." With it,
  the amount leaves the bag for good: `takeFrom(w, src, quantity, 'gone', 'discard')`, no handler
  called, so it works without loot;
- `ground`: as today, through the drop handler. With no handler, refused `no_drop`. Move the handler
  check (today the first line, :1663) after the rule is known.

The existing test inventory.test.ts:446-466 (not your file) must still pass unchanged: a potion with
no handler is `no_drop`, a bound letter is `bound`, a refusing handler keeps the item.

The item view (`itemView`, messages.ts:36-62, filled in `itemViews`, service.ts:3008) gains `drop:
c.string`: the rule that applies now, `ground`, `throw_away` or `never` (not `game`).
`InventoryClient.drop` (client.ts:298) takes `away` (default false). The new codes go in errors.ts
(the `InventoryError` list, :2-37, and the texts, :66-67) and the new player strings in strings.ts (next to
`inventory.ui.drop_how_many`, :21), as the others are.

### 4. The client (InventoryWindows.tsx, game/inventory.ts, ItemInfo.tsx)

- Keep the decision in one pure function in game/inventory.ts: from the item view and the copy, what
  the card offers (Drop, Throw away or nothing) and what a let-go over the world does (ask how many,
  drop one, confirm, or send so the server's refusal shows). Unit test it.
- The card (`bagActions`, InventoryWindows.tsx:472-527) follows it: **Drop** (`data-action="drop"`)
  for `ground` (a stack asks how many, as today), **Throw away** (`data-action="throw_away"`) for
  `throw_away`, none for `never` and for bound copies.
- Throw away asks first, inside the bag window like `DropAsk` (:676-719): "Throw away Sword? It is
  gone for good." or, for part of a stack, after the how-many, "Throw away 3 × Red Potion? It is gone
  for good.", with Throw away and Cancel. Only the confirm sends `away: true`. Cancel and Escape send
  nothing.
- On PC an item let go over the world (`onDragEnd`, :353-364) does what the card's button does. An
  item that cannot be dropped is still sent, so the server's refusal shows in the bag's note line.
- ItemInfo.tsx:258-269 builds an `ItemView` for items outside the bag: give it `drop: 'never'`.
- No new window: the how-many and the confirm stay inside `#inventory-bag`.
- The store (game/inventory.ts) keeps `dropping` and `askDrop({ tab, slot, max })` as they are,
  adding only optional fields or new ones beside them: packages/client-web/test/inventory-store.test.ts
  (not your file) checks them, and that a new connection clears the prompt; clear a pending confirm
  the same way in `use`.

### 5. The editor (ItemsTab.tsx)

The Items tab is hand-written; the field would only show under "Every field". Add `on_drop` to the
`Item` type (:48) and a plain select in `ServiceOptions` (:957), next to the binding: labelled **When
dropped** (`aria-label="Item when dropped"`), with "As the game's rule", "Dropped on the ground",
"Thrown away (after a confirm)", "Cannot be dropped". When the item is bound on pickup (in this
form: Bound is "Bound to the character" or "Bound to the account" and Binds is "When picked up",
ItemsTab.tsx:971-972 and :1087-1112) the select is disabled with the hint "A bound item is never dropped." An
item bound when worn stays droppable until a copy is worn, so the select stays on for it.

### 6. READMEs and descriptions

inventory: the setting, the rule order (bound, then the item's rule, then the setting), the refusals
and the `away` flag. items: `on_drop`. loot: that a player's drop lands at their feet (step 0 found no
need to move it), and that `groundSeconds` and `droppedOwnerSeconds` apply to items players drop; put
that in their `.describe()` in loot/src/settings.ts too, so the editor says it.

## Not in this block

Dropping gold; dropping from storage or from what is worn; destroying bound items (they stay
undroppable); a finger dragging an item onto the world (the phone uses the card); plain labels for
enum options in the generic Settings form (it shows `ground` and `throw_away`, the description says
each in words: a later editor block if the owner asks); a log of thrown-away items beyond the
ledger; any change to kill drops or to where loot places a drop; content rows for the opening's items
(their `on_drop` stays `game`). If a test outside your files fails because of the new field or
setting (a fixed list of columns or settings), stop and name it in the report.

## Tests (each seen failing before the change)

The step 0 test with its new check, and the 0b tests, pass or fail on today's code as they find;
they guard what step 0 proved. Every other new test is seen failing before its change, except the
two marked as guards below (they keep today's behaviour and may pass at once).

- `modules/inventory/test/drop.test.ts` (new), on the real server like inventory.test.ts:446 (copy
  its setup from support.ts: `start`, `probe`, `newCharacter`, `refusal`, `rows`; register a handler
  with `r.inv.dropHandlers.register`, as inventory.test.ts:452 does). Add the items with `on_drop`
  `ground`, `throw_away` and `never` in this test's own rows, `start(modules, [...content(), ...])`,
  as services.test.ts:50-57 does, not in support.ts's `content()`: every inventory test and
  enhancement's tests (modules/enhancement/test/support.ts loads `worldContent()`) publish those
  rows. Give them ids 15 to 17 (30 to 39 are services.test.ts's), none bound on pickup (`start`
  requires a publish with no issues, warnings included). Change the setting with
  `ts.server.settings.set('inventory', { dropping: 'throw_away' })`; it answers after the module
  has read it again (tests/integration/settings-watch.test.ts). For the connected bag, connect a
  client as equip.test.ts:341-365 does (`worldContent()`, a ticket, `GameClient`, `bagMessage`, whose
  `defs` are the item views):
  - the default sends the stack through the handler (a guard);
  - under `throw_away`, a drop without `away` is refused `throw_away_unconfirmed` and changes
    nothing; with it the amount is gone, no handler ran, the ledger has a row with reason `discard`,
    from `character:<id>`, to `gone`; it works with no handler registered; part of a stack leaves
    the rest;
  - an item set to `ground` under `throw_away` goes to the handler; one set to `throw_away` under
    `ground` needs `away`;
  - `never` is refused `cannot_drop` under both settings; a bound copy is refused `bound` under every
    rule;
  - the item view's `drop` says the rule, and after the setting changes each connected bag is sent
    again with the new rule.
- `modules/items/test/content.test.ts`: `on_drop` defaults to `game`; the warning on an item bound on
  pickup with `on_drop` `throw_away`, and none with `game`.
- `modules/loot/test/client.test.ts`: Ana's client hears an item Boris drops from his bag on her map
  (client.test.ts:95-150 is the model; Boris is a `player()` with no client, so loot knows his body
  from map.changed, and `r.inv.drop` drops for him). A guard of "drawn for everyone near"; it may
  pass at once.
- `packages/client-web/test/drop.test.ts` (new): the pure decision for each rule, a bound copy and a
  stack; the confirm's text naming the item and the count.
- `packages/client-web/test/item-tooltip.test.ts`: its `def()` helper (:13) gains `drop`, so it
  typechecks; nothing else changes.
- `tests/e2e/items-editor.test.ts`, inside the item services test (:601, "sets when an item expires,
  ..."; keep it in that test, so the check's `-t "expires"` runs it): When dropped set to "Cannot be
  dropped" is saved as `on_drop: 'never'` (read with the test's `itemRow`) and shows again when the
  item is reopened; with Bound "Bound to the account" (Binds "When picked up", as the test sets it)
  the select is disabled, and with "Not bound" it is on again. Layout: at 1440 x 900 and at 390 x
  844 the select is wholly inside the "Expiry and ownership" fieldset and overlaps no other control
  (no layout sweep covers the Items tab; the editor is checked on a phone in this file at :362).
- `tests/e2e/drop-items.test.ts`. After each step the bag and the ground agree on the server (what
  left the bag is on the ground, or gone with a `discard` ledger row).
  - **PC** (1280 x 720): step 0 and 0b's parts; then Ana walks away past the pick-up range (the HUD
    offers nothing: no `#loot-pickup`), walks back and takes both with Z: the bag is whole and the
    ground empty, on the server and in `shown()`.
  - **Phone** (844 x 390, `isMobile`, `hasTouch`): the same with taps: the card's Drop, the D-pad
    (the phone's default; or the stick, as touch.test.ts:250 sets it) to walk away (no
    `#touch-pickup[data-near="1"]`) and back, the round Pick button (`#touch-pickup`, as
    tests/e2e/loot.test.ts:247-253).
  - **Throw away** (`ts.server.settings.set('inventory', { dropping: 'throw_away' })`, set back to
    `ground` at the end so the order of the tests does not matter), on PC and on the phone: the card
    says Throw away, the confirm names the item and the count, Cancel keeps it, the confirm leaves
    nothing on the ground and nothing in the bag.
  - **Cannot be dropped** (an item of the test's content with `on_drop: 'never'`): no Drop or Throw
    away on the card; on PC, dragged over the world, it stays and the bag's note
    (`#inventory-bag [role="alert"]`) shows "This item cannot be dropped.".
  - **Layout**: the HUD layout sweep does not open the bag, so here, at 844 x 390 and at 1280 x 720,
    each at Interface 50, 100 and 150, the ends and the middle of its range (settings.ts:32;
    `mmorpgDebug.ui.getState().setSetting('uiSize', 150)`), the bag window with the how-many row and
    with the confirm row open is wholly on the screen, and their buttons are inside `#inventory-bag`
    and do not overlap each other.

## Checks

`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and:

- `pnpm vitest run modules/inventory modules/items modules/loot packages/client-web/test` (add
  `modules/enhancement` if you changed inventory's test/support.ts: its support loads the same rows)
- `pnpm vitest run tests/integration/settings-watch.test.ts` (inventory's settings load changes)
- `pnpm vitest run tests/e2e/drop-items.test.ts tests/e2e/loot.test.ts tests/e2e/inventory.test.ts tests/e2e/inventory-items.test.ts`
  (the last uses the item card on PC and on a phone)
- `pnpm vitest run tests/e2e/items-editor.test.ts -t "expires"` (the item services test)
- the client's layout sweep, a client UI change: `pnpm vitest run tests/e2e/hud-layout-sweep.test.ts`
  (its phones include 844 x 390 and its computers 1280 x 720).

Commit as you go, adding only your files by name, in this order, so a run that stops at its budget
still leaves whole parts: 0 and 0b; then 1 to 3 with their unit tests; then 4 and 5; then the e2e
and the READMEs. Do not push: the workflow pushes `worker/drop1`. Your report is the body of your last
commit's message: 0b's result for each of its three parts first (passed, or the failing line and
where the cause is), then what changed, each new test with its failing line before the change, every
check with its result, and what is left.

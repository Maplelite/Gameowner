# crafting

Professions, recipes, gathering nodes and disassembly (design 2.14; owner, crafting-style:
"Mix": gathering spots with levels and no daily limit, plus upgrade recipes and breaking
gear into cores). Gameplay layer; requires `items`, `inventory`, `characters` (a craft takes
gold through characters' gold helper in the same transaction as the items) and `core-world`
(nodes stand on maps; Review D62); uses `npcs` when it is on, for the crafter's role and its
reach.

## Content

- **Professions** (`crafting.profession`): `kind` (`crafting` has recipes, `gathering` has
  nodes), `max_level`, `xp_per_level` and an icon. A character is level 1 in every profession
  until it earns points. Level n to n + 1 takes n x `xp_per_level` points, or the entry
  n - 1 of the profession's own `xp_table` (points to go from each level to the next) when it
  has one; past the list the linear rule goes on. At the top level points stop.
- **Recipes** (`crafting.recipe`): the `product` and `quantity` (and `grade`; empty: gear
  rolls its stats and grade like a drop), up to 12 `ingredients`, a `gold` cost, the
  profession and its `level`, any other `conditions` (a character level, a job) with
  `locked_text`, `craft_ms` (0: at once), `success_percent`, `loss_percent` (the share of
  each ingredient lost when it fails, rounded up; the gold is spent too), `xp` (a failure
  earns none) and `sort`.
- **Nodes** (`crafting.node`) and **placements** (`crafting.placement`): a node is a kind of
  herb or ore (a gathering profession and level, the item, `min_amount` to `max_amount`,
  `gather_ms`, `respawn_seconds`, `xp`, conditions). A placement puts it on a map at x, y
  (map pixels) with a `radius`: within it the player gets the context button. Placements are
  like an NPC's: editing one needs the map's edit lease.
- **Disassembly tables** (`crafting.disassembly`): one table names one `item`, or any gear
  of a `grade` (empty: any) in a level range. The table for the item wins, then a grade,
  then a general one. A `gold` fee and up to 12 results, each with an amount range and a
  `chance` rolled on its own.

Publish checks (`crafting.references`): a warning for a craft-and-break-down loop (a gear
recipe whose product a table breaks into every ingredient again, or into more value than the
recipe cost); every item, grade, profession, node and map named
exists; a recipe is on a crafting profession and a node on a gathering one; levels are not
above the profession's top; a placement is inside its map; conditions are known; a material
ingredient that no node, recipe or table gives is a warning (drops and shops may give it);
a crafter NPC's `profession` parameter names a crafting profession.

## Crafting

An NPC with the `crafting` role (parameter `profession`, empty for every crafting
profession) shows a Craft button; choosing it opens the window at that NPC (`crafting.window`
to the client). `crafting.open { profession?, character? }` opens it for an event or a GM
with no NPC. The window lists the recipes with what the player holds of each ingredient, the
professions with their levels, and (when any table exists) the Take apart tab. It closes on
`crafting.close`, a map change, leaving the world, or walking away from the NPC (checked
twice a second and at every request: `too_far`).

**A craft is one transaction.** `craft(characterId, request, recipeId)` checks everything
first (profession level, conditions, gold, ingredients: a quick refusal), waits out
`craft_ms` (the client shows a bar; **nothing is taken during the wait**), then in one
database transaction records the request id, takes the ingredients and gold, gives the
product (all of it or none: a full bag refuses and nothing changes) and adds the profession
points. A failed roll takes only the lost share and the gold. Because the product goes in
the same transaction as the ingredients, the slots the ingredients free count for the
product. Leaving the world, changing map, closing the window, walking away, pressing Stop or
spending an ingredient during the wait ends it with nothing taken and the request id unused.
One piece of work at a time (`busy`). The dead (`combat.dead`) and the stunned
(`status-effects.blocked` for items) cannot start or finish work, and a gather under way
stops when its player dies or, with the setting `interruptOnDamage` (default on), takes damage
(`interrupted`). Gear used as an ingredient (an upgrade recipe) is taken cheapest first
(lowest grade, then fewest upgrades, then weakest stats). What a craft, a gather or a
disassembly gives is told to `item.obtained` (reasons `craft`, `gather`, `disassemble`) after
the commit, so quests and hints hear it.

**Gathering.** The player's client is sent the nodes of its map space (`crafting.nodes`) on
entering and after any change; within a node's radius the HUD shows "Gather <name> (E)"
(the context key, as for portals and NPCs; the nearest of them wins). `gather` checks the
range, the gathering profession and level and the node's condition, and that the node is
ready and nobody else works it (`node_busy`); after `gather_ms` one transaction claims the
node (a conditional write on `crafting_node_state`, so two players or two servers cannot both
take it), gives the items and adds points. A full bag is refused before the wait (so it cannot hold the node) and again at the end.
A claimed node is empty for `respawn_seconds`, then the clients hear it come back. A map
space is its own: a dungeon copy of a map has its own nodes.

**Disassembly.** `disassemble(characterId, request, tab, slot)` at the open window: only gear
(an item of kind `equipment`), with a table; one transaction takes the gear, the fee and
gives the rolled results (a full bag keeps the gear). The window carries each piece of gear
with its table's fee and results and whether it asks twice (upgrades, or a grade of rank
`confirmFromRank` or more), so the Take apart tab shows what a piece gives before it is
broken. `crafting.levels` tells every profession's level and points on entering, a map
change and after each gain, so the character window shows them with no crafter open. The
client draws a ring on the ground at each node (bright while full, dim while empty).

The API for other modules: `craft`, `gather`, `disassemble`, `open`, `close`, `levelOf`,
`setLevel`, `nodesOf`, `tableFor`, `isOpen`, `isWorking`, `rollWith` (tests set every roll).
Commands: `crafting.open`, `crafting.level { character, profession, level }` (permission
`gm.crafting`). The ledger names `craft`, `gather` and `disassemble` with the recipe, node
or table.

## Not here yet

Learning recipes from a book, a quest or an NPC (every recipe is open to its profession
level) and a grade floor on recipes (both are B6.10b on the plan), catalysts, item quality,
and the node's picture on the map (needs credited art; the node shows as a ring and the
context button). Crafting that goes through a queue of many at once.

## Tests

`test/crafting.test.ts` (transactions, a full bag, a player leaving mid-craft, timers,
levels, the window, the NPC role), `test/gathering.test.ts` (nodes, respawn, one at a time,
full bag, leaving, walking away), `test/disassembly.test.ts`, `test/content.test.ts` (the
publish checks), `test/review.test.ts` (the dead, damage, warps, item.obtained, upgrade gear,
the points curve, the take-apart preview, levels), and in the browser `tests/e2e/crafting.test.ts` (window, button, bar, on a PC
and a phone) and `tests/e2e/crafting-editor.test.ts` (the editor's Crafting tab).

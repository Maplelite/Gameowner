# enhancement

Scroll upgrading of gear (design 2.17; owner, gear-upgrade-system: MapleStory scrolls). Gameplay
layer; requires `items`, `inventory` and `characters` (Review D61). The odds never leave the
server: a player's window asks for a preview and is sent the numbers for that one scroll on that
one piece of gear.

## Content (all edited in the editor's Enhancement tab)

- **Scroll families** (`enhancement.scroll`, table `enhancement_scroll_defs`): one row is one
  scroll item. It names the stat it adds (a stat flagged `scrollable` in characters), the gear
  kinds (`equip_type`) it fits, `success` in percent and `success_step` (points lost for each
  level the gear already has), what a failure does to the slot (`on_fail`: `lose_slot` or
  `keep`), `destroy` and `destroy_step` (the chance a failure destroys the gear: a risk
  scroll), `gains` by gear tier (the entry of the highest tier at or below the gear's) and an
  optional `max_level`. A family is the rows that share `family` and stat: the lesser (100%),
  intermediate (60%), greater (30%) and master (10%) scrolls and an optional risk scroll.
- **Slots** (`enhancement.slots`, `enhancement_item_slots`): scroll slots by gear kind and tier.
  Gear whose kind has no table, or whose tier is below every entry, has no slots and cannot be
  scrolled (the island gear starts that way).
- **Support items** (`enhancement.support`, `enhancement_support_defs`): `protect` (a failure
  does not use a slot), `luck` (adds `amount` points to success, never above 100) and
  `safeguard` (a failure does not destroy the gear) go with a scroll; `restore` (gives one used
  slot back with an `amount` percent chance, never above the gear's own count) and `reset`
  (takes every scroll off and gives all slots back) are used alone on gear. A helper can be
  limited to some scrolls. Every helper is used up by the attempt.

Publish checks: a scroll's item and stat exist, the stat is scrollable, a scroll is not wearable,
two scrolls never share an item, a gear kind is in one slot table only; warnings for a scroll
that fits no gear with slots, a scroll that never fails but has a destroy chance, and gear with
slots that no scroll fits.

## One attempt

`enhancement.apply { request, main, target, supports }` (or `EnhancementApi.apply`). One
transaction:

1. `inventory.inspect` reads the scroll, the gear and the helpers with their rows locked and
   records the request id (a repeated request answers with the first result from the log).
2. The plan is worked out from what was read: enabled, the gear is equipment, the scroll fits,
   slots are left, the level cap, each helper fits (`plan`; a preview runs the same code, so it
   never promises what the attempt would refuse).
3. The scroll and helpers are spent (`removeInstance`, ledger reason `enhance`).
4. The roll, on the server (`rollWith` replaces the random source in tests). Success: a slot is
   used, the level goes up and the stat's bonus grows (`enhancement_applied`). Failure: the slot
   is used (unless `keep` or protected), and with a destroy chance a second roll can destroy the
   gear (`inventory.destroy`, ledger reason `enhance-destroyed`; a safeguard sets that chance
   to 0).
5. The log row (`enhancement_log`): character, request, gear instance and item, scroll item and
   key, helpers, the odds it was rolled on (success, destroy, gain), the outcome, level and slots
   before and after, and the bonuses before and after.

Any failure rolls the whole thing back (tests inject one after each step). After the commit the
bag in memory reads the database again (`inventory.changed`) and worn gear's modifiers are put on
again.

## Scroll bonuses as stats

The module registers an equip modifier source with inventory (`equipModifiers`), so worn gear
carries its scroll bonuses as flat modifiers with the source `item:<instanceId>`, the same source
as the gear's own stats. The bonuses are read as the character's stats load (`stats.onLoad`),
and when gear the module does not know yet is worn (gear from a trade or mail). It also registers
an upgrade slot source (`upgradeSlots`), so the bag tells the client how many slots gear that was
never scrolled has, for its tooltip.

## Messages

Client to server: `enhancement.preview` and `enhancement.apply` (places only: a scroll, the gear,
helpers; there is nothing for a client to say about odds). Server to client: `enhancement.odds`
(the preview for one pick, or why it cannot be done), `enhancement.result`,
`enhancement.refused`, `enhancement.window` and `enhancement.gear` (each gear instance's level and bonuses, for
tooltips, and which items are scrolls and helpers so the window lists the right ones).
`client.ts` is the browser half (`EnhancementClient`); the window is in client-web
(`ScrollWindow`). A scroll smith opens it: an NPC with the `enhancement` role (npcs, optional;
`enhancement.window` opens and closes it, and walking away from the NPC closes it). The console
command `enhancement.open { character }` opens it too. The server takes `enhancement.preview` and
`enhancement.apply` only while that window is open for the sender (`enhancement.error.closed`,
"Talk to a scroll smith first."): it opens with the smith or the command, and closes when the
player walks away or leaves the world. With the `menuButton` setting on, the window needs no
smith: the menu has a Scrolls button and the rebindable key N opens it, and the server takes
attempts anywhere. An unexpected error during an attempt is answered with
`enhancement.error.failed` (nothing was spent) so the window is never left waiting.

## Settings

`enabled` (off: every attempt is refused and nothing is spent), `worn` (whether scrolls work
on gear that is worn) and `menuButton` (off by default: show a Scrolls button in the menu, and the
N key, so players can scroll anywhere and not only at a scroll smith; the client learns it in
`enhancement.gear`).

## Console

`enhancement.log { instance | character, limit }` lists attempts (permission `gm.inventory`).

## Tables

`enhancement_scroll_defs`, `enhancement_item_slots`, `enhancement_support_defs` (content),
`enhancement_applied` (instance, stat, bonus) and `enhancement_log`. `character.purged` removes
the character's log lines. A bonus row stays after gear is sold or dropped (instance ids are
never reused, so it is never read again); it goes when the gear is destroyed or reset.

## Not here

Bonus stat lines and rerolls (B6.5b), randomizer scrolls, scrolls sold by shops or dropped by
mobs (those are items; loot and shops already handle them), and enhancement inside trade and
auction (B7.6, B7.10: an instance keeps its bonuses by its id).

# trade

Face-to-face trade (B7.6) and the global gold tax (B7.6c).

- **Asking:** `/trade` or the player menu sends a request; the other accepts or declines within
  `inviteSeconds`. Only players on the same map, of the same side (the factions guard), at
  `minLevel` or more.
- **The offer:** each puts items from their bag (up to `maxItems`) and gold. Any change unlocks
  both sides, so nobody confirms what they did not see.
- **Lock, then confirm:** when both have locked, each confirms; the swap runs in one database
  transaction (items out of one bag and into the other, gold from one to the other less the tax).
  Anything that fails (an item gone, gold spent, a full bag) undoes all of it, tells both, and
  leaves the trade open and unlocked.
- **Never traded:** quest items, bound items (account-bound ones only between the account's own
  characters), items marked not tradable.
- **The gold tax:** `goldTax` in Settings, a percent with two decimals (2.75 takes 27 of 1,000),
  0 off. It leaves the game. Both see it before confirming. Other modules read it through
  `tax(gold)` (the auction house, mail).
- **Ends** when either cancels, leaves the game or changes map.

Not here yet: the trade window in the client (next), the auction house (B7.10), the tax on mail.

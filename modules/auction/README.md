# auction

The auction house (B7.10; owner, 18 November).

- **Where**: at NPCs with the `auction` role (npcs). Walking away closes it. Taking a listing
  down works anywhere.
- **Buying**: buyout only. The first player to pay the price gets the stack; a row lock makes
  sure only one does.
- **Listing**: lasts `listingHours` (48). A fee (`feePercent`, at least `minFee`) is kept even
  if it does not sell. The stack leaves the bag into escrow (`auction_listings.stack`), with its
  grade, rolled stats, upgrades and instance id. Quest, untradable and bound items stay out.
- **Places**: `slots` (10) listings at once; items with the `auction.expand` effect add more,
  up to `maxSlots`.
- **Mail**: the buyer gets the item by mail. The seller gets the price less the gold tax
  (trade's `goldTax`, B7.6c) by mail. Unsold or taken-down stacks come back by mail.
- **Price history**: every sale's unit price (`auction_sales`), shown as last, lowest and
  average of the last 50.
- One market for both factions (owner, faction-separation). Unconfirmed emails cannot list or
  buy (`verifiedOnly`).

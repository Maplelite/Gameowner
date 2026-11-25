/**
 * The first shop a new game has, kept by the sample trader on the starter map: potions, the
 * gear a new character starts without, and the next weapon up. It is shop 2, not 1, so a
 * game's own first shop is free to take number 1. Prices sit above each item's value, as a
 * shopkeeper's do; the entries use the item ids the items module seeds.
 */
export const SAMPLE_SHOPS = [
  {
    id: 2,
    name: 'shops.shop.2.name',
    buys: true,
    buyback_size: 10,
  },
];

/** What the trader sells: a potion first, then clothing, shield and weapons. */
export const SAMPLE_ENTRIES = [
  { id: 20, shop: 2, item: 7, bundle: 1, price: 30, sort: 1 },
  { id: 21, shop: 2, item: 4, bundle: 1, price: 45, sort: 2 },
  { id: 22, shop: 2, item: 5, bundle: 1, price: 60, sort: 3 },
  { id: 23, shop: 2, item: 6, bundle: 1, price: 90, sort: 4 },
  { id: 24, shop: 2, item: 1, bundle: 1, price: 75, sort: 5 },
  { id: 25, shop: 2, item: 3, bundle: 1, price: 165, sort: 6 },
  { id: 26, shop: 2, item: 2, bundle: 1, price: 180, sort: 7 },
];

/** The default-locale text of the sample shop's name. */
export const SAMPLE_STRINGS: Record<string, string> = {
  'shops.shop.2.name': 'Vell’s Supplies',
};

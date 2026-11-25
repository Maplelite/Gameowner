/**
 * The first shop a new game has, kept by the sample trader on the starter map: potions for the
 * road, and the two weapons a character does not start with. Shop 2 and entries numbered from
 * 20 keep clear of shop 1 and entries from 1, which the editor's forms and the tests make.
 * Prices sit above each item's value, as a shopkeeper's do; a character earns the gold from
 * the starter monsters' drops.
 */
export const SAMPLE_SHOPS = [
  {
    id: 2,
    name: 'shops.shop.2.name',
  },
];

/** What the trader sells: potions, then the bow or the axe a character grows into. */
export const SAMPLE_ENTRIES = [
  { id: 20, shop: 2, item: 7, price: 30, sort: 1 },
  { id: 21, shop: 2, item: 3, price: 165, sort: 2 },
  { id: 22, shop: 2, item: 2, price: 180, sort: 3 },
];

/** The default-locale text of the sample shop's name. */
export const SAMPLE_STRINGS: Record<string, string> = {
  'shops.shop.2.name': 'Vell’s Supplies',
};

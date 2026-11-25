import { c, defineMessage } from '@mmorpg/sdk';

/** The player's collection list (design 12): what each category has been handed so far. */
export const collectionMessage = defineMessage(
  'items.collection',
  c.object({
    categories: c.array(c.object({ key: c.string, items: c.array(c.u32), complete: c.bool })),
  }),
  { direction: 'server' },
);

/** The account's shared wardrobe: the costumes in it, and those this character wears. */
export const wardrobeMessage = defineMessage(
  'items.wardrobe',
  c.object({ owned: c.array(c.u32), worn: c.array(c.u32) }),
  { direction: 'server' },
);

/** The player puts a wardrobe costume on, or takes it off. */
export const wearCostume = defineMessage(
  'items.wear-costume',
  c.object({ item: c.u32, worn: c.bool }),
  { direction: 'client', rateLimit: { perSecond: 4, burst: 8 } },
);

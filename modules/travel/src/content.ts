import { defineContentType, ref, textKey, z, type ContentRow } from '@mmorpg/sdk';

/**
 * One way to travel from a dock to a place (owner, 19 November: "Make the ferries take X time-
 * make them generic ill design the boats"): a ship, an airship or a cart. Boarding takes the fee
 * and, when the route has a deck map, puts the player on the deck for `seconds`; then the player
 * arrives at the destination. With no deck map the trip is instant. Every field is the owner's to
 * set in the Database.
 */
export const travelRoutes = defineContentType({
  id: 'travel.route',
  table: 'travel_routes',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default('').describe('What the route is called, for the dock’s list.'),
    kind: z
      .enum(['ship', 'airship', 'cart'])
      .default('ship')
      .describe('What carries the player (a word for the list; the deck map is what they see).'),
    fee: z.number().int().min(0).max(1_000_000_000).default(0).describe('Gold to board.'),
    min_level: z.number().int().min(0).max(1000).default(0).describe('The level needed to board.'),
    deck_map: ref('core-world.map', z.number().int().positive())
      .nullable()
      .default(null)
      .describe('The map the trip is spent on (the boat or the airship); none: an instant trip.'),
    seconds: z
      .number()
      .int()
      .min(0)
      .max(3600)
      .default(60)
      .describe('How long the trip takes on the deck, in seconds.'),
    to_map: ref('core-world.map', z.number().int().positive()).describe('Where the trip ends.'),
    to_x: z.number().nonnegative().describe('Where on that map, in pixels (x).'),
    to_y: z.number().nonnegative().describe('Where on that map, in pixels (y).'),
  }),
});
export type TravelRoute = ContentRow<typeof travelRoutes>;

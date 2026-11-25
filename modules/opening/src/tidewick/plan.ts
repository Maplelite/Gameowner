/**
 * Tidewick, rebuilt (owner, 15 November: "All new town"; nothing kept from the old town's
 * layout). Every place in the town is here, in tiles, so the map, its doors, its people, the
 * story's steps and the tests all read the same plan (opening.md A4):
 *
 *   north   the lighthouse on the north-west rise, the meadow gate at the top of the north road,
 *           the columned shrine (the respawn) in the north-east with Hobb's green below it
 *   middle  the paved square with the well (where newcomers wake); the store and the inn on its
 *           north side, the post office to the east, the Bent Anchor tavern to the west
 *   east    the road to the farm gate, the forge beside it, the herb garden below
 *   west    the dune hut on the shore
 *   south   the harbour bay in the south-west with the ferry pier, the jetty and the guardhouse;
 *           the south road down to the beach gate, which Kichi's first walk follows
 */

export type Spot = readonly [x: number, y: number];
/** A building's footprint (tiles, inclusive) and the column of its door on the south wall. */
export interface Footprint {
  at: readonly [x0: number, y0: number, x1: number, y1: number];
  door: number | null;
}

export const PLAN = {
  size: { width: 56, height: 48 },
  /** Where a new character wakes: on the square, beside the well. */
  spawn: [32.5, 19.5] as Spot,
  /** Where the dead wake, and a Lamplight Scroll takes you: in front of the shrine. */
  respawn: [49.5, 9.6] as Spot,
  well: [32.5, 18.2] as Spot,

  /** The road gates: `at` is the portal, `arrive` where a traveller coming back stands. */
  gates: {
    north: { at: [32.5, 1.4] as Spot, arrive: [32.5, 4.4] as Spot },
    south: { at: [32.5, 46.4] as Spot, arrive: [32.5, 43.4] as Spot },
    east: { at: [54.4, 18.5] as Spot, arrive: [51.4, 18.5] as Spot },
    /** Down to the shore where newcomers wake (owner, 20 November). */
    shore: { at: [3.6, 22.5] as Spot, arrive: [5.6, 22.5] as Spot },
  },

  /** The buildings. */
  houses: {
    store: { at: [25, 6, 30, 9], door: 27 },
    inn: { at: [34, 6, 40, 9], door: 37 },
    post: { at: [43, 11, 47, 14], door: 45 },
    tavern: { at: [13, 14, 19, 18], door: 16 },
    guardhouse: { at: [10, 25, 15, 28], door: 12 },
    hut: { at: [3, 17, 7, 20], door: 5 },
    loft: { at: [5, 3, 10, 8], door: 7 },
    smithy: { at: [44, 21, 49, 24], door: null },
  } satisfies Record<string, Footprint>,

  /** The ground: the square's paving, the shrine's floor, the herb garden, the harbour bay. */
  square: [24, 12, 40, 23] as const,
  shrine: [45, 2, 53, 8] as const,
  garden: [41, 28, 51, 37] as const,
  bay: [3, 33, 21, 47] as const,
  /** The ferry pier into the bay, and the jetty from the east shore. */
  ferryPier: [8, 30, 9, 44] as const,
  jetty: [12, 39, 24, 40] as const,

  /** Where Tidewick's people stand. */
  people: {
    nell: { at: [30, 42.6] as Spot, facing: 'right' },
    hobb: { at: [47, 10.8] as Spot, facing: 'down' },
    dorran: { at: [46.5, 25.6] as Spot, facing: 'up' },
    wenna: { at: [46, 32.6] as Spot, facing: 'down' },
    scrollsmith: { at: [37.5, 15.6] as Spot, facing: 'down' },
    saro: { at: [27.5, 16.6] as Spot, facing: 'right' },
    abel: { at: [14.5, 39.6] as Spot, facing: 'down' },
    odo: { at: [30.5, 3.6] as Spot, facing: 'down' },
    liesl: { at: [52.5, 20.6] as Spot, facing: 'left' },
    pim: { at: [35.5, 21.6] as Spot, facing: 'down' },
    aldo: { at: [49, 4.6] as Spot, facing: 'down' },
    /** The two recruiters: Dame Elsabet at the ferry pier's head, Captain Idris on the jetty. */
    elsabet: { at: [8.5, 31.6] as Spot, facing: 'down' },
    idris: { at: [18.5, 39.6] as Spot, facing: 'down' },
    /** Kichi at the harbour crates (K6). */
    kichi: { at: [23.5, 34.6] as Spot, facing: 'down' },
  },

  /** Kichi's first walk (K1 to K5, opening.md B16): from beside the well down the south road. */
  kichi: {
    k1: [34.5, 20.5] as Spot,
    k2: [32.5, 28.5] as Spot,
    k3: [32.5, 33.5] as Spot,
    k4: [32.5, 38.5] as Spot,
    k5: [34.5, 41.5] as Spot,
    /** K9: by the well, once a family is picked (E5). */
    k9: [34.5, 18.5] as Spot,
  },
  /** The touch steps between them: walking over each moves Kichi on. */
  touches: [
    [32.5, 26.5],
    [32.5, 31.5],
    [32.5, 36.5],
  ] as readonly Spot[],

  /** The gangway at the end of the ferry pier. */
  gangway: [8.5, 43.5] as Spot,
  /** The Cleric's trial door at the back of the shrine, and where leaving it puts you. */
  trialDoor: { at: [52, 4.4] as Spot, out: [52, 5.6] as Spot },
} as const;

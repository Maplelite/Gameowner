import { PLAN } from './plan.js';

/**
 * Where Tidewick's three road gates are (tiles): the south gate to the beach, the north gate
 * to the meadow and the east road to the orchard. `at` is the portal; `arrive` is where a
 * traveller coming back stands, three tiles inside the edge.
 */
export const TIDEWICK_GATES = PLAN.gates satisfies Record<
  string,
  { at: readonly [number, number]; arrive: readonly [number, number] }
>;

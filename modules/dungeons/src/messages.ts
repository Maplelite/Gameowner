import { c, defineMessage } from '@mmorpg/sdk';

/** The states of a run, in the order the status message numbers them. */
export const RUN_STATES = ['running', 'cleared', 'failed', 'timed_out', 'abandoned'] as const;
export type RunState = (typeof RUN_STATES)[number];

/**
 * The dungeon a player is in, for the HUD: its name (a string key), the run's state (an index
 * into `RUN_STATES`), the time left in milliseconds (-1 for no clock; after a clear, the time
 * until everyone is sent out), and how many are in the run. Sent on arrival, on a change and
 * every `statusSeconds`. `name` empty means the player is not in a run (any more).
 */
export const statusMessage = defineMessage(
  'dungeons.status',
  c.object({ name: c.string, state: c.u8, remainingMs: c.i32, members: c.u8 }),
  { direction: 'server' },
);

/**
 * The chest of a cleared run, to the player who opened it: gold, EXP and the items (item
 * ids with quantity). Items that did not fit the bag came by mail.
 */
export const chestMessage = defineMessage(
  'dungeons.chest',
  c.object({
    name: c.string,
    gold: c.u32,
    exp: c.u32,
    items: c.array(c.object({ item: c.u32, quantity: c.u32 })),
  }),
  { direction: 'server' },
);

/**
 * A change of the copy's fog in the middle of a fight (opening gap 3: "Old Grin" turns the
 * lights out): the colour, the density per tile and the ground mist, faded over `fadeMs`.
 * An empty colour puts the map's own fog back.
 */
export const fogMessage = defineMessage(
  'dungeons.fog',
  c.object({ color: c.string, density: c.f32, ground: c.f32, fadeMs: c.u32 }),
  { direction: 'server' },
);

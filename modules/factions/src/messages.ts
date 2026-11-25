import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

const side = c.object({ id: c.u32, name: c.string, color: c.string, emblem: c.string });

export type SideView = CodecType<typeof side>;

/** The sides of the game, sent as a character enters and when content changes. */
export const sidesMessage = defineMessage('factions.sides', c.object({ sides: c.array(side) }), {
  direction: 'server',
});

/**
 * The side of a body in view, for its name tag; sent when it comes into view and when it
 * changes. `faction` 0 is no side.
 */
export const tagMessage = defineMessage(
  'factions.tag',
  c.object({ entity: c.u32, faction: c.u32 }),
  { direction: 'server' },
);

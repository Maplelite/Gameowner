import { serverLocal, z } from '@mmorpg/sdk';
import { ITEMS } from './ids.js';

/**
 * Whether this server's first start writes the opening: GAME_WORLD=opening in the
 * environment (the deploy image sets it), else not, so tests and a game of one's own start
 * with the starter field alone. `demo` is the demo world's, `opening` and `demo` exclude
 * each other because one variable picks.
 */
function seedDefault(): boolean {
  const world = process.env.GAME_WORLD;
  if (world === undefined || world === '') return false;
  if (world === 'opening') return true;
  if (world === 'demo') return false;
  throw new Error('GAME_WORLD must be opening or demo');
}

/** opening settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /** The seed writes the opening on a new database. Read only when the seed runs. */
  seed: serverLocal(
    z
      .boolean()
      .default(seedDefault())
      .describe('A new database gets the opening (GAME_WORLD=opening turns it on by default).'),
  ),
  /**
   * Skills every new character knows at level 1, on its skill bar from key 1 (skills it
   * cannot learn are left out). Empty until the seed writes the opening.
   */
  starterSkills: z
    .array(z.number().int().positive())
    .max(12)
    .default([])
    .describe('Skills a new character knows, on its skill bar from key 1.'),
  /**
   * The parts of the game already written (the seed adds each one once, so the editor's
   * changes stay and a part from a later update arrives by itself). Leave it alone.
   */
  seededParts: z
    .array(z.string())
    .default([])
    .describe('The parts of the game already written. Leave this alone.'),
  /** Items a new character finds on its skill bar (slot 0 is key 1). */
  starterItems: z
    .array(
      z.object({
        slot: z.number().int().min(0).max(11),
        item: z.number().int().positive(),
      }),
    )
    .max(12)
    .default([])
    .describe('Items on a new character’s skill bar: the slot (0 is key 1) and the item.'),
});

export type OpeningSettings = z.output<typeof settingsSchema>;

/**
 * No starter skill: a Beginner fights with the basic attack and learns its skills from
 * level 2 (owner, 15 November). What the seed sets `starterSkills` to.
 */
export const OPENING_STARTER_SKILLS: readonly number[] = [];

/** The tonics on keys 2 and 3. */
export const OPENING_STARTER_ITEMS: readonly { slot: number; item: number }[] = [
  { slot: 1, item: ITEMS.petalTonic },
  { slot: 2, item: ITEMS.dewdropTonic },
];

/** The club a new Beginner wears (the starting kit). */
export const STARTER_WEAPON = ITEMS.driftwoodClub;

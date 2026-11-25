import { serverLocal, z } from '@mmorpg/sdk';
import { ITEMS, SKILLS } from './ids.js';

/**
 * Whether this server's first start builds the demo world (B9.0): GAME_WORLD=demo or
 * DEMO_WORLD=1 in the environment, else not, so a test or a new game of one's own starts
 * with the starter field alone. GAME_WORLD=opening (the deploy image) is the real game, so
 * the demo stays off.
 */
function seedDefault(): boolean {
  const world = process.env.GAME_WORLD;
  if (world !== undefined && world !== '') {
    if (world === 'demo') return true;
    if (world === 'opening') return false;
    throw new Error('GAME_WORLD must be opening or demo');
  }
  const set = process.env.DEMO_WORLD;
  if (set === undefined || set === '' || set === '0') return false;
  if (set === '1') return true;
  throw new Error('DEMO_WORLD must be 1 or 0');
}

/** demo-world settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * The seed writes the demo world (maps, monsters, the Warrior, items, drops, hints) on a
   * new database. Read only when the seed runs: a game once made is never touched again.
   */
  seed: serverLocal(
    z
      .boolean()
      .default(seedDefault())
      .describe('A new database gets the demo world (DEMO_WORLD=1 turns it on by default).'),
  ),
  /**
   * Skills every new character knows at level 1 and finds on its skill bar, in order from
   * the first slot (key 1); skills it cannot learn are left out. Empty until the seed writes
   * the demo world, which sets the Warrior's four (`DEMO_STARTER_SKILLS`).
   */
  starterSkills: z
    .array(z.number().int().positive())
    .max(12)
    .default([])
    .describe('Skills a new character knows, on its skill bar from key 1.'),
  /**
   * Items a new character finds on its skill bar (slot 0 is key 1): the starting kit's
   * potions on keys 6 and 7, which are the touch screen's two potion buttons too. Empty until
   * the seed writes the demo world (`DEMO_STARTER_ITEMS`).
   */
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

export type DemoSettings = z.output<typeof settingsSchema>;

/**
 * The starting potions on keys 6 and 7 (slots 5 and 6: the touch potion buttons), what the
 * seed sets `starterItems` to.
 */
export const DEMO_STARTER_ITEMS = [
  { slot: 5, item: ITEMS.redPotion },
  { slot: 6, item: ITEMS.bluePotion },
] as const;

/** The Warrior's four skills, on keys 1 to 4: what the seed sets `starterSkills` to. */
export const DEMO_STARTER_SKILLS = [
  SKILLS.powerStrike,
  SKILLS.slashBlast,
  SKILLS.warCry,
  SKILLS.charge,
] as const;

import { defineContentType, z, type ContentRow } from '@mmorpg/sdk';

/** The boards a title can be earned on (the website's Rankings boards). */
export const TITLE_BOARDS = [
  'level',
  'class',
  'fame',
  'honor',
  'pk',
  'quests',
  'professions',
] as const;
export type TitleBoard = (typeof TITLE_BOARDS)[number];

/**
 * How a title is earned (owner, 18 November): the top of a board (checked each day; lost when the
 * character drops out), an achievement (kept for good: a level reached, a number of quests done, a
 * quest done, a boss defeated), or given (by an item, an event or a game master), kept for good.
 */
export const TITLE_RULES = ['board', 'level', 'quests', 'quest', 'boss', 'given'] as const;
export type TitleRule = (typeof TITLE_RULES)[number];

export const titleDefs = defineContentType({
  id: 'titles.title',
  table: 'titles_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: z
      .string()
      .min(1)
      .max(40)
      .describe('The title as shown under the name, e.g. "the Ascendant".'),
    color: z
      .string()
      .regex(/^(#[0-9a-fA-F]{6})?$/)
      .default('')
      .describe('Its colour under the name (#rrggbb); empty: the name tags’ guild-line colour.'),
    rule: z
      .enum(TITLE_RULES)
      .default('given')
      .describe(
        'How it is earned: board (the top places, checked daily, lost on dropping out), level, quests (a number done), quest (one done), boss (one defeated), or given (an item, event or game master). All but board are kept for good.',
      ),
    board: z.enum(TITLE_BOARDS).default('level').describe('The board, for a board title.'),
    top: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(1)
      .describe('For a board title: the places that earn it (1: only the first; 10: the top ten).'),
    job: z
      .number()
      .int()
      .positive()
      .nullable()
      .default(null)
      .describe('For the class board: the job whose top earns it.'),
    value: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('The level to reach, the number of quests, or the quest or monster id, by rule.'),
  }),
});
export type TitleDef = ContentRow<typeof titleDefs>;

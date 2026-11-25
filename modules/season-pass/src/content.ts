import { defineContentType, z, type ContentRow } from '@mmorpg/sdk';

const DAY = 24 * 60 * 60 * 1000;

/**
 * A season of the pass (owner, 18 November: free for everyone, 50 levels, a new theme every two
 * months). It runs from `starts` (00:00 UTC) for `days` days; each level takes `level_exp` pass EXP
 * and gives `points` to spend on the season's rewards.
 */
export const seasons = defineContentType({
  id: 'season-pass.season',
  table: 'season_pass_seasons',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: z
      .string()
      .min(1)
      .max(60)
      .describe('The season’s name, its theme: e.g. "Lanterns of Winter".'),
    starts: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .describe('The day it starts, at 00:00 UTC (YYYY-MM-DD).'),
    days: z
      .number()
      .int()
      .min(1)
      .max(366)
      .default(61)
      .describe('How many days it runs (two months: 61).'),
    levels: z.number().int().min(1).max(200).default(50).describe('Its levels.'),
    level_exp: z.number().int().min(1).default(1000).describe('Pass EXP for each level.'),
    points: z
      .number()
      .int()
      .min(1)
      .default(1)
      .describe('Points each level gives, to spend on rewards.'),
  }),
});
export type Season = ContentRow<typeof seasons>;

/** A reward on a season's list: an item, its price in points, and how many a character may take. */
export const rewards = defineContentType({
  id: 'season-pass.reward',
  table: 'season_pass_rewards',
  key: 'id',
  schemaVersion: 2,
  migrations: {
    // Version 1 rewards were not bound; earned rewards are bound from version 2 (owner, 20 November).
    1: (row) => ({ ...row, bound: row.bound ?? true }),
  },
  schema: z.object({
    id: z.number().int().positive(),
    season: z.number().int().positive().describe('The season whose list it is on.'),
    item: z.number().int().positive().describe('The item.'),
    quantity: z.number().int().min(1).default(1),
    cost: z.number().int().min(1).describe('Its price in pass points.'),
    times: z
      .number()
      .int()
      .min(0)
      .default(1)
      .describe('How many times a character may take it this season (0: no limit).'),
    bound: z
      .boolean()
      .default(true)
      .describe(
        'Bound to the character that takes it: it cannot be traded, sold to players or mailed (owner, 20 November).',
      ),
  }),
});
export type Reward = ContentRow<typeof rewards>;

/**
 * A quest that gives pass EXP (owner: daily, weekly and seasonal quests): each time it is done
 * while a season runs. `season` 0: every season; otherwise only that one (a seasonal quest).
 */
export const passQuests = defineContentType({
  id: 'season-pass.quest',
  table: 'season_pass_quests',
  key: 'quest',
  schemaVersion: 1,
  schema: z.object({
    quest: z.number().int().positive().describe('The quest.'),
    season: z.number().int().min(0).default(0).describe('Only in this season (0: every season).'),
    exp: z.number().int().min(1).describe('Pass EXP each time it is done.'),
  }),
});
export type PassQuest = ContentRow<typeof passQuests>;

/** When a season starts and ends (epoch ms). */
export function seasonSpan(s: Pick<Season, 'starts' | 'days'>): { from: number; to: number } {
  const from = Date.parse(`${s.starts}T00:00:00Z`);
  return { from, to: from + s.days * DAY };
}

/** A pass level for some pass EXP, at most the season's levels. */
export const levelOf = (s: Pick<Season, 'levels' | 'level_exp'>, exp: number): number =>
  Math.min(s.levels, Math.floor(exp / s.level_exp));

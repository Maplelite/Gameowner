import { z } from '@mmorpg/sdk';

import { LOOT_RULES } from './loot-rules.js';
export { LOOT_RULES, type LootRule } from './loot-rules.js';

const minutes = z
  .number()
  .int()
  .nonnegative()
  .max(60 * 24 * 365);

/** parties settings, per game in core_module_settings (design 2.14.4: all editable live). */
export const settingsSchema = z.object({
  maxMembers: z
    .number()
    .int()
    .min(2)
    .max(50)
    .default(6)
    .describe('The most members in one party (design 16.2: six).'),
  inviteSeconds: z
    .number()
    .int()
    .min(5)
    .max(600)
    .default(30)
    .describe('Seconds an invite waits for an answer.'),
  membersCanInvite: z
    .boolean()
    .default(false)
    .describe('Whether any member may invite, not only the leader.'),
  defaultLootRule: z
    .enum(LOOT_RULES)
    .default('shared')
    .describe(
      'The loot rule of a new party: shared (every member on the map may take a drop), free (anyone at once), round-robin (each drop in turn) or leader (the leader first).',
    ),
  /** Owner, party-sharing: modern MapleStory. */
  exp: z
    .object({
      enabled: z.boolean().default(true).describe('Whether party members share kill EXP.'),
      levelRange: z
        .number()
        .int()
        .nonnegative()
        .max(1000)
        .default(15)
        .describe('A member shares in EXP earned by a member at most this many levels away.'),
      bonusPercentPerMember: z
        .number()
        .nonnegative()
        .max(100)
        .default(10)
        .describe('Extra EXP, in percent, for each member sharing beyond the first.'),
      sources: z
        .array(z.string().min(1))
        .default(['mob'])
        .describe('EXP sources that are shared, by prefix (mob:12 is "mob"). Quests are not.'),
    })
    .prefault({}),
  gold: z
    .object({
      enabled: z.boolean().default(true).describe('Whether picked up gold is split.'),
      pickerBonusPercent: z
        .number()
        .nonnegative()
        .max(1000)
        .default(25)
        .describe('The picker takes a share this many percent bigger than the others.'),
    })
    .prefault({}),
  offline: z
    .object({
      memberMinutes: minutes
        .default(60 * 24 * 14)
        .describe('A member out of the world this long leaves the party (0: never).'),
      leaderMinutes: minutes
        .default(60 * 24)
        .describe('A leader out of the world this long passes the lead on (0: never).'),
    })
    .prefault({}),
  refreshMs: z
    .number()
    .int()
    .min(100)
    .max(10_000)
    .default(500)
    .describe('How often members hear changed HP and levels, in milliseconds.'),
});

export type PartySettings = z.output<typeof settingsSchema>;

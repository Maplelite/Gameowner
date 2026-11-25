import { z } from '@mmorpg/sdk';

const rank = z.number().int().min(1).max(5);

/** guilds settings, per game in core_module_settings; all read again on save. */
export const settingsSchema = z.object({
  enabled: z
    .boolean()
    .default(true)
    .describe(
      'Guilds on. Off: no guild can be founded, joined or left; the guild line, the guild ' +
        'channel and the guild group are gone; guilds and members stay and come back when it is on again.',
    ),
  atCenter: z
    .boolean()
    .default(true)
    .describe(
      'Founding a guild and applying to one happen at a Guild Center NPC (the guild_center role). ' +
        'Off: founding from the guild window, as before. Invites from members work anywhere either way.',
    ),
  maxApplications: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(5)
    .describe('How many guilds one player may have applied to at once.'),
  minLevel: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(10)
    .describe('The level a character needs to found a guild.'),
  createFee: z
    .number()
    .int()
    .min(0)
    .max(2_000_000_000)
    .default(50_000)
    .describe('Gold it costs to found a guild (0: free).'),
  startSlots: z
    .number()
    .int()
    .min(2)
    .max(500)
    .default(10)
    .describe('Places a new guild has. The master buys more with gold.'),
  slotStep: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(5)
    .describe('Places a guild master buys at a time.'),
  maxSlots: z
    .number()
    .int()
    .min(2)
    .max(500)
    .default(100)
    .describe('The most places a guild can have.'),
  slotFee: z
    .number()
    .int()
    .min(0)
    .max(2_000_000_000)
    .default(100_000)
    .describe(
      'Gold the first purchase of places costs; each purchase after it costs this much more ' +
        '(the second twice this, the third three times).',
    ),
  noticeLength: z
    .number()
    .int()
    .min(0)
    .max(500)
    .default(200)
    .describe('Letters in the guild notice, at most (0: no notice).'),
  awayDays: z
    .number()
    .int()
    .min(0)
    .max(365)
    .default(30)
    .describe(
      'Days a guild master may stay out of the game before the guild passes to the member of ' +
        'the best rank who played in that time (0: never).',
    ),
  inviteSeconds: z
    .number()
    .int()
    .min(5)
    .max(600)
    .default(60)
    .describe('How long a guild invite waits, in seconds.'),
  nameLength: z
    .object({
      min: z.number().int().min(1).max(32).default(3),
      max: z.number().int().min(1).max(32).default(16),
    })
    .refine((n) => n.min <= n.max, 'min is more than max')
    .default({ min: 3, max: 16 })
    .describe('Letters in a guild name, at least and at most.'),
  pointsPerLevel: z
    .number()
    .int()
    .min(0)
    .max(100_000)
    .default(5)
    .describe('Guild points the guild earns each time a member gains a level.'),
  pointsPerQuest: z
    .number()
    .int()
    .min(0)
    .max(100_000)
    .default(10)
    .describe('Guild points the guild earns each time a member finishes a quest.'),
  maxPoints: z
    .number()
    .int()
    .min(0)
    .max(1_000_000_000)
    .default(1_000_000)
    .describe('The most guild points a guild can hold.'),
  symbolFee: z
    .number()
    .int()
    .min(0)
    .max(2_000_000_000)
    .default(10_000)
    .describe('Gold it costs to change the guild symbol (0: free).'),
  symbolHours: z
    .number()
    .int()
    .min(0)
    .max(720)
    .default(24)
    .describe('Hours a guild waits between symbol changes (0: no wait).'),
  symbols: z
    .boolean()
    .default(true)
    .describe('Guild symbols shown beside the guild name. Off: none is shown or can be drawn.'),
  inviteRank: rank
    .default(2)
    .describe(
      'The lowest rank that may invite: 1 the master only, 2 the master and the vice master, 5 everyone. A master can change this per guild.',
    ),
  kickRank: rank
    .default(2)
    .describe('The lowest rank that may remove members, and only members of a lower rank.'),
  promoteRank: rank
    .default(2)
    .describe(
      'The lowest rank that may raise or lower members, only below its own rank. A master can change this per guild.',
    ),
  noticeRank: rank.default(2).describe('The lowest rank that may write the guild notice.'),
});

export type GuildSettings = z.infer<typeof settingsSchema>;

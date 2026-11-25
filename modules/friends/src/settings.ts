import { z } from '@mmorpg/sdk';

/**
 * What a block can stop: the kinds other modules ask the guard about. Chat hides the
 * blocked player's lines. Friend requests are always stopped, so they are not listed.
 */
export const BLOCK_KINDS = [
  'whisper',
  'party.invite',
  'trade',
  'mail',
  'guild.invite',
  'chat',
] as const;

export type BlockKind = (typeof BLOCK_KINDS)[number];

/** friends settings, per game in core_module_settings (design 2.14.3: editable live). */
export const settingsSchema = z.object({
  maxFriends: z
    .number()
    .int()
    .min(1)
    .max(500)
    .default(20)
    .describe('Places in a friend list before any expansion (design 16.1: 20).'),
  maxExtraFriends: z
    .number()
    .int()
    .nonnegative()
    .max(500)
    .default(30)
    .describe('The most places an expansion item can add on top of the base list.'),
  maxBlocked: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(50)
    .describe('The most players one character can block.'),
  maxGroups: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(8)
    .describe('The most friend groups one character can use.'),
  groupNameLength: z
    .number()
    .int()
    .min(1)
    .max(40)
    .default(20)
    .describe('The longest group name, in letters.'),
  noteLength: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(60)
    .describe('The longest note on a friend, in letters.'),
  maxRequests: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(30)
    .describe('Requests one player can have waiting at once (to stop a flood).'),
  maxSentRequests: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(20)
    .describe('Requests one player can have waiting for an answer at once (to stop a flood).'),
  reaskSeconds: z
    .number()
    .int()
    .nonnegative()
    .max(86_400)
    .default(60)
    .describe(
      'Seconds before a player can ask the same player again after taking a request back or being turned down (0: at once).',
    ),
  requestDays: z
    .number()
    .int()
    .nonnegative()
    .max(365)
    .default(14)
    .describe('Days a request waits for an answer before it ends (0: never).'),
  blockKinds: z
    .array(z.enum(BLOCK_KINDS))
    .default([...BLOCK_KINDS])
    .describe(
      'What a block stops: whisper, party.invite (party invitations), trade, mail, guild.invite (guild invitations) and chat (the blocked player’s lines are hidden). Friend requests are always stopped.',
    ),
});

export type FriendSettings = z.output<typeof settingsSchema>;

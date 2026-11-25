import { z } from '@mmorpg/sdk';

/** mail settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  playerMail: z
    .boolean()
    .default(true)
    .describe('Whether players can send mail to each other (system mail always works).'),
  capacity: z
    .number()
    .int()
    .positive()
    .max(1000)
    .default(100)
    .describe(
      'How much mail a mailbox holds. Player mail to a full mailbox is refused; system mail waits and arrives as room is made.',
    ),
  maxAttachments: z
    .number()
    .int()
    .nonnegative()
    .max(20)
    .default(5)
    .describe('The most item stacks one player mail can carry.'),
  postage: z
    .number()
    .int()
    .nonnegative()
    .max(1_000_000)
    .default(10)
    .describe('Gold the sender pays to send one player mail (gone, not given to anyone).'),
  maxGold: z
    .number()
    .int()
    .positive()
    .max(2_000_000_000)
    .default(2_000_000_000)
    .describe('The most gold one player mail can carry.'),
  subjectMax: z.number().int().positive().max(200).default(60).describe('Letters in a subject.'),
  bodyMax: z.number().int().positive().max(5000).default(1000).describe('Letters in a message.'),
  expireDays: z
    .number()
    .int()
    .positive()
    .max(365)
    .default(30)
    .describe(
      'How many days mail waits. It goes at the daily reset after that; unclaimed player mail goes back to its sender once.',
    ),
  verifiedOnly: z
    .boolean()
    .default(true)
    .describe(
      'Players whose email is not confirmed cannot send player mail (play first, sign-up). Needs accounts.',
    ),
  requireMailbox: z
    .boolean()
    .default(false)
    .describe(
      'Mail can be read and sent only at a mailbox (an NPC with the mail role or an event); else also from the menu.',
    ),
});

export type MailSettings = z.output<typeof settingsSchema>;

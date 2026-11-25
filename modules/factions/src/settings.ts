import { z } from '@mmorpg/sdk';

const kinds = z.array(z.string().regex(/^[a-z][a-z0-9.-]*$/));

/** factions settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  minLevel: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(10)
    .describe('The level a character needs to choose a side (owner: level 10).'),
  separated: kinds
    .default(['chat', 'party.invite', 'mail', 'trade', 'guild.invite'])
    .describe(
      'The things that stay within a side: chat lines, party invites, mail, trade and guild invites. Whispers and the auction house are left out, so friends on different sides can still talk.',
    ),
  sharedLandMixes: kinds
    .default(['chat', 'party.invite'])
    .describe(
      'Of those, the ones that cross sides when both players stand in shared land (the Ashfen).',
    ),
  smallerSide: z
    .object({
      gapPercent: z
        .number()
        .min(0)
        .max(100)
        .default(10)
        .describe('How much smaller (in percent) a side must be than the biggest to get a gift.'),
      playedDays: z
        .number()
        .int()
        .min(1)
        .max(365)
        .default(14)
        .describe('A character counts for its side when it played in this many days.'),
      gold: z
        .number()
        .int()
        .min(0)
        .max(100_000_000)
        .default(2000)
        .describe('Gold given to a character who chooses the smaller side.'),
      effects: z
        .array(z.object({ type: z.string().min(1), params: z.unknown().optional() }))
        .default([])
        .describe(
          'More gifts, as effects (for example inventory.give). They run for the character at the choice.',
        ),
    })
    .prefault({})
    .describe('The small welcome gift for the smaller side (owner, W7).'),
});

export type FactionSettings = z.output<typeof settingsSchema>;

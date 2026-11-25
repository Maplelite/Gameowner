import { z } from '@mmorpg/sdk';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour as #rrggbb');

/** targeting settings, per game in core_module_settings (design 8.3: all in the game config). */
export const settingsSchema = z.object({
  /** The ring's colour for each relation (design 8.2); colour-blind styles add shapes. */
  colors: z
    .object({
      enemy: color.default('#e5484d'),
      friendly: color.default('#46a758'),
      neutral: color.default('#ffc53d'),
    })
    .prefault({})
    .describe('The ring colour under a target, by relation (#rrggbb): enemy, friendly, neutral.'),
  range: z
    .number()
    .int()
    .positive()
    .max(4096)
    .default(448)
    .describe('How far away a target can be selected or cycled to, in pixels.'),
  leashFactor: z
    .number()
    .min(1)
    .max(10)
    .default(2)
    .describe('A selected target farther than this many times the range is dropped.'),
  autoTarget: z
    .boolean()
    .default(true)
    .describe(
      'With nothing selected in reach, attacks and skills take the nearest valid target in their range.',
    ),
  requireTarget: z
    .boolean()
    .default(true)
    .describe(
      'Attacks and skills aimed at enemies need a target: with none in reach they do nothing and cost nothing. Off, they go along the way you face.',
    ),
  facingArc: z
    .number()
    .min(0)
    .max(360)
    .default(180)
    .describe('Picked automatically, targets within this many degrees of the facing come first.'),
  attackOnSelect: z
    .boolean()
    .default(true)
    .describe(
      'Selecting an enemy starts hitting it while it is in reach, until it dies or the player walks away.',
    ),
  tapGroundClears: z
    .boolean()
    .default(true)
    .describe('Tapping or clicking where there is no target (the ground) clears the target.'),
  targetPanel: z
    .boolean()
    .default(false)
    .describe(
      "The target panel: the target's level and a big HP bar at the top of the screen, with a Clear button beside it on a phone. Off, the monster's own name and HP bar show.",
    ),
  cycleCount: z
    .number()
    .int()
    .min(1)
    .max(64)
    .default(12)
    .describe('How many nearby targets the cycle key goes through, nearest first.'),
});

export type TargetingSettings = z.output<typeof settingsSchema>;

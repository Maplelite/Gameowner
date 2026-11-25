import { z } from '@mmorpg/sdk';

/**
 * The quest arrow's shapes and look by default (owner, 7 November). The game and the editor
 * draw them from the shared quest-arrow shapes, which have the same names.
 */
const ARROW_SHAPES = ['arrow', 'triangle', 'chevron', 'pointer', 'diamond', 'dot'] as const;
const ARROW = { color: '#ffd84a', size: 28, opacity: 1, distance: 70, pulse: false, outline: true };

/** quests settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  maxActive: z
    .number()
    .int()
    .positive()
    .max(200)
    .default(30)
    .describe('The most quests a character can have going at once.'),
  maxTracked: z
    .number()
    .int()
    .positive()
    .max(10)
    .default(5)
    .describe('The most quests the on-screen tracker follows at once.'),
  partyRange: z
    .number()
    .nonnegative()
    .max(5000)
    .default(640)
    .describe('Pixels: a party quest counts a kill for the members this near the one who made it.'),
  pointer: z
    .boolean()
    .default(true)
    .describe('Whether the game points an arrow at the next quest target (B8.19).'),
  pointerBelowLevel: z
    .number()
    .int()
    .nonnegative()
    .max(1000)
    .default(15)
    .describe(
      'Below this level, a character with no quest going is pointed at the next quest giver. 0: never.',
    ),
  pointerColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default(ARROW.color)
    .describe("The quest arrow's colour."),
  pointerShape: z
    .enum(ARROW_SHAPES)
    .default('arrow')
    .describe("The quest arrow's shape: arrow, triangle, chevron, pointer, diamond or dot."),
  pointerSize: z
    .number()
    .int()
    .min(12)
    .max(64)
    .default(ARROW.size)
    .describe('Pixels: how big the quest arrow is drawn.'),
  pointerOpacity: z
    .number()
    .min(0.1)
    .max(1)
    .default(ARROW.opacity)
    .describe('How solid the quest arrow is: 1 is solid, 0.1 nearly see-through.'),
  pointerDistance: z
    .number()
    .int()
    .min(30)
    .max(200)
    .default(ARROW.distance)
    .describe('Pixels: how far from the character the quest arrow circles.'),
  pointerPulse: z.boolean().default(ARROW.pulse).describe('Whether the quest arrow gently pulses.'),
  pointerOutline: z
    .boolean()
    .default(ARROW.outline)
    .describe('A dark edge around the quest arrow, so it reads on bright ground.'),
});

export type QuestsSettings = z.output<typeof settingsSchema>;

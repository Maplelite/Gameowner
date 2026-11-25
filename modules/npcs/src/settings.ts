import { z } from '@mmorpg/sdk';

const ms = z.number().int().nonnegative().max(600_000);

/** npcs settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * How near a player must stand to speak to an NPC (design 2.12.1: npcs owns the
   * interaction range), from the player's feet to the NPC's, in pixels. An NPC's own
   * `talk_range` replaces it.
   */
  talkRange: z
    .number()
    .positive()
    .max(2048)
    .default(96)
    .describe('How near, in pixels, a player must stand to speak to an NPC.'),
  /**
   * A conversation ends when the player walks this much farther away than the talk range
   * (the dialogue box closes).
   */
  leaveSlack: z
    .number()
    .nonnegative()
    .max(2048)
    .default(64)
    .describe('Pixels past the talk range a player may walk before a conversation ends.'),
  /** After a conversation, the NPC keeps facing the player this long before it walks on. */
  faceMs: ms
    .default(3000)
    .describe('How long an NPC keeps facing a player after a conversation, in milliseconds.'),
  /** A wandering NPC stands between walks for a random time in this range. */
  idleMinMs: ms.default(2000).describe('The shortest stand between two walks, in milliseconds.'),
  idleMaxMs: ms.default(6000).describe('The longest stand between two walks, in milliseconds.'),
  /** How often a fighting NPC looks for a target, in milliseconds (it swings and walks every tick). */
  thinkMs: z
    .number()
    .int()
    .min(50)
    .max(5000)
    .default(200)
    .describe('How often a guard or an escort looks around for enemies, in milliseconds.'),
  /** After an escort arrives it stands this long, then goes. */
  escortLingerMs: ms
    .default(4000)
    .describe('How long an escort stays at its goal before it goes, in milliseconds.'),
  /** A dead escort lies this long, then goes. */
  escortBodyMs: ms
    .default(3000)
    .describe('How long a fallen escort lies there before it goes, in milliseconds.'),
});

export type NpcsSettings = z.output<typeof settingsSchema>;

import { z } from '@mmorpg/sdk';

/** movement settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /** Speed of a mover nobody set a speed for, in pixels per second. */
  baseSpeed: z
    .number()
    .positive()
    .default(150)
    .describe('Speed of a mover nobody set a speed for, in pixels per second.'),
  /** Collision radius of a mover, in pixels. */
  radius: z.number().positive().default(8).describe('Collision radius of a mover, in pixels.'),
  /** Longest client frame one input may cover. */
  maxInputMs: z
    .number()
    .int()
    .positive()
    .default(100)
    .describe('The longest client frame one input may cover, in milliseconds.'),
  /**
   * Input time a client may bank while its inputs are late (lag spikes). Inputs past the
   * time that really passed, plus this, are refused as a speed hack.
   */
  slackMs: z
    .number()
    .int()
    .nonnegative()
    .default(500)
    .describe('Input time a lagging client may bank before inputs are refused.'),
  /**
   * Most commands one input message may carry. The client sends its last 30 unacked ones;
   * a message with more is a violation and only its newest are read (B3.1b).
   */
  maxCommands: z
    .number()
    .int()
    .positive()
    .default(32)
    .describe('Most commands one input message may carry.'),
  /** Position history kept for lag compensation (design 2.6: 250 ms). */
  historyMs: z
    .number()
    .int()
    .positive()
    .default(250)
    .describe('Position history kept for lag compensation, in milliseconds.'),
});

export type MovementSettings = z.output<typeof settingsSchema>;

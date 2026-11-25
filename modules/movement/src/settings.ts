import { z } from '@mmorpg/sdk';

/** movement settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * How a mover walks: `platformer` is a side view with gravity, jumping and ropes;
   * `p2d` is the older top-down plane, kept so an old map still runs while it is converted.
   */
  mode: z
    .enum(['platformer', 'p2d'])
    .default('platformer')
    .describe('How a mover walks: platformer (side view, gravity) or p2d (older top-down).'),
  /** Speed of a mover nobody set a speed for, in pixels per second. */
  baseSpeed: z
    .number()
    .positive()
    .default(150)
    .describe('Speed of a mover nobody set a speed for, in pixels per second.'),
  /** Collision radius of a mover, in pixels. */
  radius: z.number().positive().default(8).describe('Collision radius of a mover, in pixels.'),
  /** Downward pull in the platformer, pixels per second squared. */
  gravity: z
    .number()
    .positive()
    .default(2200)
    .describe('Downward pull in the platformer, pixels per second squared.'),
  /** Upward speed a jump starts with, in pixels per second. */
  jumpSpeed: z
    .number()
    .positive()
    .default(700)
    .describe('Upward speed a jump starts with, in pixels per second.'),
  /** The fastest a body falls, pixels per second. */
  maxFall: z
    .number()
    .positive()
    .default(900)
    .describe('The fastest a body falls in the platformer, pixels per second.'),
  /** Climbing speed on a rope or ladder, pixels per second. */
  climbSpeed: z
    .number()
    .positive()
    .default(90)
    .describe('Climbing speed on a rope or ladder, pixels per second.'),
  /** How near a rope's x a body must be to take hold of it, in pixels. */
  grabRange: z
    .number()
    .positive()
    .default(12)
    .describe("How near a rope's x a body must be to take hold of it, in pixels."),
  /** A body drops through this far before it may land on the one-way foothold again. */
  dropClearance: z
    .number()
    .positive()
    .default(2)
    .describe('How far a body drops through a one-way foothold before it can land on it again.'),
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

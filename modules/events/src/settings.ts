import { z } from '@mmorpg/sdk';

/** events settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * The tick budget (design 2.11.5): how many commands one run may carry out in one tick.
   * A run with more to do goes on next tick, so one event cannot stall the server.
   */
  budget: z
    .number()
    .int()
    .min(1)
    .max(10_000)
    .default(100)
    .describe('How many commands one event run may carry out in one tick.'),
  /**
   * A run that uses its whole budget this many ticks in a row without waiting is stopped and
   * logged (design 2.11.5: an endless loop without a wait).
   */
  runawayTicks: z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .default(200)
    .describe(
      'Ticks in a row a run may use its whole budget without waiting before it is stopped.',
    ),
  /**
   * How far outside an event's square a player may stand and still use it with the action
   * key, a click or a tap, in pixels; a page's own `range` replaces it.
   */
  actRange: z
    .number()
    .nonnegative()
    .max(2048)
    .default(32)
    .describe('How far, in pixels, outside an event a player may stand to use it.'),
  /** A run waiting for its player's answer ends after this long (design 2.11.5: prompts time out). */
  promptMs: z
    .number()
    .int()
    .min(1000)
    .max(3_600_000)
    .default(120_000)
    .describe('How long a run waits for its player to answer before it ends, in milliseconds.'),
  /** How deep common events may call each other (design 2.11.5: a call nests, with a cap). */
  callDepth: z
    .number()
    .int()
    .min(2)
    .max(64)
    .default(32)
    .describe('How many lists may be running inside one another (calls of common events).'),
  /**
   * The CPU cap of the script command (design 2.11.4, Review D25), and of one run's scripts
   * in one tick in all: past it the run goes on next tick, as if its budget were used.
   */
  scriptMs: z
    .number()
    .int()
    .min(1)
    .max(5000)
    .default(100)
    .describe(
      'How long one script may run, in milliseconds, before it is cut off; also how long the scripts of one event run may take in one tick.',
    ),
  /** The memory cap of the script command. */
  scriptMemoryMb: z
    .number()
    .int()
    .min(1)
    .max(256)
    .default(8)
    .describe('How much memory one script may use, in megabytes, before it is cut off.'),
  /** How many commands one script may queue with `command()` and `$gameMessage.add()`. */
  scriptCommands: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(100)
    .describe('How many commands one script may queue to run after it.'),
});

export type EventsSettings = z.output<typeof settingsSchema>;

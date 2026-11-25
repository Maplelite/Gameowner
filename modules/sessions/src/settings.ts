import { z } from '@mmorpg/sdk';

/** sessions settings (design 2.26.2), per game in core_module_settings. */
export const settingsSchema = z.object({
  /** How long a dropped client may come back with its resume token. */
  reconnectGraceSeconds: z
    .number()
    .nonnegative()
    .default(30)
    .describe('Seconds a dropped player may come back to the same place.'),
  /** A character that fought this recently stays in the world this long after a disconnect. */
  combatLogoutSeconds: z
    .number()
    .nonnegative()
    .default(10)
    .describe('Seconds a character that just fought stays in the world after a disconnect.'),
  /** Disconnect after this long without input. */
  idleTimeoutMinutes: z
    .number()
    .positive()
    .default(30)
    .describe('Minutes without input before a player is disconnected.'),
  /**
   * A test play (B4.8b) with nobody in it ends after this long, and so does one nobody
   * entered. Longer than `reconnectGraceSeconds`, so a dropped tester comes back to it.
   */
  testPlayIdleSeconds: z
    .number()
    .positive()
    .default(300)
    .describe('Seconds a test play with nobody in it stays open.'),
  /** How often idle players are looked for. */
  idleCheckSeconds: z
    .number()
    .positive()
    .default(30)
    .describe('How often idle players are looked for, in seconds.'),
});

export type SessionSettings = z.output<typeof settingsSchema>;

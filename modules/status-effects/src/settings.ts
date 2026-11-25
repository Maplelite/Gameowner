import { z } from '@mmorpg/sdk';

/** status-effects settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * Diminishing returns on crowd control (design 9.6): within `drWindowMs` of the last one,
   * each new crowd control on the same target lasts this percent of its time, in turn;
   * past the end of the list the target is immune until the window passes.
   */
  drWindowMs: z
    .number()
    .int()
    .nonnegative()
    .default(15_000)
    .describe('Crowd control within this many milliseconds of the last one is shortened.'),
  drSteps: z
    .array(z.number().min(0).max(100))
    .default([100, 50, 25])
    .describe('Percent of its time each next crowd control lasts; past the list, immune.'),
  /** Stat that shortens crowd control, in percent (at most 90). */
  resistStat: z
    .string()
    .default('status_resist')
    .describe('The stat that shortens crowd control, in percent (at most 90).'),
  /** Percent of crowd control duration between players (PvP scaling). */
  pvpDurationPercent: z
    .number()
    .min(0)
    .max(100)
    .default(100)
    .describe('Percent of crowd control time between players.'),
  /**
   * The caster stat that ticks grow with (B5.13, Tick power): a game maps it to Spirit. In a
   * tick formula it is `tick_power`; a skill can name its own (`power.tick_stat`).
   */
  tickPowerStat: z
    .string()
    .min(1)
    .default('spirit')
    .describe('The caster stat that damage and heal ticks grow with (`tick_power`).'),
  /** How often auras look for who is near them, in milliseconds. */
  auraIntervalMs: z
    .number()
    .int()
    .positive()
    .default(1000)
    .describe('How often auras look for who is near, in milliseconds.'),
});

export type StatusSettings = z.output<typeof settingsSchema>;

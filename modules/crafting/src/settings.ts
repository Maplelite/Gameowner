import { z } from '@mmorpg/sdk';

/** crafting settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  reachSlack: z
    .number()
    .int()
    .min(0)
    .max(512)
    .default(24)
    .describe('Extra pixels a gatherer may drift from a node before the gather stops.'),
  interruptOnDamage: z
    .boolean()
    .default(true)
    .describe(
      'Damage taken while gathering stops the gather (nothing is taken, the node stays full).',
    ),
  confirmFromRank: z
    .number()
    .int()
    .min(0)
    .default(2)
    .describe(
      'Gear of this grade rank or higher, or with upgrades, asks twice before it is taken apart.',
    ),
});

export type CraftingSettings = z.output<typeof settingsSchema>;

import { z } from '@mmorpg/sdk';

/** skills settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * Points per level and on advancement when classes is off: everything is one tier, 0
   * (design 5.2.4). With classes, each job's `sp_per_level` and `sp_on_advance` apply.
   */
  pointsPerLevel: z
    .number()
    .int()
    .nonnegative()
    .default(3)
    .describe('Skill points per level when classes is off.'),
  /** Hotbar slots per character (design 9.10): skills and items. */
  hotbarSlots: z
    .number()
    .int()
    .min(1)
    .max(64)
    .default(15)
    .describe('Hotbar slots per character: three bars of five on a touch screen.'),
  /**
   * The attack time (combat's `attackTime`: the weapon type's `attack_ms` with attack speed
   * buffs) at which a skill that scales with attack speed casts at its written times;
   * faster weapons and buffs cast it faster.
   */
  baseAttackMs: z
    .number()
    .int()
    .positive()
    .default(600)
    .describe('The weapon attack time at which skills cast at their written times.'),
  /**
   * Which skills the skill window lists that the character has not learned yet (B5.4e, owner:
   * "Skills not learned yet are hidden by default"). A skill a character holds always shows.
   */
  showUnlearned: z
    .enum(['hide', 'raisable', 'all'])
    .default('hide')
    .describe(
      'Skills the player has not learned yet in the skill window: "hide" lists only the learned ones, "raisable" also the ones the player can learn now, "all" lists every skill of the jobs the player has reached.',
    ),
  /** Cast start and end messages go to players this many pixels from the caster. */
  nearbyRadius: z
    .number()
    .positive()
    .default(1536)
    .describe('Players this many pixels from a caster see the cast.'),
  /**
   * A client whose casts are refused for cooldown this many times, with no clean cast (one
   * with no early one before it) between, is logged and flagged for staff (B3.1b), and
   * again at each further multiple.
   */
  earlyCastLog: z
    .number()
    .int()
    .positive()
    .default(20)
    .describe('Casts refused for cooldown in a row before staff are told.'),
});

export type SkillSettings = z.output<typeof settingsSchema>;

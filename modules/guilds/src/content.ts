import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/**
 * A guild skill (design 16.3, B7.7 b77g): a buff every member has while in the guild, bought
 * level by level with guild points by a rank with the skills right. Each level adds its
 * modifiers once more (level 3: three times the values).
 */
export const guildSkills = defineContentType({
  id: 'guilds.skill',
  table: 'guilds_skill_defs',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/, 'lowercase letters, digits and _, starting with a letter'),
    /** Its name and what it does, as members read them: a string key or plain words. */
    name: textKey().default(''),
    description: textKey().default(''),
    /** The most levels a guild can buy. */
    max_level: z.number().int().min(1).max(20).default(5),
    /** Guild points the first level costs; each level after it costs this times its number. */
    points: z.number().int().min(0).max(1_000_000).default(100),
    /** What one level gives every member. */
    modifiers: z
      .array(
        z.object({
          stat: ref('characters.stat-def', z.string().min(1)),
          stage: z.enum(['flat', 'percent', 'multiplier']).default('flat'),
          value: z.number(),
        }),
      )
      .min(1)
      .max(8),
  }),
});

export type GuildSkillDef = z.output<typeof guildSkills.schema>;

/** The points the next level of a skill costs (level is the guild's level now). */
export const skillCost = (def: Pick<GuildSkillDef, 'points'>, level: number): number =>
  def.points * (level + 1);

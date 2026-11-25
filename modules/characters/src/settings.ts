import { formula, z } from '@mmorpg/sdk';

/** The formula context of the EXP curve (`level`). */
export const EXP_CONTEXT = 'characters.exp';

/** characters settings, stored per game in core_module_settings and edited in the editor. */
export const settingsSchema = z.object({
  /** Free character slots per account (design 2.7: 3). */
  slots: z.number().int().min(1).max(64).default(3).describe('Free character slots per account.'),
  /**
   * Slots an account can buy or earn on top (owner, character-slots: "3- can buy 3 more",
   * so 6 in all). The cash shop (B7.11) and quests grant them through `service.addSlots`.
   */
  maxExtraSlots: z
    .number()
    .int()
    .min(0)
    .max(64)
    .default(3)
    .describe('Slots an account can buy or earn on top.'),
  /**
   * Days a deleted character can be restored, by its player or a GM, before it is purged
   * (design 5.2.5, owner character-slots: 7).
   */
  recoveryDays: z
    .number()
    .positive()
    .default(7)
    .describe('Days a deleted character can be restored before it is gone.'),
  /** Days an old name stays held after a rename (owner, character-names: 30). */
  nameHoldDays: z
    .number()
    .nonnegative()
    .default(30)
    .describe('Days an old name stays held after a rename.'),
  /**
   * What the dice of the rolled starting stats add up to (B3.3b); 0 rolls each stat on its
   * own. Classic MapleStory rolls STR, DEX, INT and LUK from 4 to 13 adding up to 25.
   */
  rollTotal: z
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe('What the starting stat dice add up to; 0 rolls each stat on its own.'),
  /** The appearance categories the salon can change (B3.3b): hair, its colour and the face. */
  salonCategories: z
    .array(z.string())
    .default(['hair', 'hair_colour', 'face', 'eyes'])
    .describe('What the salon can change.'),
  /** Stats one character can have AP go to by itself, at most. */
  autoAssignStats: z
    .number()
    .int()
    .min(1)
    .max(16)
    .default(4)
    .describe('Stats that AP auto-assign may spread over, at most.'),
  /**
   * Gold the stats window charges to give back every AP spent (B6.12). Unset: the window has
   * no reset, only the AP reset scroll does; 0 makes the window's reset free.
   */
  windowResetGold: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .default(null)
    .describe('Gold the stats window charges to give back all AP spent; empty for no reset.'),
  purgeIntervalMinutes: z
    .number()
    .positive()
    .default(60)
    .describe('How often deleted characters past their days are purged, in minutes.'),
  /** Key of the starting kit new characters get. */
  startingKit: z
    .string()
    .default('default')
    .describe('Key of the starting kit new characters get.'),
  /** Highest level (design 5: sample 200). */
  levelCap: z.number().int().min(1).default(200).describe('The highest level.'),
  /**
   * EXP from a level to the next, a formula over `level` (design 7: steeply rising). classes
   * replaces it with its EXP table when it is enabled.
   */
  expFormula: formula(EXP_CONTEXT)
    .default('round(10 * pow(level, 2.2) * pow(1.02, level))')
    .describe('EXP from a level to the next, over level. The classes EXP table replaces it.'),
  /** Server EXP multiplier for events and testing (design 7). */
  expRate: z.number().nonnegative().default(1).describe('EXP multiplier for events and testing.'),
  /** EXP lost on death, in percent of the EXP to the next level, before penalty modifiers. */
  deathExpLossPercent: z
    .number()
    .min(0)
    .max(100)
    .default(10)
    .describe('EXP lost on death, in percent of the EXP to the next level.'),
  /**
   * Where a dead player wakes up when it asks (owner, pve-death-respawn: the nearest town,
   * its map's return map), or the map's own spawn point, or where it fell. A respawn rule
   * (pvp, B8) can choose otherwise for one death.
   */
  respawnAt: z
    .enum(['town', 'spawn', 'here'])
    .default('town')
    .describe('Where a dead player wakes up: the nearest town, the map start, or in place.'),
  /** HP a player wakes up with, in percent of its maximum. */
  respawnHpPercent: z
    .number()
    .min(1)
    .max(100)
    .default(100)
    .describe('HP a player wakes up with, in percent of its maximum.'),
  /** Seconds before a dead player wakes up by itself; 0 waits for it to ask (MapleStory). */
  autoRespawnSeconds: z
    .number()
    .min(0)
    .max(3600)
    .default(0)
    .describe('Seconds before a dead player wakes up by itself; 0 waits for the player.'),
  /**
   * MP and the other resources regenerate by their regeneration stat this often (design
   * 5.2.4); HP is combat's own (its `regenIntervalMs`). Applies after a restart.
   */
  regenIntervalMs: z
    .number()
    .int()
    .positive()
    .default(10_000)
    .describe('How often MP and the other resources regenerate, in milliseconds.'),
  /** Regeneration multiplier out of combat (combat's `combat.in-combat`). */
  restBonus: z.number().min(1).default(2).describe('Regeneration multiplier out of combat.'),
  /** HP, MP and every other resource full on each level gained (owner, level-up-rewards). */
  levelUpRefill: z
    .boolean()
    .default(true)
    .describe('Fill HP, MP and the other resources on every level gained.'),
  /** Relations when no provider answers (design 2.13.2). */
  relations: z
    .object({
      playerPlayer: z.enum(['enemy', 'friendly', 'neutral']).default('friendly'),
      playerMonster: z.enum(['enemy', 'friendly', 'neutral']).default('enemy'),
      monsterMonster: z.enum(['enemy', 'friendly', 'neutral']).default('friendly'),
      npc: z.enum(['enemy', 'friendly', 'neutral']).default('neutral'),
    })
    .prefault({})
    .describe('Who may attack whom when no other module decides.'),
});

export type CharacterSettings = z.output<typeof settingsSchema>;

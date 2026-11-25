import { formula, z } from '@mmorpg/sdk';
import { ATTACK_TIME_CONTEXT, HIT_CONTEXT, MITIGATION_CONTEXT } from './content.js';

/**
 * The farthest one push goes, in pixels (B5.1c): the setting, an attack's own and the
 * `combat.knockback` effect are all held to it, as each pixel costs collision steps.
 */
export const MAX_KNOCKBACK = 512;

/** combat settings, per game in core_module_settings. The formulas are checked at load. */
export const settingsSchema = z.object({
  /**
   * Chance to hit, 0 to 1 (Appendix A.3 `hit_chance`), over the attacker's accuracy, the
   * target's avoidability and the level gap (target level minus attacker level).
   */
  hitChance: formula(HIT_CONTEXT)
    .default('clamp(1 - max(0, avoid - accuracy) * 0.01 - max(0, level_gap) * 0.02, 0.05, 1)')
    .describe('Chance to hit, 0 to 1, over accuracy, avoid and the level gap.'),
  /**
   * Damage after defense and the level gap (Appendix A.3 `level_gap`): large gaps reduce
   * damage. `defense` is the target's defense or magic defense, by the weapon's kind.
   */
  mitigation: formula(MITIGATION_CONTEXT)
    .default('max(1, damage * 100 / (100 + defense)) * clamp(1 - max(0, level_gap) * 0.04, 0.1, 1)')
    .describe('Damage after defense and the level gap.'),
  /** Stats combat reads, by key; a game without one of them reads 0. */
  stats: z
    .object({
      accuracy: z.string().default('accuracy'),
      avoid: z.string().default('avoid'),
      defense: z.string().default('defense'),
      magicDefense: z.string().default('magic_defense'),
      /** Percent chance to crit, added to `critRate`. */
      critRate: z.string().default('crit_rate'),
      /** Percent extra damage on a crit, added to `critDamage`. */
      critDamage: z.string().default('crit_damage'),
      /** Pixels added to a basic attack's reach. */
      range: z.string().default('attack_range'),
      /** Attack speed, for the `attackTime` formula: buffs such as haste raise it. */
      attackSpeed: z.string().default('attack_speed'),
      /** Percent of the target's defense an attack ignores. */
      ignoreDefense: z.string().default('ignore_defense'),
      /** Percent more damage on bosses. */
      bossDamage: z.string().default('boss_damage'),
      /** Percent chance to block a hit, added to `blockRate`. */
      blockRate: z.string().default('block_rate'),
      /** Percent less damage taken, at most `maxReduction`. */
      reduction: z.string().default('damage_reduction'),
      /** Percent of the damage a hit does that goes back to the attacker. */
      reflect: z.string().default('reflect'),
      /** Percent of the damage a hit does that heals the attacker. */
      lifesteal: z.string().default('lifesteal'),
      /** Percent of the damage taken that is paid from MP instead of HP (players). */
      manaShield: z.string().default('mana_shield'),
      /**
       * Percent chance not to be pushed or flinch when hit (MapleStory's stance): 100 never.
       * Stances and buffs raise it on players; monsters have it in their stats.
       */
      knockbackResist: z.string().default('knockback_resist'),
      /**
       * Points added to the weapon type's `mastery_percent` (a weapon mastery passive, B5.4c):
       * the lowest damage roll is `damage_max` times it, at most 100.
       */
      mastery: z.string().default('mastery'),
      /**
       * The caster stat that heals and shields grow with (B5.13, Heal power): a game maps it
       * to Spirit. A skill can name its own (`power.heal_stat`). In a formula it is
       * `heal_power`.
       */
      healPower: z.string().default('spirit'),
      /** The caster stat that damage and heal ticks grow with (Tick power): `tick_power`. */
      tickPower: z.string().default('spirit'),
    })
    .prefault({})
    .describe('The stat keys combat reads; a game without one reads 0.'),
  critRate: z.number().min(0).max(100).default(5).describe('Base chance to crit, in percent.'),
  critDamage: z.number().min(0).default(50).describe('Base extra damage on a crit, in percent.'),
  /**
   * The most one hit deals, after crits, boss damage, defense and resistance (classic
   * MapleStory: 199,999); 0 for no cap. Damage over time and damage effects are not hits.
   */
  damageCap: z
    .number()
    .int()
    .nonnegative()
    .default(199_999)
    .describe('The most damage one hit deals; 0 for no cap.'),
  /** Base chance to block a hit, in percent, before the block stat: a block takes nothing. */
  blockRate: z
    .number()
    .min(0)
    .max(100)
    .default(0)
    .describe('Base chance to block a hit, in percent.'),
  /** The most the damage reduction stat counts for, in percent. */
  maxReduction: z
    .number()
    .min(0)
    .max(100)
    .default(90)
    .describe('The most damage reduction counts for, in percent.'),
  /** The resource a mana shield spends instead of HP, one point per point of damage. */
  manaShieldResource: z
    .string()
    .min(1)
    .default('mp')
    .describe('The resource a mana shield spends instead of HP.'),
  /**
   * Milliseconds between basic attacks (and the cast-time scale of skills that follow
   * attack speed), over the weapon type's `attack_ms` and the attacker's attack speed stat.
   */
  attackTime: formula(ATTACK_TIME_CONTEXT)
    .default('attack_ms * 100 / (100 + max(attack_speed, -50))')
    .describe('Time between basic attacks, over attack_ms and attack_speed.'),
  /**
   * The shortest time between basic attacks that attack speed can reach, in milliseconds;
   * a weapon type whose own `attack_ms` is shorter keeps its own. The client's attack
   * message is limited to 10 a second.
   */
  minAttackMs: z
    .number()
    .int()
    .positive()
    .default(100)
    .describe('The shortest time between basic attacks that attack speed can reach.'),
  /**
   * Hit reactions (B5.1c). A hit that does damage pushes its target this many pixels away
   * (an attack's own `knockback` replaces it), stopping at walls and cliffs; 0 for none.
   */
  knockback: z
    .number()
    .min(0)
    .max(MAX_KNOCKBACK)
    .default(24)
    .describe('Pixels a hit pushes its target away; 0 for none.'),
  /**
   * A push of at least this many pixels is a large knockback: it cancels the target's cast
   * (skills, design 9.3). A smaller push moves a caster without cancelling.
   */
  largeKnockback: z
    .number()
    .min(0)
    .max(MAX_KNOCKBACK)
    .default(64)
    .describe('Pixels from which a push cancels a cast; 0 for never.'),
  /**
   * How long a target flinches after a hit or a push: a player's walking input is held
   * (so its client shows where the push left it), and monster AI waits (B5.6).
   */
  flinchMs: z
    .number()
    .int()
    .min(0)
    .max(5000)
    .default(300)
    .describe('How long a hit target flinches, in milliseconds; 0 for no flinch.'),
  /**
   * How long a player cannot be hit after a hit does damage (the invincible blink); the
   * other hits of the same attack still land. Monsters and NPCs never blink.
   */
  blinkMs: z
    .number()
    .int()
    .min(0)
    .max(10_000)
    .default(1500)
    .describe('How long a player cannot be hit after a hit, in milliseconds; 0 for none.'),
  /** How long a player cannot be hit after a revive or respawn. */
  reviveBlinkMs: z
    .number()
    .int()
    .min(0)
    .max(30_000)
    .default(3000)
    .describe('How long a player cannot be hit after a revive, in milliseconds; 0 for none.'),
  /** Threat per point of damage dealt, and per point healed on whoever the healed is fighting. */
  threatPerDamage: z.number().min(0).default(1).describe('Threat per point of damage dealt.'),
  threatPerHeal: z.number().min(0).default(0.5).describe('Threat per point healed.'),
  /** Seconds after the last hit given or taken that an entity counts as in combat (D11). */
  inCombatSeconds: z
    .number()
    .min(0)
    .default(10)
    .describe('Seconds after the last hit that someone counts as in combat.'),
  /** HP regeneration (design 5.2.4): interval, and the multiplier while out of combat. */
  regenIntervalMs: z
    .number()
    .int()
    .positive()
    .default(10_000)
    .describe('How often HP regenerates, in milliseconds.'),
  restBonus: z.number().min(1).default(2).describe('Regeneration multiplier out of combat.'),
  /** The fastest anything moves, in pixels per second: widens the search when rewinding. */
  maxTargetSpeed: z
    .number()
    .positive()
    .default(600)
    .describe('The fastest anything moves, in pixels per second.'),
  /**
   * The most lag compensation a hit gets (design 2.6, 9.3: up to 200 ms); movement keeps
   * 250 ms of positions. Older client ticks count as this old.
   */
  maxRewindMs: z
    .number()
    .int()
    .nonnegative()
    .max(1000)
    .default(200)
    .describe('The most lag compensation a hit gets, in milliseconds.'),
  /**
   * A client whose basic attacks are refused for cooldown this many times, with no clean
   * turn (a swing with no early one before it) between, is flagged for staff (B3.1b), and
   * again at each further multiple; never kicked: lag does this too.
   */
  earlyAttackFlag: z
    .number()
    .int()
    .positive()
    .default(20)
    .describe('Attacks refused for cooldown in a row before staff are told.'),
});

export type CombatSettings = z.output<typeof settingsSchema>;

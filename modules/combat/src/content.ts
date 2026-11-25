import { defineContentType, formula, ref, textKey, z } from '@mmorpg/sdk';

/** Formulas of weapon types: `a.stat(key)` and `d.stat(key)` read attacker and defender. */
export const DAMAGE_CONTEXT = 'combat.damage';
/** settings.hitChance */
export const HIT_CONTEXT = 'combat.hit-chance';
/** settings.mitigation */
export const MITIGATION_CONTEXT = 'combat.mitigation';
/** Heals and shields (B5.13): the formula of `combat.heal` and `combat.shield`. */
export const POWER_CONTEXT = 'combat.power';
/** settings.attackTime */
export const ATTACK_TIME_CONTEXT = 'combat.attack-time';

/** The row used when nothing is equipped, or items is off (Review D29). */
export const BARE_HANDS = 'bare_hands';

const KEY = /^[a-z][a-z0-9_]*$/;

/**
 * Weapon types (Review D29, Appendix A.3): each has its own damage formula. Weapon items
 * name a type; combat learns the type a character holds through `equipment.weapon`. The
 * basic attack's reach and shape are the type's, so a spear reaches further than a dagger.
 */
export const weaponTypes = defineContentType({
  id: 'combat.weapon-type',
  table: 'combat_weapon_types',
  key: 'key',
  schemaVersion: 4,
  migrations: {
    // Version 1 weapon types have no swing animation: clients choose one.
    1: (row) => ({ ...row, animation: row.animation ?? '' }),
    // Version 2 weapon types list no animations: the art is taken to have them all.
    2: (row) => ({ ...row, animations: row.animations ?? [] }),
    // Version 3 weapon types name no stats (B5.1e): their words mean the wearer's job's.
    3: (row) => ({
      ...row,
      primary_stat: row.primary_stat ?? '',
      secondary_stat: row.secondary_stat ?? '',
    }),
  },
  schema: z.object({
    key: z.string().regex(KEY, 'lowercase letters, digits and _, starting with a letter'),
    name: textKey().default(''),
    /** 0 for bare hands. */
    hands: z.number().int().min(0).max(2).default(1),
    kind: z.enum(['physical', 'magic']).default('physical'),
    /** Ammo type a basic attack spends one of (design 2.16), or empty for none. */
    ammo: z.string().default(''),
    /** Time between basic attacks, in milliseconds (attack speed). */
    attack_ms: z.number().int().positive().default(600),
    /** Reach of a basic attack in pixels, from the attacker's centre. */
    range: z.number().positive().default(48),
    shape: z.enum(['arc', 'rectangle', 'line', 'circle']).default('arc'),
    /** Arc angle in degrees, or the width of a rectangle or line in pixels. */
    width: z.number().positive().default(120),
    max_targets: z.number().int().positive().default(1),
    /** Highest damage of one hit, before defense, crits and skill percent. */
    damage_max: formula(DAMAGE_CONTEXT).default(''),
    /**
     * Main stat: what the word `primary` means in this weapon's damage formula. Empty: the
     * main stat of the wearer's job.
     */
    primary_stat: ref('characters.stat-def', z.string())
      .default('')
      .describe(
        "What the word primary means in this weapon's damage formula. Leave empty to use the main stat of the wearer's job.",
      ),
    /**
     * Second stat: what the word `secondary` means in this weapon's damage formula. Empty:
     * the second stat of the wearer's job.
     */
    secondary_stat: ref('characters.stat-def', z.string())
      .default('')
      .describe(
        "What the word secondary means in this weapon's damage formula. Leave empty to use the second stat of the wearer's job.",
      ),
    /** Lowest damage; empty means `damage_max * mastery_percent / 100`. */
    damage_min: formula(DAMAGE_CONTEXT).default(''),
    mastery_percent: z.number().min(0).max(100).default(50),
    /**
     * The animation every client plays for a basic attack (B5.9b): `slash`, `thrust`,
     * `shoot` or `spellcast` in the LPC art; empty lets the client choose (`slash`).
     */
    animation: z.string().default(''),
    /**
     * The animations the weapon's art has (B5.11): `slash`, `thrust`, `shoot`, `spellcast`
     * and the rest. A skill whose animation is not listed plays the weapon's own attack
     * animation instead (skills' `animationFor`). Empty: the art has them all.
     */
    animations: z.array(z.string().min(1)).default([]),
  }),
  validate(rows, ctx) {
    if (rows.length > 0 && !rows.some((r) => r.key === BARE_HANDS)) {
      ctx.error(`a weapon type keyed ${BARE_HANDS} is needed for attacks with nothing equipped`);
    }
    for (const r of rows) {
      if (!r.damage_max.trim()) ctx.error('damage_max is empty', r.key);
      if (r.shape === 'arc' && r.width > 360) ctx.error('an arc is at most 360 degrees', r.key);
    }
  },
});

export type WeaponType = z.output<typeof weaponTypes.schema>;

/**
 * Elements (design 9.9): fire, ice, holy and the rest, as a game names them. An attack
 * names its element (`AttackSpec.element`, skills' `damage.element`); a target resists it
 * by percent: monsters by their `resistances`, anyone by the element's `resist_stat`. Rows
 * keyed `physical` or `magic` give a resist stat for every hit of that kind.
 */
export const elements = defineContentType({
  id: 'combat.element',
  table: 'combat_elements',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().regex(KEY, 'lowercase letters, digits and _, starting with a letter'),
    name: textKey().default(''),
    /**
     * The stat that holds a target's resistance to it, in percent (100 immune, below 0
     * weak); empty for none. Gear, buffs and passives raise it like any stat.
     */
    resist_stat: ref('characters.stat-def', z.string()).default(''),
  }),
});

export type ElementDef = z.output<typeof elements.schema>;

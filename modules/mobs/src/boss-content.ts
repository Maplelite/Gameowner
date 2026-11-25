import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

const ms = z.number().int().nonnegative();
const percent = z.number().min(0).max(100);

/** One effect of the registry (design 2.19.3): a status, a tint, a summon, a message. */
const effectEntry = z.object({ type: z.string().min(1), params: z.unknown().optional() });
export type BossEffect = z.output<typeof effectEntry>;

/** Monsters called by a phase (design 2.24.4: adds are spawn effects). */
const add = z.object({
  mob: ref('mobs.mob', z.number().int().positive()),
  count: z.number().int().min(1).max(20).default(1),
  /** Pixels round the boss they may appear. */
  spread: z.number().nonnegative().max(512).default(96),
  /** Called when the boss is at or below this percent of HP; 100 calls them as the phase starts. */
  hp_below: percent.default(100),
});

/** Adds that keep coming while the phase lasts. */
const wave = z.object({
  mob: ref('mobs.mob', z.number().int().positive()),
  count: z.number().int().min(1).max(10).default(2),
  every_ms: z.number().int().min(1000).default(20_000),
  /** At most this many of the boss's adds alive at once. */
  max: z.number().int().min(1).max(50).default(6),
  spread: z.number().nonnegative().max(512).default(96),
});

/** A phase of a boss fight (design 2.24.4: the rows of `mobs_boss_states`). */
const phase = z.object({
  /** The phase starts when the boss is at or below this percent of HP; the first is 100. */
  hp_below: percent.default(100),
  /** What the boss shouts as the phase starts (a string key). */
  shout: textKey().default(''),
  /** Run on the boss as the phase starts (`mobs.boss` rows are `mobs_boss_actions`). */
  effects: z.array(effectEntry).max(10).default([]),
  adds: z.array(add).max(8).default([]),
  wave: wave.nullable().default(null),
});
export type BossPhase = z.output<typeof phase>;

/** The enrage timer: the fight is this long, and the boss gets worse (a status, a tint). */
const enrage = z.object({
  after_ms: z.number().int().positive(),
  shout: textKey().default(''),
  effects: z.array(effectEntry).max(10).default([]),
});

/**
 * A boss's fight (design 2.24.4, B8.4): phases by HP, adds per phase, an enrage timer. Its
 * attacks are the monster's skill pool, with each entry's `phase` saying when it is used;
 * their warnings are the skills' own zones with a delay. Keyed by the monster, so a boss
 * placed by a spawner, a dungeon or a field boss window fights the same way.
 */
export const bossDefs = defineContentType({
  id: 'mobs.boss',
  table: 'mobs_bosses',
  key: 'mob',
  schemaVersion: 1,
  schema: z.object({
    mob: ref('mobs.mob', z.number().int().positive()),
    phases: z.array(phase).min(1).max(8),
    enrage: enrage.nullable().default(null),
    /** Its adds go when it dies or gives up the fight. */
    adds_vanish: z.boolean().default(true),
    /**
     * Run for every player that hurt it, once it dies ("everyone who helped gets a token"):
     * the effects' target is that player.
     */
    helper_effects: z.array(effectEntry).max(10).default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.mob);
      if (r.phases[0]!.hp_below !== 100) ctx.error('the first phase starts at 100 percent', key);
      for (let i = 1; i < r.phases.length; i++) {
        if (r.phases[i]!.hp_below >= r.phases[i - 1]!.hp_below) {
          ctx.error(`phase ${i + 1} must start at fewer percent than phase ${i}`, key);
        }
      }
    }
  },
});
export type BossDef = z.output<typeof bossDefs.schema>;

const spot = z.object({ x: z.number().nonnegative(), y: z.number().nonnegative() });

/**
 * A field boss on a public window (design 2.24.4, owner: field-bosses): it appears at one of
 * its spots at set times of day (`times`, UTC `HH:MM`), or `respawn_ms` plus a random part of
 * `respawn_window_ms` after it died, with a server-wide shout `warn_ms` before.
 */
export const fieldBosses = defineContentType({
  id: 'mobs.field-boss',
  table: 'mobs_field_bosses',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    mob: ref('mobs.mob', z.number().int().positive()),
    map: ref('core-world.map', z.number().int().positive()),
    spots: z.array(spot).min(1).max(16),
    /** `rotate` takes the spots in turn (a public order); `random` picks one. */
    spot_order: z.enum(['rotate', 'random']).default('random'),
    times: z
      .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time like 19:00'))
      .max(24)
      .default([]),
    respawn_ms: ms.default(7_200_000),
    respawn_window_ms: ms.default(0),
    warn_ms: ms.default(60_000),
    warn_text: textKey().default(''),
    spawn_text: textKey().default(''),
    defeat_text: textKey().default(''),
    /** It leaves if still alive this long after appearing; 0 stays until it is killed. */
    stay_ms: ms.default(0),
  }),
});
export type FieldBossRow = z.output<typeof fieldBosses.schema>;

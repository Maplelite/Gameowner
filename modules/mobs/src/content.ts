import { conditionNodeSchema, defineContentType, parseMobLook, ref, textKey, z } from '@mmorpg/sdk';

/** The states every monster knows (design 2.24.2); a behaviour may add its own. */
export const STATES = ['idle', 'wander', 'chase', 'attack', 'flee', 'return', 'heal'] as const;
export type BuiltInState = (typeof STATES)[number];

/**
 * Monster types (design 10.2): `ranged` keeps its distance (half its reach unless
 * `keep_distance` says), `caster` uses a pool skill whenever one fits; melee and swarm have
 * no rule of their own.
 */
export const MOB_TYPES = ['melee', 'ranged', 'caster', 'swarm'] as const;

/** Resistances that are not an element key: every hit of that kind (combat's rule). */
export const KIND_RESISTANCES = ['physical', 'magic'] as const;

/** Where a monster's aggro area is: round itself, round its home spot, or a map region. */
export const AGGRO_AREAS = ['around_self', 'around_home', 'region'] as const;
export type AggroArea = (typeof AGGRO_AREAS)[number];

const px = z.number().nonnegative();
const ms = z.number().int().nonnegative();

/** One entry of a monster's skill pool (design 2.24.1, 9.8). */
const poolEntry = z.object({
  skill: ref('skills.skill', z.number().int().positive()),
  level: z.number().int().positive().default(1),
  /** Chance against the other ready entries and the basic attack (`basic_weight`). */
  weight: z.number().positive().default(1),
  /** Used only with the target this near and this far; `max_range` 0: the skill's own range. */
  min_range: px.default(0),
  max_range: px.default(0),
  /** Used only while the monster's HP is at or below this percent. */
  hp_below: z.number().min(0).max(100).default(100),
  /** The pool's own wait before this entry is used again, in milliseconds. */
  cooldown_ms: ms.default(0),
  /** A boss phase (B8.4) the entry belongs to; 0 for every phase. */
  phase: z.number().int().nonnegative().default(0),
});

export type PoolEntry = z.output<typeof poolEntry>;

/**
 * A monster (design 2.24.1, 10.2): its look, level, size, HP, type, aggression, leash,
 * speed, rewards, attack and the stats the damage formulas read, which use the same stat
 * definitions as characters (knockback resistance is one of them: combat's
 * `knockback_resist`).
 */
export const mobDefs = defineContentType({
  id: 'mobs.mob',
  table: 'mobs_defs',
  key: 'id',
  schemaVersion: 3,
  migrations: {
    // Version 1 monsters measure their aggro radius from where they stand.
    1: (row) => ({ ...row, aggro_area: row.aggro_area ?? 'around_self' }),
    // Version 2 had a yes or no for "from home" (B5.6c's first form).
    2: (row) => ({
      ...row,
      aggro_area: row.aggro_area ?? (row.aggro_from_home === true ? 'around_home' : 'around_self'),
      aggro_region: row.aggro_region ?? 0,
      return_home: row.return_home ?? true,
    }),
  },
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    description: textKey().default(''),
    /**
     * The look clients draw (B5.9b): `sheet:<name>` for a whole LPC monster sheet the client
     * knows (`sheet:slime`), or a paper-doll look of LPC parts and monster parts written
     * `layer=part@palette`, separated by spaces (`body=lpc.male.body_skeleton@cloth.white
     * head=lpc.male.heads_skeleton@cloth.white`). Empty draws a stand-in. The server only
     * checks how it is written.
     */
    sprite: z.string().default(''),
    level: z.number().int().positive().default(1),
    /** Maximum HP; combat keeps the HP itself. */
    hp: z.number().positive().default(100),
    /** Size for hits, walking and touching, in pixels. */
    radius: z.number().positive().default(12),
    type: z.enum(MOB_TYPES).default('melee'),
    /**
     * `passive` fights only once hit; `aggressive` attacks players it sees within
     * `aggro_radius`. A map rule or a spawner can change it (owner: aggression is per map).
     */
    aggro: z.enum(['passive', 'aggressive']).default('passive'),
    aggro_radius: px.default(160),
    /**
     * Where its aggro area is (B5.6c): `around_self` a circle of `aggro_radius` round where it
     * stands (the old way, with the leash); `around_home` a circle fixed round its home spot;
     * `region` a core-world region of the map (`aggro_region`). A fixed area (the last two)
     * is the limit of the fight: it attacks what enters it, follows while the target stays
     * inside and lets go when the target leaves (the leash does not apply; `reset_ms` does).
     * A spawner or a map rule can set another.
     */
    aggro_area: z.enum(AGGRO_AREAS).default('around_self'),
    /** The region of `aggro_area: region`. */
    aggro_region: ref('core-world.region', z.number().int().min(0).max(65535)).default(0),
    /**
     * After the fight it walks back to its home spot and stands idle (the default). Off, it
     * stays where the fight ended, heals there and idles, wandering and measuring its leash
     * from that spot; a fixed area stays where it was set.
     */
    return_home: z.boolean().default(true),
    /** Monsters of the same pack within this many pixels join a fight one of them is in. */
    assist_radius: px.default(0),
    /** Monsters with the same pack help each other; empty: the same monster id. */
    pack: z.string().default(''),
    /** Farther than this from home it gives up, walks back and heals; 0 for no leash. */
    leash: px.default(480),
    /**
     * With nobody fighting it for this long it gives up, walks back and heals (TWOM's
     * five-second reset on field mini-bosses); 0 for never.
     */
    reset_ms: ms.default(0),
    /** How far from home it wanders while idle; 0 stays put. */
    wander_radius: px.default(96),
    /** Walking speed in pixels per second. */
    speed: px.default(80),
    /** A ranged monster steps back from a target nearer than this; 0 for never. */
    keep_distance: px.default(0),
    /** Below this percent of HP it runs from its target for a moment; 0 for never. */
    flee_hp_percent: z.number().min(0).max(100).default(0),
    /** EXP it gives (characters' EXP split, B5.7b). */
    exp: z.number().int().nonnegative().default(0),
    /** The loot table loot (B5.7) drops from; without loot nothing drops. */
    loot_table: ref('loot.table', z.string()).default(''),
    boss: z.boolean().default(false),
    /**
     * Honor each player who helped kill it earns (pvp, owner 18 November); empty: 50 for a boss,
     * 10 for a mini-boss, none for the rest.
     */
    honor: z.number().int().min(0).max(100_000).nullable().default(null),
    mini_boss: z.boolean().default(false),
    /** The weapon type its basic attack uses (reach, shape, speed, damage); bare hands when empty. */
    weapon: ref('combat.weapon-type', z.string()).default(''),
    /**
     * Touch damage (owner's pick): a player touching it takes this percent of its weapon's
     * damage, as a hit (so the player blinks); 0 for none.
     */
    touch_damage: z.number().min(0).max(1000).default(100),
    /** Milliseconds between its touches. */
    touch_ms: ms.default(1000),
    /** The basic attack's chance against the skill pool's ready entries. */
    basic_weight: z.number().min(0).default(1),
    /** Stat values (design 2.24.1) by `characters.stat-def` key; derived stats follow. */
    stats: z
      .array(z.object({ stat: ref('characters.stat-def', z.string().min(1)), value: z.number() }))
      .default([]),
    /**
     * Resistance in percent by `combat.element` key, or `physical` or `magic` for every hit
     * of that kind: 100 immune, 50 half, -50 weak.
     */
    resistances: z
      .array(z.object({ key: z.string().min(1), value: z.number().min(-1000).max(100) }))
      .default([]),
    /** Status keys or categories (`crowd_control`) it ignores (status-effects). */
    immunities: z.array(z.string().min(1)).default([]),
    skills: z.array(poolEntry).default([]),
    /**
     * Behaviours per state, by registered name, tried in order until one decides; a state
     * not listed uses the built-in behaviour of its own name.
     */
    behaviours: z.record(z.string(), z.array(z.string().min(1))).prefault({}),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      if (r.boss && r.mini_boss) ctx.error('a monster is a boss or a mini-boss, not both', key);
      if (r.aggro_area === 'region' && r.aggro_region === 0) {
        ctx.error('aggro area: a region is chosen but no region is set', key);
      }
      const look = parseMobLook(r.sprite);
      if ('error' in look) ctx.error(`sprite: ${look.error}`, key);
      for (const kind of ['stats', 'resistances'] as const) {
        const seen = new Set<string>();
        for (const e of r[kind]) {
          const k = 'stat' in e ? e.stat : e.key;
          if (seen.has(k)) ctx.error(`${kind}: ${k} is listed twice`, key);
          seen.add(k);
        }
      }
      for (const e of r.skills) {
        if (e.max_range > 0 && e.min_range > e.max_range) {
          ctx.error(`skill ${e.skill}: min_range is above max_range`, key);
        }
      }
    }
  },
});

export type MobDef = z.output<typeof mobDefs.schema>;

/**
 * A spawner (design 2.24.3): a monster appears `count` times in a region (a core-world
 * region of the map) or an area, and comes back `respawn_ms` after it dies, plus a random
 * part of `respawn_window_ms`. A mini-boss spawner is one with a long respawn, a window
 * and `marker` (the world map shows where it stands).
 */
export const spawners = defineContentType({
  id: 'mobs.spawner',
  table: 'mobs_spawners',
  key: 'id',
  schemaVersion: 2,
  migrations: {
    // Version 1 spawners follow the map rule and the monster for the aggro area (B5.6c).
    1: (row) => ({
      ...row,
      aggro_area: row.aggro_area ?? 'map',
      aggro_region: row.aggro_region ?? 0,
      return_home: row.return_home ?? 'map',
    }),
  },
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    id: z.number().int().positive(),
    map: ref('core-world.map', z.number().int().positive()),
    mob: ref('mobs.mob', z.number().int().positive()),
    /** A region of the map; 0 for the area below. */
    region: ref('core-world.region', z.number().int().min(0).max(65535)).default(0),
    /** The area's corner and size in pixels; with no size, one point. */
    x: px.default(0),
    y: px.default(0),
    width: px.default(0),
    height: px.default(0),
    count: z.number().int().positive().default(1),
    respawn_ms: ms.default(7000),
    respawn_window_ms: ms.default(0),
    /** At most this many monsters in the region, from all its spawners; 0 for no cap. */
    region_cap: z.number().int().nonnegative().default(0),
    /** `map` follows the map rule (or the monster); the others set it here. */
    aggro: z.enum(['map', 'passive', 'aggressive']).default('map'),
    /** `map` follows the map rule (or the monster); the others set where the aggro area is. */
    aggro_area: z
      .enum(['map', ...AGGRO_AREAS])
      .default('map')
      .describe(
        'Where its monsters look for players: map follows the map rule, then the monster; around_self is a circle round where the monster stands; around_home a circle fixed round its home spot; region a map region (set below).',
      ),
    /** The region of `aggro_area: region`. */
    aggro_region: ref('core-world.region', z.number().int().min(0).max(65535))
      .default(0)
      .describe('The region of the aggro area, when the aggro area is region.'),
    /** `map` follows the map rule (or the monster); `yes` or `no` sets whether it walks back home. */
    return_home: z
      .enum(['map', 'yes', 'no'])
      .default('map')
      .describe(
        'Whether its monsters walk back home when a fight ends: map follows the map rule, then the monster; yes always; no they stay where the fight ended, heal there and idle.',
      ),
    /** Spawns only while this holds (a season, the time of day, a quest); null for always. */
    spawn_if: conditionNodeSchema.nullable().default(null),
    /** The world map marks where its monster is (mini-bosses, bosses). */
    marker: z.boolean().default(false),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.region === 0 && r.x === 0 && r.y === 0 && r.width === 0 && r.height === 0) {
        ctx.warning('no region and no area: monsters appear at the map corner', String(r.id));
      }
      if (r.aggro_area === 'region' && r.aggro_region === 0) {
        ctx.error('aggro area: a region is chosen but no region is set', String(r.id));
      }
    }
  },
});

export type SpawnerRow = z.output<typeof spawners.schema>;

/**
 * A map's monster rules (owner, monsters-aggression-respawn: a mix set per map). Hunting
 * maps keep the monsters' own aggression and quick respawns; danger maps, dungeons and
 * faction lands make every monster aggressive.
 */
export const mapRules = defineContentType({
  id: 'mobs.map-rule',
  table: 'mobs_map_rules',
  key: 'map',
  schemaVersion: 2,
  migrations: {
    // Version 1 rules leave the aggro area to the monster (B5.6c).
    1: (row) => ({
      ...row,
      aggro_area: row.aggro_area ?? 'monster',
      aggro_region: row.aggro_region ?? 0,
      return_home: row.return_home ?? 'monster',
    }),
  },
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    map: ref('core-world.map', z.number().int().positive()),
    /** `monster` keeps each monster's own; the others set every monster of the map. */
    aggro: z.enum(['monster', 'passive', 'aggressive']).default('monster'),
    /** `monster` keeps each monster's own aggro area; the others set it for the whole map. */
    aggro_area: z
      .enum(['monster', ...AGGRO_AREAS])
      .default('monster')
      .describe(
        "Where monsters look for players on this map: monster keeps each monster's own (a spawner can still set one); around_self a circle round where the monster stands; around_home a circle fixed round its home spot; region a map region (set below).",
      ),
    /** The region of `aggro_area: region`. */
    aggro_region: ref('core-world.region', z.number().int().min(0).max(65535))
      .default(0)
      .describe('The region of the aggro area, when the aggro area is region.'),
    /** `monster` keeps each monster's own; `yes` or `no` sets whether every monster walks back home. */
    return_home: z
      .enum(['monster', 'yes', 'no'])
      .default('monster')
      .describe(
        "Whether monsters on this map walk back home when a fight ends: monster keeps each one's own; yes always; no they stay where the fight ended, heal there and idle.",
      ),
    /** Percent of every respawn time on this map. */
    respawn_percent: z.number().positive().default(100),
    /** At most this many monsters on the map; past it spawning pauses. 0 for no cap. */
    cap: z.number().int().nonnegative().default(0),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.aggro_area === 'region' && r.aggro_region === 0) {
        ctx.error('aggro area: a region is chosen but no region is set', String(r.map));
      }
    }
  },
});

export type MapRule = z.output<typeof mapRules.schema>;

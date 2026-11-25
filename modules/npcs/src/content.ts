import { conditionNodeSchema, defineContentType, parseMobLook, ref, textKey, z } from '@mmorpg/sdk';
import { MARKERS } from './markers.js';

export { MARKERS, type Marker } from './markers.js';

/** Which way an NPC faces, in movement's order (0 up, 1 left, 2 down, 3 right). */
export const FACINGS = ['up', 'left', 'down', 'right'] as const;

/** How a placed NPC moves: stands at its spot, wanders in an area, or walks a path. */
export const MOVEMENTS = ['stand', 'wander', 'path'] as const;
export type Movement = (typeof MOVEMENTS)[number];

/** How a path ends: `loop` goes from the last point to the first, `back_and_forth` turns round. */
export const PATH_MODES = ['loop', 'back_and_forth'] as const;

/**
 * The animations an NPC can play while it stands, from the sprite definition (a paper doll)
 * and the LPC monster sheets: `stand` is a still pose, `idle` the breathing idle,
 * `combat_idle` the fighting stance. A sheet without one plays its idle.
 */
export const IDLE_ANIMATIONS = ['stand', 'idle', 'combat_idle'] as const;
export type IdleAnimation = (typeof IDLE_ANIMATIONS)[number];

/** Where a guard's aggro area is: round itself, round its post, or a map region. */
export const AGGRO_AREAS = ['around_self', 'around_post', 'region'] as const;
export type AggroArea = (typeof AGGRO_AREAS)[number];

const px = z.number().nonnegative();

/** Who a fighting NPC attacks (B7.1b; owner answer player-killing-penalties: guards attack red names on sight). */
export const attacksSchema = z.object({
  /** Monsters that come within its aggro radius (and are kept off the escort it guards). */
  monsters: z.boolean().default(true),
  /**
   * Players the rules mark as outlaws: a module that tracks them (player killing, B8.2b)
   * registers with npcs' `outlaws`. Until one does, nobody is an outlaw.
   */
  outlaws: z.boolean().default(true),
  /** Players who belong to one of these sides (an enemy faction's members) are attacked on sight. */
  factions: z.array(ref('factions.faction', z.number().int().positive())).max(16).default([]),
});

/**
 * A fighting NPC (B7.1b, a town guard): how tough it is, how it hits, how far it sees, whom it
 * attacks, how far it chases before it walks back to its post and heals, and how long it stays
 * down. HP, attack and defense are the same stats players and monsters have (`attack` and
 * `defense` by default), so one damage formula works for all.
 */
export const fightSchema = z.object({
  level: z.number().int().min(1).max(999).default(1),
  hp: z.number().int().positive().max(100_000_000).default(500),
  /** The `attack` stat its weapon type's damage formula reads. */
  attack: z.number().nonnegative().max(1_000_000).default(20),
  /** The `defense` stat. */
  defense: z.number().nonnegative().max(1_000_000).default(10),
  /** The weapon type its basic attack uses (reach, shape, speed, damage); bare hands when empty. */
  weapon: ref('combat.weapon-type', z.string()).default(''),
  /** How near an enemy must come, in pixels, before it goes for it. */
  aggro_radius: px.max(4096).default(240),
  /**
   * Where its aggro area is (owner, 7 November): `around_self` a circle of `aggro_radius`
   * round where it stands, with the leash (the old way); `around_post` a circle fixed round its
   * post; `region` a core-world region of its map (`aggro_region`). A fixed area (the last
   * two) is the limit of the fight: it attacks what enters it while it stands idle at its
   * post, follows while the target stays inside and lets go when the target leaves (the leash
   * does not apply).
   */
  aggro_area: z.enum(AGGRO_AREAS).default('around_self'),
  /** The region of `aggro_area: region`. */
  aggro_region: ref('core-world.region', z.number().int().min(0).max(65535)).default(0),
  /**
   * After the fight it walks back to its post, heals and stands idle (the default). Off, it
   * stays where the fight ended, heals there and stands idle; the leash then counts from that
   * spot, and a fixed area stays where it was set.
   */
  return_to_post: z.boolean().default(true),
  attacks: attacksSchema.prefault({}),
  /** How far from its post it chases; past it, it gives up and walks back. */
  leash: px.max(8192).default(480),
  /** How fast it runs, in pixels a second, while it fights or walks back. */
  speed: px.max(1000).default(110),
  /** After it dies it lies there this long, then stands up whole at its post. */
  respawn_ms: z.number().int().min(1000).max(86_400_000).default(30_000),
});
export type FightRow = z.output<typeof fightSchema>;

/** How an escort moves: it follows the player, or walks its path and waits for them. */
export const ESCORT_MODES = ['follow', 'path'] as const;
export type EscortMode = (typeof ESCORT_MODES)[number];

/**
 * An NPC a quest step can ask a player to escort (B7.1b). It appears beside the player when the
 * step starts, only the player sees it, monsters attack it, and the step succeeds when it
 * reaches the goal alive and fails when it dies or is left behind. The goal is the quest step's.
 */
export const escortSchema = z.object({
  mode: z.enum(ESCORT_MODES).default('follow'),
  /** Walking speed in pixels a second (`speed` above is for wandering). */
  speed: px.max(1000).default(70),
  /** `follow`: it stops this near the player. */
  follow_distance: px.max(1024).default(64),
  /** `path`: the points it walks in order, in map pixels; it waits at the last. */
  path: z
    .array(z.object({ x: px, y: px }))
    .max(64)
    .default([]),
  /** `path`: it waits when the player is farther than this. */
  wait_distance: px.max(4096).default(280),
  /** Left behind: farther than this from the player (or on another map) for `left_behind_ms`. */
  leave_distance: px.max(8192).default(700),
  left_behind_ms: z.number().int().min(1000).max(600_000).default(15_000),
  /** Its HP and defense when it has no Fights section (which has its own). */
  hp: z.number().int().positive().max(100_000_000).default(200),
  defense: z.number().nonnegative().max(1_000_000).default(5),
});
export type EscortRow = z.output<typeof escortSchema>;

/**
 * Who an NPC is (design 2.12.2, the design's `npcs_defs`): its name, its look, what it says
 * when spoken to, the services it offers (roles other modules register: `storage` with
 * inventory, `shop` with shops, `quests` with quests) and its marker. Where it stands is a
 * placement (`npcs.placement`), so one shopkeeper can stand in every town.
 */
export const npcDefs = defineContentType({
  id: 'npcs.npc',
  table: 'npcs_defs',
  key: 'id',
  schemaVersion: 5,
  migrations: {
    // Version 1 NPCs neither fight nor escort (B7.1b).
    1: (row) => ({ ...row, fight: row.fight ?? null, escort: row.escort ?? null }),
    // Version 2 guards had a yes or no "fixed area" round the post; it became the aggro area.
    2: (row) => {
      const fight = row.fight as Record<string, unknown> | null | undefined;
      if (!fight || typeof fight !== 'object') return row;
      const { fixed_area: fixed, ...rest } = fight;
      return {
        ...row,
        fight: {
          ...rest,
          aggro_area: rest.aggro_area ?? (fixed === true ? 'around_post' : 'around_self'),
        },
      };
    },
    // Version 3 NPCs all talk (E15: `talk` is new).
    3: (row) => ({ ...row, talk: row.talk ?? true }),
    // Version 4 NPCs say nothing over their heads (the chat balloon is new).
    4: (row) => ({ ...row, say: row.say ?? [], say_every_ms: row.say_every_ms ?? 12_000 }),
  },
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    /**
     * The look clients draw, written as a monster's `sprite` (mobs): `sheet:<name>` for a
     * whole LPC sheet, or paper-doll layers `layer=part@palette` separated by spaces, as a
     * player looks (`body=lpc.male.body@body.light head=lpc.male.heads_human_male@body.light
     * hair=lpc.male.hair_plain@hair.brown torso=lpc.male.torso_clothes_shirt@cloth.blue`).
     * Empty draws a stand-in.
     */
    sprite: z.string().default(''),
    /**
     * What it says when a player speaks to it, shown in the dialogue box beside its sprite.
     * A blank line starts a new page (the player reads on with Next).
     */
    greeting: textKey().default(''),
    /**
     * What it says over its head as it stands (owner, MapleStory's chat balloon): string keys,
     * one after another, shown in a balloon above it for `say_ms` to every player who sees it.
     * Empty: it says nothing unless something makes it speak.
     */
    say: z.array(textKey()).max(32).default([]),
    /** How often it says one of its lines, in milliseconds; 0 for none on its own. */
    say_every_ms: z
      .number()
      .int()
      .min(0)
      .max(600_000)
      .describe('How often it says a line over its head, in milliseconds. 0: never on its own.')
      .default(12_000),
    /** How long a balloon stays over its head, in milliseconds. */
    say_ms: z
      .number()
      .int()
      .min(1000)
      .max(60_000)
      .describe('How long its chat balloon stays over its head, in milliseconds.')
      .default(5000),
    /**
     * The services it offers, each a role a module registers, with that role's parameters
     * (`{ role: 'shop', params: { shop: '12' } }`). Each shows as a button under the
     * greeting. Roles of modules that are off are skipped.
     */
    roles: z
      .array(
        z.object({
          role: z.string().min(1),
          params: z.record(z.string(), z.string()).prefault({}),
        }),
      )
      .default([]),
    /** The marker over its head; quests' markers for a player show over it (B7.1). */
    marker: z.enum(MARKERS).default('none'),
    /** Its size in pixels: walls stop it, and a click this near its feet picks it. */
    radius: z.number().positive().max(128).default(12),
    /** Walking speed in pixels per second while it wanders. */
    speed: px.max(1000).default(40),
    /** How near a player must stand to speak to it; 0 for the game's `talkRange`. */
    talk_range: px.max(2048).default(0),
    /**
     * False for an animal (a goat, a cat): clicking it does nothing, it opens no dialogue, and
     * it needs no greeting. The server refuses a talk to it all the same.
     */
    talk: z
      .boolean()
      .describe(
        'Whether it can be spoken to. Off for an animal: clicking it does nothing and it needs no greeting.',
      )
      .default(true),
    /** Makes it a fighter (a town guard): the "Fights" section of the editor. Null: it never fights. */
    fight: fightSchema.nullable().default(null),
    /** Makes it an NPC a quest can ask a player to escort: the "Escort" section. */
    escort: escortSchema.nullable().default(null),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      const look = parseMobLook(r.sprite);
      if ('error' in look) ctx.error(`sprite: ${look.error}`, key);
      const seen = new Set<string>();
      for (const role of r.roles) {
        if (seen.has(role.role)) ctx.error(`roles: ${role.role} is listed twice`, key);
        seen.add(role.role);
      }
      if (r.escort?.mode === 'path' && r.escort.path.length === 0) {
        ctx.error('escort: the mode is path but the path has no points', key);
      }
      if (r.fight?.aggro_area === 'region' && r.fight.aggro_region === 0) {
        ctx.error('fight: the aggro area is a region but no region is set', key);
      }
      if (
        r.fight &&
        r.fight.aggro_area === 'around_self' &&
        r.fight.leash > 0 &&
        r.fight.leash < r.fight.aggro_radius
      ) {
        ctx.warning('fight: the leash is shorter than the aggro radius', key);
      }
    }
  },
});

export type NpcDef = z.output<typeof npcDefs.schema>;

/**
 * Where an NPC stands (design 2.12.2, the design's `npcs_placements`): its map, spot and
 * facing, how it moves (stands, wanders in a radius around the spot, or walks a path of
 * points with waits), the animation it plays while it stands, and a
 * condition that must hold for a player to see it (B7.1b: an NPC that shows only at a
 * quest step).
 */
export const placements = defineContentType({
  id: 'npcs.placement',
  table: 'npcs_placements',
  key: 'id',
  schemaVersion: 3,
  migrations: {
    // Version 1 placements name no event (B6.8): the greeting shows.
    1: (row) => ({ ...row, event: row.event ?? null, common_event: row.common_event ?? null }),
    // Version 2 moves by its radius: 0 stands still, above 0 wanders.
    2: (row) => ({
      ...row,
      movement: Number(row.wander_radius) > 0 ? 'wander' : 'stand',
      path: row.path ?? [],
      path_mode: row.path_mode ?? 'loop',
      idle_animation: row.idle_animation ?? 'stand',
    }),
  },
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    id: z.number().int().positive(),
    npc: ref('npcs.npc', z.number().int().positive()),
    map: ref('core-world.map', z.number().int().positive()),
    /** Its spot, in map pixels. */
    x: px.default(0),
    y: px.default(0),
    /** The way it faces while it stands. */
    facing: z.enum(FACINGS).default('down'),
    /** Stand at its spot, wander around it, or walk the path below. */
    movement: z.enum(MOVEMENTS).default('stand'),
    /** How far from its spot it wanders while idle (movement `wander`); 0 stands still. */
    wander_radius: px.max(2048).default(0),
    /** The points of its path in order, in map pixels (movement `path`), with a wait at each. */
    path: z
      .array(
        z.object({
          x: px,
          y: px,
          /** How long it waits there before walking on, in milliseconds. */
          wait_ms: z.number().int().min(0).max(600_000).default(0),
        }),
      )
      .max(64)
      .default([]),
    /** At the last point: `loop` walks back to the first, `back_and_forth` turns round. */
    path_mode: z.enum(PATH_MODES).default('loop'),
    /** The animation it plays while it stands (not while it walks). */
    idle_animation: z.enum(IDLE_ANIMATIONS).default('stand'),
    /** Seen (and spoken to) only by players for whom this holds; null for everyone. */
    show_if: conditionNodeSchema.nullable().default(null),
    /**
     * A map event (on this map) whose active page runs when the NPC is spoken to, in place of
     * the greeting and the role buttons (design 2.12.2; B6.9's messages make it talk). With no
     * page for the player, or events off, the greeting shows.
     */
    event: ref('events.event', z.number().int().positive()).nullable().default(null),
    /** Or a common event that runs when it is spoken to. */
    common_event: ref('events.common', z.number().int().positive()).nullable().default(null),
  }),
});

export type PlacementRow = z.output<typeof placements.schema>;

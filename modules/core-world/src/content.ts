import {
  conditionNodeSchema,
  cornersText,
  defineContentType,
  encodeChunks,
  LAYERS,
  MAX_MAP_TILESETS,
  MAX_TILESET_CELLS,
  missingCorners,
  ref,
  TERRAIN_FALLBACK,
  textKey,
  z,
  type MapGrid,
} from '@mmorpg/sdk';

/** Bytes, or base64 text from an editor or an import. */
const bytes = z.preprocess(
  (v) => (typeof v === 'string' ? new Uint8Array(Buffer.from(v, 'base64')) : v),
  z.custom<Uint8Array>((v) => v instanceof Uint8Array, 'expected bytes'),
);

/** A colour as the editor types it: #rrggbb. */
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour like #d4d6ce');

/**
 * A map's atmosphere (B2.17, the owner's shots of 30 October): sun and cast shadows, fog,
 * depth of field, light shafts, glow and particles. Every effect has an off value and is
 * off by default, so a map without settings looks as it always did. Phones draw the same
 * effects (no cut effects; the player picks a frame rate instead).
 */
export const atmosphereSchema = z.object({
  sun: z
    .object({
      /** Compass direction the light comes from, in degrees: 180 is from the south. */
      azimuth: z.number().min(0).max(360).default(215),
      /** Height of the sun in degrees: a low sun casts long shadows. */
      elevation: z.number().min(10).max(90).default(45),
      /** How dark cast shadows are, 0 (off: the soft blob shadows stay) to 1. */
      shadows: z.number().min(0).max(1).default(0),
      /** Shadow edges, 0 (crisp) to 1 (very soft). */
      softness: z.number().min(0).max(1).default(0.4),
      /** The colour shadows darken toward (warm dark by default, never blue). */
      shadow_color: colour.default('#221c16'),
      /** How much darker wall faces turned away from the sun are, 0 (off) to 1. */
      shading: z.number().min(0).max(1).default(0),
    })
    .prefault({}),
  fog: z
    .object({
      color: colour.default('#d4d6ce'),
      /** Distance fog per tile beyond `start`; 0 turns it off. */
      density: z.number().min(0).max(4).default(0),
      /** Tiles behind the player where the distance fog begins. */
      start: z.number().min(0).max(64).default(4),
      /** Mist everywhere near the ground, 0 (off) to 1: characters walk through it. */
      ground: z.number().min(0).max(1).default(0),
      /** Tiles over which the fog thins with height; 0 keeps it even at every height. */
      height: z.number().min(0).max(32).default(2),
      /** The most fog anything gets, so far shapes stay readable. */
      max: z.number().min(0).max(1).default(0.9),
      /** Slowly drifting wisps in the fog, 0 (even) to 1. */
      wisps: z.number().min(0).max(1).default(0),
    })
    .prefault({}),
  depth_of_field: z
    .object({
      /**
       * Blur far back and very near, in pixels on a 1920 x 1080 screen; 0 turns it off. It
       * follows the scene's scale, so a phone shows the same look.
       */
      blur: z.number().min(0).max(12).default(0),
      /** Tiles in front of the player that stay sharp. */
      near: z.number().min(0).max(32).default(3),
      /** Tiles behind the player that stay sharp. */
      far: z.number().min(0).max(64).default(6),
      /** Tiles over which the blur grows to full. */
      range: z.number().min(1).max(64).default(10),
    })
    .prefault({}),
  shafts: z
    .object({
      /** Soft beams of light slanting along the sun through the fog, 0 (off) to 1. */
      intensity: z.number().min(0).max(1).default(0),
      color: colour.default('#eef2ff'),
      /** Beams across the view. */
      beams: z.number().int().min(1).max(12).default(4),
      /** How much they slowly brighten and dim, 0 (steady) to 1. */
      breathing: z.number().min(0).max(1).default(0.15),
    })
    .prefault({}),
  glow: z
    .object({
      /** Bloom around emissive tiles and objects, 0 (off) to 2. */
      bloom: z.number().min(0).max(2).default(0),
      /** How far the halo spreads, in tiles. */
      radius: z.number().min(0.05).max(2).default(0.3),
      /** How bright object lights (lamps) shine on the ground, 0 (off) to 2 (night). */
      lights: z.number().min(0).max(2).default(0),
    })
    .prefault({}),
  /**
   * Ambient particles, over the whole map or one region of it; leaves and petals are LPC
   * art, motes and fireflies are soft dots.
   */
  particles: z
    .array(
      z.object({
        kind: z.enum(['motes', 'fireflies', 'leaves', 'petals']),
        /** How many are in view at once. */
        count: z.number().int().min(1).max(400).default(40),
        /** Tint for motes and fireflies; empty for the kind's own colour. */
        color: z
          .string()
          .regex(/^(#[0-9a-fA-F]{6})?$/, 'a colour like #fff6dc, or empty')
          .default(''),
        /** Size and speed, 1 for the kind's own. */
        size: z.number().min(0.25).max(4).default(1),
        speed: z.number().min(0).max(4).default(1),
        /** The region (its id on this map) they drift in: a grove, a square; 0 for the whole map. */
        region: ref('core-world.region', z.number().int().min(0).max(65535)).default(0),
      }),
    )
    .max(4)
    .default([]),
  /**
   * Weather over the whole screen (owner, 20 November: "add some ambiance"): rain, snow, fog
   * or falling leaves, an animated overlay from the Pixel Burst weather pack; none for clear.
   */
  weather: z
    .object({
      kind: z.enum(['none', 'rain', 'snow', 'fog', 'leaves']).default('none'),
      /** How strong it looks, 0 (invisible) to 1. */
      opacity: z.number().min(0).max(1).default(0.7),
      /** How large each pixel of the art is drawn, 1 to 4. */
      scale: z.number().int().min(1).max(4).default(2),
    })
    .prefault({}),
});

export type Atmosphere = z.output<typeof atmosphereSchema>;

/**
 * A map (design 3.1): its size, tileset and music. Its layers are in map chunks. A field
 * map has one shared space; an instance map gets a space per run (dungeons, guild halls).
 */
/**
 * A map's lane (design 3.1, side view): the footholds a body stands on and the ropes it
 * climbs, in the map's pixels. The server's simulation and the client's side view are both
 * built from this, so the two never disagree about where the ground is. Empty until the map
 * is painted: the starter level keeps it standable meanwhile.
 */
export const levelSchema = z.object({
  footholds: z
    .array(
      z.object({
        id: z.number().int().positive(),
        x1: z.number().int(),
        z1: z.number().int(),
        x2: z.number().int(),
        z2: z.number().int(),
        /** One-way: landed on from above only, and dropped through with down and jump. */
        oneWay: z.boolean().default(false),
      }),
    )
    .default([]),
  ropes: z
    .array(
      z.object({
        id: z.number().int().positive(),
        x: z.number().int(),
        z1: z.number().int(),
        z2: z.number().int(),
        kind: z.enum(['rope', 'ladder']).default('rope'),
      }),
    )
    .default([]),
});

/**
 * One layer of a map's sky, furthest first (side view): a flat colour drawn behind the lane
 * that scrolls slower than the level, so the map reads as deep without any 3D.
 */
export const backgroundLayer = z.object({
  /** The layer's colour, `#rrggbb`. */
  color: colour.default('#8fb8d8'),
  /** 0 is nailed to the screen, 1 moves with the level; a far hill is about 0.2. */
  parallax: z.number().min(0).max(1).default(0.2),
  /** How far behind the lane it sits, in pixels; further is smaller. */
  distance: z.number().min(0).max(1024).default(0),
});

/** The sky a map has when nobody has painted one: pale blue over two softer bands. */
export const DEFAULT_BACKGROUND = [
  { color: '#8fb8d8', parallax: 0.02, distance: 0 },
  { color: '#7fa2b8', parallax: 0.18, distance: 120 },
  { color: '#5d7f93', parallax: 0.38, distance: 260 },
];

export const maps = defineContentType({
  id: 'core-world.map',
  table: 'core_world_maps',
  key: 'id',
  schemaVersion: 5,
  migrations: {
    // Version 1 maps have no atmosphere: the defaults (every effect off) fill it.
    1: (row) => ({ ...row, atmosphere: row.atmosphere ?? {} }),
    // Version 2 maps name one tileset: it becomes the first of the map's list (empty is the
    // starter tileset), so every tile id keeps meaning what it did.
    2: ({ tileset, ...row }) => ({
      ...row,
      tilesets:
        Array.isArray(row.tilesets) && row.tilesets.length > 0
          ? row.tilesets
          : [typeof tileset === 'string' ? tileset : ''],
    }),
    // Version 3 maps have no lane: an empty one says the map is not painted in the side view
    // yet, and its space stands on the starter level until it is.
    3: (row) => ({ ...row, level: row.level ?? { footholds: [], ropes: [] } }),
    // Version 4 maps have no sky: the default bands fill it, so every map has a backdrop.
    4: (row) => ({ ...row, background: row.background ?? DEFAULT_BACKGROUND }),
  },
  // One person edits a map and its layers, regions and portals at a time (2.26.8).
  lease: (r) => `map:${r.id}`,
  schema: z.object({
    id: z.number().int().positive(),
    /** String key of the map's name. */
    name: textKey().default(''),
    width: z.number().int().min(1).max(256),
    height: z.number().int().min(1).max(256),
    tile_size: z.number().int().min(16).multipleOf(16).default(32),
    /**
     * The tilesets the map uses, in order: a tile says which one it is from by its place in
     * this list (shared/map `tileRef`). An empty key is the starter tileset.
     */
    tilesets: z
      .array(ref('core-world.tileset', z.string()))
      .min(1)
      .max(MAX_MAP_TILESETS)
      .default(['']),
    /** The audio id of the map's music; empty for none. */
    bgm: ref('audio.def', z.string()).default(''),
    kind: z.enum(['field', 'instance']).default('field'),
    /** Camera pitch in degrees (design 3.2). */
    pitch: z.number().min(20).max(80).default(50),
    /** Tilt-shift blur by screen band (the cheap depth of field). */
    tilt_shift: z.boolean().default(false),
    atmosphere: atmosphereSchema.prefault({}),
    /** The map's sky, furthest layer first (side view). */
    background: z.array(backgroundLayer).max(8).default(DEFAULT_BACKGROUND),
    /** The map's lane: its footholds and ropes, in pixels. */
    level: levelSchema.prefault({}),
    /** Where a player arrives with no other position (pixels). */
    spawn_x: z.number().int().nonnegative().default(0),
    spawn_y: z.number().int().nonnegative().default(0),
    /** The town a player returns to from here (respawn, an instance closing). */
    return_map: ref('core-world.map', z.number().int().positive()).nullable().default(null),
    /**
     * The map this one is listed under in the editor's map tree (null: top level), and its
     * order among its siblings. The editor's organisation only: the game never reads them.
     * Older maps have neither, and the defaults fill them, so the schema version stays.
     */
    parent: ref('core-world.map', z.number().int().positive()).nullable().default(null),
    sort: z.number().int().default(0),
  }),
});

/**
 * One 16x16-tile chunk of one layer of a map, RLE-compressed (design 2.5, the format in
 * shared/map). Keyed `<map>.<layer>.<cx>.<cy>`; `chunkRows` builds them from a grid.
 */
export const mapChunks = defineContentType({
  id: 'core-world.map-chunk',
  table: 'core_world_map_chunks',
  key: 'key',
  schemaVersion: 1,
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    key: z.string().min(1),
    map: ref('core-world.map', z.number().int().positive()),
    layer: z.enum(LAYERS as unknown as [string, ...string[]]),
    cx: z.number().int().nonnegative(),
    cy: z.number().int().nonnegative(),
    data: bytes,
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.key !== `${r.map}.${r.layer}.${r.cx}.${r.cy}`) {
        ctx.error(`the key must be ${r.map}.${r.layer}.${r.cx}.${r.cy}`, r.key);
      }
    }
  },
});

/**
 * Named areas (design 3.1): the region layer holds their ids. Each carries a kind (safe,
 * pvp, faction, spawn, music, weather) and small data other modules read.
 */
export const regions = defineContentType({
  id: 'core-world.region',
  table: 'core_world_regions',
  key: 'id',
  schemaVersion: 1,
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    id: z.number().int().min(1).max(65535),
    map: ref('core-world.map', z.number().int().positive()),
    /** String key of the region's name. */
    name: textKey().default(''),
    kind: z.string().default(''),
    data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).prefault({}),
  }),
});

/**
 * A tileset (design 21: tileset importer): an image in the asset store sliced into cells,
 * ids 1 and up left to right, top to bottom, with flags per tile. Painting a tile in the
 * map editor applies its flags: solid tiles block movement, a height sets the ground,
 * ramps slope. A map lists the tilesets it uses; an empty key means the starter tileset.
 */
export const tilesets = defineContentType({
  id: 'core-world.tileset',
  table: 'core_world_tilesets',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'lowercase letters, digits, _ and -'),
    name: z.string().default(''),
    /** The image's sha256 in the asset store. */
    image: z.string().regex(/^[0-9a-f]{64}$/, 'an asset hash'),
    image_mime: z.enum(['image/png', 'image/webp']).default('image/png'),
    columns: z.number().int().min(1).max(256),
    rows: z.number().int().min(1).max(256),
    cell_px: z.number().int().min(8).max(256),
    /** The wall face under raised tiles that name none; 0 for a plain colour. */
    wall_tile: z.number().int().nonnegative().default(0),
    /** Tiles with a name or flags; the rest are plain. */
    tiles: z
      .array(
        z.object({
          id: z.number().int().positive(),
          name: z.string().default(''),
          solid: z.boolean().default(false),
          /** Ground height painted with the tile (0 to 255); null leaves it. */
          height: z.number().int().min(0).max(255).nullable().default(null),
          ramp: z.boolean().default(false),
          /** The wall face under this tile when it is raised. */
          wall: z.number().int().positive().nullable().default(null),
          /** Animation: this tile and the next frames - 1 cells play in turn. */
          frames: z.number().int().min(1).max(16).default(1),
          frame_ms: z.number().int().min(16).max(10_000).default(250),
          /** Autotile: painting this tile puts `autotile_border` on neighbours in `autotile_over`. */
          autotile_border: z.number().int().positive().nullable().default(null),
          autotile_over: z.array(z.number().int().positive()).default([]),
          /** How strongly its bright pixels glow (lava, windows, water glints); 0 for none. */
          emissive: z.number().min(0).max(4).default(0),
          /**
           * The tile above this one on a wall face (B2.18): a door or a window two tiles tall
           * is painted once, at its foot, on the map's wall layer; null for none.
           */
          above: z.number().int().positive().nullable().default(null),
        }),
      )
      .default([]),
    /**
     * Terrains for the map editor's terrain brush (E14): each has its fill tiles and the edge
     * and corner tiles of an LPC terrain block, with which of the tile's four corners are the
     * terrain (a bit mask: 1 top left, 2 top right, 4 bottom left, 8 bottom right).
     */
    terrains: z
      .array(
        z.object({
          name: z.string().min(1).max(60).describe("The terrain's name, such as Grass or Sand."),
          /** Tiles with all four corners the terrain; the brush picks one by position. */
          fill: z
            .array(z.number().int().positive())
            .max(32)
            .default([])
            .describe(
              'Tile numbers that are all this terrain, edge to edge. The brush picks one by place.',
            ),
          tiles: z
            .array(
              z.object({
                id: z.number().int().positive().describe("The tile's number on the sheet."),
                corners: z
                  .number()
                  .int()
                  .min(1)
                  .max(14)
                  .describe(
                    'Which corners of the tile are this terrain: add 1 for top left, 2 for top right, 4 for bottom left, 8 for bottom right (a tile with only its bottom right corner is 8).',
                  ),
              }),
            )
            .max(64)
            .default([]),
        }),
      )
      .max(64)
      .default([]),
  }),
  validate(rows, ctx) {
    for (const t of rows) {
      const count = t.columns * t.rows;
      const names = new Set<string>();
      for (const terrain of t.terrains) {
        if (names.has(terrain.name)) ctx.error(`terrain ${terrain.name} is listed twice`, t.key);
        names.add(terrain.name);
        for (const id of [...terrain.fill, ...terrain.tiles.map((v) => v.id)]) {
          if (id < 1 || id > count)
            ctx.error(`terrain ${terrain.name} names tile ${id}, outside the image`, t.key);
        }
        if (terrain.fill.length === 0) ctx.error(`terrain ${terrain.name} has no fill tile`, t.key);
        // The two diagonal pairs are rare and the LPC block has no tile for them: the brush
        // shows one of the two corners (README, "Terrains"), so only other gaps are worth a word.
        const missing = missingCorners(terrain).filter((m) => m !== 9 && m !== 6);
        if (missing.length > 0 && terrain.fill.length > 0)
          ctx.warning(
            `terrain ${terrain.name} has no tile for ${missing.map(cornersText).join(', ')}: ${TERRAIN_FALLBACK}`,
            t.key,
          );
      }
      if (count > MAX_TILESET_CELLS)
        ctx.error(`a tileset has at most ${MAX_TILESET_CELLS} cells, this has ${count}`, t.key);
      const inRange = (id: number) => id >= 1 && id <= count;
      if (t.wall_tile !== 0 && !inRange(t.wall_tile))
        ctx.error(`wall tile ${t.wall_tile} is outside the image`, t.key);
      const seen = new Set<number>();
      for (const tile of t.tiles) {
        if (seen.has(tile.id)) ctx.error(`tile ${tile.id} is listed twice`, t.key);
        seen.add(tile.id);
        if (!inRange(tile.id + tile.frames - 1))
          ctx.error(`tile ${tile.id} is outside the image`, t.key);
        for (const ref of [tile.wall, tile.above, tile.autotile_border, ...tile.autotile_over]) {
          if (ref !== null && !inRange(ref))
            ctx.error(`tile ${tile.id} names tile ${ref}, outside the image`, t.key);
        }
      }
    }
  },
});

const rect = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  w: z.number().int().positive(),
  h: z.number().int().positive(),
});

/**
 * An object set (design 21: asset manager, atlas packing): an atlas image in the asset store
 * with the trees, rocks and props cut from it. Each object stands upright on its foot, with
 * an optional baked shadow; flat objects (rugs, bridges) lie on the ground. The format is
 * the object atlas of B2.13.
 */
export const objectSets = defineContentType({
  id: 'core-world.object-set',
  table: 'core_world_object_sets',
  key: 'key',
  schemaVersion: 2,
  migrations: {
    // Version 1 sets have no composition: they were cut or packed, not made block by block.
    1: (row) => ({ ...row, composition: row.composition ?? null }),
  },
  schema: z.object({
    key: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'lowercase letters, digits, _ and -'),
    name: z.string().default(''),
    image: z.string().regex(/^[0-9a-f]{64}$/, 'an asset hash'),
    image_mime: z.enum(['image/png', 'image/webp']).default('image/png'),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    /** Credits for the art, shown with the game's credits. */
    credits: z.string().default(''),
    /**
     * For an object made in the object creator: which block of which source image went into
     * which cell (32 px blocks), so the object can be opened and edited again. Null for sets
     * cut or packed some other way.
     */
    composition: z
      .object({
        cols: z.number().int().min(1).max(8),
        rows: z.number().int().min(1).max(8),
        cells: z.array(
          z.object({
            x: z.number().int().nonnegative(),
            y: z.number().int().nonnegative(),
            /** The asset hash of the source image. */
            source: z.string().regex(/^[0-9a-f]{64}$/, 'an asset hash'),
            /** The block in the source, counted in 32 px blocks from its top-left. */
            bx: z.number().int().nonnegative(),
            by: z.number().int().nonnegative(),
          }),
        ),
      })
      .nullable()
      .default(null),
    objects: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'lowercase letters, digits, _ and -'),
          label: z.string().default(''),
          kind: z.string().default('prop'),
          sprite: rect,
          /** Where it stands, from the top-left of the whole image. */
          foot: z.object({ x: z.number(), y: z.number() }),
          shadow: rect.nullable().default(null),
          flat: z.boolean().default(false),
          /** Blocks movement around its foot (the map editor paints the cells). */
          solid: z.boolean().default(false),
          /**
           * The part that glows (a lamp head, a window), inside the sprite, and how strongly
           * its bright pixels glow; null for none.
           */
          glow: rect
            .extend({ strength: z.number().min(0).max(4).default(1.5) })
            .nullable()
            .default(null),
          /** A pool of light on the ground around its foot (lamps); null for none. */
          light: z
            .object({
              /** Pixels. */
              radius: z.number().min(8).max(512).default(96),
              color: colour.default('#ffd8b0'),
              intensity: z.number().min(0).max(2).default(1),
            })
            .nullable()
            .default(null),
          /** A beam of light from its glow along the sun (windows, lamps); null for none. */
          shaft: z
            .object({
              /** Tiles. */
              length: z.number().min(0.5).max(16).default(4),
              /** Pixels. */
              width: z.number().min(4).max(256).default(24),
              intensity: z.number().min(0).max(1).default(0.3),
            })
            .nullable()
            .default(null),
        }),
      )
      .default([]),
  }),
  validate(rows, ctx) {
    for (const s of rows) {
      const c = s.composition;
      if (c) {
        if (s.width !== c.cols * 32 || s.height !== c.rows * 32)
          ctx.error('its image does not match the size of its composition', s.key);
        const seen = new Set<string>();
        for (const cell of c.cells) {
          if (cell.x >= c.cols || cell.y >= c.rows)
            ctx.error(`composition cell ${cell.x},${cell.y} is outside the object`, s.key);
          if (seen.has(`${cell.x},${cell.y}`))
            ctx.error(`composition cell ${cell.x},${cell.y} is listed twice`, s.key);
          seen.add(`${cell.x},${cell.y}`);
        }
      }
      const ids = new Set<string>();
      for (const o of s.objects) {
        if (ids.has(o.id)) ctx.error(`object ${o.id} is listed twice`, s.key);
        ids.add(o.id);
        for (const r of [o.sprite, o.shadow]) {
          if (r && (r.x + r.w > s.width || r.y + r.h > s.height)) {
            ctx.error(`object ${o.id} reaches outside the image`, s.key);
          }
        }
        const g = o.glow;
        const sp = o.sprite;
        if (g && (g.x < sp.x || g.y < sp.y || g.x + g.w > sp.x + sp.w || g.y + g.h > sp.y + sp.h)) {
          ctx.error(`object ${o.id}: its glow is outside its sprite`, s.key);
        }
        if (o.shaft && !g)
          ctx.error(`object ${o.id}: a light shaft needs a glow to start from`, s.key);
      }
    }
  },
});

/** An object placed on a map: its set, its id in the set, and where its foot stands. */
export const mapObjects = defineContentType({
  id: 'core-world.object',
  table: 'core_world_objects',
  key: 'id',
  schemaVersion: 1,
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    id: z.number().int().positive(),
    map: ref('core-world.map', z.number().int().positive()),
    set: ref('core-world.object-set', z.string().min(1)),
    object: z.string().min(1),
    x: z.number().nonnegative(),
    y: z.number().nonnegative(),
  }),
});

/**
 * A portal (design 3.1): within its radius a player uses it (a context button, design 6) to
 * go to the target map and position.
 */
export const portals = defineContentType({
  id: 'core-world.portal',
  table: 'core_world_portals',
  key: 'id',
  schemaVersion: 1,
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    id: z.number().int().positive(),
    map: ref('core-world.map', z.number().int().positive()),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    radius: z.number().positive().default(24),
    target_map: ref('core-world.map', z.number().int().positive()),
    target_x: z.number().int().nonnegative(),
    target_y: z.number().int().nonnegative(),
    /** Who may use it (a level, a quest done); null for everyone. */
    requirement: conditionNodeSchema.nullable().default(null),
    /** String key of what the portal says where it leads. */
    label: textKey().default(''),
  }),
});

/**
 * A tip on the loading screen (B3.10b; owner, title-loading-logo: "Loading screens show the
 * region being loaded, with tips"). A tip with a map shows only while that map loads.
 */
export const loadingTips = defineContentType({
  id: 'core-world.loading-tip',
  table: 'core_world_loading_tips',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    /** String key of the tip's text. */
    text: textKey(),
    /** Only while this map loads; null for any map. */
    map: ref('core-world.map', z.number().int().positive()).nullable().default(null),
  }),
});

export type MapRow = z.output<typeof maps.schema>;
export type LoadingTipRow = z.output<typeof loadingTips.schema>;
export type MapChunkRow = z.output<typeof mapChunks.schema>;
export type RegionRow = z.output<typeof regions.schema>;
export type TilesetRow = z.output<typeof tilesets.schema>;
export type ObjectSetRow = z.output<typeof objectSets.schema>;
export type MapObjectRow = z.output<typeof mapObjects.schema>;
export type PortalRow = z.output<typeof portals.schema>;

/** Map chunk content rows for a map's grid: every layer, every chunk. */
export function chunkRows(mapId: number, grid: MapGrid): MapChunkRow[] {
  return encodeChunks(grid).map((c) => ({
    key: `${mapId}.${c.layer}.${c.cx}.${c.cy}`,
    map: mapId,
    layer: c.layer,
    cx: c.cx,
    cy: c.cy,
    data: c.data,
  }));
}

import {
  DIRECTION_NAMES,
  defineContentType,
  LAYERS_BEFORE_B2_16B,
  MONSTER_LAYERS,
  PAPERDOLL_LAYERS,
  savedLookCode,
  textKey,
  z,
} from '@mmorpg/sdk';

const animation = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, 'lowercase letters, digits and _'),
  row: z.number().int().nonnegative(),
  frames: z.number().int().min(1).max(64),
  frame_ms: z.number().int().min(16).max(10_000),
  loop: z.boolean().default(true),
  directions: z.union([z.literal(1), z.literal(4)]).default(4),
  first_frame: z.number().int().nonnegative().nullable().default(null),
  cycle: z.array(z.number().int().nonnegative()).nullable().default(null),
  fallback: z.string().nullable().default(null),
  armed: z.boolean().default(false),
});

/** The monster layers a draw order lacks, after the layers it lists (the six of B2.20). */
export function withMonsterLayers(layers: readonly string[]): string[] {
  const monsters = PAPERDOLL_LAYERS.slice(0, LAYERS_BEFORE_B2_16B).filter((l) =>
    (MONSTER_LAYERS as readonly string[]).includes(l),
  );
  return [...layers, ...monsters.filter((l) => !layers.includes(l))];
}

/** The layers added with the whole LPC generator (B2.16b) a draw order lacks, put last. */
export function withLaterLayers(layers: readonly string[]): string[] {
  const all = withMonsterLayers(layers);
  return [...all, ...PAPERDOLL_LAYERS.slice(LAYERS_BEFORE_B2_16B).filter((l) => !all.includes(l))];
}

/**
 * A sprite definition (design 4): frame size, the animation list (rows, frames, timing,
 * loop) and the layer draw order per animation and direction, edited in the editor. The
 * engine's default is the LPC Universal layout (`default`), which also says whether player
 * creation may offer monster parts.
 */
export const spriteDefs = defineContentType({
  id: 'paperdoll.sprite-def',
  table: 'paperdoll_sprite_defs',
  key: 'key',
  schemaVersion: 3,
  migrations: {
    // B2.20: draw orders from before the monster layers list none of them, so tails and
    // wings would never draw; they go after the rest (LPC parts keep their own depth).
    // Creation offers no monster parts.
    1: (row) => ({
      ...row,
      layer_order: ((row.layer_order ?? []) as { layers: string[] }[]).map((r) => ({
        ...r,
        layers: withMonsterLayers(r.layers),
      })),
      creation_monster_parts: row.creation_monster_parts ?? false,
    }),
    // B2.16b: draw orders saved before the LPC generator's other kinds (eyes, trims,
    // backpacks and the rest) list none of them; they go after the rest.
    2: (row) => ({
      ...row,
      layer_order: ((row.layer_order ?? []) as { layers: string[] }[]).map((r) => ({
        ...r,
        layers: withLaterLayers(r.layers),
      })),
    }),
  },
  schema: z.object({
    key: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'lowercase letters, digits, _ and -'),
    name: z.string().default(''),
    frame_width: z.number().int().min(8).max(512),
    frame_height: z.number().int().min(8).max(512),
    columns: z.number().int().min(1).max(256),
    rows: z.number().int().min(1).max(256),
    oversize_frame: z.number().int().min(8).max(1024),
    animations: z.array(animation),
    layer_order: z
      .array(
        z.object({
          animation: z.string().min(1),
          direction: z.enum(['*', ...DIRECTION_NAMES]),
          layers: z.array(z.string()),
        }),
      )
      .default([]),
    /**
     * Player creation may offer monster parts: non-human heads, the skeleton and zombie
     * bodies, tails, wings, horns, fins and furry ears. Only the `default` definition's counts.
     */
    creation_monster_parts: z.boolean().default(false),
  }),
  validate(rows, ctx) {
    const layers = new Set<string>(PAPERDOLL_LAYERS);
    for (const d of rows) {
      const names = new Set<string>();
      for (const a of d.animations) {
        if (names.has(a.name)) ctx.error(`animation ${a.name} is listed twice`, d.key);
        names.add(a.name);
        if (a.row + a.directions > d.rows)
          ctx.error(`animation ${a.name} runs past the last row`, d.key);
        const last = a.cycle ? Math.max(...a.cycle) : (a.first_frame ?? 0) + a.frames - 1;
        if (last >= d.columns) ctx.error(`animation ${a.name} runs past the last column`, d.key);
      }
      for (const a of d.animations) {
        if (a.fallback !== null && !names.has(a.fallback)) {
          ctx.error(`animation ${a.name} falls back to unknown animation ${a.fallback}`, d.key);
        }
      }
      for (const r of d.layer_order) {
        if (r.animation !== '*' && !names.has(r.animation)) {
          ctx.error(`a draw order names unknown animation ${r.animation}`, d.key);
        }
        const seen = new Set<string>();
        for (const l of r.layers) {
          if (!layers.has(l)) ctx.error(`a draw order names unknown layer ${l}`, d.key);
          if (seen.has(l)) ctx.error(`a draw order lists ${l} twice`, d.key);
          seen.add(l);
        }
      }
      if (d.creation_monster_parts && d.key !== 'default') {
        ctx.warning(
          'only the default definition decides whether creation offers monster parts',
          d.key,
        );
      }
      if (!d.layer_order.some((r) => r.animation === '*' && r.direction === '*')) {
        ctx.warning(
          'no draw order for every animation and direction (* and *): the layer list is used',
          d.key,
        );
      }
    }
  },
});

export type SpriteDefRow = z.output<typeof spriteDefs.schema>;

const PART = /^[A-Za-z0-9_.{}+-]+$/;

/**
 * A saved look (B4.6b): a character built in the editor's look builder from the imported
 * LPC parts, kept under a name. An NPC's or a monster's `sprite` names it (`look:hero`) and
 * clients draw it exactly as the typed code (`layer=part@palette` words) it stands for; the
 * same look can be picked by any number of NPCs and monsters, item art, costume previews and
 * premade characters. Parts may use `{body}`, filled with the look's body type.
 */
export const looks = defineContentType({
  id: 'paperdoll.look',
  table: 'paperdoll_looks',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'lowercase letters, digits, _ and -'),
    name: textKey().default(''),
    /** The body type the look is built on: male, female, muscular, teen, pregnant or child. */
    body_type: z.string().regex(/^[a-z][a-z0-9_]*$/, 'lowercase letters, digits and _'),
    /** The parts worn, one per layer; the draw order is the paper doll's. */
    layers: z
      .array(
        z.object({
          layer: z.enum(PAPERDOLL_LAYERS),
          part: z.string().regex(PART, 'an LPC part id, such as lpc.{body}.hair_plain'),
          palette: z.string().regex(PART).or(z.literal('')).default(''),
        }),
      )
      .default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const seen = new Set<string>();
      for (const l of r.layers) {
        if (seen.has(l.layer)) ctx.error(`layer ${l.layer} is listed twice`, r.key);
        seen.add(l.layer);
      }
      if (!seen.has('body')) ctx.error('a look needs a body layer to be drawn', r.key);
    }
  },
});

export type LookRow = z.output<typeof looks.schema>;

/** The typed code a saved look stands for (`layer=part@palette` words). */
export const codeOfLook = (row: Pick<LookRow, 'body_type' | 'layers'>): string =>
  savedLookCode(row.body_type, row.layers);

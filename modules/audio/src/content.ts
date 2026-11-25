import { conditionNodeSchema, defineContentType, ref, z } from '@mmorpg/sdk';

/** Mixer categories with their own volume; the player's master volume scales them all. */
export const CATEGORIES = ['music', 'effects', 'ambient', 'voice'] as const;
export type Category = (typeof CATEGORIES)[number];

const KIND_CATEGORY = { bgm: 'music', sfx: 'effects', ambient: 'ambient', voice: 'voice' } as const;

/**
 * A sound (design 2.25): music, an effect, an ambient loop or a voice line. Other modules
 * and content name it by id; the client plays the asset.
 */
export const audioDefs = defineContentType({
  id: 'audio.def',
  table: 'audio_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    /** Lowercase, may contain dots, for example `bgm.town` or `sfx.potion`. */
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/, 'lowercase letters, digits, dots and dashes'),
    /** The asset's URL, relative to the game's content root. */
    asset: z.string().min(1),
    kind: z.enum(['bgm', 'sfx', 'ambient', 'voice']),
    /** The mixer category; null takes the kind's (bgm plays as music, sfx as effects). */
    category: z.enum(CATEGORIES).nullable().default(null),
    loop: z.boolean().default(false),
    /** Base volume, 0 to 1, before the player's mixer. */
    volume: z.number().min(0).max(1).default(1),
    /** Each play picks a playback rate in this range, so repeated sounds vary. */
    pitch_min: z.number().min(0.25).max(4).default(1),
    pitch_max: z.number().min(0.25).max(4).default(1),
    /** stream: music and long ambience; preload: short sounds loaded with the map. */
    memory: z.enum(['stream', 'preload', 'on-demand']).default('preload'),
    /** For the editor's library. */
    tags: z.array(z.string()).default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.pitch_min > r.pitch_max) ctx.error('pitch_min is greater than pitch_max', r.id);
      if (r.kind === 'bgm' && r.memory === 'preload') {
        ctx.warning('music is usually streamed; preloading it costs decoded memory', r.id);
      }
    }
  },
});

/**
 * A music playlist (design 2.25). The client plays the best playlist that applies to the
 * player: the highest priority, then a region's before a map's before a global one. A
 * condition makes it apply only at some times, for example at night or in winter.
 */
export const playlists = defineContentType({
  id: 'audio.playlist',
  table: 'audio_playlists',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().min(1),
    name: z.string().default(''),
    /** The map it plays on; null for every map. */
    map: ref('core-world.map', z.number().int().positive()).nullable().default(null),
    /** A region of the map (core-world region id); null for the whole map. */
    region: ref('core-world.region', z.number().int().positive()).nullable().default(null),
    priority: z.number().int().default(0),
    condition: conditionNodeSchema.nullable().default(null),
    /** Audio ids of kind bgm. An empty list is silence. */
    tracks: z.array(ref('audio.def', z.string())).default([]),
    shuffle: z.boolean().default(false),
    crossfade_ms: z.number().int().min(0).max(60_000).default(2000),
  }),
});

export type AudioDef = z.output<typeof audioDefs.schema>;
export type Playlist = z.output<typeof playlists.schema>;

export function categoryOf(def: Pick<AudioDef, 'kind' | 'category'>): Category {
  return def.category ?? KIND_CATEGORY[def.kind];
}

import type { PaperdollLayer, SpritePreset } from '../sprites/preset.js';
import type { Raster } from '../sprites/raster.js';
import { loadRasterFromUrl, type RasterLoader } from './lpc-library.js';
import type { Look, PaperdollCatalog, PaperdollLibrary, PartSource } from './look.js';

/**
 * The Pixel Heroes character rig (Hippo Games): 64 px frames, layered parts, and one
 * direction of art — a character faces right as drawn and left by mirroring, which is what
 * a side-scroller needs and what `pnpm heroes:build` writes into `heroes.json`.
 *
 * The pack names its own animations (Idle, Run, Jump, Climb, Slash…); the engine names the
 * animations a body plays (stand, walk, jump…). `ANIMATIONS` is the one table that joins
 * them, and the preset and the library both read it, so they cannot disagree.
 */

/** One part sheet as `heroes.json` writes it: its file and each animation's frame rects. */
export interface PixelHeroesPart {
  key: string;
  file: string;
  /** `[x, y, w, h]` per frame, in the pack's own order (see the importer for why not a grid). */
  frames: Record<string, [number, number, number, number][]>;
}

export interface PixelHeroesManifest {
  version: 1;
  source: string;
  frameSize: number;
  directions: string[];
  animations: Record<string, number>;
  layers: Record<string, PixelHeroesPart[]>;
}

/** What an engine animation plays in the pack, and how. */
interface Played {
  /** The pack's name for the animation. */
  pack: string;
  frameMs: number;
  loop: boolean;
  /** An attack: the weapon shows while it plays and for a moment after. */
  armed?: boolean;
  /** Played instead by parts with no art for this animation. */
  fallback?: string;
}

/** Frame counts the pack draws for each of its animations. */
export const PACK_FRAMES: Readonly<Record<string, number>> = {
  Idle: 2,
  Ready: 2,
  Run: 4,
  Crawl: 4,
  Climb: 2,
  Jump: 3,
  Push: 3,
  Jab: 3,
  Slash: 4,
  Shot: 4,
  Fire: 2,
  Block: 2,
  Death: 3,
  Roll: 9,
};

/**
 * The engine's animations on this rig. `walk` is the pack's Run (a side view walks at a
 * jog), `stand` its Idle, and the attacks keep the names the client already sends.
 */
export const ANIMATIONS: Readonly<Record<string, Played>> = {
  stand: { pack: 'Idle', frameMs: 400, loop: true },
  idle: { pack: 'Idle', frameMs: 400, loop: true },
  combat_idle: { pack: 'Ready', frameMs: 220, loop: true, fallback: 'idle' },
  walk: { pack: 'Run', frameMs: 110, loop: true },
  run: { pack: 'Run', frameMs: 80, loop: true, fallback: 'walk' },
  crawl: { pack: 'Crawl', frameMs: 140, loop: true, fallback: 'walk' },
  climb: { pack: 'Climb', frameMs: 200, loop: true },
  jump: { pack: 'Jump', frameMs: 90, loop: false, fallback: 'stand' },
  fall: { pack: 'Jump', frameMs: 90, loop: false, fallback: 'stand' },
  push: { pack: 'Push', frameMs: 110, loop: false },
  jab: { pack: 'Jab', frameMs: 80, loop: false, armed: true },
  slash: { pack: 'Slash', frameMs: 80, loop: false, armed: true },
  thrust: { pack: 'Jab', frameMs: 80, loop: false, armed: true, fallback: 'slash' },
  shoot: { pack: 'Shot', frameMs: 70, loop: false, armed: true },
  spellcast: { pack: 'Fire', frameMs: 120, loop: false, armed: true },
  block: { pack: 'Block', frameMs: 120, loop: true },
  hurt: { pack: 'Block', frameMs: 100, loop: false, fallback: 'stand' },
  die: { pack: 'Death', frameMs: 160, loop: false, fallback: 'stand' },
  roll: { pack: 'Roll', frameMs: 55, loop: true, fallback: 'walk' },
};

/**
 * Draw order back to front for a side view: the cape behind everything, then the body, the
 * head and hair, the clothes, then what is held. The pack's art is drawn facing right, so
 * held items are in front of the body.
 */
const LAYER_ORDER: PaperdollLayer[] = [
  'cape_back',
  'hair_back',
  'body',
  'legs',
  'feet',
  'head',
  'expression',
  'hair_front',
  'torso',
  'belt',
  'hands',
  'bracers',
  'hat',
  'facial_hair',
  'accessory',
  'cape_front',
  'shield',
  'weapon_off',
  'weapon_main',
];

/**
 * The preset this rig is drawn with. Every animation is single-direction (the pack draws
 * one side), and `mirror` makes the other facing the same frames flipped.
 */
export const PIXEL_HEROES_PRESET: SpritePreset = {
  frameWidth: 64,
  frameHeight: 64,
  columns: 9,
  rows: 15,
  oversizeFrame: 64,
  animations: Object.fromEntries(
    Object.entries(ANIMATIONS).map(([name, a]) => [
      name,
      {
        row: 0,
        frames: PACK_FRAMES[a.pack] ?? 1,
        frameMs: a.frameMs,
        loop: a.loop,
        directions: 1 as const,
        ...(a.armed ? { armed: true } : {}),
        ...(a.fallback ? { fallback: a.fallback } : {}),
      },
    ]),
  ),
  layerOrder: () => LAYER_ORDER,
  mirror: { left: 'right' },
};

/** The part id a look wears: `heroes.<layer>.<key>`, e.g. `heroes.hair_front.Rambo`. */
export function heroPartId(layer: PaperdollLayer, key: string): string {
  return `heroes.${layer}.${key}`;
}

/** What a part id names, or undefined when it is not one of this rig's. */
export function parseHeroPart(id: string): { layer: string; key: string } | undefined {
  const [source, layer, ...rest] = id.split('.');
  if (source !== 'heroes' || layer === undefined || rest.length === 0) return undefined;
  return { layer, key: rest.join('.') };
}

/**
 * The layer a legacy LPC part id is worn on (`lpc.<body>.<definition>`). Definitions the pack
 * draws as part of the body — legs, feet, belts, bracers, gloves — are left off: this rig has
 * no art for them, so the body sheet draws them.
 */
function legacyLayer(id: string): PaperdollLayer | undefined {
  const definition = id.split('.')[2] ?? '';
  if (definition === 'body') return 'body';
  for (const [prefix, layer] of [
    ['heads_', 'head'],
    ['hair_', 'hair_front'],
    ['shirt_', 'torso'],
    ['hat_', 'hat'],
    ['weapon_', 'weapon_main'],
    ['shield_', 'shield'],
    ['cape_', 'cape_back'],
  ] as const) {
    if (definition.startsWith(prefix)) return layer;
  }
  return undefined;
}

/** A stable index from an id: a legacy part always lands on the same part of this rig. */
function steady(id: string, count: number): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return (hash >>> 0) % count;
}

/**
 * The layer a part id is worn on, for a picture of it: this rig's ids name their layer, and
 * an id written the old way (`lpc.<body>.<definition>`) is read as the rig reads it.
 */
export function partLayer(id: string, library: PixelHeroesLibrary): PaperdollLayer | undefined {
  const own = parseHeroPart(id);
  if (own)
    return library.partsFor(own.layer as PaperdollLayer).includes(id)
      ? (own.layer as PaperdollLayer)
      : undefined;
  return id.startsWith('lpc.') ? legacyLayer(id) : undefined;
}

/**
 * The part of this rig a legacy LPC id stands for, or undefined when the rig has no art for
 * its layer. Content and saved looks still name parts the old way (`lpc.male.hair_plain`);
 * the rig reads those ids so a look built before the pack changed keeps drawing, and it
 * keeps one look per id: a body or head whose name the rig knows takes that key, and any
 * other definition is picked from its layer by the id itself, which never changes.
 */
export function fromLpcPart(
  id: string,
  parts: ReadonlyMap<string, readonly string[]>,
): string | undefined {
  const layer = legacyLayer(id);
  const ids = layer ? parts.get(layer) : undefined;
  if (!ids || ids.length === 0) return undefined;
  const lower = id.toLowerCase();
  const named = ids.find((part) => {
    const key = parseHeroPart(part)?.key;
    return key !== undefined && lower.includes(key.toLowerCase());
  });
  return named ?? ids[steady(id, ids.length)];
}

export interface PixelHeroesLibrary extends PaperdollLibrary, PaperdollCatalog {
  /** Every part the rig has, by layer. */
  readonly manifest: PixelHeroesManifest;
  /** Every part id on a layer. */
  partsFor(layer: PaperdollLayer, bodyType?: string): string[];
  /** No recolouring: the pack's parts are drawn in their own colours. */
  palettesFor(): string[];
  ready(look: Look): boolean;
  prepare(look: Look): Promise<void>;
}

/**
 * A paper-doll library over the rig's sheets. Images load on demand; a look is ready once
 * every sheet of its parts is loaded (a sheet that fails to load draws nothing).
 */
export function createPixelHeroesLibrary(
  manifest: PixelHeroesManifest,
  preset: SpritePreset = PIXEL_HEROES_PRESET,
  options: { baseUrl: string; load?: RasterLoader },
): PixelHeroesLibrary {
  const load = options.load ?? loadRasterFromUrl;
  const base = options.baseUrl.endsWith('/') ? options.baseUrl : `${options.baseUrl}/`;
  const images = new Map<string, Raster | null>();
  const loading = new Map<string, Promise<void>>();
  const parts = new Map<string, PixelHeroesPart>();
  const byLayer = new Map<string, string[]>();

  for (const [layer, list] of Object.entries(manifest.layers)) {
    for (const part of list) {
      const id = heroPartId(layer as PaperdollLayer, part.key);
      parts.set(id, part);
      let ids = byLayer.get(layer);
      if (!ids) byLayer.set(layer, (ids = []));
      ids.push(id);
    }
  }

  const image = (file: string): Raster | null => images.get(file) ?? null;

  const loadImage = (file: string): Promise<void> => {
    let p = loading.get(file);
    if (!p) {
      p = load(`${base}${file}`).then(
        (raster) => {
          images.set(file, raster);
        },
        (e: unknown) => {
          if (!images.has(file)) {
            images.set(file, null);
            console.warn(`pixel heroes: ${file} did not load`, e);
          }
        },
      );
      loading.set(file, p);
    }
    return p;
  };

  /** The pack's animation a part draws for an engine animation (its own, or its fallback's). */
  const packFor = (animation: string): string | undefined => {
    const a = preset.animations[animation];
    if (!a) return undefined;
    const played = ANIMATIONS[animation];
    if (played) return played.pack;
    const fallback = a.fallback !== undefined ? ANIMATIONS[a.fallback] : undefined;
    return fallback?.pack;
  };

  const part = (id: string): PartSource | undefined => {
    const found = parts.get(id);
    if (!found) return undefined;
    const source: PartSource = {
      layer: (parseHeroPart(id)?.layer ?? 'body') as PaperdollLayer,
      frame: (animation, _direction, frame) => {
        const raster = image(found.file);
        if (!raster) return undefined;
        const rects = found.frames[packFor(animation) ?? ''];
        const rect = rects?.[frame % rects.length];
        if (!rect) return undefined;
        return { image: raster, x: rect[0], y: rect[1], w: rect[2], h: rect[3] };
      },
    };
    return source;
  };

  /** The rig's id a look's part id names, reading legacy LPC ids too (see `fromLpcPart`). */
  const resolve = (id: string): string | undefined =>
    parts.has(id) ? id : id.startsWith('lpc.') ? fromLpcPart(id, byLayer) : undefined;

  const lookIds = (look: Look): string[] =>
    Object.values(look)
      .map((worn) => (worn ? resolve(worn.part) : undefined))
      .filter((id): id is string => id !== undefined);

  return {
    manifest,
    part: (id) => part(resolve(id) ?? id),
    palette: () => undefined,
    has: (layer, id) => {
      const found = resolve(id);
      return found !== undefined && parseHeroPart(found)?.layer === layer;
    },
    partsFor: (layer) => [...(byLayer.get(layer) ?? [])],
    palettesFor: () => [],
    ready: (look) => lookIds(look).every((id) => images.has(parts.get(id)?.file ?? '\u0000')),
    prepare: async (look) => {
      await Promise.all(
        lookIds(look).flatMap((id) => {
          const file = parts.get(id)?.file;
          return file === undefined ? [] : [loadImage(file)];
        }),
      );
    },
  };
}

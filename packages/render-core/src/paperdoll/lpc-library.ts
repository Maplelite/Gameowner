import { addLpcParts, hexColor, type LpcManifest, type LpcPartsFile } from '@mmorpg/shared';
import {
  DIRECTIONS,
  frameColumn,
  frameRect,
  type PaperdollLayer,
  type SpritePreset,
} from '../sprites/preset.js';
import { Raster } from '../sprites/raster.js';
import type { Look, Palette, PaperdollCatalog, PaperdollLibrary, PartSource } from './look.js';

/** Loads one sheet's pixels. */
export type RasterLoader = (url: string) => Promise<Raster>;

/**
 * Browser loader: fetch, decode, read the pixels back through a canvas. The canvas is a
 * CPU one (`willReadFrequently`): reading a GPU canvas back waits for every WebGL frame
 * queued before it, which stalled the page for seconds per sheet under software GL.
 */
export const loadRasterFromUrl: RasterLoader = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  const raster = new Raster(bitmap.width, bitmap.height);
  raster.pixels.set(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data);
  bitmap.close();
  return raster;
};

/** Loads one JSON file (a parts file). */
export type JsonLoader = (url: string) => Promise<unknown>;

export const loadJsonFromUrl: JsonLoader = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
};

export interface LpcLibrary extends PaperdollLibrary, PaperdollCatalog {
  readonly manifest: LpcManifest;
  ready(look: Look): boolean;
  prepare(look: Look): Promise<void>;
  has(layer: PaperdollLayer, partId: string): boolean | undefined;
  /**
   * Loads the parts of a body type (B2.16b), every layer or just the ones named: the parts
   * files a split manifest lists. A manifest with its parts in it (version 1) has nothing to
   * load. Resolves once they are in `manifest.parts`; a file that fails to load is logged
   * once and counts as empty.
   */
  loadParts(bodyType: string, layers?: readonly string[]): Promise<void>;
  /** The parts files a split manifest has for a body type and layer, as `[bodyType, layer]` pairs loaded so far. */
  loadedParts(): readonly (readonly [string, string])[];
}

/** The body type a part id (`lpc.<body type>.<definition>`) is for. */
export function bodyTypeOfPart(id: string): string | undefined {
  const [source, body] = id.split('.');
  return source === 'lpc' ? body : undefined;
}

/** Parts files already asked for, by manifest: libraries over one manifest share them. */
const filesByManifest = new WeakMap<LpcManifest, Map<string, Promise<void>>>();
/** Parts files that have settled (loaded or failed), by manifest, shared like the files. */
const settledByManifest = new WeakMap<LpcManifest, Set<string>>();
/** How many parts have been added to a manifest, so indexes need not count keys. */
const versionByManifest = new WeakMap<LpcManifest, number>();

/**
 * A paper-doll library over imported LPC art (review D24). Sheets load on demand: a look
 * is ready once every sheet of its parts has loaded or failed (a failed sheet draws
 * nothing and is logged once).
 */
export function createLpcLibrary(
  manifest: LpcManifest,
  preset: SpritePreset,
  options: { baseUrl: string; load?: RasterLoader; loadJson?: JsonLoader },
): LpcLibrary {
  const load = options.load ?? loadRasterFromUrl;
  const loadJson = options.loadJson ?? loadJsonFromUrl;
  let files = filesByManifest.get(manifest);
  if (!files) filesByManifest.set(manifest, (files = new Map()));
  /** Files that have settled (loaded or failed), so `ready` can answer without waiting. */
  const settled = settledByManifest.get(manifest) ?? new Set<string>();
  settledByManifest.set(manifest, settled);
  const base = options.baseUrl.endsWith('/') ? options.baseUrl : `${options.baseUrl}/`;
  const sheets = new Map<string, Raster | null>();
  const loading = new Map<string, Promise<void>>();
  const palettes = new Map<string, Palette>(
    Object.entries(manifest.palettes).map(([id, colors]) => [id, colors.map(hexColor)]),
  );
  const parts = new Map<string, PartSource>();
  /**
   * A palette by id. A face has two colours, skin and eyes (`body.light+eye.blue`): its
   * palette is the two palettes one after the other, over a ramp of both base palettes.
   */
  const paletteOf = (id: string): Palette | undefined => {
    let palette = palettes.get(id);
    if (!palette && id.includes('+')) {
      const each = id.split('+').map((x) => palettes.get(x));
      if (each.every((x) => x)) palettes.set(id, (palette = each.flatMap((x) => x!)));
    }
    return palette;
  };

  const loadSheet = (url: string): Promise<void> => {
    let p = loading.get(url);
    if (!p) {
      p = load(url).then(
        (r) => void sheets.set(url, r),
        (err: unknown) => {
          console.warn(`LPC sheet ${url} did not load`, err);
          sheets.set(url, null);
        },
      );
      loading.set(url, p);
    }
    return p;
  };

  const fileKey = (bodyType: string, layer: string) => `${bodyType}/${layer}`;

  const loadFile = (bodyType: string, layer: string): Promise<void> => {
    const entry = manifest.bodyTypes?.[bodyType]?.slots[layer];
    const key = fileKey(bodyType, layer);
    if (!entry) return Promise.resolve();
    let p = files.get(key);
    if (!p) {
      p = Promise.resolve()
        .then(() => loadJson(base + entry.file))
        .then(
          (file) => {
            addLpcParts(manifest, file as LpcPartsFile);
            versionByManifest.set(manifest, (versionByManifest.get(manifest) ?? 0) + 1);
          },
          (err: unknown) => console.warn(`LPC parts ${entry.file} did not load`, err),
        );
      files.set(key, p);
      void p.then(() => settled.add(key));
    }
    return p;
  };

  /** Whether the parts file a look entry needs has loaded (or there is none to load). */
  const fileReady = (layer: string, partId: string): boolean => {
    const body = bodyTypeOfPart(partId);
    if (!body || !manifest.bodyTypes?.[body]?.slots[layer]) return true;
    return manifest.parts[partId] !== undefined || settled.has(fileKey(body, layer));
  };

  const urlsOf = (look: Look): string[] =>
    Object.values(look).flatMap((entry) => {
      const part = entry && manifest.parts[entry.part];
      return part ? part.layers.map((l) => base + l.sheet) : [];
    });

  // The ids of a layer and body type, kept until parts are added.
  let indexed = -1;
  const byKind = new Map<string, string[]>();
  const kindIndex = () => {
    const n = versionByManifest.get(manifest) ?? 0;
    if (n !== indexed) {
      indexed = n;
      byKind.clear();
      for (const [id, p] of Object.entries(manifest.parts)) {
        const k = `${p.slot}|${p.bodyType}`;
        const list = byKind.get(k);
        if (list) list.push(id);
        else byKind.set(k, [id]);
      }
      for (const list of byKind.values()) list.sort();
    }
    return byKind;
  };

  const part = (id: string): PartSource | undefined => {
    let source = parts.get(id);
    if (source) return source;
    const def = manifest.parts[id];
    if (!def) return undefined;
    const animations = new Set(def.animations);
    const material = def.material ? manifest.materials[def.material] : undefined;
    source = {
      layer: def.slot as PaperdollLayer,
      ramp: def.ramp ? def.ramp.map(hexColor) : material ? paletteOf(material.base) : undefined,
      layers: def.layers.map((l) => ({
        z: l.z,
        frame: (animation, direction, frame) => {
          const image = sheets.get(base + l.sheet);
          if (!image || !animations.has(animation)) return undefined;
          if (!l.animation) {
            // A universal sheet holds the classic rows; idle and run sit below them.
            const rect = frameRect(preset, animation, direction, frame);
            return rect.y + rect.h <= image.height ? { image, ...rect } : undefined;
          }
          // A sheet for one animation (LPC idle, run, or a big weapon swing), one row per
          // direction. Standing holds the first column of the walk.
          const a = preset.animations[animation];
          if (!a || l.animation !== (animation === 'stand' ? 'walk' : animation)) return undefined;
          const row = a.directions === 4 ? DIRECTIONS.indexOf(direction) : 0;
          const size = l.frameSize ?? manifest.frameSize;
          const col = frameColumn(a, frame);
          return { image, x: col * size, y: row * size, w: size, h: size };
        },
      })),
    };
    parts.set(id, source);
    return source;
  };

  return {
    manifest,
    part,
    palette: paletteOf,
    has: (layer, id) => {
      if (manifest.parts[id]) return true;
      const body = bodyTypeOfPart(id);
      if (!body || !manifest.bodyTypes) return false;
      // A parts file not loaded yet may hold it; a file loaded without it, or none, does not.
      if (!manifest.bodyTypes[body]?.slots[layer]) return false;
      return settled.has(fileKey(body, layer)) ? false : undefined;
    },
    ready: (look) =>
      Object.entries(look).every(([layer, entry]) => !entry || fileReady(layer, entry.part)) &&
      urlsOf(look).every((u) => sheets.has(u)),
    prepare: async (look) => {
      // The parts files first (the look names parts the manifest may not hold yet), then
      // only the sheets of the parts it wears.
      await Promise.all(
        Object.entries(look).flatMap(([layer, entry]) => {
          const body = entry && bodyTypeOfPart(entry.part);
          return body ? [loadFile(body, layer)] : [];
        }),
      );
      await Promise.all(urlsOf(look).map(loadSheet));
    },
    loadParts: async (bodyType, layers) => {
      const slots = Object.keys(manifest.bodyTypes?.[bodyType]?.slots ?? {});
      await Promise.all(
        slots.filter((l) => !layers || layers.includes(l)).map((l) => loadFile(bodyType, l)),
      );
    },
    loadedParts: () =>
      [...settled].map((k) => k.split('/') as [string, string]) as readonly (readonly [
        string,
        string,
      ])[],
    partsFor: (slot, bodyType) => kindIndex().get(`${slot}|${bodyType}`) ?? [],
    palettesFor: (id) => {
      const material = manifest.parts[id]?.material;
      return material ? (manifest.materials[material]?.palettes ?? []) : [];
    },
  };
}

/**
 * Where an LPC part's picture is: the front-most plain sheet of the part, for item icons
 * and ground loot (B2.16b). The sheets are listed per body type (`parts/<body type>/icons.json`),
 * so only the body types items name are fetched. Resolves to the sheet's URL, or undefined
 * for a part that has none (or when the art is missing).
 */
export function lpcSheetFinder(
  baseUrl: string,
  loadJson: JsonLoader = loadJsonFromUrl,
): (partId: string) => Promise<string | undefined> {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const byBody = new Map<string, Promise<Record<string, string>>>();
  return async (partId) => {
    const body = bodyTypeOfPart(partId);
    if (!body) return undefined;
    let icons = byBody.get(body);
    if (!icons) {
      icons = loadJson(`${base}parts/${body}/icons.json`).then(
        (x) => x as Record<string, string>,
        () => ({}),
      );
      byBody.set(body, icons);
    }
    const sheet = (await icons)[partId];
    return sheet ? base + sheet : undefined;
  };
}

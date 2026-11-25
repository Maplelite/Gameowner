import { PAPERDOLL_LAYERS, type Direction, type PaperdollLayer } from '../sprites/preset.js';
import type { Raster } from '../sprites/raster.js';

/**
 * A character's look (design 4): one part id and palette id per layer. The server sends
 * only these ids; clients bake the frames.
 */
export interface LookPart {
  part: string;
  palette?: string;
}

export type Look = Partial<Record<PaperdollLayer, LookPart>>;

/** Identical looks share baked frames, so the hash ignores key order. */
export function lookHash(look: Look): string {
  return PAPERDOLL_LAYERS.filter((l) => look[l])
    .map((l) => `${l}=${look[l]!.part}:${look[l]!.palette ?? ''}`)
    .join(';');
}

/**
 * The colours of one recolour: entry i replaces a part's ramp colour i. LPC materials
 * have six (1 to 32 colours in all).
 */
export type Palette = readonly Rgba[];
export type Rgba = readonly [number, number, number, number];

/** The pixels of one frame: an image and the rectangle within it. */
export interface FramePixels {
  image: Raster;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FrameSource = (
  animation: string,
  direction: Direction,
  frame: number,
) => FramePixels | undefined;

/**
 * One image of a part, drawn at its own depth (LPC zPos: lower is further back). Frames
 * larger than the body frame (LPC oversize and 128-pixel attacks) are centred on it.
 */
export interface PartLayer {
  z: number;
  frame: FrameSource;
}

export interface PartSource {
  /** The look slot the part is worn in. */
  layer: PaperdollLayer;
  /**
   * The colours a palette replaces, in palette order; a part without them is drawn in its
   * own colours whatever the palette. Pixels within 1 of a ramp colour per channel match, as in the LPC generator.
   */
  ramp?: readonly Rgba[];
  /** Images with their own depth. A part without them draws `frame` at its slot's place in the preset order. */
  layers?: readonly PartLayer[];
  /** One frame, or undefined when the part has no art for it. */
  frame?: FrameSource;
}

/** What a library offers, for pickers such as the editor's previewer and creation menus. */
export interface PaperdollCatalog {
  /** Part ids for one slot (and body type, for art that has several). */
  partsFor(slot: PaperdollLayer, bodyType: string): string[];
  /** Palette ids a part can be recoloured with (none for pre-coloured parts). */
  palettesFor(partId: string): string[];
}

/** Where baking finds part sheets and palettes (content in the paperdoll module). */
export interface PaperdollLibrary {
  part(id: string): PartSource | undefined;
  palette(id: string): Palette | undefined;
  /**
   * For libraries that load their parts on demand: whether the part is there (true), is not
   * (false), or cannot be told yet because its parts file is not loaded (undefined).
   */
  has?(layer: PaperdollLayer, partId: string): boolean | undefined;
  /** For libraries that load images: whether every image the look needs is loaded. */
  ready?(look: Look): boolean;
  /** Starts loading what the look needs. Resolves when ready; never rejects. */
  prepare?(look: Look): Promise<void>;
}

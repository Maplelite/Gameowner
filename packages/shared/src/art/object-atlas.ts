/**
 * A sheet of map objects (trees, rocks, lamps, stalls) built by `tools/lpc/objects.ts`
 * from credited art packs (B2.13). Each object is split where it meets the ground: the
 * part above stands upright, and its baked shadow lies flat on the ground.
 */
export interface ObjectAtlas {
  version: 1;
  name: string;
  /** Atlas image size in pixels. */
  width: number;
  height: number;
  objects: Record<string, MapObjectArt>;
  /** The packs the objects come from, by folder name, for credits. */
  packs: Record<string, ArtPackCredit>;
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MapObjectArt {
  label: string;
  /** What kind of object it is (tree, bush, rock, prop, bridge). */
  kind: string;
  /** The pack it comes from (a key of `packs`). */
  pack: string;
  /**
   * The upright part in the atlas: the object's image down to the line where it meets
   * the ground. A flat object (a bridge, a rug) is its whole image, laid on the ground.
   */
  sprite: PixelRect;
  /**
   * Where the object stands, in pixels from the top-left of its whole image (upright part
   * and shadow). A flat object is centred on its position instead.
   */
  foot: { x: number; y: number };
  /** The baked shadow: the whole image's size, laid flat with `foot` on the position. */
  shadow?: PixelRect;
  flat?: boolean;
  /** The part that glows (a lamp head), inside `sprite`, and how strongly (B2.17). */
  glow?: PixelRect & { strength: number };
  /** A pool of light on the ground around its foot: radius in pixels, #rrggbb colour. */
  light?: { radius: number; color: string; intensity: number };
  /** A beam from its glow along the sun: length in tiles, width in pixels. */
  shaft?: { length: number; width: number; intensity: number };
}

export interface ArtPackCredit {
  title: string;
  url: string;
  authors: string[];
  licenses: string[];
  attribution?: string;
}

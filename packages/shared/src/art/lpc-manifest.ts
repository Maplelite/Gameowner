/**
 * The manifest `tools/lpc/import.ts` writes next to imported LPC art (design 4, review
 * D24). The client reads it to build a paper-doll library. Every sheet is in the LPC
 * universal layout the default preset uses: 13 columns, 21 rows of square frames.
 *
 * On disk the manifest is split (B2.16b): `manifest.json` holds the palettes, the materials
 * and `bodyTypes`, the index of the parts files; each of those (`parts/<body type>/<slot>.json`,
 * an `LpcPartsFile`) holds the parts of one body type worn on one layer. A client loads the
 * files it needs and merges them into one `LpcManifest` (`addLpcParts`).
 */
export interface LpcManifest {
  version: 1 | 2;
  /** Where the art came from, pinned to one commit. */
  source: { repository: string; commit: string };
  frameSize: number;
  /** Recolour palettes by id (`<material>.<name>`), as `#rrggbb` colours. */
  palettes: Record<string, string[]>;
  /** Palette-based parts are drawn in their material's base palette, which recolours replace. */
  materials: Record<string, { base: string; palettes: string[] }>;
  parts: Record<string, LpcPart>;
  /** Credit lines; parts refer to them by index. */
  credits: LpcCredit[];
  /** Version 2 only: the parts files there are, by body type. Empty parts until loaded. */
  bodyTypes?: Record<string, LpcBodyType>;
}

/** One body type of the index: what there is to load for it. */
export interface LpcBodyType {
  /** The generator draws it for NPC looks by default (children); creation does not offer it. */
  npcOnly?: boolean;
  /** Layers with parts for this body type: the parts file's path (relative to the manifest) and count. */
  slots: Record<string, { file: string; parts: number }>;
}

/**
 * The parts of one body type on one layer (`parts/<body type>/<slot>.json`), packed small
 * because a client fetches the files of every layer it wears: the layer and body type are
 * the file's, the animation lists are shared (`animationSets`), and the one-animation
 * sheets that sit next to a universal sheet are named once (`extras`).
 */
export interface LpcPartsFile {
  version: 2;
  bodyType: string;
  slot: string;
  /** Animation lists the parts use, by index. */
  animationSets: string[][];
  parts: Record<string, LpcPackedPart>;
  /** Credit lines of this file; its parts refer to them by index. */
  credits: LpcCredit[];
}

/** A part as a parts file holds it. */
export interface LpcPackedPart extends Omit<
  LpcPart,
  'slot' | 'bodyType' | 'animations' | 'layers'
> {
  layers: (LpcLayer & { extras?: string[] })[];
  /** Index into the file's `animationSets`. */
  animations: number;
}

/**
 * Packs a part for its file: the one-animation sheets named after the sheet before them
 * (`layer_1.png` and `layer_1.idle.png`) fold into it as `extras`; the animation list is
 * shared with the other parts that have the same one.
 */
export function packLpcPart(part: LpcPart, sets: string[][]): LpcPackedPart {
  const { slot: _slot, bodyType: _body, animations, layers, ...rest } = part;
  const key = JSON.stringify(animations);
  let set = sets.findIndex((x) => JSON.stringify(x) === key);
  if (set < 0) set = sets.push(animations) - 1;
  const packed: LpcPackedPart['layers'] = [];
  for (const l of layers) {
    const last = packed[packed.length - 1];
    const stem = last && !last.animation ? last.sheet.replace(/\.png$/, '') : undefined;
    if (
      last &&
      l.animation &&
      !l.frameSize &&
      l.z === last.z &&
      l.sheet === `${stem}.${l.animation}.png`
    ) {
      (last.extras ??= []).push(l.animation);
    } else packed.push({ ...l });
  }
  return { ...rest, layers: packed, animations: set };
}

/** The part a packed one stands for, on a body type and layer. */
export function unpackLpcPart(
  packed: LpcPackedPart,
  file: Pick<LpcPartsFile, 'bodyType' | 'slot' | 'animationSets'>,
): LpcPart {
  const layers: LpcLayer[] = [];
  for (const { extras, ...l } of packed.layers) {
    layers.push(l);
    const stem = l.sheet.replace(/\.png$/, '');
    for (const animation of extras ?? []) {
      layers.push({ z: l.z, sheet: `${stem}.${animation}.png`, animation });
    }
  }
  return {
    ...packed,
    slot: file.slot,
    bodyType: file.bodyType,
    animations: file.animationSets[packed.animations] ?? [],
    layers,
  };
}

/**
 * Adds a parts file to a manifest: its parts, and its credit lines (parts' credit indexes
 * are moved to the manifest's list). A part already there is left as it is.
 */
export function addLpcParts(manifest: LpcManifest, file: LpcPartsFile): void {
  const at = new Map(manifest.credits.map((c, i) => [JSON.stringify(c), i]));
  const moved = file.credits.map((c) => {
    const key = JSON.stringify(c);
    let i = at.get(key);
    if (i === undefined) {
      i = manifest.credits.push(c) - 1;
      at.set(key, i);
    }
    return i;
  });
  for (const [id, packed] of Object.entries(file.parts)) {
    if (manifest.parts[id]) continue;
    const part = unpackLpcPart(packed, file);
    manifest.parts[id] = { ...part, credits: part.credits.map((i) => moved[i]!) };
  }
}

export interface LpcPart {
  /** The LPC item name, for menus. */
  name: string;
  /** Kinds of item a player does not pick at creation: NPC looks (a wheelchair) or effects (wounds). */
  use?: 'npc' | 'effect';
  /** The paper-doll slot it is worn in. */
  slot: string;
  /** LPC body type the sheets are drawn for: male, female, muscular, pregnant, teen, child. */
  bodyType: string;
  /** Recolourable with this material's palettes. */
  material?: string;
  /** The colours the sheets are drawn in, when not the material's base palette. */
  ramp?: string[];
  /** Pre-coloured variant, for items LPC ships in fixed colours. */
  variant?: string;
  /** Images back to front by LPC zPos; `sheet` is relative to the manifest. */
  layers: LpcLayer[];
  /** Preset animations the sheets have art for. */
  animations: string[];
  credits: number[];
}

/**
 * A layer without `animation` is a universal sheet. A layer with one covers that animation
 * only, one row per direction (up, left, down, right): LPC idle, run and combat idle at
 * body size, or oversize and 128-pixel attacks (`frameSize` 192 or 128) centred on the
 * body frame.
 */
export interface LpcLayer {
  z: number;
  sheet: string;
  /** Frame size of a one-animation sheet, when not the manifest's. */
  frameSize?: number;
  animation?: string;
}

export interface LpcCredit {
  /** The LPC sheet path the credit covers (a path prefix under spritesheets/). */
  file: string;
  notes: string;
  authors: string[];
  licenses: string[];
  urls: string[];
}

/** `#rrggbb` to an opaque RGBA tuple. */
export function hexColor(hex: string): [number, number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16), 255];
}

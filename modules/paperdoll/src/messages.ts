import { c, defineMessage, PAPERDOLL_LAYERS } from '@mmorpg/sdk';

export type LookLayer = (typeof PAPERDOLL_LAYERS)[number];

export interface LookPart {
  part: string;
  palette?: string;
}

/** A character's look (design 4): one part id and palette id per layer, nothing else. */
export type LookData = Partial<Record<LookLayer, LookPart>>;

/**
 * An entity's look, sent when it comes into view and whenever it changes (design 4). Layers
 * are indexes into PAPERDOLL_LAYERS; an empty palette is the part's own colours.
 */
export const lookMessage = defineMessage(
  'paperdoll.look',
  c.object({
    entity: c.u32,
    layers: c.array(c.object({ layer: c.u8, part: c.string, palette: c.string })),
  }),
  { direction: 'server' },
);

export type LookWire = { layer: number; part: string; palette: string }[];

export function encodeLook(look: LookData): LookWire {
  const out: LookWire = [];
  PAPERDOLL_LAYERS.forEach((layer, i) => {
    const p = look[layer];
    if (p) out.push({ layer: i, part: p.part, palette: p.palette ?? '' });
  });
  return out;
}

export function decodeLook(wire: LookWire): LookData {
  const look: LookData = {};
  for (const w of wire) {
    const layer = PAPERDOLL_LAYERS[w.layer];
    if (layer) look[layer] = w.palette ? { part: w.part, palette: w.palette } : { part: w.part };
  }
  return look;
}

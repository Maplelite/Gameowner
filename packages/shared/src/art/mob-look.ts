import { PAPERDOLL_LAYERS } from './sprite-def.js';

/** A paper-doll layer name (design 4). */
export type MobLookLayer = (typeof PAPERDOLL_LAYERS)[number];

/**
 * What a monster looks like (B5.9b), from its `sprite` text:
 * - `sheet`: a whole LPC monster sheet the client knows by name (`sheet:slime`);
 * - `paperdoll`: LPC parts and monster parts (B2.20) on paper-doll layers, written
 *   `layer=part` or `layer=part@palette`, separated by spaces
 *   (`body=lpc.male.body_skeleton@cloth.white head=lpc.male.heads_skeleton@cloth.white`);
 * - `none`: empty; clients draw a stand-in.
 *
 * A look can also name a saved look (B4.6b), `look:<key>`, a row of the paperdoll module's
 * looks built in the editor. The client resolves it to the saved look's code and draws it
 * exactly as it draws the typed code (`parseMobLook(text, resolve)`); the server sends the
 * text as it is, because npcs and mobs never ask paperdoll (Review D44).
 */
export type MobLook =
  | { kind: 'none' }
  | { kind: 'sheet'; sheet: string }
  | {
      kind: 'paperdoll';
      layers: Partial<Record<MobLookLayer, { part: string; palette?: string }>>;
    };

const SAVED = /^look:([a-z0-9][a-z0-9_-]*)$/;

/** The key of a saved look (`look:hero`), or undefined when the text names none. */
export function savedLookKey(text: string): string | undefined {
  return SAVED.exec(text.trim())?.[1];
}

const SHEET = /^sheet:([a-z0-9][a-z0-9_-]*)$/;
const PART = /^[A-Za-z0-9_.{}+-]+$/;
const LAYERS = new Set<string>(PAPERDOLL_LAYERS);

/**
 * Reads a monster's `sprite` text; a mistake comes back as a short English sentence. A saved
 * look (`look:<key>`) is read through `saved`, which gives its code (or nothing for a look
 * that is missing); without it the name is only checked and the look is `none`.
 */
export function parseMobLook(
  text: string,
  saved?: (key: string) => string | undefined,
): { look: MobLook } | { error: string } {
  const t = text.trim();
  if (t === '') return { look: { kind: 'none' } };
  if (t.startsWith('look:')) {
    const key = savedLookKey(t);
    if (key === undefined) {
      return { error: 'a saved look is look: and its key (lowercase letters, digits, - and _)' };
    }
    const code = saved?.(key);
    // A saved look is a paper doll of layers: it cannot name another saved look.
    if (code === undefined || code.trim().startsWith('look:')) return { look: { kind: 'none' } };
    return parseMobLook(code);
  }
  if (t.startsWith('sheet:')) {
    const m = SHEET.exec(t);
    if (!m) return { error: 'a sheet name is lowercase letters, digits, - and _' };
    return { look: { kind: 'sheet', sheet: m[1]! } };
  }
  const layers: Partial<Record<MobLookLayer, { part: string; palette?: string }>> = {};
  for (const word of t.split(/\s+/)) {
    const eq = word.indexOf('=');
    if (eq <= 0) return { error: `"${word}" is not layer=part` };
    const layer = word.slice(0, eq);
    if (!LAYERS.has(layer)) return { error: `${layer} is not a paper-doll layer` };
    if (layers[layer as MobLookLayer]) return { error: `${layer} is listed twice` };
    const [part = '', palette, extra] = word.slice(eq + 1).split('@');
    if (extra !== undefined || !PART.test(part) || (palette !== undefined && !PART.test(palette)))
      return { error: `"${word}" is not layer=part or layer=part@palette` };
    layers[layer as MobLookLayer] = palette ? { part, palette } : { part };
  }
  return { look: { kind: 'paperdoll', layers } };
}

/**
 * The typed code of a saved look (B4.6b): its layers in the paper doll's order, written
 * `layer=part@palette`, with `{body}` in a part filled in with the look's body type. This is
 * what a client draws for `look:<key>`, and what the editor shows for the look.
 */
export function savedLookCode(
  bodyType: string,
  layers: readonly { layer: string; part: string; palette?: string }[],
): string {
  const byLayer = new Map(layers.map((l) => [l.layer, l]));
  return PAPERDOLL_LAYERS.filter((l) => byLayer.has(l))
    .map((layer) => {
      const w = byLayer.get(layer)!;
      return `${layer}=${w.part.replaceAll('{body}', bodyType)}${w.palette ? `@${w.palette}` : ''}`;
    })
    .join(' ');
}

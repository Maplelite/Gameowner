import {
  EFFECT_LAYERS,
  MONSTER_LAYERS,
  NPC_ONLY_LAYERS,
  parseMobLook,
  savedLookCode,
} from '@mmorpg/shared';
import { PAPERDOLL_LAYERS, type PaperdollLayer } from '../sprites/preset.js';
import type { Look, LookPart, PaperdollCatalog } from './look.js';
import type { LpcLibrary } from './lpc-library.js';

/**
 * The rules of the editor's look builder (B4.6b): a look made of parts of every kind on one
 * body type, saved by name, written as the typed code (`layer=part@palette` words) and read
 * back, with the parts that do not fit a body type left out, and a random look that is
 * always valid. No art is drawn here: parts are the imported LPC sheets, named by id.
 */

/**
 * A look as the builder holds it. Parts are named for any body (`lpc.{body}.hair_plain`), as
 * items are, so changing the body type fits them to the new one.
 */
export interface BuilderLook {
  bodyType: string;
  layers: Partial<Record<PaperdollLayer, LookPart>>;
}

/** Whether the art has a part: true or false, or undefined while its parts file is not loaded. */
export type HasPart = (layer: PaperdollLayer, partId: string) => boolean | undefined;

/** The slice of a library the rules read. */
export type BuilderLibrary = Pick<LpcLibrary, 'manifest' | 'has'> & PaperdollCatalog;

const BODY = /^lpc\.([^.{]+)\./;
const LAYER_SET = new Set<string>(PAPERDOLL_LAYERS);
const MONSTER = new Set<string>(MONSTER_LAYERS);
const NOT_PICKED = new Set<string>([...NPC_ONLY_LAYERS, ...EFFECT_LAYERS]);

/** A part named for any body: `lpc.male.hair_plain` becomes `lpc.{body}.hair_plain`. */
export const neutralPart = (id: string): string => id.replace(BODY, 'lpc.{body}.');

/** A part named for one body type: `{body}` filled in; other ids stay as they are. */
export const concretePart = (id: string, bodyType: string): string =>
  id.replaceAll('{body}', bodyType);

/** Layers a player's look never wears: wheelchairs, prostheses, shadows and wounds. */
export const isSpecialLayer = (layer: string): boolean => NOT_PICKED.has(layer);

/** Tails, wings, horns, fins and furry ears: for non-human looks. */
export const isMonsterLayer = (layer: string): boolean => MONSTER.has(layer);

/** The layers in the paper doll's order, for listing and writing a look. */
export const orderedLayers = (look: BuilderLook): PaperdollLayer[] =>
  PAPERDOLL_LAYERS.filter((l) => look.layers[l]);

/**
 * Whether a worn part is wrong for the look's body type: the art has no such part, or it is
 * named for another body (`lpc.male.torso_x` on a muscular look).
 */
function misfit(look: BuilderLook, layer: PaperdollLayer, has: HasPart): boolean {
  const id = concretePart(look.layers[layer]!.part, look.bodyType);
  const madeFor = BODY.exec(id)?.[1];
  return (madeFor !== undefined && madeFor !== look.bodyType) || has(layer, id) === false;
}

/** The layers whose part does not fit the look's body type. */
export function misfits(look: BuilderLook, has: HasPart): PaperdollLayer[] {
  return orderedLayers(look).filter((l) => misfit(look, l, has));
}

/** The look as the paper doll draws it: concrete parts, misfits left out. */
export function drawable(look: BuilderLook, has: HasPart): Look {
  const out: Look = {};
  for (const l of orderedLayers(look)) {
    if (misfit(look, l, has)) continue;
    const worn = look.layers[l]!;
    const part = concretePart(worn.part, look.bodyType);
    out[l] = worn.palette ? { part, palette: worn.palette } : { part };
  }
  return out;
}

/**
 * The look as it is written down (saved, typed code, an item's parts): parts that do not
 * fit the body type are left out, so the game never draws a male torso on a muscular body.
 * Parts files of the look's body type should be loaded; a part that cannot be told yet is
 * kept.
 */
export function withoutMisfits(look: BuilderLook, has: HasPart): BuilderLook {
  const out: BuilderLook = { bodyType: look.bodyType, layers: {} };
  for (const l of orderedLayers(look)) {
    if (!misfit(look, l, has)) out.layers[l] = { ...look.layers[l]! };
  }
  return out;
}

/** The typed code of a look: `layer=part@palette` words in the paper doll's order. */
export function lookToCode(look: BuilderLook): string {
  return savedLookCode(
    look.bodyType,
    orderedLayers(look).map((layer) => ({ layer, ...look.layers[layer]! })),
  );
}

/**
 * Reads typed code into a look. The body type is the body's (else the head's, else the
 * first part's); parts made for it become body-neutral, so the code written back is the same.
 */
export function codeToLook(code: string): { look: BuilderLook } | { error: string } {
  const parsed = parseMobLook(code);
  if ('error' in parsed) return parsed;
  if (parsed.look.kind === 'sheet') return { error: 'a sheet is not a built look' };
  if (parsed.look.kind === 'none') return { look: { bodyType: 'male', layers: {} } };
  const entries = Object.entries(parsed.look.layers) as [PaperdollLayer, LookPart][];
  const bodyOf = (layer: string) => {
    const part = entries.find(([l]) => l === layer)?.[1].part;
    return part ? BODY.exec(part)?.[1] : undefined;
  };
  const bodyType =
    bodyOf('body') ??
    bodyOf('head') ??
    entries.map(([, p]) => BODY.exec(p.part)?.[1]).find(Boolean);
  const layers: BuilderLook['layers'] = {};
  for (const [layer, worn] of entries) {
    const mine = bodyType !== undefined && BODY.exec(worn.part)?.[1] === bodyType;
    layers[layer] = { ...worn, part: mine ? neutralPart(worn.part) : worn.part };
  }
  return { look: { bodyType: bodyType ?? 'male', layers } };
}

/**
 * The palette a part starts in: the first, or for a face (skin and eyes, `body.light+eye.blue`)
 * the first with the look's skin, so choosing a face does not change the skin colour.
 */
export function defaultPalette(palettes: readonly string[], skin?: string): string {
  if (skin) {
    const match = palettes.find((p) => p === skin || p.startsWith(`${skin}+`));
    if (match) return match;
  }
  return palettes[0] ?? '';
}

/** The skin colour of a look (its body's palette), or undefined. */
export const skinOf = (look: BuilderLook): string | undefined => {
  const palette = look.layers.body?.palette;
  return palette?.split('+')[0];
};

/** The human body and head of a body type, in skin `skin`: what a look starts from. */
export function baseLayers(
  library: BuilderLibrary,
  bodyType: string,
  skin = 'body.light',
): BuilderLook['layers'] {
  const has = (id: string) => library.manifest.parts[concretePart(id, bodyType)] !== undefined;
  const out: BuilderLook['layers'] = {};
  if (has('lpc.{body}.body')) {
    out.body = {
      part: 'lpc.{body}.body',
      palette: defaultPalette(library.palettesFor(`lpc.${bodyType}.body`), skin),
    };
  }
  const head = [
    `lpc.{body}.heads_human_${bodyType}`,
    'lpc.{body}.heads_human_male',
    'lpc.{body}.heads_human_child',
  ].find(has);
  if (head) {
    const palettes = library.palettesFor(concretePart(head, bodyType));
    out.head = { part: head, palette: defaultPalette(palettes, skin) };
  }
  return out;
}

/**
 * The look on another body type: each part where the art has it for that body, the rest
 * left out and listed. The body and head are always there (the human ones when the old head
 * does not fit). Parts files of both body types should be loaded; a part that cannot be
 * told yet is kept.
 */
export function withBodyType(
  look: BuilderLook,
  bodyType: string,
  library: BuilderLibrary,
): { look: BuilderLook; left: PaperdollLayer[] } {
  const next: BuilderLook = { bodyType, layers: {} };
  const left: PaperdollLayer[] = [];
  const wrong = new Set(misfits({ bodyType, layers: look.layers }, library.has));
  for (const layer of orderedLayers(look)) {
    if (wrong.has(layer)) left.push(layer);
    else next.layers[layer] = { ...look.layers[layer]! };
  }
  const skin = skinOf(look);
  const base = baseLayers(library, bodyType, skin);
  if (!next.layers.body && base.body) next.layers.body = base.body;
  if (!next.layers.head && base.head) next.layers.head = base.head;
  return { look: next, left };
}

/** A source of numbers in [0, 1): `Math.random`, or a seeded one for tests. */
export type Rng = () => number;

/** A small seeded generator, so a random look can be repeated. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rng: Rng, items: readonly T[]): T | undefined =>
  items.length > 0 ? items[Math.floor(rng() * items.length)] : undefined;

/** The parts a player's look can wear on a layer for a body type: no NPC-only or effect art. */
export function choosableParts(
  library: BuilderLibrary,
  layer: PaperdollLayer,
  bodyType: string,
): string[] {
  if (isSpecialLayer(layer)) return [];
  return library
    .partsFor(layer, bodyType)
    .filter((id) => library.manifest.parts[id]?.use === undefined);
}

/** How likely random look puts a part on each layer (the rest: `OTHER_CHANCE`). */
const CHANCE: Partial<Record<PaperdollLayer, number>> = {
  expression: 0.9,
  eyebrows: 0.9,
  nose: 0.5,
  hair_front: 0.85,
  hair_back: 0.3,
  legs: 0.95,
  torso: 0.95,
  feet: 0.9,
  facial_hair: 0.2,
};
const OTHER_CHANCE = 0.25;
const MONSTER_CHANCE = 0.3;

/** Skin-coloured parts take the look's skin; others a random palette. */
function colourFor(
  library: BuilderLibrary,
  rng: Rng,
  id: string,
  skin: string | undefined,
  hair: string | undefined,
): string | undefined {
  const palettes = library.palettesFor(id);
  if (palettes.length === 0) return undefined;
  if (skin && palettes.some((p) => p === skin || p.startsWith(`${skin}+`))) {
    return defaultPalette(palettes, skin);
  }
  if (hair && palettes.includes(hair)) return hair;
  return pick(rng, palettes);
}

function randomPart(
  library: BuilderLibrary,
  rng: Rng,
  look: BuilderLook,
  layer: PaperdollLayer,
  monster: boolean,
): LookPart | undefined {
  let ids = choosableParts(library, layer, look.bodyType);
  // Heads: a human one unless monster looks are wanted.
  if (layer === 'head' && !monster) {
    const human = ids.filter((id) => id.includes('.heads_human_'));
    if (human.length > 0) ids = human;
  }
  const id = pick(rng, ids);
  if (id === undefined) return undefined;
  const hairColour = look.layers.hair_front?.palette ?? look.layers.hair_back?.palette;
  const palette = colourFor(library, rng, id, skinOf(look), hairColour);
  return { part: neutralPart(id), ...(palette ? { palette } : {}) };
}

export interface RandomOptions {
  /** Keep this body type; else one the art offers for players is picked. */
  bodyType?: string;
  /** The body types to pick from (a player's: no NPC-only ones). */
  bodyTypes?: readonly string[];
  /** Also put tails, wings, horns, fins and furry ears on, and monster heads. */
  monster?: boolean;
}

/**
 * A random look that is always valid: a body and head of a body type, then each kind of
 * part with a chance, every part one the art has for that body type, every colour one its
 * material offers. Hair, eyebrows and facial hair share a colour where they can.
 */
export function randomLook(
  library: BuilderLibrary,
  rng: Rng,
  options: RandomOptions = {},
): BuilderLook {
  const bodyType = options.bodyType ?? pick(rng, options.bodyTypes ?? ['male', 'female']) ?? 'male';
  const monster = options.monster === true;
  const skinPalettes = library.palettesFor(`lpc.${bodyType}.body`);
  const skin = pick(
    rng,
    skinPalettes.filter((p) => p.startsWith('body.') && !p.includes('+')),
  );
  const look: BuilderLook = { bodyType, layers: baseLayers(library, bodyType, skin) };
  if (skin && look.layers.body) look.layers.body = { ...look.layers.body, palette: skin };
  // Hair first, so what shares its colour finds it.
  const order: PaperdollLayer[] = [
    'hair_front',
    ...PAPERDOLL_LAYERS.filter((l) => l !== 'hair_front'),
  ];
  for (const layer of order) {
    if (layer === 'body' || isSpecialLayer(layer)) continue;
    if (layer === 'head') {
      const head = randomPart(library, rng, look, 'head', monster);
      if (head) look.layers.head = head;
      continue;
    }
    const chance = isMonsterLayer(layer)
      ? monster
        ? MONSTER_CHANCE
        : 0
      : (CHANCE[layer] ?? OTHER_CHANCE);
    if (rng() >= chance) continue;
    const part = randomPart(library, rng, look, layer, monster);
    if (part) look.layers[layer] = part;
  }
  return look;
}

/**
 * The look with one layer given a random part (a valid one, if the art has any for it). Heads
 * are human ones, as for a whole random look.
 */
export function randomLayer(
  library: BuilderLibrary,
  rng: Rng,
  look: BuilderLook,
  layer: PaperdollLayer,
): BuilderLook {
  if (!LAYER_SET.has(layer)) return look;
  const part = randomPart(library, rng, look, layer, false);
  if (!part) return look;
  return { ...look, layers: { ...look.layers, [layer]: part } };
}

/** A part the art has for another body type but not for this one: listed, marked, not worn. */
export interface MisfitPart {
  /** The first made-for part found, to draw. */
  id: string;
  name: string;
  bodyTypes: string[];
}

/**
 * Parts of a layer made for other body types that the art lacks for `bodyType`, once each
 * (by their body-neutral name). The parts files of the other body types must be loaded.
 */
export function misfitParts(
  library: BuilderLibrary,
  layer: PaperdollLayer,
  bodyType: string,
  otherBodyTypes: readonly string[],
): MisfitPart[] {
  const have = new Set(choosableParts(library, layer, bodyType).map(neutralPart));
  const found = new Map<string, MisfitPart>();
  for (const other of otherBodyTypes) {
    if (other === bodyType) continue;
    for (const id of choosableParts(library, layer, other)) {
      const key = neutralPart(id);
      if (have.has(key)) continue;
      const seen = found.get(key);
      if (seen) seen.bodyTypes.push(other);
      else found.set(key, { id, name: library.manifest.parts[id]?.name ?? id, bodyTypes: [other] });
    }
  }
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id));
}

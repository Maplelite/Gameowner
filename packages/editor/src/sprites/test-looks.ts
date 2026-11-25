import {
  PAPERDOLL_LAYERS,
  type Look,
  type PaperdollCatalog,
  type PaperdollLayer,
} from '@mmorpg/render-core';
import { MONSTER_LAYERS, type LpcManifest } from '@mmorpg/shared';

/** A part to wear: the first id LPC has wins; `{body}` is the body type. */
interface Wear {
  parts: string[];
  palette?: string;
}

/** A character the previewer can dress, in LPC parts. */
export interface TestCharacter {
  key: string;
  label: string;
  /** The body type it is built on; null keeps the one picked. */
  body: string | null;
  wear: Partial<Record<PaperdollLayer, Wear>>;
}

const wear = (part: string | string[], palette?: string): Wear => ({
  parts: Array.isArray(part) ? part : [part],
  ...(palette ? { palette } : {}),
});

/** Dressed, with a dagger and a shield. A muscular body has no human head of its own. */
const HUMAN: TestCharacter = {
  key: 'human',
  label: 'Human',
  body: null,
  wear: {
    body: wear('lpc.{body}.body', 'body.light'),
    head: wear(['lpc.{body}.heads_human_{body}', 'lpc.{body}.heads_human_male'], 'body.light'),
    hair_front: wear('lpc.{body}.hair_plain', 'hair.chestnut'),
    legs: wear('lpc.{body}.legs_pants', 'cloth.brown'),
    feet: wear('lpc.{body}.feet_shoes_basic', 'cloth.leather'),
    torso: wear('lpc.{body}.torso_clothes_longsleeve', 'cloth.blue'),
    weapon_main: wear('lpc.{body}.weapon_sword_dagger.dagger'),
    shield: wear('lpc.{body}.shield_round.brown'),
  },
};

/**
 * The test characters: a human, and monsters built from the LPC monster parts (B2.20) as
 * NPCs and mobs wear them. The skeleton's bones are cloth-coloured, so cloth palettes tint
 * them; the orc and the minotaur take skin palettes.
 */
export const TEST_CHARACTERS: readonly TestCharacter[] = [
  HUMAN,
  {
    key: 'skeleton',
    label: 'Skeleton',
    body: 'male',
    wear: {
      body: wear('lpc.{body}.body_skeleton', 'cloth.white'),
      head: wear('lpc.{body}.heads_skeleton', 'cloth.white'),
      weapon_main: wear('lpc.{body}.weapon_sword_longsword.longsword'),
    },
  },
  {
    key: 'orc',
    label: 'Orc',
    body: 'male',
    wear: {
      body: wear('lpc.{body}.body', 'body.green'),
      head: wear('lpc.{body}.heads_orc_male', 'body.green'),
      legs: wear('lpc.{body}.legs_pants', 'cloth.brown'),
      torso: wear('lpc.{body}.torso_armour_plate', 'metal.iron'),
      weapon_main: wear('lpc.{body}.weapon_blunt_waraxe.waraxe'),
    },
  },
  {
    key: 'minotaur',
    label: 'Minotaur',
    body: 'muscular',
    wear: {
      body: wear('lpc.{body}.body', 'body.fur_tan'),
      head: wear('lpc.{body}.heads_minotaur', 'body.fur_tan'),
      legs: wear('lpc.{body}.legs_pants', 'cloth.leather'),
      weapon_main: wear('lpc.{body}.weapon_polearm_spear.medium'),
    },
  },
  {
    key: 'wolf',
    label: 'Winged wolf',
    body: 'male',
    wear: {
      body: wear('lpc.{body}.body', 'body.fur_brown'),
      head: wear('lpc.{body}.heads_wolf_male', 'body.fur_brown'),
      ears: wear('lpc.{body}.head_ears_wolf', 'hair.chestnut'),
      horns: wear('lpc.{body}.head_horns_curled', 'body.fur_white'),
      tail: wear('lpc.{body}.tail_wolf.fur_brown'),
      wings: wear('lpc.{body}.wings_bat.black'),
    },
  },
];

/**
 * A test character on a body type: each layer's first part LPC has for it. Without the
 * manifest (still loading), the first part is taken.
 */
export function dress(character: TestCharacter, body: string, lpc?: LpcManifest): Look {
  const out: Look = {};
  for (const [layer, w] of Object.entries(character.wear) as [PaperdollLayer, Wear][]) {
    const part = w.parts.map((p) => p.replaceAll('{body}', body)).find((p) => !lpc || lpc.parts[p]);
    if (part) out[layer] = { part, ...(w.palette ? { palette: w.palette } : {}) };
  }
  return out;
}

/** The palettes a part can take: its material's, or none for a pre-coloured part. */
export function palettesOf(lpc: LpcManifest, partId: string): string[] {
  const material = lpc.parts[partId]?.material;
  return material ? (lpc.materials[material]?.palettes ?? []) : [];
}

/**
 * The same look on another body type: each part's version for it, where LPC has one. A
 * body or head LPC lacks for it (a skeleton on a muscular body) becomes the human one,
 * keeping the palette when it fits.
 */
export function onBody(look: Look, from: string, to: string, lpc: LpcManifest): Look {
  const human = dress(HUMAN, to, lpc);
  const out: Look = {};
  for (const [layer, worn] of Object.entries(look) as [PaperdollLayer, Look[PaperdollLayer]][]) {
    if (!worn) continue;
    const part = worn.part.replace(`lpc.${from}.`, `lpc.${to}.`);
    if (lpc.parts[part]) {
      out[layer] = { ...worn, part };
    } else if ((layer === 'body' || layer === 'head') && human[layer]) {
      const fallback = human[layer];
      const palette =
        worn.palette && palettesOf(lpc, fallback.part).includes(worn.palette)
          ? worn.palette
          : fallback.palette;
      out[layer] = { part: fallback.part, ...(palette ? { palette } : {}) };
    }
  }
  return out;
}

/** The body types the LPC art has, sorted (from the index, before any parts are loaded). */
export const bodyTypesOf = (lpc: LpcManifest): string[] =>
  lpc.bodyTypes
    ? Object.keys(lpc.bodyTypes).sort()
    : [...new Set(Object.values(lpc.parts).map((p) => p.bodyType))].sort();

/** A row of the previewer's layer table. */
export interface LayerRow {
  layer: PaperdollLayer;
  /** The parts LPC has for this layer and body type. */
  parts: string[];
  /** Tails, wings, horns, fins and ears: only monster and other non-human looks wear them. */
  monster: boolean;
}

const MONSTER = new Set<string>(MONSTER_LAYERS);

/** Every layer, in the paper-doll's order, with the parts a body type can wear on it. */
export function layerRows(library: PaperdollCatalog, bodyType: string): LayerRow[] {
  return PAPERDOLL_LAYERS.map((layer) => ({
    layer,
    parts: library.partsFor(layer, bodyType),
    monster: MONSTER.has(layer),
  }));
}

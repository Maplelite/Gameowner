import {
  heroPartId,
  PAPERDOLL_LAYERS,
  type Look,
  type PaperdollCatalog,
  type PaperdollLayer,
  type PixelHeroesManifest,
} from '@mmorpg/render-core';
import { MONSTER_LAYERS } from '@mmorpg/shared';
import { heroKeys } from './hero-art.js';

/**
 * The test characters the sprite previewer dresses on the character rig. A character names
 * the parts it wears by their key in the pack (`ArcherTunic`), the first one the rig has for
 * that layer winning, so a character still dresses when a pack update drops a part.
 */

/** The keys a layer tries, in order. */
interface Wear {
  keys: string[];
}

/** A character the previewer can dress. */
export interface TestCharacter {
  key: string;
  label: string;
  /** The body (race) it is built on; null keeps the one picked. */
  body: string | null;
  wear: Partial<Record<PaperdollLayer, Wear>>;
}

const wear = (...keys: string[]): Wear => ({ keys });

/** A plain adventurer: a human body, a tunic, a sword and a cap. */
const HERO: TestCharacter = {
  key: 'hero',
  label: 'Adventurer',
  body: null,
  wear: {
    body: wear('Human'),
    head: wear('Human'),
    hair_front: wear('Hair1', 'Hair2'),
    torso: wear('ArcherTunic', 'BanditTunic', 'Apache'),
    hands: wear('ArcherTunic', 'BanditTunic', 'Apache'),
    hat: wear('BanditBandana', 'ArcherHood'),
    weapon_main: wear('BastardSword', 'AssaultSword'),
  },
};

/**
 * The test characters: an adventurer, a knight in plate with a shield and a cape, a ranger
 * with a bow, a wizard with a staff, and a bare skeleton, which shows the rig's plain body.
 */
export const TEST_CHARACTERS: readonly TestCharacter[] = [
  HERO,
  {
    key: 'knight',
    label: 'Knight',
    body: 'Human',
    wear: {
      body: wear('Human'),
      head: wear('Human'),
      torso: wear('BlueKnight', 'CaptainArmor', 'Angel'),
      hands: wear('BlueKnight', 'CaptainArmor', 'Angel'),
      hat: wear('BlueKnightHelmet', 'BulletHeadArmor'),
      shield: wear('IronBuckler', 'BlueShield'),
      cape_back: wear('Cape'),
      weapon_main: wear('BattleAxe', 'BastardSword'),
    },
  },
  {
    key: 'ranger',
    label: 'Ranger',
    body: 'Elf',
    wear: {
      body: wear('Elf'),
      head: wear('Elf'),
      hair_front: wear('Hair7', 'Hair3'),
      torso: wear('ArcherTunic', 'BanditTunic'),
      hands: wear('ArcherTunic', 'BanditTunic'),
      hat: wear('ArcherHood', 'Apache'),
      weapon_main: wear('BattleBow', 'AssaultSword'),
    },
  },
  {
    key: 'wizard',
    label: 'Wizard',
    body: 'Human',
    wear: {
      body: wear('Human'),
      head: wear('Human'),
      hair_front: wear('Hair10', 'Hair5'),
      torso: wear('BlueWizardTunic', 'Angel'),
      hands: wear('BlueWizardTunic', 'Angel'),
      hat: wear('BlueWizzardHat', 'Angel'),
      weapon_main: wear('ArchStaff', 'AmurWand'),
    },
  },
  {
    key: 'skeleton',
    label: 'Skeleton',
    body: 'Skeleton',
    wear: {
      body: wear('Skeleton'),
      head: wear('Skeleton'),
      weapon_main: wear('BastardSword', 'AssaultSword'),
    },
  },
];

/** Whether the rig draws a key on a layer. */
const hasKey = (heroes: PixelHeroesManifest, layer: PaperdollLayer, key: string): boolean =>
  heroKeys(heroes, layer).includes(key);

/**
 * A character dressed on a body (race): each layer's first key the rig has for it. The body
 * and head are the body picked, so a character dresses on any body the rig draws.
 */
export function dress(character: TestCharacter, body: string, heroes: PixelHeroesManifest): Look {
  const out: Look = {};
  // Every character stands on the body picked, with the head the rig draws for it.
  for (const layer of ['body', 'head'] as const) {
    if (hasKey(heroes, layer, body)) out[layer] = { part: heroPartId(layer, body) };
  }
  for (const [layer, w] of Object.entries(character.wear) as [PaperdollLayer, Wear][]) {
    if (layer === 'body' || layer === 'head') continue;
    const key = w.keys.find((k) => hasKey(heroes, layer, k));
    if (key !== undefined) out[layer] = { part: heroPartId(layer, key) };
  }
  return out;
}

/**
 * The same look on another body: the body and the head the rig draws for it. Every other
 * part (clothes, hair, what is held) is drawn the same on every body.
 */
export function onBody(look: Look, _from: string, to: string, heroes: PixelHeroesManifest): Look {
  const out: Look = { ...look };
  if (hasKey(heroes, 'body', to)) out.body = { part: heroPartId('body', to) };
  if (hasKey(heroes, 'head', to)) out.head = { part: heroPartId('head', to) };
  return out;
}

/** A row of the previewer's layer table. */
export interface LayerRow {
  layer: PaperdollLayer;
  /** The parts the rig draws for this layer. */
  parts: string[];
  /** Tails, wings, horns, fins and ears: layers only monster and other non-human looks wear. */
  monster: boolean;
}

const MONSTER = new Set<string>(MONSTER_LAYERS);

/** Every layer, in the paper-doll's order, with the parts the rig draws on it. */
export function layerRows(library: PaperdollCatalog, bodyType: string): LayerRow[] {
  return PAPERDOLL_LAYERS.map((layer) => ({
    layer,
    parts: library.partsFor(layer, bodyType),
    monster: MONSTER.has(layer),
  }));
}

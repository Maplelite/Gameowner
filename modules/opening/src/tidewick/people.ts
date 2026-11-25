import { PLAN } from './plan.js';
import { MAPS, NPCS, SHOPS } from '../ids.js';
import { EAR_STYLES, FUR_COLOURS, TAIL_STYLES } from '../parts/cat-folk.js';

/** One person of Tidewick (opening.md B2): who they are, how they look, where they stand. */
export interface Person {
  /** The NPC's content id (`NPCS`). */
  id: number;
  /** The design's code, `tw.<key>`. */
  key: string;
  name: string;
  /** What they say: a blank line starts a new page. */
  hi: string;
  look: string;
  roles?: { role: string; params?: Record<string, string> }[];
  marker?: 'talk';
  map: number;
  /** Tile coordinates of where they stand. */
  at: [number, number];
  facing: 'up' | 'left' | 'down' | 'right';
  wander?: number;
}

export interface Dress {
  body: 'male' | 'female';
  skin?: string;
  hair: string;
  hairColour: string;
  torso: string;
  torsoColour: string;
  legsColour?: string;
  hat?: string;
  hatColour?: string;
  /** Ears and a tail, as every player has (owner, 16 November); unset, the outfit picks them. */
  ears?: (typeof EAR_STYLES)[number][0];
  earColour?: (typeof FUR_COLOURS)[number];
  tail?: (typeof TAIL_STYLES)[number][0];
  tailColour?: (typeof FUR_COLOURS)[number];
}

/** A small fixed number from the outfit, so each NPC's ears and tail never change. */
function pick(d: Dress): number {
  let h = 2166136261;
  for (const ch of `${d.body}${d.hair}${d.hairColour}${d.torso}${d.torsoColour}${d.legsColour ?? ''}`) {
    h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  }
  return h >>> 0;
}

/** An LPC paper-doll look written as the NPC sprite text (`layer=part@palette`). */
export function dress(d: Dress): string {
  const b = `lpc.${d.body}`;
  const skin = d.skin ?? 'body.light';
  const parts = [
    `body=${b}.body@${skin}`,
    `head=${b}.heads_human_${d.body}@${skin}`,
    `hair_front=${b}.${d.hair}@hair.${d.hairColour}`,
    `legs=${b}.legs_pants@cloth.${d.legsColour ?? 'brown'}`,
    `feet=${b}.feet_shoes_basic@cloth.leather`,
    `torso=${b}.${d.torso}@cloth.${d.torsoColour}`,
  ];
  if (d.hat) parts.push(`hat=${b}.${d.hat}${d.hatColour ? `@cloth.${d.hatColour}` : ''}`);
  const n = pick(d);
  const ears = EAR_STYLES.find(([k]) => k === d.ears) ?? EAR_STYLES[n % EAR_STYLES.length]!;
  const tail =
    TAIL_STYLES.find(([k]) => k === d.tail) ?? TAIL_STYLES[(n >>> 4) % TAIL_STYLES.length]!;
  const earColour = d.earColour ?? FUR_COLOURS[(n >>> 8) % FUR_COLOURS.length]!;
  const tailColour = d.tailColour ?? FUR_COLOURS[(n >>> 12) % FUR_COLOURS.length]!;
  parts.push(`ears=${b}.${ears[1]}@hair.${earColour}`, `tail=${b}.${tail[1]}.${tailColour}`);
  return parts.join(' ');
}

const shirt = 'torso_clothes_longsleeve';

export const PEOPLE: readonly Person[] = [
  {
    id: NPCS.nell,
    key: 'nell',
    name: 'Nell Saltby',
    hi: 'Oh, you are up! Mind your step, the tide has been odd today.\n\nI mend nets by the beach gate. Kichi always finds the lost ones first, you know.',
    look: dress({
      body: 'female',
      hair: 'hair_long',
      hairColour: 'light_brown',
      torso: shirt,
      torsoColour: 'teal',
    }),
    map: MAPS.tidewick,
    at: [...PLAN.people.nell.at],
    facing: PLAN.people.nell.facing,
  },
  {
    id: NPCS.hobb,
    key: 'hobb',
    name: 'Elder Hobb Tarrow',
    hi: 'Welcome to Tidewick. I am Hobb Tarrow, and I remember every newcomer by name. Yours too, in a moment.\n\nTake your time. The island is small, but it is kind.',
    look: dress({
      body: 'male',
      skin: 'body.amber',
      hair: 'hair_plain',
      hairColour: 'white',
      torso: shirt,
      torsoColour: 'forest',
    }),
    map: MAPS.tidewick,
    at: [...PLAN.people.hobb.at],
    facing: PLAN.people.hobb.facing,
  },
  {
    id: NPCS.marta,
    key: 'marta',
    name: 'Marta Gill',
    hi: 'Come in, come in! Tonics, skewers, scrolls. Best prices on the island, and I mean it.\n\nFor you, a very small discount. Maybe.',
    look: dress({
      body: 'female',
      hair: 'hair_bob',
      hairColour: 'ginger',
      torso: shirt,
      torsoColour: 'rose',
    }),
    roles: [{ role: 'shop', params: { shop: String(SHOPS.store) } }],
    map: MAPS.store,
    at: [8, 3],
    facing: 'down',
  },
  {
    id: NPCS.dorran,
    key: 'dorran',
    name: 'Dorran Keel',
    hi: 'Hm. Dorran Keel. Smith.\n\nA good blister means good work. Have a look at what I have.',
    look: dress({
      body: 'male',
      skin: 'body.bronze',
      hair: 'hair_spiked',
      hairColour: 'black',
      torso: 'torso_armour_leather',
      torsoColour: 'charcoal',
      legsColour: 'charcoal',
    }),
    roles: [{ role: 'shop', params: { shop: String(SHOPS.smithy) } }],
    map: MAPS.tidewick,
    at: [...PLAN.people.dorran.at],
    facing: PLAN.people.dorran.facing,
  },
  {
    id: NPCS.wenna,
    key: 'wenna',
    name: 'Wenna Brightwater',
    hi: 'Oh, hello, dear. Herbs, vials... what was I saying? Never mind.\n\nMy vials are cheap and clean.',
    look: dress({
      body: 'female',
      hair: 'hair_pigtails',
      hairColour: 'blonde',
      torso: shirt,
      torsoColour: 'green',
    }),
    roles: [{ role: 'shop', params: { shop: String(SHOPS.herbalist) } }],
    map: MAPS.tidewick,
    at: [...PLAN.people.wenna.at],
    facing: PLAN.people.wenna.facing,
  },
  {
    id: NPCS.oona,
    key: 'oona',
    name: 'Oona Quill',
    hi: 'Post office. Letters, parcels, postcards.\n\nI do not read them. Well, not on purpose.',
    look: dress({
      body: 'female',
      skin: 'body.olive',
      hair: 'hair_curly_short',
      hairColour: 'dark_brown',
      torso: shirt,
      torsoColour: 'lavender',
    }),
    roles: [{ role: 'mail' }],
    map: MAPS.post,
    at: [6, 3],
    facing: 'down',
  },
  {
    id: NPCS.teague,
    key: 'teague',
    name: 'Harbourmaster Teague Rook',
    hi: 'Teague Rook, harbourmaster. I log every newcomer, and now I have logged you.\n\nThe strongroom is yours. Ten gold for each item you leave. The ferry sails when the time is right, and not before.',
    look: dress({
      body: 'male',
      hair: 'hair_plain',
      hairColour: 'dark_gray',
      torso: shirt,
      torsoColour: 'navy',
      legsColour: 'charcoal',
    }),
    roles: [{ role: 'storage' }],
    map: MAPS.inn,
    at: [8, 3],
    facing: 'down',
  },
  {
    id: NPCS.scrollsmith,
    key: 'scrollsmith',
    name: 'Tamsin Wick',
    hi: 'Tamsin Wick, scrollwright. Bring me a scroll and a piece of gear, and I will set the one on the other.\n\nSome scrolls fail, and a few take the gear with them. I always say so first.',
    look: dress({
      body: 'female',
      hair: 'hair_bob',
      hairColour: 'chestnut',
      torso: shirt,
      torsoColour: 'purple',
    }),
    roles: [{ role: 'enhancement' }],
    map: MAPS.tidewick,
    at: [...PLAN.people.scrollsmith.at],
    facing: PLAN.people.scrollsmith.facing,
  },
  {
    id: NPCS.saro,
    key: 'saro',
    name: 'Saro Bell',
    hi: 'Hear ye, hear ye! New faces in Tidewick!\n\nIs it all true? Who cares, it is news!',
    look: dress({
      body: 'male',
      hair: 'hair_spiked',
      hairColour: 'red',
      torso: shirt,
      torsoColour: 'red',
    }),
    marker: 'talk',
    map: MAPS.tidewick,
    at: [...PLAN.people.saro.at],
    facing: PLAN.people.saro.facing,
  },
  {
    id: NPCS.abel,
    key: 'abel',
    name: 'Abel Strand',
    hi: 'Shh. The fish are listening.\n\nI once saw a sea serpent as long as this jetty. Or it was a log. Hard to say.',
    look: dress({
      body: 'male',
      skin: 'body.taupe',
      hair: 'hair_plain',
      hairColour: 'gray',
      torso: shirt,
      torsoColour: 'bluegray',
      hat: 'hat_hood_cloth',
      hatColour: 'slate',
    }),
    map: MAPS.tidewick,
    at: [...PLAN.people.abel.at],
    facing: PLAN.people.abel.facing,
  },
  {
    id: NPCS.odo,
    key: 'odo',
    name: 'Odo Bramble',
    hi: 'Blasted rabbits. They ate my cabbages again.\n\nI left them a carrot, mind. They have to eat too.',
    look: dress({
      body: 'male',
      hair: 'hair_curly_short',
      hairColour: 'sandy',
      torso: shirt,
      torsoColour: 'tan',
      legsColour: 'walnut',
    }),
    map: MAPS.tidewick,
    at: [...PLAN.people.odo.at],
    facing: PLAN.people.odo.facing,
  },
  {
    id: NPCS.liesl,
    key: 'liesl',
    name: 'Liesl Harrow',
    hi: 'The old tree by the orchard gate was my mother’s.\n\nIt turned grey this year. I do not know why.',
    look: dress({
      body: 'female',
      hair: 'hair_bob',
      hairColour: 'platinum',
      torso: shirt,
      torsoColour: 'slate',
    }),
    map: MAPS.tidewick,
    at: [...PLAN.people.liesl.at],
    facing: PLAN.people.liesl.facing,
  },
  {
    id: NPCS.pim,
    key: 'pim',
    name: 'Pim',
    hi: 'Hi! Have you seen Kichi? She is the cat. I think she likes me.\n\nShe does not. But I think she will.',
    look: dress({
      body: 'male',
      hair: 'hair_spiked',
      hairColour: 'carrot',
      torso: shirt,
      torsoColour: 'sky',
    }),
    map: MAPS.tidewick,
    at: [...PLAN.people.pim.at],
    facing: PLAN.people.pim.facing,
    wander: 96,
  },
  {
    id: NPCS.corwin,
    key: 'corwin',
    name: 'Old Corwin Hale',
    hi: 'Corwin Hale. Pier guard.\n\nCome back at level 10. I teach the ones who stand and hold the line.',
    look: dress({
      body: 'male',
      hair: 'hair_plain',
      hairColour: 'ash',
      torso: 'torso_armour_leather',
      torsoColour: 'brown',
      hat: 'hat_helmet_nasal',
    }),
    map: MAPS.guardhouse,
    at: [8, 3.2],
    facing: 'down',
  },
  {
    id: NPCS.ione,
    key: 'ione',
    name: 'Ione Vael',
    hi: 'Oh! Is it day already? I was naming the stars. That one is Pell, and that one is... also Pell, I think.\n\nAt level 10, come up and I will show you how to hold a spark.',
    look: dress({
      body: 'female',
      hair: 'hair_long',
      hairColour: 'violet',
      torso: shirt,
      torsoColour: 'navy',
      hat: 'hat_magic_wizard.base_black',
    }),
    map: MAPS.loft,
    at: [8, 4.6],
    facing: 'down',
  },
  {
    id: NPCS.rusk,
    key: 'rusk',
    name: 'Rusk Tamber',
    hi: 'Rusk. I shoot. I do not miss.\n\nAt level 10, come and see me about the bow and its cousins. Do not brag about it. I never do.',
    look: dress({
      body: 'male',
      skin: 'body.olive',
      hair: 'hair_plain',
      hairColour: 'chestnut',
      torso: shirt,
      torsoColour: 'forest',
      hat: 'hat_hood_cloth',
      hatColour: 'forest',
    }),
    map: MAPS.hut,
    at: [6, 3.2],
    facing: 'down',
  },
  {
    id: NPCS.mags,
    key: 'mags',
    name: 'Mags Corrigan',
    hi: 'Well, well, pet. Down in my cellar, are you?\n\nCome back at level 10. I will show you a quick hand and a quiet step.',
    look: dress({
      body: 'female',
      skin: 'body.taupe',
      hair: 'hair_curly_short',
      hairColour: 'dark_gray',
      torso: shirt,
      torsoColour: 'charcoal',
      legsColour: 'black',
    }),
    map: MAPS.cellar,
    at: [8, 3.6],
    facing: 'down',
  },
  {
    id: NPCS.aldo,
    key: 'aldo',
    name: 'Brother Aldo Fenwick',
    hi: 'Peace, traveller. Wipe your feet at the shrine door, please.\n\nWhen you are ready, at level 10, I will teach you the gentler arts. The shrine will always take you in.',
    look: dress({
      body: 'male',
      hair: 'hair_plain',
      hairColour: 'platinum',
      torso: shirt,
      torsoColour: 'white',
      legsColour: 'white',
    }),
    map: MAPS.tidewick,
    at: [...PLAN.people.aldo.at],
    facing: PLAN.people.aldo.facing,
  },
  {
    id: NPCS.gus,
    key: 'gus',
    name: 'Gus Murk',
    hi: 'Mind the bats. I hate bats. I am going in anyway.\n\nBring a friend if you have one.',
    look: dress({
      body: 'male',
      skin: 'body.amber',
      hair: 'hair_plain',
      hairColour: 'light_brown',
      torso: shirt,
      torsoColour: 'brown',
      legsColour: 'brown',
    }),
    map: MAPS.cave,
    at: [28, 46],
    facing: 'up',
  },
];

/** Kichi, the cat: the first spot is the harbour crates (opening.md B1, K6). */
export const KICHI = {
  id: NPCS.kichi,
  name: 'Kichi',
  hi: 'Kichi blinks slowly.',
  look: 'sheet:kichi-tuxedo',
  map: MAPS.tidewick,
  at: [...PLAN.people.kichi.at] as [number, number],
} as const;

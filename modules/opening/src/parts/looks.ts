import { cashEntries as entries, cashStylers as stylers } from '@mmorpg/module-cash-shop';
import { creationOptions } from '@mmorpg/module-characters';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import { rows, type Row } from '../write.js';

/**
 * The cash shop's look tickets for the beta (cash-shop design; owner, 20 November):
 *
 * - **Races** are looks only (owner: "Its just a costmetic change for characters- look like an
 *   elf or orc or whatever we have"): heads from the LPC generator that wear the male and female
 *   clothes and the hair, not offered at creation; the Race Change ticket picks one.
 * - **Skin colours** follow the race (owner: "auto detect race and available colors"): each
 *   colour lists the races it suits, and a Race Change moves the skin to the first that suits.
 *   A random Skin Color ticket and a choose-one Royal Skin Color ticket.
 * - **Hair** and **hair colour**: creation offers a few, the stylers the rest (two random
 *   stylers of five, one rare each, and a Royal choose-from-ten of each).
 *
 * The looks are the generator's own parts and palettes (credited in assets/lpc/CREDITS.md).
 */

/** The races: their head part (`{body}`: male or female drawings where both exist). */
export const RACES: { key: string; name: string; part: string }[] = [
  { key: 'human', name: 'Human', part: 'lpc.{body}.heads_human_{body}' },
  { key: 'race-orc', name: 'Orc', part: 'lpc.{body}.heads_orc_{body}' },
  { key: 'race-lizard', name: 'Lizardfolk', part: 'lpc.{body}.heads_lizard_{body}' },
  { key: 'race-wolf', name: 'Wolfkin', part: 'lpc.{body}.heads_wolf_{body}' },
  { key: 'race-goblin', name: 'Goblin', part: 'lpc.{body}.heads_goblin' },
  { key: 'race-troll', name: 'Troll', part: 'lpc.{body}.heads_troll' },
  { key: 'race-vampire', name: 'Vampire', part: 'lpc.{body}.heads_vampire' },
  { key: 'race-rabbit', name: 'Rabbitfolk', part: 'lpc.{body}.heads_rabbit' },
  { key: 'race-mouse', name: 'Mousefolk', part: 'lpc.{body}.heads_mouse' },
];

const HUMANS = ['human', 'race-vampire'];
const GREEN = ['race-orc', 'race-goblin', 'race-troll', 'race-lizard'];
const FURRED = ['race-wolf', 'race-rabbit', 'race-mouse'];

/** Skin colours: the five at creation (the sample's) and the rest, each with its races. */
export const SKINS: {
  key: string;
  name: string;
  palette: string;
  needs: string[];
  creation: boolean;
}[] = [
  ...['light', 'amber', 'olive', 'bronze', 'brown'].map((t) => ({
    key: `skin-${t}`,
    name: t[0]!.toUpperCase() + t.slice(1),
    palette: `body.${t}`,
    needs: HUMANS,
    creation: true,
  })),
  ...(
    [
      ['ivory', 'Ivory'],
      ['porcelain', 'Porcelain'],
      ['peach', 'Peach'],
      ['tan', 'Tan'],
      ['honey', 'Honey'],
      ['taupe', 'Taupe'],
      ['coffee', 'Coffee'],
      ['black', 'Ebony'],
    ] as const
  ).map(([t, name]) => ({
    key: `skin-${t}`,
    name,
    palette: `body.${t}`,
    needs: HUMANS,
    creation: false,
  })),
  ...(
    [
      ['green', 'Green'],
      ['dark_green', 'Dark Green'],
      ['pale_green', 'Pale Green'],
      ['bright_green', 'Bright Green'],
      ['zombie_green', 'Moss'],
    ] as const
  ).map(([t, name]) => ({
    key: `skin-${t}`,
    name,
    palette: `body.${t}`,
    needs: GREEN,
    creation: false,
  })),
  ...(
    [
      ['blue', 'Blue'],
      ['lavender', 'Lavender'],
    ] as const
  ).map(([t, name]) => ({
    key: `skin-${t}`,
    name,
    palette: `body.${t}`,
    needs: ['race-lizard', 'race-vampire'],
    creation: false,
  })),
  ...(
    [
      ['fur_black', 'Black Fur'],
      ['fur_brown', 'Brown Fur'],
      ['fur_copper', 'Copper Fur'],
      ['fur_gold', 'Gold Fur'],
      ['fur_grey', 'Grey Fur'],
      ['fur_tan', 'Tan Fur'],
      ['fur_white', 'White Fur'],
    ] as const
  ).map(([t, name]) => ({
    key: `skin-${t}`,
    name,
    palette: `body.${t}`,
    needs: FURRED,
    creation: false,
  })),
];

/** Hair styles beyond creation's: two random stylers of five (the last rare) and a Royal ten. */
const HAIR_A = ['afro', 'bangs', 'bob_side_part', 'braid', 'idol'];
const HAIR_B = ['cornrows', 'curls_large', 'dreadlocks_short', 'high_ponytail', 'longhawk'];
const HAIR_ROYAL = [
  'pixie',
  'half_up',
  'messy1',
  'mop',
  'natural',
  'page',
  'parted',
  'loose',
  'long_messy',
  'buzzcut',
];
const hairName = (s: string) =>
  s
    .replace(/(\d)$/, ' $1')
    .split('_')
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ');

/** Hair colours beyond creation's: a random styler of five (the last rare) and a Royal ten. */
const COLOUR_A = ['sandy', 'strawberry', 'light_brown', 'dark_brown', 'rose'];
const COLOUR_ROYAL = [
  'pink',
  'purple',
  'violet',
  'navy',
  'blue',
  'green',
  'teal',
  'silver',
  'white',
  'ruby',
];

/** The look tickets' item ids: 7700 on. */
export const LOOK_ITEMS = {
  raceChange: 7700,
  skinRandom: 7701,
  skinRoyal: 7702,
  hairA: 7703,
  hairB: 7704,
  hairRoyal: 7705,
  colourA: 7706,
  colourRoyal: 7707,
  genderChange: 7708,
} as const;

const k = (s: string) => `opening.looks.${s}`;

export const LOOK_ROWS: Row[] = (() => {
  const options: Record<string, unknown>[] = [];
  let sort = 100;
  for (const r of RACES.filter((x) => x.key !== 'human'))
    options.push({
      key: r.key,
      category: 'head',
      part: r.part,
      layers: ['head'],
      label: k(r.key),
      at_creation: false,
      sort_order: sort++,
    });
  // The human head is the sample's: written again so its skins can name it.
  options.push({
    key: 'human',
    category: 'head',
    part: RACES[0]!.part,
    layers: ['head'],
    label: 'paperdoll.creation.human',
    sort_order: 2,
  });
  for (const [i, s] of SKINS.entries())
    options.push({
      key: s.key,
      category: 'skin',
      palette: s.palette,
      layers: ['body', 'head'],
      label: s.creation ? `paperdoll.creation.${s.key}` : k(s.key),
      needs: s.needs,
      at_creation: s.creation,
      sort_order: s.creation ? 3 + i : sort++,
    });
  for (const h of [...HAIR_A, ...HAIR_B, ...HAIR_ROYAL])
    options.push({
      key: `hair-${h}`,
      category: 'hair',
      part: `lpc.{body}.hair_${h}`,
      layers: ['hair_front'],
      label: k(`hair-${h}`),
      at_creation: false,
      sort_order: sort++,
    });
  for (const c of [...COLOUR_A, ...COLOUR_ROYAL])
    options.push({
      key: `hair-${c}`,
      category: 'hair_colour',
      palette: `hair.${c}`,
      layers: ['hair_front'],
      label: k(`hair-${c}`),
      at_creation: false,
      sort_order: sort++,
    });

  const ticket = (id: number, key: string, use: string) => ({
    id,
    name: k(key),
    description: k(`${key}.about`),
    kind: 'consumable',
    max_stack: 10,
    value: 1,
    use,
  });
  const items = [
    ticket(LOOK_ITEMS.raceChange, 'race_change', 'looks_race_change'),
    ticket(LOOK_ITEMS.skinRandom, 'skin_random', 'looks_skin_random'),
    ticket(LOOK_ITEMS.skinRoyal, 'skin_royal', 'looks_skin_royal'),
    ticket(LOOK_ITEMS.hairA, 'hair_a', 'looks_styler'),
    ticket(LOOK_ITEMS.hairB, 'hair_b', 'looks_styler'),
    ticket(LOOK_ITEMS.hairRoyal, 'hair_royal', 'looks_royal'),
    ticket(LOOK_ITEMS.colourA, 'colour_a', 'looks_styler'),
    ticket(LOOK_ITEMS.colourRoyal, 'colour_royal', 'looks_royal'),
    ticket(LOOK_ITEMS.genderChange, 'gender_change', 'looks_gender_change'),
  ];
  const uses = [
    { key: 'looks_styler', effects: [{ type: 'cash-shop.styler', params: {} }] },
    { key: 'looks_royal', effects: [{ type: 'cash-shop.choose-look', params: {} }] },
    {
      key: 'looks_race_change',
      effects: [{ type: 'cash-shop.choose-look', params: { category: 'head' } }],
    },
    {
      key: 'looks_skin_random',
      effects: [{ type: 'cash-shop.random-look', params: { category: 'skin' } }],
    },
    {
      key: 'looks_skin_royal',
      effects: [{ type: 'cash-shop.choose-look', params: { category: 'skin' } }],
    },
    {
      key: 'looks_gender_change',
      effects: [{ type: 'cash-shop.choose-look', params: { category: 'body' } }],
    },
  ];
  const lastRare = (keys: string[], prefix: string) =>
    keys.map((x, i) => ({ key: `${prefix}${x}`, rare: i === keys.length - 1 }));
  const stylerRows = [
    { item: LOOK_ITEMS.hairA, kind: 'random', category: 'hair', looks: lastRare(HAIR_A, 'hair-') },
    { item: LOOK_ITEMS.hairB, kind: 'random', category: 'hair', looks: lastRare(HAIR_B, 'hair-') },
    {
      item: LOOK_ITEMS.hairRoyal,
      kind: 'royal',
      category: 'hair',
      looks: HAIR_ROYAL.map((x) => ({ key: `hair-${x}` })),
    },
    {
      item: LOOK_ITEMS.colourA,
      kind: 'random',
      category: 'hair_colour',
      looks: lastRare(COLOUR_A, 'hair-'),
    },
    {
      item: LOOK_ITEMS.colourRoyal,
      kind: 'royal',
      category: 'hair_colour',
      looks: COLOUR_ROYAL.map((x) => ({ key: `hair-${x}` })),
    },
  ];
  // Prices from the design: random stylers 900, Royal 2,900, Skin 1,900, Race and Gender 4,900.
  const shelf = [
    [LOOK_ITEMS.hairA, 900],
    [LOOK_ITEMS.hairB, 900],
    [LOOK_ITEMS.hairRoyal, 2900],
    [LOOK_ITEMS.colourA, 900],
    [LOOK_ITEMS.colourRoyal, 2900],
    [LOOK_ITEMS.skinRandom, 900],
    [LOOK_ITEMS.skinRoyal, 1900],
    [LOOK_ITEMS.raceChange, 4900],
    [LOOK_ITEMS.genderChange, 4900],
  ].map(([item, price], i) => ({ id: item, tab: 'beauty', item, price, sort: 100 + i }));
  return [
    ...rows(creationOptions, options),
    ...rows(useDefs, uses),
    ...rows(itemDefs, items),
    ...rows(stylers, stylerRows),
    ...rows(entries, shelf),
  ];
})();

export function lookStrings(): Record<string, string> {
  const out: Record<string, string> = {
    [k('race_change')]: 'Race Change Coupon',
    [k('race_change.about')]:
      'Changes how your character looks: Human, Orc, Lizardfolk, Wolfkin and more. Looks only; your skin colour follows the race.',
    [k('skin_random')]: 'Skin Color Coupon (Random)',
    [k('skin_random.about')]: 'A new skin colour at random, from the colours your race can have.',
    [k('skin_royal')]: 'Royal Skin Color Coupon',
    [k('skin_royal.about')]: 'Pick any skin colour your race can have.',
    [k('hair_a')]: 'Hair Styler A',
    [k('hair_a.about')]: 'One of five hairstyles at random; Idol is rare.',
    [k('hair_b')]: 'Hair Styler B',
    [k('hair_b.about')]: 'One of five hairstyles at random; Longhawk is rare.',
    [k('hair_royal')]: 'Royal Hair Styler',
    [k('hair_royal.about')]: 'Pick one of ten hairstyles.',
    [k('colour_a')]: 'Hair Color A',
    [k('colour_a.about')]: 'One of five hair colours at random; Rose is rare.',
    [k('colour_royal')]: 'Royal Hair Color',
    [k('colour_royal.about')]: 'Pick one of ten hair colours.',
    [k('gender_change')]: 'Gender Change Coupon',
    [k('gender_change.about')]: 'Changes your body. Looks only.',
  };
  for (const r of RACES) out[k(r.key)] = r.name;
  for (const s of SKINS) if (!s.creation) out[k(s.key)] = s.name;
  for (const h of [...HAIR_A, ...HAIR_B, ...HAIR_ROYAL]) out[k(`hair-${h}`)] = hairName(h);
  for (const c of [...COLOUR_A, ...COLOUR_ROYAL]) out[k(`hair-${c}`)] = hairName(c);
  return out;
}

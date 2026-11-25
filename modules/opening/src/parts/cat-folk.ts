import { creationOptions } from '@mmorpg/module-characters';
import { spriteDefs } from '@mmorpg/module-paperdoll';
import { rows, type Part, type Row, type Writer } from '../write.js';

/**
 * Everyone has ears and a tail (owner, 16 November: "add ears and tails to character
 * creation. Make them mandatory", "Offer 5 colors for each", then the wolf tails and ears
 * too). Creation asks for an ear style, an ear colour and a tail (its style in a colour); a
 * category with options must be picked, so all three are required. The art is the LPC
 * generator's, already in the game's library and credited (packages/client-web/public/
 * assets/lpc/CREDITS.md).
 */

/** The five colours of both: the ears take the hair palette, each tail is drawn in it. */
export const FUR_COLOURS = ['black', 'white', 'gray', 'ginger', 'chestnut'] as const;

export const EAR_STYLES = [
  ['cat', 'head_ears_cat', 'Cat ears'],
  ['side-cat', 'head_ears_zabos', 'Side cat ears'],
  ['wolf', 'head_ears_wolf', 'Wolf ears'],
  ['side-wolf', 'head_ears_lykon', 'Side wolf ears'],
] as const;

export const TAIL_STYLES = [
  ['cat', 'tail_cat', 'Cat tail'],
  ['fluffy', 'tail_wolf_fluffy', 'Fluffy tail'],
  ['wolf', 'tail_wolf', 'Wolf tail'],
] as const;

const COLOUR_NAMES: Record<(typeof FUR_COLOURS)[number], string> = {
  black: 'Black',
  white: 'White',
  gray: 'Gray',
  ginger: 'Ginger',
  chestnut: 'Brown',
};

/** After the weapon row (1000 and up): the ears, their colour, then the tail. */
const ORDER = 2000;

export const CAT_FOLK_OPTIONS: Row[] = rows(creationOptions, [
  ...EAR_STYLES.map(([key, art], i) => ({
    key: `ears-${key}`,
    category: 'ears',
    part: `lpc.{body}.${art}`,
    layers: ['ears'],
    label: `opening.creation.ears-${key}`,
    sort_order: ORDER + i,
  })),
  // Only a palette: it recolours the ears the style put on.
  ...FUR_COLOURS.map((c, i) => ({
    key: `ear-colour-${c}`,
    category: 'ear_colour',
    palette: `hair.${c}`,
    layers: ['ears'],
    label: `opening.creation.colour-${c}`,
    sort_order: ORDER + 100 + i,
  })),
  ...TAIL_STYLES.flatMap(([key, art], s) =>
    FUR_COLOURS.map((c, i) => ({
      key: `tail-${key}-${c}`,
      category: 'tail',
      part: `lpc.{body}.${art}.${c}`,
      layers: ['tail'],
      label: `opening.creation.tail-${key}-${c}`,
      sort_order: ORDER + 200 + s * 10 + i,
    })),
  ),
]);

export const CAT_FOLK_STRINGS: Record<string, string> = {
  ...Object.fromEntries(EAR_STYLES.map(([k, , name]) => [`opening.creation.ears-${k}`, name])),
  ...Object.fromEntries(FUR_COLOURS.map((c) => [`opening.creation.colour-${c}`, COLOUR_NAMES[c]])),
  ...Object.fromEntries(
    TAIL_STYLES.flatMap(([k, , name]) =>
      FUR_COLOURS.map((c) => [
        `opening.creation.tail-${k}-${c}`,
        `${name}, ${COLOUR_NAMES[c].toLowerCase()}`,
      ]),
    ),
  ),
};

export const catFolk: Part = {
  id: 'cat-folk',
  async write(w: Writer) {
    await w.saveAll(CAT_FOLK_OPTIONS);
    // Ears and tails sit on layers creation keeps for monster parts until the game allows them
    // (B2.20): this game does, for these options.
    await w.amend(spriteDefs, 'default', (row) =>
      row.creation_monster_parts === true ? undefined : { ...row, creation_monster_parts: true },
    );
  },
};

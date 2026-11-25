/**
 * The sample game's creation choices for the imported LPC art (design 5.2.5): body type,
 * skin, hair and its colour, and a shirt, with pants and shoes everyone starts in. Part ids
 * use `{body}`, so one option serves every body type. `pnpm db:seed` writes them when a
 * game has no creation options yet.
 */
export interface SampleOption {
  key: string;
  category: string;
  part?: string;
  palette?: string;
  layers: string[];
  label: string;
}

const option = (
  category: string,
  key: string,
  label: string,
  layers: string[],
  look: { part?: string; palette?: string },
): SampleOption => ({ key, category, layers, label, ...look });

export const SAMPLE_OPTIONS: SampleOption[] = [
  option('body', 'male', 'Male', ['body'], { part: 'lpc.{body}.body' }),
  option('body', 'female', 'Female', ['body'], { part: 'lpc.{body}.body' }),
  option('head', 'human', 'Human', ['head'], { part: 'lpc.{body}.heads_human_{body}' }),
  ...['light', 'amber', 'olive', 'bronze', 'brown'].map((tone) =>
    option('skin', `skin-${tone}`, tone[0]!.toUpperCase() + tone.slice(1), ['body', 'head'], {
      palette: `body.${tone}`,
    }),
  ),
  ...(
    [
      ['plain', 'Plain'],
      ['bob', 'Bob'],
      ['long', 'Long'],
      ['spiked', 'Spiked'],
      ['curly_short', 'Short curls'],
      ['pigtails', 'Pigtails'],
    ] as const
  ).map(([style, label]) =>
    option('hair', `hair-${style}`, label, ['hair_front'], { part: `lpc.{body}.hair_${style}` }),
  ),
  option('hair', 'hair-none', 'None', ['hair_front'], {}),
  ...['chestnut', 'black', 'blonde', 'ginger', 'platinum'].map((colour) =>
    option(
      'hair_colour',
      `hair-${colour}`,
      colour[0]!.toUpperCase() + colour.slice(1),
      ['hair_front'],
      {
        palette: `hair.${colour}`,
      },
    ),
  ),
  ...['blue', 'red', 'forest', 'white', 'purple', 'tan', 'teal', 'black'].map((colour) =>
    option('shirt', `shirt-${colour}`, colour[0]!.toUpperCase() + colour.slice(1), ['torso'], {
      part: 'lpc.{body}.torso_clothes_longsleeve',
      palette: `cloth.${colour}`,
    }),
  ),
  ...['brown', 'navy', 'black', 'forest', 'tan', 'gray'].map((colour, i) =>
    option(
      'legs',
      i === 0 ? 'pants' : `pants-${colour}`,
      colour[0]!.toUpperCase() + colour.slice(1) + ' pants',
      ['legs'],
      { part: 'lpc.{body}.legs_pants', palette: `cloth.${colour}` },
    ),
  ),
  option('feet', 'shoes', 'Leather shoes', ['feet'], {
    part: 'lpc.{body}.feet_shoes_basic',
    palette: 'cloth.leather',
  }),
  option('feet', 'shoes-black', 'Black shoes', ['feet'], {
    part: 'lpc.{body}.feet_shoes_basic',
    palette: 'cloth.black',
  }),
  option('feet', 'boots', 'Brown boots', ['feet'], {
    part: 'lpc.{body}.feet_boots_basic',
    palette: 'cloth.brown',
  }),
  option('feet', 'boots-black', 'Black boots', ['feet'], {
    part: 'lpc.{body}.feet_boots_basic',
    palette: 'cloth.black',
  }),
];

/** Labels are string keys, so the sample's English names are registered as strings. */
export const SAMPLE_STRINGS: Record<string, string> = Object.fromEntries(
  SAMPLE_OPTIONS.map((o) => [`paperdoll.creation.${o.key}`, o.label]),
);

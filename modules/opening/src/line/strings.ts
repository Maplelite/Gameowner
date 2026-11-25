import { LINE_STRINGS } from './events.js';
import { RECRUITERS } from './people.js';

const quest = (
  n: number,
  name: string,
  summary: string,
  steps: string[],
): Record<string, string> => {
  const k = `opening.quest.fq${String(n).padStart(2, '0')}`;
  return {
    [`${k}.name`]: name,
    [`${k}.summary`]: summary,
    ...Object.fromEntries(steps.map((s, i) => [`${k}.s${i + 1}`, s])),
  };
};

/** The faction line's game text (plain, short English), by string key (G7). */
export function lineStrings(): Record<string, string> {
  return {
    ...LINE_STRINGS,
    ...Object.fromEntries(
      RECRUITERS.flatMap((p) => [
        [`opening.npc.${p.key}`, p.name],
        [`opening.npc.${p.key}.hi`, p.hi],
      ]),
    ),
    ...quest(
      1,
      'Two Sails',
      'Two ships wait at Tidewick, one with teal flags and one with crimson.',
      [
        'Talk to Dame Elsabet on the north pier and Captain Idris on the south pier. Then see Harbourmaster Teague.',
      ],
    ),
    ...quest(2, 'Keep the Watch', 'Dame Elsabet asks a small thing: guard the light.', [
      'Kill 10 Cave Bats.',
      'Stand watch at the lantern in the lighthouse loft for 30 seconds.',
    ]),
    ...quest(3, 'A Light for Every Door', 'Captain Idris wants the light shared.', [
      'Give a Little Sun-lamp to Odo, Abel, Oona and Liesl.',
    ]),
    ...quest(4, 'The Knight’s Story', 'Dame Elsabet will tell you about the Order and Aurenhold.', [
      'Hear Dame Elsabet’s story.',
    ]),
    ...quest(
      5,
      'The Captain’s Story',
      'Captain Idris will tell you about the Lampwrights and Solmara.',
      ['Hear Captain Idris’s story.'],
    ),
    ...quest(6, 'Two Roads', 'The ferry sails once for each of you. Choose a kingdom.', [
      'Go to the gangway on the ferry pier and choose Aurenhold or Solmara.',
    ]),
    ...quest(7, 'Across the Water', 'The ferry takes you to your kingdom.', [
      'Ride the ferry to the docks.',
    ]),
    'opening.map.ferry-aurenhold': 'The Lake Ferry',
    'opening.map.ferry-solmara': 'The Saffron Ferry',
  };
}

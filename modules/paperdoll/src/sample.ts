/**
 * The sample game's creation choices for the Pixel Heroes rig (design 5.2.5): a body and the
 * head that comes with it, a hairstyle and an outfit. The pack draws its parts in their own
 * colours, and its body sheet carries the legs and feet, so there is no skin tone, hair
 * colour or trousers to choose: the categories are the ones the art really has.
 *
 * Part ids use `{body}`, filled with the chosen body's key (the rig names its bodies and
 * heads by the same word, `Human`, `Elf`, `Orc`…), so the head always matches the body.
 * `pnpm db:seed` writes these when a game has no creation options yet.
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

/** `ArcherTunic` and `Hair1` as a menu reads them: `Archer tunic`, `Hair 1`. */
const humanize = (key: string): string =>
  key
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/(?<=[a-z0-9])(?=[A-Z])/g, ' ')
    .replace(/(?<=[A-Za-z])(?=\d)/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());

/** The bodies the rig draws, each with a head of its own. */
const BODIES = [
  'Human',
  'Elf',
  'DarkElf',
  'Orc',
  'Goblin',
  'Skeleton',
  'ZombieA',
  'ZombieB',
  'Vampire',
  'Werewolf',
  'Demon',
  'Demigod',
  'Merman',
  'Lizard',
  'FireLizard',
  'Drakosha',
  'Froggy',
  'Furry',
  'Teddy',
];

/** The hairstyles `pnpm heroes:build` writes, as the pack names them. */
const HAIR = [
  'Hair1',
  'Hair2',
  'Hair3',
  'Hair4',
  'Hair5',
  'Hair6',
  'Hair7',
  'Hair8',
  'Hair9',
  'Hair10',
  'Hair11',
  'Hair12',
  'Hair13',
  'Hair14',
  'Hair15',
  'Rambo',
  'Dracula',
];

/** The outfits the pack dresses a body in: tunics, robes and the costumes that are whole suits. */
const OUTFITS = [
  'FarmerClothes',
  'TravelerTunic',
  'BanditTunic',
  'ThiefTunic',
  'ArcherTunic',
  'GuardianTunic',
  'DwarfTunic',
  'ElfTunic',
  'NinjaTunic',
  'ShinobuTunic',
  'MusketeerTunic',
  'SantaTunic',
  'SantaHelperTunic',
  'UncleSamTunic',
  'BlueWizardTunic',
  'ClericRobe',
  'DruidRobe',
  'MonkRobe',
  'Priest',
  'NecromancerRobe',
  'DarkNecromant',
  'DeathRobe',
  'FireWizardRobe',
  'PirateRobe',
  'Maid',
  'FemaleOutfit',
  'FemaleSwimmingSuit',
  'Overalls',
  'PumpkinOveralls',
  'BlueKnight',
  'DarkKnight',
  'CrossKnight',
  'ConeKnightArmor',
  'HornsKnight',
  'IronKnight',
  'HeavyKnightArmor',
  'HolowKnight',
  'KawaiiArmor',
  'LegionaryArmor',
  'MilitiamanArmor',
  'CavalrymanArmor',
  'CaptainArmor',
  'BulletHeadArmor',
  'FireWarriorArmor',
  'GuardianTunic',
  'MinerArmour',
  'RocketArmour',
  'LoonArmor',
  'DemigodArmour',
  'TournamentArmor',
  'Gladiator',
  'Spartan',
  'Samurai',
  'Executioner',
  'Pharaon',
  'King',
  'Princess',
  'Apache',
  'Arabian',
  'Squaw',
  'Chief',
  'PirateCostume',
  'PlagueDoctor',
  'Hellsing',
  'Griffin',
  'Link',
  'Dracula',
  'Angel',
  'Panda',
  'DeerCostume',
];

export const SAMPLE_OPTIONS: SampleOption[] = [
  ...BODIES.map((body) =>
    option('body', body, humanize(body), ['body'], { part: `heroes.body.${body}` }),
  ),
  // The rig draws a head per body, and a body without the head of its own race is headless.
  option('head', 'natural', 'Natural', ['head'], { part: 'heroes.head.{body}' }),
  ...HAIR.map((hair) =>
    option('hair', `hair-${hair}`, humanize(hair), ['hair_front'], {
      part: `heroes.hair_front.${hair}`,
    }),
  ),
  option('hair', 'hair-none', 'None', ['hair_front'], {}),
  ...OUTFITS.filter((outfit, i) => OUTFITS.indexOf(outfit) === i).map((outfit) =>
    option('shirt', `shirt-${outfit}`, humanize(outfit), ['torso'], {
      part: `heroes.torso.${outfit}`,
    }),
  ),
];

/** Labels are string keys, so the sample's English names are registered as strings. */
export const SAMPLE_STRINGS: Record<string, string> = Object.fromEntries(
  SAMPLE_OPTIONS.map((o) => [`paperdoll.creation.${o.key}`, o.label]),
);

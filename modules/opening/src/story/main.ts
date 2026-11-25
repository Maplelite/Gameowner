import { CAPITAL_NPC_BASE, FACTIONS } from '../ids.js';
import { EXP_TABLE } from '../exp.js';
import { markerOf, readWorld } from '../world/build.js';

/**
 * The main story "New world; 2nd chance", blocks 1 to 14 (the Project's main-story-questline.md,
 * 19 November). Blocks open by level only: a quest needs its level and the quest before it in
 * its block, never a quest of another block. A / S quests are two rows, one for each side, with
 * their own givers and names; the others are one row for both. Each quest is talk-to-start, one
 * or two things to do, and back to the giver; the key line is the hand-in text.
 *
 * Givers: `patron` (Elsabet / Idris), `leader` (Vane / Cassia), `summoner` (Aldo / Sefa),
 * `kichi` (the capital's Kichi), or `@Name` / `@Name#Town` for a person of the world.
 * Things to do: `kill:Boss Name`, `hunt:Map Name:count` (the map's first monster), `talk:giver`,
 * `reach:Map Name` (the map's marker, a place in its middle).
 * Ids: 5000 + block × 20 + number × 2 + side (0 Aurenhold or shared, 1 Solmara).
 */

type Side = 'a' | 's';
type Two<T> = T | { a: T; s: T };

export interface MainQuest {
  block: number;
  n: number;
  level: number;
  title: Two<string>;
  giver: Two<string>;
  do: Two<string>;
  line: Two<string>;
  party?: boolean;
}

const AS = <T>(a: T, s: T) => ({ a, s });

/** The block names and level ranges (the doc's block list). */
export const BLOCKS: Record<number, string> = {
  1: 'A Hero Arrives',
  2: "The Thieves' Trail",
  3: 'The Empire Seal',
  4: 'The Ash-Crowned King',
  5: 'The Missing Six',
  6: 'The Buried Circle',
  7: 'The Lock on the Sea',
  8: 'The Drowned Fleet',
  9: 'The Stopped Clock',
  10: 'Three Keepers',
  11: 'The Barrow of Whispers',
  12: 'The Engines',
  13: 'The Furnace',
  14: 'The Pale Throne',
};

const q = (
  block: number,
  n: number,
  level: number,
  title: Two<string>,
  giver: Two<string>,
  todo: Two<string>,
  line: Two<string>,
  party = false,
): MainQuest => ({ block, n, level, title, giver, do: todo, line, party });

export const MAIN_QUESTS: MainQuest[] = [
  // Block 1: A Hero Arrives (10–15, your capital).
  q(1, 1, 10, "The Hero's Welcome", 'patron', 'talk:leader', 'So the circle works after all.'),
  q(
    1,
    2,
    11,
    'Where You Should Have Landed',
    'summoner',
    'talk:summoner',
    'Every time we call one of you, a lamp goes out somewhere.',
  ),
  q(
    1,
    3,
    12,
    'Worth the Light',
    'leader',
    AS(
      'hunt:Candlemere: Shorelight Meadow:10;hunt:Candlemere: Gullcliff Path:10;hunt:Candlemere: Bellheather Downs I:10',
      'hunt:Port Saffron: Saffron Strand:10;hunt:Port Saffron: Salt Pans:10;hunt:Port Saffron: Coral Point:10',
    ),
    'Prove you were worth it.',
  ),
  q(
    1,
    4,
    13,
    'The Dimming',
    'patron',
    AS(
      'hunt:Candlemere: Mill Road:8;hunt:Candlemere: Northwater Bay:8',
      'hunt:Port Saffron: Date Groves:8;hunt:Port Saffron: Palm Shoals:8',
    ),
    'All four lamp-houses. Drained, every one.',
  ),
  q(
    1,
    5,
    14,
    'Blame',
    'leader',
    'talk:patron',
    AS('Solmara steals our light.', 'Aurenhold hoards the sky.'),
  ),
  q(
    1,
    6,
    15,
    AS('Old Greyhorn', 'Old Sandmaw'),
    'patron',
    AS('kill:Old Greyhorn', 'kill:Old Sandmaw'),
    'Even the animals.',
  ),
  // Block 2: The Thieves' Trail (16–20).
  q(
    2,
    1,
    16,
    AS('Into Whisperpine', 'Into the Savanna'),
    'patron',
    AS('hunt:Pinefall: Whisperpine Wood:12', 'hunt:Ochre Well: Sunscorch Savanna:12'),
    'A coin purse, dropped in a hurry.',
  ),
  q(
    2,
    2,
    17,
    "The Other Kingdom's Coins",
    'patron',
    'talk:leader',
    "Too neat. Thieves don't keep receipts.",
  ),
  q(
    2,
    3,
    18,
    'The Abandoned Camp',
    'patron',
    AS('reach:Pinefall: Mine Approach', 'reach:Ochre Well: Grotto Mouth'),
    'Left in a hurry. Whoever they were, they knew we were coming.',
  ),
  q(
    2,
    4,
    19,
    AS('The Webmother', 'King Brackwater'),
    'patron',
    AS('kill:The Webmother', 'kill:King Brackwater'),
    'A grey cloak, and star-glass drained to nothing.',
    true,
  ),
  q(2, 5, 20, 'Grey Cloth', 'summoner', 'talk:summoner', 'This is empire cloth.'),
  // Block 3: The Empire Seal (20–30).
  q(
    3,
    1,
    20,
    AS('Pinefall', 'Ochre Well'),
    'leader',
    AS('talk:@Elder Wynn', 'talk:@Elder Kofi'),
    'Find where our light is going.',
  ),
  q(
    3,
    2,
    22,
    'Riders on the Ridge',
    AS('@Elder Wynn', '@Elder Kofi'),
    AS(
      'hunt:Pinefall: Sawtooth Ridge I:15;kill:Scrapjaw',
      'hunt:Ochre Well: Tusk Thicket I:15;kill:Ironback',
    ),
    "Something's pushing them.",
  ),
  q(
    3,
    3,
    24,
    AS('The Frozen Light', 'The Buried Sun'),
    AS('@Foreman Brann', '@Dig-mistress Ama'),
    AS('hunt:Pinefall: Rimefall Slopes:15', 'hunt:Ochre Well: Temple Slopes:15'),
    'Starlight, drained and stored like grain.',
  ),
  q(3, 4, 25, 'An Empire Seal', 'summoner', 'talk:summoner', 'The empire is supposed to be dead.'),
  q(
    3,
    5,
    27,
    AS('Old Ironhide', 'Mother Scute'),
    'patron',
    AS('kill:Old Ironhide', 'kill:Mother Scute'),
    'Streaked with ash, like the cloak.',
    true,
  ),
  q(
    3,
    6,
    29,
    AS('The Rime Colossus', 'The Sand Djinn'),
    'patron',
    AS('kill:The Rime Colossus', 'kill:The Sand Djinn'),
    "The star broke in three. You only have two. (Kichi, at the exit: It isn't them. It's the fen.)",
    true,
  ),
  // Block 4: The Ash-Crowned King (31–40, the Ashfen).
  q(
    4,
    1,
    31,
    'Orders',
    'leader',
    AS('talk:@Commander Strake', 'talk:@Commander Merrow'),
    AS('End the Solmaran theft.', 'Make Aurenhold pay.'),
  ),
  q(
    4,
    2,
    33,
    'Into the Ashfen',
    AS('@Commander Strake', '@Commander Merrow'),
    'reach:Ashfen: Smoulder Marsh;reach:Ashfen: Cinder Flats;reach:Ashfen: The Grey Hollow',
    'Star-glass, and the other side gathering it too.',
  ),
  q(
    4,
    3,
    34,
    'Graves of Both Kingdoms',
    AS('@Commander Strake', '@Commander Merrow'),
    'kill:The Gravewarden',
    'They fought side by side. Against what?',
  ),
  q(
    4,
    4,
    36,
    AS('The Cairn Record', 'The Dune Ledger'),
    AS('@Commander Strake', '@Commander Merrow'),
    'hunt:Ashfen: The Starscar:15',
    'The two kingdoms sealed the Ash-Crowned King together.',
  ),
  q(
    4,
    5,
    37,
    'The Barrow Door',
    'patron',
    'hunt:Ashfen: The Starscar:20',
    'We lit four lamps over him. They went out.',
  ),
  q(
    4,
    6,
    38,
    'The Ash-Crowned King',
    'patron',
    'kill:The Ash-Crowned King',
    'Every hero they summon is light they lose.',
    true,
  ),
  q(
    4,
    7,
    40,
    'A Paw-Print Letter',
    // The capital's Kichi talks in her own scene, so the patron hands the letter over.
    'patron',
    'talk:kichi',
    'The one he served was a hero like you, once. Follow the cold north and the moving sand.',
  ),
  // Block 5: The Missing Six (40–55, Frostreach).
  q(
    5,
    1,
    40,
    AS('Frostgate', 'Icewharf'),
    'patron',
    AS('talk:@Warden of Frostgate', 'talk:@Warden of Icewharf'),
    "We've lost six heroes in the snow this month.",
  ),
  q(
    5,
    2,
    43,
    'Tracks in the Snow',
    AS('@Warden of Frostgate', '@Warden of Icewharf'),
    AS('hunt:Frostgate: West Switchback II:20', 'hunt:Icewharf: East Switchback II:20'),
    "An empty cage. We'll come back for you.",
  ),
  q(
    5,
    3,
    44,
    'Coldwell',
    '@Hesper Coal',
    'hunt:Coldwell: Hot Spring Valley:20',
    "The empire's heroes burned these mountains.",
  ),
  q(
    5,
    4,
    47,
    'Grothak',
    '@Grothak',
    'kill:Grothak',
    'I hate heroes. I hate the grey robes more. Go.',
  ),
  q(5, 5, 48, 'The Pale Alpha', '@Hesper Coal', 'kill:The Pale Alpha', 'The packs scatter.', true),
  q(
    5,
    6,
    49,
    'Glacier Steps',
    '@Hesper Coal',
    'hunt:Frostreach: Frost Caves II:20',
    'Their gear is frozen in the ice. The heroes are not.',
  ),
  q(
    5,
    7,
    53,
    'Summit Pass',
    '@Hesper Coal',
    'hunt:Whitecrown: Summit Pass II:25',
    'Heroes are taken east.',
  ),
  q(
    5,
    8,
    55,
    'The Rimebound Giant',
    '@Hesper Coal',
    'kill:The Rimebound Giant',
    'No hero crosses east.',
    true,
  ),
  // Block 6: The Buried Circle (45–60, Embersands).
  q(
    6,
    1,
    45,
    AS('Sandhaven', 'Duneharbor'),
    'patron',
    AS('talk:@Warden of Sandhaven', 'talk:@Warden of Duneharbor'),
    'Last week a city came up out of the sand.',
  ),
  q(
    6,
    2,
    48,
    'The Grand Bazaar',
    AS('@Warden of Sandhaven', '@Warden of Duneharbor'),
    'talk:@Zahir',
    'Covenant caravans come through at night. Their cargo cries.',
  ),
  q(
    6,
    3,
    49,
    'The Night Caravan',
    '@Zahir',
    'hunt:Grand Bazaar: Caravan Road:20',
    "They're taking us to the buried city.",
  ),
  q(
    6,
    4,
    51,
    'The Scale Tribes',
    '@Zahir',
    'hunt:Grand Bazaar: Salt Lake:20;talk:@Chief Ssareth',
    'The lizardfolk will listen.',
  ),
  q(
    6,
    5,
    56,
    'The Dynasty Road',
    '@Chief Ssareth',
    'reach:Dynasty Road III;hunt:Dynasty Road II:25',
    'The chained heroes are free.',
  ),
  q(
    6,
    6,
    58,
    'Secrets of the Circle',
    'patron',
    'hunt:Dynasty Road III:20',
    'With these we could summon a hundred.',
  ),
  q(
    6,
    7,
    60,
    'The Last Sand King',
    '@Chief Ssareth',
    'kill:The Last Sand King',
    "Break the emperor's seal and the sea opens.",
    true,
  ),
  // Block 7: The Lock on the Sea (58–60).
  q(
    7,
    1,
    58,
    'Two Seals, One Lock',
    '@Hesper Coal',
    'talk:@Zahir',
    'Both seals point to the Deepmine.',
  ),
  q(
    7,
    2,
    59,
    'The Shafts',
    '@Foreman Dunn',
    'hunt:Deepmine: South Shaft:25',
    'The shaft is clear.',
  ),
  q(
    7,
    3,
    60,
    'The Molten Idol',
    'patron',
    'kill:The Molten Idol',
    "The emperor's lock on the sea is broken.",
    true,
  ),
  q(
    7,
    4,
    60,
    'The First Airship',
    'patron',
    'talk:kichi',
    'A dark citadel over the eastern peaks. A paw-print letter: Find the clock.',
  ),
  // Block 8: The Drowned Fleet (60–66, Westshard).
  q(
    8,
    1,
    60,
    'Landfall',
    'patron',
    AS('talk:@Captain of Stormlanding', 'talk:@Captain of Tidefort'),
    'A new town, on a new shore.',
  ),
  q(
    8,
    2,
    62,
    'Driftport',
    AS('@Captain of Stormlanding', '@Captain of Tidefort'),
    'talk:@Old Kettle',
    'An empire fleet sank here, carrying soldiers from another world.',
  ),
  q(
    8,
    3,
    62,
    'The Cliffs',
    '@Old Kettle',
    'hunt:Driftport: Cliffs Above Driftport I:25',
    'Heroes are fuel. The citadel is hungry.',
  ),
  q(
    8,
    4,
    64,
    'The Drowned Fleet',
    '@Old Kettle',
    'hunt:Wrackcoast: The Deep Shelf:25',
    'Heroes who never got a third chance.',
  ),
  q(
    8,
    5,
    65,
    'Galleon Point',
    '@Old Kettle',
    'reach:Wrackcoast: Galleon Point',
    'The flagship lies just past the point.',
  ),
  q(
    8,
    6,
    66,
    'Captain Brineheart',
    '@Old Kettle',
    'kill:Captain Brineheart',
    'The clock in the toy city counts the hours until He wakes.',
    true,
  ),
  // Block 9: The Stopped Clock (65–72, Toyhold).
  q(
    9,
    1,
    65,
    'The Toy City',
    '@Tock',
    'hunt:Clock Square: Clockwork Way:25',
    'The toys stopped obeying the night the clock stopped.',
  ),
  q(
    9,
    2,
    67,
    "The Gnomes' Secret",
    '@Tock',
    'hunt:Toyhold: Gingerbread Ruins:25',
    'The gnomes built the clock for the empire.',
  ),
  q(
    9,
    3,
    68,
    'East Street',
    '@Tock',
    'hunt:Toyhold: East Street II:25;reach:Toybox Tower: 1st Floor',
    'The Toybox Tower is open.',
  ),
  q(
    9,
    4,
    69,
    'Up the Toybox Tower',
    '@Tock',
    'kill:Jack-in-the-Box;hunt:Toybox Tower: 5th Floor:20',
    'Five floors. One clock.',
  ),
  q(
    9,
    5,
    72,
    'The Timekeeper',
    '@Tock',
    'kill:The Timekeeper',
    'Three pieces. Two found. When the third wakes, the clock runs again.',
    true,
  ),
  q(
    9,
    6,
    72,
    'The Sliver',
    '@Kichi#Clock Square',
    'talk:@Tock',
    "Every hero carries a sliver of the third piece. That's why they want you.",
  ),
  // Block 10: Three Keepers (71–78, Marblecross).
  q(
    10,
    1,
    71,
    'Marblecross',
    '@Mother Fleece',
    'talk:@Lord Kestrel;talk:@The Rat King',
    'The archive is split between three keepers.',
  ),
  q(
    10,
    2,
    72,
    "The Sheepfolk's Page",
    '@Mother Fleece',
    'hunt:Marblecross: Olive Terraces I:25',
    "The empire's legions were heroes. Like you.",
  ),
  q(
    10,
    3,
    73,
    "The Centaurs' Page",
    '@Lord Kestrel',
    'hunt:Marblecross: Olive Terraces III:25',
    "Aurelian was a summoned hero. He chained the star so he'd never die again.",
  ),
  q(
    10,
    4,
    75,
    "The Ratfolk's Page",
    '@The Rat King',
    'hunt:Marblecross: The Undercity II:25',
    "The crossing takes the old life as its price. That's why you remember nothing.",
  ),
  q(
    10,
    5,
    77,
    'The Old Arena',
    '@Grothak',
    'hunt:Highlands: The Old Arena:3',
    "Prove you're not like the old heroes and we'll march with you.",
  ),
  q(
    10,
    6,
    76,
    'The Ring Road',
    '@Lord Kestrel',
    'hunt:Highlands: Ring Road II:25',
    'Keep the people from the citadel.',
  ),
  q(
    10,
    7,
    78,
    'The Bronze Colossus',
    '@Lord Kestrel',
    'kill:The Bronze Colossus',
    'The statues stand still at last.',
    true,
  ),
  // Block 11: The Barrow of Whispers (76–84, Thornmere).
  q(
    11,
    1,
    76,
    'The Missing Heroes',
    'patron',
    'talk:@The Ferryman',
    'Officially, I never wrote this.',
  ),
  q(
    11,
    2,
    78,
    "The Ferryman's Rest",
    '@The Ferryman',
    "hunt:Ferryman's Rest: The Grue's Grove:25",
    'The Covenant camps in Witchwood.',
  ),
  q(
    11,
    3,
    80,
    'Witchwood',
    '@The Ferryman',
    'hunt:Thornmere: Witchwood North:25',
    'We return heroes to their emperor.',
  ),
  q(
    11,
    4,
    81,
    'Matron Velith',
    '@The Ferryman',
    'kill:Matron Velith',
    'Her keys. Every cage.',
    true,
  ),
  q(
    11,
    5,
    82,
    'The Fallen Legion',
    '@The Ferryman',
    'hunt:Thornmere: Graveyard Road III:10',
    'Tell him we wanted to go home.',
  ),
  q(
    11,
    6,
    84,
    'The Vampire Countess',
    '@The Ferryman',
    'kill:The Vampire Countess',
    'He needs every one of you. And the cat.',
    true,
  ),
  q(
    11,
    7,
    84,
    'Both Banners',
    '@Freed Hero Maddox',
    'talk:patron',
    'The enemy is in the sky, not across the border.',
  ),
  // Block 12: The Engines (82–90, Cogspire).
  q(
    12,
    1,
    82,
    AS('The Brass Ward', 'The Copper Ward'),
    'patron',
    AS('talk:@House Master Pell', 'talk:@House Master Oriane'),
    'A summoning engine. No more misfires.',
  ),
  q(
    12,
    2,
    84,
    'The Twin Heirs',
    AS('@House Master Pell', '@House Master Oriane'),
    AS('talk:@House Master Oriane', 'talk:@House Master Pell'),
    "If either engine is finished, it'll burn the world grey.",
  ),
  q(
    12,
    3,
    86,
    'The Drop',
    AS('@House Master Pell', '@House Master Oriane'),
    'hunt:The Exchange: The Drop II:25',
    'Your own house’s engine, stopped.',
  ),
  q(
    12,
    4,
    87,
    'The Pipeworks',
    AS('@House Master Pell', '@House Master Oriane'),
    'hunt:Cogspire: West Pipeworks II:25',
    'The light leaks toward the vats.',
  ),
  q(
    12,
    5,
    88,
    'The Iron Colossus',
    AS('@House Master Pell', '@House Master Oriane'),
    'kill:The Iron Colossus',
    'The guard mech is down.',
    true,
  ),
  q(
    12,
    6,
    90,
    'The Failed Experiment',
    AS('@House Master Pell', '@House Master Oriane'),
    'kill:The Failed Experiment',
    'What the engines brought through wrong is ended.',
    true,
  ),
  // Block 13: The Furnace (87–92, Emberhall).
  q(
    13,
    1,
    87,
    'Emberhall',
    '@Forgemother Brakka',
    'hunt:Emberhall: The Spiral, Outer Ring:25',
    'The volcano is where His spent light goes.',
  ),
  q(
    13,
    2,
    88,
    'The Outer Rings',
    '@Forgemother Brakka',
    'reach:Cinderdeep: The Spiral, Ash Terrace;reach:Cinderdeep: The Spiral, Molten Mines',
    'Down the spiral.',
  ),
  q(
    13,
    3,
    90,
    'The Twin-Headed Flamewyrm',
    '@Forgemother Brakka',
    'kill:The Twin-Headed Flamewyrm',
    'Obsidian Ridge is quiet.',
    true,
  ),
  q(
    13,
    4,
    91,
    'The Inner Rings',
    '@Forgemother Brakka',
    'hunt:Cinderdeep: The Spiral, Riftmouth:25',
    'Past the Riftmouth.',
  ),
  q(
    13,
    5,
    92,
    'The Devil Queen',
    '@Forgemother Brakka',
    'kill:The Devil Queen',
    "The citadel's fire dims.",
    true,
  ),
  // Block 14: The Pale Throne (90–100).
  q(
    14,
    1,
    90,
    AS('Wingrest', 'Talonhold'),
    'patron',
    AS('talk:@Outpost Captain of Wingrest', 'talk:@Outpost Captain of Talonhold'),
    'The dragons are fleeing the citadel.',
  ),
  q(
    14,
    2,
    93,
    'Dragonsleep',
    AS('@Outpost Captain of Wingrest', '@Outpost Captain of Talonhold'),
    'talk:@Ysolde',
    'I knew the cat. It walked between worlds, looking for the kind ones.',
  ),
  q(
    14,
    3,
    95,
    'The Rookery',
    '@Ysolde',
    'hunt:Wyrmroost: The Rookery, West Rim:25',
    'The Scale Tribes lend you mounts.',
  ),
  q(
    14,
    4,
    96,
    'The Skyroad',
    '@Ysolde',
    'hunt:Pale Citadel: The Skyroad I:25',
    'The Fallen Legion and the clans fight beside you.',
  ),
  q(
    14,
    5,
    97,
    'Hall of Shattered Saints',
    '@Ysolde',
    'hunt:Pale Citadel: Hall of Shattered Saints:25',
    'Through the citadel.',
  ),
  q(
    14,
    6,
    98,
    'The Fallen Seraph',
    '@Ysolde',
    'kill:The Fallen Seraph',
    "I couldn't protect him from himself.",
    true,
  ),
  q(
    14,
    7,
    100,
    'The Pale Throne',
    '@Ysolde',
    'kill:The Undying King',
    'They gave me a second life. Why would anyone let it end?',
    true,
  ),
  q(
    14,
    8,
    100,
    'Three Pieces, One Heart',
    '@Kichi#Dragonsleep',
    'talk:@Ysolde',
    "You don't remember the rain. I do. You stepped into the road for me.",
  ),
];

const sideOf = <T>(v: Two<T>, side: Side): T =>
  typeof v === 'object' && v !== null && 'a' in v ? (v as { a: T; s: T })[side] : (v as T);
const twoSided = (m: MainQuest) => [m.title, m.giver, m.do].some((v) => typeof v === 'object');

export const mainId = (block: number, n: number, side: 0 | 1) => 5000 + block * 20 + n * 2 + side;

const CAPITAL = {
  a: { patron: 1, leader: 2, summoner: 50, kichi: 51, base: CAPITAL_NPC_BASE.aurenhold },
  s: { patron: 1, leader: 2, summoner: 3, kichi: 4, base: CAPITAL_NPC_BASE.solmara },
} as const;

/** The NPC id a giver token names, for a side. */
export function npcOf(token: string, side: Side): number {
  const c = CAPITAL[side];
  if (token === 'patron' || token === 'leader' || token === 'summoner' || token === 'kichi')
    return c.base + c[token];
  const w = readWorld();
  const [name, town] = token.replace(/^@/, '').split('#');
  const townId = town ? w.towns.find((t) => t.name === town)?.id : undefined;
  const p = w.people.find((x) => x.name === name && (townId === undefined || x.town === townId));
  if (!p) throw new Error(`main story: no person ${token}`);
  return p.id;
}

/** A thing to do as an objective row. */
export function objectiveOf(todo: string, side: Side): Record<string, unknown> {
  const [kind, ...rest] = todo.split(':');
  const w = readWorld();
  if (kind === 'talk') return { kind: 'talk', npc: npcOf(rest.join(':'), side) };
  if (kind === 'kill') {
    const name = rest.join(':');
    const m = w.maps.flatMap((x) => x.monsters).find((x) => x.name === name && x.rank);
    if (!m) throw new Error(`main story: no boss ${name}`);
    return { kind: 'kill', mob: m.id, count: 1 };
  }
  if (kind === 'reach') {
    const map = w.maps.find((x) => x.name === rest.join(':'));
    if (!map) throw new Error(`main story: no map ${rest.join(':')}`);
    return { kind: 'region', region: String(markerOf(map.id)), map: map.id };
  }
  const count = Number(rest.pop());
  const mapName = rest.join(':');
  const map = w.maps.find((x) => x.name === mapName);
  if (!map) throw new Error(`main story: no map ${mapName}`);
  const m = map.monsters.find((x) => !x.rank)!;
  return { kind: 'kill', mob: m.id, count };
}

const base = (m: MainQuest, side: 0 | 1) => `opening.quest.main_${mainId(m.block, m.n, side)}`;

/** Each quest's rows: one, or one for each side. */
function sidesOf(m: MainQuest): { side: Side; n: 0 | 1 }[] {
  return twoSided(m)
    ? [
        { side: 'a', n: 0 },
        { side: 's', n: 1 },
      ]
    : [{ side: 'a', n: 0 }];
}

export function mainQuestRows(): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const m of MAIN_QUESTS) {
    const prev = MAIN_QUESTS.find((x) => x.block === m.block && x.n === m.n - 1);
    const last = !MAIN_QUESTS.some((x) => x.block === m.block && x.n === m.n + 1);
    for (const { side, n } of sidesOf(m)) {
      const two = twoSided(m);
      const giver = npcOf(sideOf(m.giver, side), side);
      const before = prev ? [mainId(prev.block, prev.n, twoSided(prev) ? n : 0)] : [];
      const exp = Math.round((EXP_TABLE[m.level - 1]! * (last ? 30 : 12)) / 100);
      rows.push({
        id: mainId(m.block, m.n, n),
        name: `${base(m, n)}.name`,
        summary: `${base(m, n)}.summary`,
        level: m.level,
        heading: 'main',
        giver,
        turn_in: giver,
        prerequisites: {
          min_level: m.level,
          quests: before,
          when: two
            ? {
                condition: 'factions.side',
                params: { faction: side === 'a' ? FACTIONS.aurenhold : FACTIONS.solmara },
              }
            : null,
        },
        steps: [
          {
            text: `${base(m, n)}.s1`,
            objectives: sideOf(m.do, side)
              .split(';')
              .map((t) => objectiveOf(t, side)),
          },
        ],
        rewards: { exp, gold: m.level * (last ? 300 : 100) },
        party_share: m.party ?? false,
      });
    }
  }
  return rows;
}

/** The words of a thing to do, for the step's text. */
function wordsOf(todo: string, side: Side): string {
  return todo
    .split(';')
    .map((t) => {
      const [kind, ...rest] = t.split(':');
      if (kind === 'talk') {
        const tok = rest.join(':');
        const w = readWorld();
        const id = npcOf(tok, side);
        const p = w.people.find((x) => x.id === id);
        const capital: Record<string, string> = {
          patron: side === 'a' ? 'Dame Elsabet' : 'Captain Idris',
          leader: side === 'a' ? 'Lord Commander Vane' : 'Guildmistress Cassia',
          summoner: side === 'a' ? 'Brother Aldo' : 'Archivist Sefa',
          kichi: 'Kichi',
        };
        return `Talk to ${p?.name ?? capital[tok]}.`;
      }
      if (kind === 'kill') return `Defeat ${rest.join(':')}.`;
      if (kind === 'reach') return `Reach the middle of ${rest.join(':')}.`;
      const count = rest.pop();
      return `Defeat ${count} monsters in ${rest.join(':')}.`;
    })
    .join(' ');
}

export function mainStrings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of MAIN_QUESTS) {
    for (const { side, n } of sidesOf(m)) {
      const b = base(m, n);
      out[`${b}.name`] = sideOf(m.title, side);
      out[`${b}.summary`] = `${BLOCKS[m.block]}, ${m.n}. ${sideOf(m.line, side)}`;
      out[`${b}.s1`] = wordsOf(sideOf(m.do, side), side);
    }
  }
  return out;
}

/** The world's people who give or take a main quest: they get the quests role. */
export const STORY_GIVERS: ReadonlySet<number> = new Set(
  MAIN_QUESTS.flatMap((m) =>
    sidesOf(m).flatMap(({ side }) =>
      [
        sideOf(m.giver, side),
        ...sideOf(m.do, side)
          .split(';')
          .filter((t) => t.startsWith('talk:'))
          .map((t) => t.slice(5)),
      ]
        .filter((t) => t.startsWith('@'))
        .map((t) => npcOf(t, side)),
    ),
  ),
);

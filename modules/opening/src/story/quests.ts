import { EXP_TABLE } from '../exp.js';
import { BASE_JOBS, ITEMS, MAPS, MOBS, NPCS } from '../ids.js';
import { MOB_SPECS } from '../fields/monsters.js';
import { SPOTS } from '../fields/spots.js';
import { MS, OLD_SIDE } from './ids.js';

/**
 * The island's main quests MS-01 to MS-14 (opening.md B4). Each is a row of `quests.quest`:
 * giver and turn-in, prerequisites, steps of objectives, rewards. An objective that has no NPC
 * to walk to gets a `point`, the middle of its hunting spot, so the pointer arrow aims at the
 * next target (the tutorial pointers of B16).
 *
 * Stand-ins while their features are not built (see the module README): MS-08 says hello by a
 * talk, MS-10 collects Honeycomb for Sunpetal and talks to Wenna for the craft, and the Shell
 * Earring and Heartwood Ring are left out of the rewards. MS-13 kills Hollowbough in the Orchard
 * Heart (G6).
 */

/** The middle of a monster's hunting spot, in pixels: where the pointer aims. */
export function huntPoint(mobId: number): { map: number; x: number; y: number } {
  const m = MOB_SPECS.find((s) => s.id === mobId);
  if (!m) throw new Error(`no island monster ${mobId}`);
  const [x0, y0, x1, y1] = SPOTS[m.map]![m.spot]!;
  return { map: m.map, x: Math.round(((x0 + x1) / 2) * 32), y: Math.round(((y0 + y1) / 2) * 32) };
}

/** One thing to do, as the design words it. */
export type Objective =
  | { talk: number }
  | { kill: number; count: number; hunt?: boolean; at?: Point }
  | { collect: number; count: number; take?: boolean; hunt?: number; at?: Point }
  | { use: number; count: number }
  | { buy: number | null; count: number }
  | { sell: number | null; count: number }
  | { escort: number; to: Point; radius?: number }
  | { event: string; text?: string; at?: Point };

interface Point {
  map: number;
  x: number;
  y: number;
}

export interface Spec {
  n: number;
  level: number;
  giver: number | null;
  turnIn: number | null;
  minLevel?: number;
  /** Quests (by number) that must be done first. */
  after?: number[];
  /** Quests (by id) that must be done first, from another list (a side quest after a main one). */
  afterIds?: number[];
  /** Any of these jobs (the five bases, once the family is picked). */
  jobs?: number[];
  steps: { text: string; objectives: Objective[] }[];
  /** EXP as a percent of the quest level's EXP (opening.md B0). */
  exp: number;
  gold?: number;
  items?: [number, number][];
  questItems?: number[];
  startItems?: [number, number][];
  partyShare?: boolean;
}

const key = (n: number) => `opening.quest.ms${String(n).padStart(2, '0')}`;

const SPECS: Spec[] = [
  {
    n: 1,
    level: 1,
    giver: null,
    turnIn: NPCS.nell,
    steps: [{ text: `${key(1)}.s1`, objectives: [{ talk: NPCS.nell }] }],
    exp: 100,
    items: [[ITEMS.petalTonic, 3]],
  },
  {
    n: 2,
    level: 2,
    giver: NPCS.nell,
    turnIn: NPCS.hobb,
    after: [1],
    steps: [{ text: `${key(2)}.s1`, objectives: [{ talk: NPCS.hobb }] }],
    exp: 60,
    gold: 100,
  },
  {
    n: 3,
    level: 2,
    giver: NPCS.hobb,
    turnIn: NPCS.dorran,
    after: [2],
    steps: [
      {
        text: `${key(3)}.s1`,
        objectives: [{ kill: MOBS.tideSlime, count: 6, hunt: true }],
      },
    ],
    exp: 60,
    gold: 100,
    items: [[ITEMS.fishersCap, 1]],
  },
  {
    n: 4,
    level: 3,
    giver: NPCS.dorran,
    turnIn: NPCS.marta,
    after: [3],
    steps: [
      {
        text: `${key(4)}.s1`,
        objectives: [{ collect: ITEMS.slimeJelly, count: 5, hunt: MOBS.tideSlime }],
      },
    ],
    exp: 50,
    gold: 150,
    items: [[ITEMS.petalTonic, 5]],
  },
  {
    n: 5,
    level: 3,
    giver: NPCS.marta,
    turnIn: NPCS.hobb,
    after: [4],
    steps: [{ text: `${key(5)}.s1`, objectives: [{ collect: ITEMS.fishSkewer, count: 1 }] }],
    exp: 40,
    gold: 100,
  },
  {
    n: 6,
    level: 3,
    giver: NPCS.hobb,
    turnIn: NPCS.hobb,
    after: [5],
    steps: [
      {
        text: `${key(6)}.s1`,
        objectives: [
          { talk: NPCS.corwin },
          { talk: NPCS.ione },
          { talk: NPCS.rusk },
          { talk: NPCS.mags },
          { talk: NPCS.aldo },
        ],
      },
    ],
    exp: 60,
    items: [[ITEMS.lamplightScroll, 2]],
  },
  {
    n: 7,
    level: 4,
    giver: NPCS.hobb,
    turnIn: NPCS.odo,
    after: [6],
    steps: [
      {
        text: `${key(7)}.s1`,
        objectives: [
          { kill: MOBS.bunny, count: 8, hunt: true },
          { kill: MOBS.beetle, count: 6, hunt: true },
        ],
      },
      { text: `${key(7)}.s2`, objectives: [{ use: ITEMS.petalTonic, count: 1 }] },
    ],
    exp: 60,
    gold: 200,
    items: [[ITEMS.petalTonic, 10]],
  },
  {
    n: 8,
    level: 4,
    giver: NPCS.saro,
    turnIn: NPCS.saro,
    after: [7],
    steps: [{ text: `${key(8)}.s1`, objectives: [{ talk: NPCS.saro }] }],
    exp: 30,
    gold: 50,
  },
  {
    n: 9,
    level: 5,
    giver: NPCS.oona,
    turnIn: NPCS.hobb,
    after: [8],
    steps: [
      {
        text: `${key(9)}.s1`,
        objectives: [
          {
            collect: ITEMS.paperPostcard,
            count: 1,
            take: false,
            at: { map: MAPS.post, x: 200, y: 96 },
          },
        ],
      },
    ],
    exp: 50,
    gold: 200,
    questItems: [ITEMS.paperPostcard],
  },
  {
    n: 10,
    level: 5,
    giver: NPCS.wenna,
    turnIn: NPCS.wenna,
    after: [9],
    steps: [
      {
        text: `${key(10)}.s1`,
        objectives: [{ collect: ITEMS.honeycomb, count: 6, hunt: MOBS.bee }],
      },
      { text: `${key(10)}.s2`, objectives: [{ talk: NPCS.wenna }] },
    ],
    exp: 50,
    gold: 200,
  },
  {
    n: 11,
    level: 6,
    giver: NPCS.gus,
    turnIn: NPCS.gus,
    minLevel: 6,
    after: [10],
    partyShare: true,
    steps: [
      {
        text: `${key(11)}.s1`,
        objectives: [
          { kill: MOBS.caveRat, count: 10, hunt: true },
          { kill: MOBS.caveBat, count: 8, hunt: true },
          { kill: MOBS.gnawtooth, count: 1, hunt: true },
        ],
      },
    ],
    exp: 80,
    gold: 400,
    items: [[ITEMS.oilskinGloves, 1]],
  },
  {
    n: 12,
    level: 8,
    giver: NPCS.liesl,
    turnIn: null,
    minLevel: 8,
    after: [11],
    steps: [
      {
        text: `${key(12)}.s1`,
        objectives: [
          { kill: MOBS.ashSlime, count: 10, hunt: true },
          { collect: ITEMS.greyAsh, count: 5, hunt: MOBS.ashSlime },
        ],
      },
      { text: `${key(12)}.s2`, objectives: [{ talk: NPCS.aldo }] },
    ],
    exp: 60,
    gold: 500,
  },
  {
    n: 13,
    level: 9,
    giver: NPCS.liesl,
    turnIn: NPCS.liesl,
    minLevel: 9,
    after: [12],
    partyShare: true,
    steps: [
      {
        text: `${key(13)}.s1`,
        // Hollowbough is in the Orchard Heart (G6); the arrow points at the door in the Hollow.
        objectives: [
          { kill: MOBS.hollowbough, count: 1, at: { map: MAPS.orchard, x: 2384, y: 480 } },
        ],
      },
    ],
    // Design B4 says 100 percent. With every other quest as written that makes quests 72
    // percent of the EXP of levels 1 to 10 (C11 says 50), so the boss pays 30 percent in EXP and
    // keeps its ring; its gold is 500, not 1,000, so levels 1 to 10 pay about 4,200 gold in
    // all (C8: 3,200 an hour for 1.3 hours) (G20).
    exp: 30,
    gold: 500,
  },
  {
    n: 14,
    level: 10,
    giver: null,
    turnIn: null,
    minLevel: 10,
    after: [6],
    jobs: Object.values(BASE_JOBS),
    steps: [{ text: `${key(14)}.s1`, objectives: [{ event: 'kichi-speaks' }] }],
    exp: 0,
    items: [[ITEMS.kichiBell, 1]],
  },
];

/**
 * Block 0, "Second Chance" (the Project's main-story-questline.md, 19 November): the island's
 * main story, 15 quests from waking on the beach (level 1) to the kingdom choice (level 7).
 * Number d of the doc is quest MS(d), and 14 and 15 are MS(15) and MS(16): MS(14) stays Kichi's
 * Bell. The island's earlier main quests are side quests now (`OLD_SIDE`). Stand-ins: the
 * Captain's crates are a talk (no carry objective yet), the Market Stall sells and buys at any shop, the pier's
 * crabs are tide slimes (no crab on the island), the big bunnies are the meadow's bunnies (the Big
 * Bun is a level-7 field boss), and Old Maren's ledger is Oona's post office.
 */
const b0 = (d: number) => `opening.quest.b0_${String(d).padStart(2, '0')}`;
export const B0_ID = (d: number): number => MS(d <= 13 ? d : d + 1);

const B0: (Spec & { d: number })[] = [
  {
    d: 1,
    n: 1,
    level: 1,
    giver: null,
    turnIn: NPCS.teague,
    steps: [{ text: `${b0(1)}.s1`, objectives: [{ talk: NPCS.teague }] }],
    exp: 100,
    items: [[ITEMS.petalTonic, 3]],
  },
  {
    d: 2,
    n: 2,
    level: 1,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    steps: [{ text: `${b0(2)}.s1`, objectives: [{ talk: NPCS.nell }] }],
    exp: 60,
    gold: 50,
  },
  {
    d: 3,
    n: 3,
    level: 1,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    steps: [{ text: `${b0(3)}.s1`, objectives: [{ kill: MOBS.snail, count: 10, hunt: true }] }],
    exp: 60,
    gold: 100,
  },
  {
    d: 4,
    n: 4,
    level: 2,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    startItems: [[ITEMS.petalTonic, 1]],
    steps: [
      {
        text: `${b0(4)}.s1`,
        objectives: [{ talk: NPCS.mags }, { use: ITEMS.petalTonic, count: 1 }],
      },
    ],
    exp: 50,
    gold: 100,
  },
  {
    d: 5,
    n: 5,
    level: 2,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    steps: [{ text: `${b0(5)}.s1`, objectives: [{ kill: MOBS.tideSlime, count: 8, hunt: true }] }],
    exp: 50,
    gold: 150,
  },
  {
    d: 6,
    n: 6,
    level: 3,
    giver: NPCS.nell,
    turnIn: NPCS.nell,
    partyShare: true,
    steps: [{ text: `${b0(6)}.s1`, objectives: [{ kill: MOBS.bunny, count: 15, hunt: true }] }],
    exp: 60,
    gold: 200,
  },
  {
    d: 7,
    n: 7,
    level: 3,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    steps: [
      {
        text: `${b0(7)}.s1`,
        objectives: [
          { sell: null, count: 5 },
          { buy: null, count: 1 },
        ],
      },
    ],
    exp: 40,
    gold: 300,
  },
  {
    d: 8,
    n: 8,
    level: 4,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    steps: [{ text: `${b0(8)}.s1`, objectives: [{ talk: NPCS.oona }] }],
    exp: 40,
    gold: 100,
  },
  {
    d: 9,
    n: 9,
    level: 4,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    partyShare: true,
    steps: [{ text: `${b0(9)}.s1`, objectives: [{ kill: MOBS.caveRat, count: 10, hunt: true }] }],
    exp: 60,
    gold: 200,
  },
  {
    d: 10,
    n: 10,
    level: 5,
    giver: NPCS.oona,
    turnIn: NPCS.oona,
    steps: [{ text: `${b0(10)}.s1`, objectives: [{ talk: NPCS.teague }] }],
    exp: 40,
    gold: 150,
  },
  {
    d: 11,
    n: 11,
    level: 5,
    giver: NPCS.oona,
    turnIn: NPCS.oona,
    steps: [{ text: `${b0(11)}.s1`, objectives: [{ talk: NPCS.ione }] }],
    exp: 40,
    gold: 150,
  },
  {
    d: 12,
    n: 12,
    level: 6,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    steps: [{ text: `${b0(12)}.s1`, objectives: [{ talk: NPCS.elsabet }, { talk: NPCS.idris }] }],
    exp: 50,
    gold: 200,
  },
  {
    d: 13,
    n: 13,
    level: 6,
    giver: NPCS.elsabet,
    turnIn: NPCS.elsabet,
    steps: [
      { text: `${b0(13)}.s1`, objectives: [{ kill: MOBS.tideSlime, count: 12, hunt: true }] },
    ],
    exp: 60,
    gold: 300,
  },
  {
    d: 14,
    n: 14,
    level: 7,
    giver: NPCS.idris,
    turnIn: NPCS.idris,
    steps: [{ text: `${b0(14)}.s1`, objectives: [{ talk: NPCS.dorran }] }],
    exp: 60,
    gold: 300,
  },
  {
    d: 15,
    n: 15,
    level: 7,
    giver: NPCS.teague,
    turnIn: NPCS.teague,
    steps: [{ text: `${b0(15)}.s1`, objectives: [{ talk: NPCS.teague }] }],
    exp: 80,
    gold: 500,
  },
];

/** Block 0's words: name, summary (the doc's key line) and step. */
export const B0_TEXT: Record<number, [string, string, string]> = {
  1: [
    'Washed Ashore',
    'Another one. Welcome to your second chance.',
    'Follow the cat to Tidewick and find Harbourmaster Teague.',
  ],
  2: [
    'The Washed-Up Ones',
    'No memory? None of you ever have.',
    'Take the dropped net back to Nell.',
  ],
  3: [
    'Sea Legs',
    "You fight like you've done it before. Funny, that.",
    'Clear 10 snails off the drying racks.',
  ],
  4: [
    'A Bed and a Bowl',
    "First night's free for the washed-up.",
    'Rent a bed from Mags and drink a Petal Tonic.',
  ],
  5: [
    'What the Tide Brings',
    'None of you ever comes back for them.',
    'Search the tideline: clear 8 tide slimes off the belongings.',
  ],
  6: [
    'Strength in Numbers',
    'Heroes in twos come home in twos.',
    'Form a party and clear 15 bunnies in the meadow.',
  ],
  7: [
    'The Market Stall',
    "Gold's the same in every world. Probably.",
    'Sell five things at a shop, buy something, then tell Teague.',
  ],
  8: [
    'Letters Home',
    "Even if there's no one to send it to.",
    'Write a letter and post it with Oona, and add a friend.',
  ],
  9: ["Kichi's Errand", 'Not yet.', 'Follow Kichi into Mossy Cave and clear 10 cave rats.'],
  10: [
    'The Lighthouse',
    'Hundreds. Always at dawn.',
    "Read Oona's ledger of washed-up heroes, then ask Teague about it.",
  ],
  11: [
    'Strange Stars',
    'They called it the Lantern.',
    'Chart the stars with Ione. One is missing from every old chart.',
  ],
  12: [
    'Two Ships',
    'You were summoned. The circle misfired. Again.',
    'Meet Dame Elsabet and Captain Idris at the harbour.',
  ],
  13: [
    "The Knight's Story",
    'Light must be guarded, or it is stolen.',
    'Guard the pier: clear 12 tide slimes.',
  ],
  14: [
    "The Captain's Story",
    'Light must be shared, or it rots in a box.',
    "Haul crates for Idris's crew with Dorran.",
  ],
  15: [
    'Answer the Summons',
    'Your ship will wait as long as you need. You only leave once.',
    'Tell Teague which kingdom you answer: Aurenhold or Solmara.',
  ],
};

/** The quest rows (`quests.quest`): Block 0, Kichi's Bell (MS-14), and the old ones as side. */
export function questRows(): Record<string, unknown>[] {
  return [
    ...B0.map((s) => ({
      ...questRow(s, B0_ID(s.d), b0(s.d), 'main', (n) => B0_ID(n)),
      prerequisites: {
        min_level: s.level,
        quests: s.d > 1 ? [B0_ID(s.d - 1)] : [],
        jobs: [],
      },
    })),
    ...SPECS.filter((s) => s.n === 14).map((s) =>
      questRow(s, MS(s.n), `opening.quest.ms14`, 'main', MS),
    ),
    ...SPECS.filter((s) => s.n >= 2 && s.n <= 13).map((s) =>
      questRow(
        { ...s, after: (s.after ?? []).filter((n) => n >= 2) },
        OLD_SIDE(s.n),
        `opening.quest.ms${String(s.n).padStart(2, '0')}`,
        'side',
        OLD_SIDE,
      ),
    ),
  ];
}

export function b0Strings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [d, [name, line, step]] of Object.entries(B0_TEXT)) {
    const b = b0(Number(d));
    out[`${b}.name`] = name;
    out[`${b}.summary`] = line;
    out[`${b}.s1`] = step;
  }
  return out;
}

/** One quest row from its spec: `id` its id, `base` its text keys' start, `after` the ids of its numbers. */
export function questRow(
  s: Spec,
  id: number,
  base: string,
  heading: string,
  after: (n: number) => number,
): Record<string, unknown> {
  const objective = (o: Objective) => {
    if ('talk' in o) return { kind: 'talk', npc: o.talk };
    if ('escort' in o)
      return { kind: 'escort', npc: o.escort, point: o.to, radius: o.radius ?? 64 };
    if ('kill' in o) {
      return {
        kind: 'kill',
        mob: o.kill,
        count: o.count,
        point: o.at ?? (o.hunt ? huntPoint(o.kill) : null),
      };
    }
    if ('collect' in o) {
      return {
        kind: 'collect',
        item: o.collect,
        count: o.count,
        take: o.take ?? true,
        point: o.at ?? (o.hunt !== undefined ? huntPoint(o.hunt) : null),
      };
    }
    if ('use' in o) return { kind: 'use', item: o.use, count: o.count };
    if ('buy' in o) return { kind: 'buy', item: o.buy, count: o.count };
    if ('sell' in o) return { kind: 'sell', item: o.sell, count: o.count };
    return { kind: 'event', key: o.event, text: o.text ?? '', point: o.at ?? null };
  };
  return {
    id,
    name: `${base}.name`,
    summary: `${base}.summary`,
    level: s.level,
    heading,
    giver: s.giver,
    turn_in: s.turnIn,
    prerequisites: {
      min_level: s.minLevel ?? 0,
      quests: [...(s.after ?? []).map(after), ...(s.afterIds ?? [])],
      jobs: s.jobs ?? [],
    },
    steps: s.steps.map((st) => ({ text: st.text, objectives: st.objectives.map(objective) })),
    start_items: (s.startItems ?? []).map(([item, quantity]) => ({ item, quantity })),
    quest_items: s.questItems ?? [],
    rewards: {
      exp: Math.round((EXP_TABLE[s.level - 1]! * s.exp) / 100),
      gold: s.gold ?? 0,
      items: (s.items ?? []).map(([item, quantity]) => ({ item, quantity })),
      choices: [],
      effects: [],
    },
    repeat: 'once',
    party_share: s.partyShare ?? false,
  };
}

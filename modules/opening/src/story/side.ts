import { ITEMS, MAPS, MOBS, NPCS } from '../ids.js';
import { CAVE_FALL } from '../isle/maps/cave.js';
import { HOLLOW_GAP } from '../isle/maps/meadow.js';
import { HUM_STONES } from '../isle/maps/ruins.js';
import { SECRET_PLACES } from '../isle/maps/secrets.js';
import { px } from '../tidewick/build.js';
import { dress } from '../tidewick/people.js';
import { MS, OLD_SIDE, SQ } from './ids.js';
import { questRow, type Spec } from './quests.js';

/**
 * The island's side quests SQ-I1 to SQ-I12 (opening.md B12 and A4b) and the island's secrets:
 * the three hidden doors (Smugglers' Cove, Glowmoss Grotto, Kichi's Hollow) with their chests,
 * the message bottle on the beach, the humming stones, the marsh reeds, the cushion in the
 * Hollow, and Tilly, whom SQ-I4 asks the player to lead out of the cave (an escort, B7.1b).
 *
 * Map events take 7600 to 7699. A door is an action spot with two pages: the words it says
 * while shut, then the transfer once its condition holds (the higher page wins).
 */

const key = (n: number) => `opening.quest.sq${String(n).padStart(2, '0')}`;
const T = (x: number, y: number) => ({ x: px(x), y: px(y) });
const at = (map: number, x: number, y: number) => ({ map, x: px(x), y: px(y) });

/** Where the bottle lies: on the east sand above the tide line. */
export const BOTTLE_AT = [68.5, 43.5] as const;
/** The gap in the rocks behind the wreck at Wreck Point. */
export const WRECK_GAP = [24.5, 43.4] as const;
/** Where Tilly is found: the back tunnel between the Glowpool and Gnawers' Den. */
export const TILLY_AT = [36.5, 19.5] as const;
/** Where Tilly is safe: the cave's mouth. */
export const TILLY_GOAL = [36.5, 57.5] as const;
/** The reed clumps at the marsh pools' edges (SQ-I9). */
export const REEDS = [
  [63.5, 55.5],
  [76.5, 55.5],
  [70.5, 51.5],
  [13.5, 56.5],
  [27.5, 56.5],
  [20.5, 50.5],
  [45.5, 12.5],
  [58.5, 12.5],
  [52.5, 8.5],
  [52.5, 16.5],
] as const;
/** Where a door sends you back to in the open world, beside the door. */
export const SECRET_RETURNS = {
  cove: [24.5, 41.5],
  grotto: [19.5, 31.5],
  hollow: [15.5, 12],
} as const;

const SPECS: Spec[] = [
  {
    n: 1,
    level: 2,
    giver: NPCS.pim,
    turnIn: NPCS.pim,
    minLevel: 2,
    steps: [
      {
        text: `${key(1)}.s1`,
        objectives: [{ collect: ITEMS.shinyPebble, count: 5, hunt: MOBS.snail }],
      },
    ],
    exp: 40,
    gold: 150,
    items: [[ITEMS.pebbleCharm, 1]],
  },
  {
    n: 2,
    level: 3,
    giver: NPCS.odo,
    turnIn: NPCS.odo,
    minLevel: 3,
    steps: [
      {
        text: `${key(2)}.s1`,
        objectives: [
          { kill: MOBS.bunny, count: 12, hunt: true },
          { kill: MOBS.petalSlime, count: 6, hunt: true },
        ],
      },
    ],
    exp: 40,
    gold: 200,
    items: [[ITEMS.strawHat, 1]],
  },
  {
    n: 3,
    level: 5,
    giver: NPCS.oona,
    turnIn: NPCS.oona,
    minLevel: 5,
    // Oona gives the candles; Ione, at the lighthouse, takes them and sends a star chart back
    // (her tip does it: sideGate).
    startItems: [[ITEMS.lighthouseCandles, 1]],
    questItems: [ITEMS.lighthouseCandles, ITEMS.starChart],
    steps: [
      { text: `${key(3)}.s1`, objectives: [{ event: 'candles', text: `${key(3)}.candles` }] },
      { text: `${key(3)}.s2`, objectives: [{ collect: ITEMS.starChart, count: 1 }] },
    ],
    exp: 40,
    gold: 250,
    items: [[ITEMS.dewdropTonic, 5]],
  },
  {
    n: 4,
    level: 7,
    giver: NPCS.gus,
    turnIn: NPCS.gus,
    minLevel: 7,
    afterIds: [OLD_SIDE(11)],
    steps: [
      {
        text: `${key(4)}.s1`,
        objectives: [{ talk: NPCS.tilly }],
      },
      {
        text: `${key(4)}.s2`,
        objectives: [
          { escort: NPCS.tilly, to: at(MAPS.cave, TILLY_GOAL[0], TILLY_GOAL[1]), radius: 96 },
        ],
      },
      { text: `${key(4)}.s3`, objectives: [{ talk: NPCS.gus }] },
    ],
    exp: 60,
    gold: 400,
    items: [[ITEMS.tillysLantern, 1]],
  },
  {
    n: 5,
    level: 2,
    giver: NPCS.abel,
    turnIn: NPCS.abel,
    minLevel: 2,
    steps: [
      {
        text: `${key(5)}.s1`,
        objectives: [
          {
            collect: ITEMS.messageBottle,
            count: 1,
            at: at(MAPS.beach, BOTTLE_AT[0], BOTTLE_AT[1]),
          },
        ],
      },
    ],
    exp: 40,
    gold: 150,
  },
  {
    n: 6,
    level: 3,
    giver: NPCS.rusk,
    turnIn: NPCS.rusk,
    minLevel: 3,
    steps: [
      {
        text: `${key(6)}.s1`,
        objectives: [{ collect: ITEMS.gullFeather, count: 10, hunt: MOBS.cliffGull }],
      },
    ],
    exp: 40,
    gold: 200,
    items: [[ITEMS.woodenArrow, 30]],
  },
  {
    n: 7,
    level: 4,
    giver: NPCS.odo,
    turnIn: NPCS.odo,
    minLevel: 4,
    afterIds: [SQ(2)],
    steps: [
      {
        text: `${key(7)}.s1`,
        objectives: [
          { kill: MOBS.piglet, count: 10, hunt: true },
          { kill: MOBS.crow, count: 6, hunt: true },
        ],
      },
    ],
    exp: 40,
    gold: 250,
    items: [[ITEMS.farmhandGloves, 1]],
  },
  {
    n: 8,
    level: 6,
    giver: NPCS.odo,
    turnIn: NPCS.odo,
    minLevel: 6,
    afterIds: [SQ(7)],
    partyShare: true,
    steps: [{ text: `${key(8)}.s1`, objectives: [{ kill: MOBS.bigSow, count: 1, hunt: true }] }],
    exp: 50,
    gold: 400,
    items: [[ITEMS.brambleHat, 1]],
  },
  {
    n: 9,
    level: 6,
    giver: NPCS.saro,
    turnIn: NPCS.saro,
    minLevel: 6,
    steps: [
      {
        text: `${key(9)}.s1`,
        objectives: [
          {
            collect: ITEMS.marshReed,
            count: 8,
            at: at(MAPS.marsh, REEDS[0][0], REEDS[0][1]),
          },
        ],
      },
    ],
    exp: 40,
    gold: 300,
  },
  {
    n: 10,
    level: 9,
    giver: NPCS.aldo,
    turnIn: NPCS.aldo,
    minLevel: 9,
    steps: [
      {
        text: `${key(10)}.s1`,
        objectives: HUM_STONES.map(([x, y], i) => ({
          event: `stone-${i + 1}`,
          text: `${key(10)}.stone${i + 1}`,
          at: at(MAPS.ruins, x, y),
        })),
      },
    ],
    exp: 50,
    gold: 500,
    items: [[ITEMS.scholarsBookmark, 1]],
  },
  {
    n: 11,
    level: 9,
    giver: NPCS.aldo,
    turnIn: NPCS.aldo,
    minLevel: 9,
    afterIds: [SQ(10)],
    steps: [
      {
        text: `${key(11)}.s1`,
        objectives: [{ collect: ITEMS.watchersEye, count: 1, hunt: MOBS.greyWatcher }],
      },
    ],
    exp: 60,
    gold: 700,
    items: [[ITEMS.greyGlassRing, 1]],
  },
  {
    n: 12,
    level: 10,
    giver: NPCS.kichi,
    turnIn: null,
    minLevel: 10,
    afterIds: [MS(14)],
    steps: [
      {
        text: `${key(12)}.s1`,
        objectives: [
          {
            event: 'cushion',
            at: at(MAPS.hollow, SECRET_PLACES.hollow.cushion[0], SECRET_PLACES.hollow.cushion[1]),
          },
        ],
      },
    ],
    exp: 20,
  },
];

/** The side quest rows (`quests.quest`), SQ-I1 to SQ-I12. */
export function sideQuestRows(): Record<string, unknown>[] {
  return SPECS.map((s) => questRow(s, SQ(s.n), key(s.n), 'side', SQ));
}

/**
 * A teacher runs a tip (E2) in place of the talk window, so a teacher's side quests are offered
 * and handed in by its tip: one that is ready is handed in, one that is open is offered.
 */
export function sideGate(teacher: number): Cmd[] {
  const out: Cmd[] = [];
  const iff = (cond: unknown, body: Cmd[]) => [
    c('events.if', { condition: { kind: 'condition', when: cond } }),
    ...body.map((x) => ({ ...x, indent: x.indent + 1 })),
    c('events.end'),
  ];
  // SQ-I3: Ione takes Oona's candles and gives the star chart to carry back.
  if (teacher === NPCS.ione) {
    out.push(
      ...iff(quest(3, 'going', 1), [
        talk(`${key(3)}.ione`),
        c('inventory.give', { item: ITEMS.starChart, quantity: 1 }),
        c('quests.advance', { quest: SQ(3), key: 'candles', amount: 1 }),
        c('events.exit'),
      ]),
    );
  }
  for (const s of SPECS.filter((x) => x.giver === teacher)) {
    const id = SQ(s.n);
    out.push(
      ...iff(quest(s.n, 'ready'), [
        talk(`${key(s.n)}.done`),
        c('quests.complete', { quest: id }),
        c('events.exit'),
      ]),
      ...iff(quest(s.n, 'available'), [
        talk(`${key(s.n)}.offer`),
        c('events.choices', {
          choices: ['opening.event.choice.take', 'opening.event.choice.later'],
          cancel: 1,
          text: '',
          speaker: 'self',
          name: '',
        }),
        c('events.when', { index: 0 }),
        c('quests.start', { quest: id }, 1),
        talk(`${key(s.n)}.taken`, 1),
        c('events.when', { index: 1 }),
        talk('opening.event.choice.later.ok', 1),
        c('events.end'),
        c('events.exit'),
      ]),
    );
  }
  return out;
}

// ---------------------------------------------------------------- Tilly

/** Tilly, Gus's niece: found in the back tunnel while SQ-I4's first step is going. */
export function tillyRows(): { npc: Record<string, unknown>; placement: Record<string, unknown> } {
  return {
    npc: {
      id: NPCS.tilly,
      name: 'opening.npc.tilly',
      sprite: dress({
        body: 'female',
        hair: 'hair_bob',
        hairColour: 'carrot',
        torso: 'torso_clothes_longsleeve',
        torsoColour: 'sky',
        legsColour: 'brown',
      }),
      greeting: 'opening.npc.tilly.hi',
      // She keeps up with the player and the bats go for her (B7.1b).
      escort: { mode: 'follow', speed: 90, follow_distance: 48, hp: 260, defense: 6 },
    },
    placement: {
      id: NPCS.tilly,
      npc: NPCS.tilly,
      map: MAPS.cave,
      x: px(TILLY_AT[0]),
      y: px(TILLY_AT[1]),
      facing: 'down',
      show_if: { condition: 'quests.state', params: { quest: SQ(4), state: 'going', step: 1 } },
    },
  };
}

/** Kichi in her Hollow, by the cushion, once she has spoken (MS-14); she offers SQ-I12. */
export function hollowKichiPlacement(kichi: number): Record<string, unknown> {
  const [x, y] = SECRET_PLACES.hollow.cushion;
  return {
    id: 1180,
    npc: kichi,
    map: MAPS.hollow,
    x: px(x + 1.5),
    y: px(y + 0.4),
    facing: 'left',
    show_if: { condition: 'quests.state', params: { quest: MS(14), state: 'complete' } },
  };
}

// ---------------------------------------------------------------- the events

type Cmd = { command: string; params: Record<string, unknown>; indent: number };
const c = (command: string, params: Record<string, unknown> = {}, indent = 0): Cmd => ({
  command,
  params,
  indent,
});
const say = (text: string, indent = 0) =>
  c('events.show-text', { pages: [text], speaker: 'none', name: '' }, indent);
/** Words the NPC says, beside its face. */
const talk = (text: string, indent = 0) =>
  c('events.show-text', { pages: [text], speaker: 'self', name: '' }, indent);
const go = (map: number, x: number, y: number) => c('events.transfer', { map, ...T(x, y) });
const quest = (n: number, state: string, step?: number) => ({
  condition: 'quests.state',
  params: { quest: SQ(n), state, ...(step === undefined ? {} : { step }) },
});

export const SIDE_EVENTS = {
  bottle: 7601,
  wreckGap: 7602,
  coveBack: 7603,
  coveChest: 7604,
  fall: 7605,
  grottoBack: 7606,
  grottoChest: 7607,
  hollowGap: 7608,
  hollowBack: 7609,
  hollowChest: 7610,
  cushion: 7611,
  /** The three humming stones: 7612 to 7614. */
  stones: 7612,
  /** The reed clumps: 7620 to 7629. */
  reeds: 7620,
} as const;

const OBJECT = (set: string, name: string) => `object:${set}/${name}`;

/** The side quests' and secrets' map events and pages (`events.event`, `events.page`). */
export function sideEventRows(): {
  events: Record<string, unknown>[];
  pages: Record<string, unknown>[];
} {
  const events: Record<string, unknown>[] = [];
  const pages: Record<string, unknown>[] = [];
  const ev = (id: number, map: number, [x, y]: readonly [number, number], name = '') =>
    events.push({ id, name, map, x: px(x), y: px(y), size: 32, self_scope: 'player' });
  const pg = (event: number, page: number, p: Record<string, unknown>) =>
    pages.push({
      id: event * 10 + page,
      event,
      page,
      conditions: {},
      look: '',
      solid: false,
      priority: 'below',
      trigger: 'none',
      runs_for: 'player',
      range: 0,
      commands: [],
      ...p,
    });
  const action = (range = 48) => ({ trigger: 'action', range });
  /** A door: words while shut; the way through once `open` holds. */
  const door = (
    id: number,
    map: number,
    spot: readonly [number, number],
    shut: string,
    open: Record<string, unknown>,
    to: [number, number, number],
  ) => {
    ev(id, map, spot, 'opening.event.secret');
    pg(id, 1, { ...action(56), commands: [say(shut)] });
    pg(id, 2, { ...action(56), conditions: { when: open }, commands: [go(...to)] });
  };
  /** The way back: stepping on the spot. */
  const back = (
    id: number,
    map: number,
    spot: readonly [number, number],
    to: [number, number, number],
  ) => {
    ev(id, map, spot);
    pg(id, 1, { trigger: 'touch', commands: [go(...to)] });
  };
  /** A chest that opens once for each player and gives `item`. */
  const chest = (
    id: number,
    map: number,
    spot: readonly [number, number],
    item: number,
    text: string,
  ) => {
    ev(id, map, spot, 'opening.event.chest');
    pg(id, 1, {
      ...action(56),
      look: OBJECT('opening-objects', 'chest'),
      solid: true,
      priority: 'same',
      commands: [
        c('inventory.give', { item, quantity: 1 }),
        c('events.self-switch', { letter: 'A', on: true }),
        say(text),
      ],
    });
    pg(id, 2, {
      conditions: { self_switch: 'A' },
      look: OBJECT('opening-objects', 'chest-open'),
      solid: true,
      priority: 'same',
    });
  };

  // The bottle (SQ-I5): it lies on the sand while the quest wants it and the player has none.
  ev(SIDE_EVENTS.bottle, MAPS.beach, BOTTLE_AT, 'opening.event.bottle');
  pg(SIDE_EVENTS.bottle, 1, {});
  pg(SIDE_EVENTS.bottle, 2, {
    ...action(48),
    conditions: {
      when: {
        all: [
          quest(5, 'going'),
          { not: { condition: 'inventory.has', params: { item: ITEMS.messageBottle } } },
        ],
      },
    },
    look: OBJECT('isle-objects', 'conch'),
    commands: [
      c('inventory.give', { item: ITEMS.messageBottle, quantity: 1 }),
      say('opening.event.bottle.found'),
    ],
  });

  // Smugglers' Cove: open once SQ-I5 is taken.
  const coveIn = SECRET_PLACES.cove.arrive;
  door(
    SIDE_EVENTS.wreckGap,
    MAPS.beach,
    WRECK_GAP,
    'opening.event.cove.shut',
    { any: [quest(5, 'going'), quest(5, 'complete')] },
    [MAPS.cove, coveIn[0], coveIn[1]],
  );
  back(SIDE_EVENTS.coveBack, MAPS.cove, SECRET_PLACES.cove.back, [
    MAPS.beach,
    ...SECRET_RETURNS.cove,
  ]);
  chest(
    SIDE_EVENTS.coveChest,
    MAPS.cove,
    SECRET_PLACES.cove.chest,
    ITEMS.smugglersCompass,
    'opening.event.cove.chest',
  );

  // Glowmoss Grotto: behind the fall, with Tilly's Lantern (SQ-I4 done).
  const grottoIn = SECRET_PLACES.grotto.arrive;
  door(SIDE_EVENTS.fall, MAPS.cave, CAVE_FALL, 'opening.event.grotto.shut', quest(4, 'complete'), [
    MAPS.grotto,
    grottoIn[0],
    grottoIn[1],
  ]);
  back(SIDE_EVENTS.grottoBack, MAPS.grotto, SECRET_PLACES.grotto.back, [
    MAPS.cave,
    ...SECRET_RETURNS.grotto,
  ]);
  chest(
    SIDE_EVENTS.grottoChest,
    MAPS.grotto,
    SECRET_PLACES.grotto.chest,
    ITEMS.glowmossCharm,
    'opening.event.grotto.chest',
  );

  // Kichi's Hollow: the loose board, once Kichi has spoken (MS-14).
  const hollowIn = SECRET_PLACES.hollow.arrive;
  door(
    SIDE_EVENTS.hollowGap,
    MAPS.meadow,
    HOLLOW_GAP,
    'opening.event.hollow.shut',
    { condition: 'quests.state', params: { quest: MS(14), state: 'complete' } },
    [MAPS.hollow, hollowIn[0], hollowIn[1]],
  );
  back(SIDE_EVENTS.hollowBack, MAPS.hollow, SECRET_PLACES.hollow.back, [
    MAPS.meadow,
    ...SECRET_RETURNS.hollow,
  ]);
  chest(
    SIDE_EVENTS.hollowChest,
    MAPS.hollow,
    SECRET_PLACES.hollow.chest,
    ITEMS.catsCushion,
    'opening.event.hollow.chest',
  );

  // The cushion (SQ-I12): sitting on it with the quest going is the step.
  ev(SIDE_EVENTS.cushion, MAPS.hollow, SECRET_PLACES.hollow.cushion, 'opening.event.cushion');
  pg(SIDE_EVENTS.cushion, 1, { ...action(48), commands: [say('opening.event.cushion.look')] });
  pg(SIDE_EVENTS.cushion, 2, {
    ...action(48),
    conditions: { when: quest(12, 'going') },
    commands: [
      say('opening.event.cushion.sit'),
      c('quests.advance', { quest: SQ(12), key: 'cushion', amount: 1 }),
    ],
  });

  // The humming stones (SQ-I10): each reads its line of the old story once the quest is going.
  HUM_STONES.forEach((spot, i) => {
    const id = SIDE_EVENTS.stones + i;
    ev(id, MAPS.ruins, spot, 'opening.event.stone');
    pg(id, 1, { ...action(56), commands: [say('opening.event.stone.look')] });
    pg(id, 2, {
      ...action(56),
      conditions: { when: quest(10, 'going') },
      commands: [
        say(`opening.event.stone.${i + 1}`),
        c('quests.advance', { quest: SQ(10), key: `stone-${i + 1}`, amount: 1 }),
      ],
    });
  });

  // The reeds (SQ-I9): each clump gives one reed to each player while the quest is going.
  REEDS.forEach((spot, i) => {
    const id = SIDE_EVENTS.reeds + i;
    ev(id, MAPS.marsh, spot, 'opening.event.reed');
    pg(id, 1, {});
    pg(id, 2, {
      ...action(48),
      conditions: { when: quest(9, 'going') },
      look: OBJECT('isle-objects', 'fern'),
      commands: [
        c('inventory.give', { item: ITEMS.marshReed, quantity: 1 }),
        c('events.self-switch', { letter: 'A', on: true }),
        say('opening.event.reed.cut'),
      ],
    });
    pg(id, 3, { conditions: { self_switch: 'A' } });
  });

  return { events, pages };
}

/** The items the side quests and secrets give. */
export const SIDE_GEAR = [
  { id: ITEMS.pebbleCharm, key: 'pebble_charm', equip: 'earring', level: 2, stats: [['avoid', 2]] },
  {
    id: ITEMS.tillysLantern,
    key: 'tillys_lantern',
    equip: 'necklace',
    level: 7,
    stats: [
      ['max_hp', 15],
      ['max_mp', 15],
    ],
  },
  {
    id: ITEMS.smugglersCompass,
    key: 'smugglers_compass',
    equip: 'ring',
    level: 4,
    stats: [['finesse', 2]],
  },
  {
    id: ITEMS.glowmossCharm,
    key: 'glowmoss_charm',
    equip: 'earring',
    level: 7,
    stats: [['spirit', 2]],
  },
  {
    id: ITEMS.farmhandGloves,
    key: 'farmhand_gloves',
    equip: 'gloves',
    level: 4,
    stats: [
      ['defense', 1],
      ['max_hp', 5],
    ],
  },
  {
    id: ITEMS.brambleHat,
    key: 'bramble_hat',
    equip: 'hat',
    level: 6,
    stats: [
      ['defense', 3],
      ['avoid', 2],
    ],
  },
  {
    id: ITEMS.scholarsBookmark,
    key: 'scholars_bookmark',
    equip: 'earring',
    level: 9,
    stats: [
      ['max_mp', 20],
      ['magic_defense', 2],
    ],
  },
  {
    id: ITEMS.greyGlassRing,
    key: 'grey_glass_ring',
    equip: 'ring',
    level: 9,
    stats: [
      ['magic_defense', 3],
      ['max_hp', 15],
    ],
  },
] as const;

/** The gear rows of `SIDE_GEAR`: island gear, no class, no scroll slots, nobody sells it. */
export function sideItemRows(): Record<string, unknown>[] {
  const gear = SIDE_GEAR.map((g) => ({
    id: g.id,
    name: `opening.item.${g.key}`,
    description: `opening.item.${g.key}.about`,
    kind: 'equipment',
    equip_type: g.equip,
    grade: 'normal',
    level: g.level,
    stats: g.stats.map(([stat, base]) => ({ stat, base, variance: 0 })),
    look: [],
    value: 1,
    sellable: 'no',
    bound_on_pickup: true,
    tradable: false,
    auctionable: false,
  }));
  const quest = (id: number, k: string, stack = 1) => ({
    id,
    name: `opening.item.${k}`,
    description: `opening.item.${k}.about`,
    kind: 'quest',
    max_stack: stack,
    value: 1,
    sellable: 'no',
    bound_on_pickup: true,
    tradable: false,
    auctionable: false,
  });
  return [
    ...gear,
    quest(ITEMS.lighthouseCandles, 'lighthouse_candles'),
    quest(ITEMS.starChart, 'star_chart'),
    // A keepsake: kept, never sold. A chair to sit on needs furniture (docs/PLAN.md OG8).
    { ...quest(ITEMS.catsCushion, 'cats_cushion'), kind: 'misc' },
  ];
}

/** The side quests', secrets' and new items' words. */
export function sideStrings(): Record<string, string> {
  const q = (n: number, name: string, summary: string, ...steps: string[]) => {
    const out: Record<string, string> = {
      [`${key(n)}.name`]: name,
      [`${key(n)}.summary`]: summary,
    };
    steps.forEach((t, i) => (out[`${key(n)}.s${i + 1}`] = t));
    return out;
  };
  return {
    ...q(
      1,
      'Shiny Things',
      'Pim wants shiny pebbles for a box he has kept for Kichi.',
      'Bring Pim 5 Shiny Pebbles from the Driftshell Snails on the beach.',
    ),
    ...q(
      2,
      'Not My Cabbages',
      'Odo has had enough of the meadow creatures in his cabbages.',
      'Drive off 12 Meadow Bunnies and 6 Petal Slimes, then tell Odo.',
    ),
    ...q(
      3,
      'Candles for the Lighthouse',
      'Oona has candles for the lighthouse. Ione keeps the light.',
      'Take the candles to Ione at the lighthouse.',
      'Bring the star chart back to Oona.',
    ),
    [`${key(3)}.candles`]: 'Give Ione the candles',
    [`${key(3)}.ione`]:
      'Candles from Oona? Bless her. The light was getting thin.\n\nTake this back to her: a star chart. She asked for one in the spring and I forgot.',
    ...q(
      4,
      'Tilly Went Exploring',
      'Gus’s niece Tilly went into the cave alone. Again.',
      'Find Tilly in the back tunnel between the Glowpool and Gnawers’ Den.',
      'Lead Tilly out to the cave mouth. Keep the bats off her.',
      'Tell Gus that Tilly is safe.',
    ),
    ...q(
      5,
      'Message in a Bottle',
      'Abel saw a bottle wash up on Driftwood Beach.',
      'Find the bottle on the east sand of Driftwood Beach and bring it to Abel.',
    ),
    ...q(
      6,
      'Feathers for the Fletcher',
      'Rusk needs long feathers for practice arrows.',
      'Bring Rusk 10 Gull Feathers from the Cliff Gulls at Gull Cliffs.',
    ),
    [`${key(6)}.offer`]:
      'You have a good eye. Do you have good legs? The Cliff Gulls at the west end drop long feathers. Bring me ten and I’ll fletch you some arrows.',
    [`${key(6)}.taken`]: 'Ten. Long ones. The short ones only make the arrow sulk.',
    [`${key(6)}.done`]:
      'Lovely, lovely. These will fly true. Here, thirty for you. Don’t waste them on crows.',
    ...q(
      7,
      'Pigs in the Cabbages',
      'Odo’s piglets broke out, and the crows came after them.',
      'Drive off 10 Runaway Piglets and 6 Black Crows on Bramble Farm.',
    ),
    ...q(
      8,
      'The Big Sow',
      'The Big Sow has taken the barn yard for herself.',
      'Defeat the Big Sow in Bramble Farm’s barn yard.',
    ),
    ...q(
      9,
      'Reed Pipes',
      'Saro wants to play for the tavern, and his old pipe has split.',
      'Cut 8 Marsh Reeds at the pools of Saltreed Marsh and bring them to Saro.',
    ),
    ...q(
      10,
      'Stones That Hum',
      'Brother Aldo has heard that the old stones in the Shrine Ruins hum.',
      'Read the three old stones in the Shrine Ruins.',
    ),
    [`${key(10)}.stone1`]: 'The stone by the old hall',
    [`${key(10)}.stone2`]: 'The stone on the north rise',
    [`${key(10)}.stone3`]: 'The stone by the ash field',
    [`${key(10)}.offer`]:
      'There are three old stones on the shrine hill. The fishers say they hum on still nights. I am too old for the hill. Would you read them for me?',
    [`${key(10)}.taken`]: 'Put your hand on each and listen. Then come and tell me what they said.',
    [`${key(10)}.done`]:
      'Lamps, and a king who wanted the light for himself... So it is true. Thank you. Keep this; it marked my place in the old book for forty years.',
    ...q(
      11,
      'Ashes at the Altar',
      'Something grey stands guard at the shrine’s altar.',
      'Defeat the Grey Watcher at the altar and bring Brother Aldo its eye.',
    ),
    [`${key(11)}.offer`]:
      'The grey thing at the altar is not a statue. It watches. Bring me its eye and I will see what it has seen.',
    [`${key(11)}.taken`]: 'Go carefully. It is slow, but it hits like a falling wall.',
    [`${key(11)}.done`]:
      'Cold. It is still cold. I will keep it where the light is. Wear this ring: the grey cannot see through it.',
    ...q(
      12,
      'Kichi’s Favourite Spot',
      'Kichi wants to show you something in her Hollow.',
      'Sit on the cushion in Kichi’s Hollow.',
    ),
    'opening.event.choice.take': 'I’ll do it.',
    'opening.event.choice.later': 'Not now.',
    'opening.event.choice.later.ok': 'Another time, then.',
    'opening.event.secret': 'A gap',
    'opening.event.chest': 'Chest',
    'opening.event.bottle': 'A bottle',
    'opening.event.bottle.found':
      'A corked bottle, half buried in the sand. There is a rolled note inside.',
    'opening.event.cove.shut': 'Something glints between the rocks, but you can’t squeeze through.',
    'opening.event.cove.chest': 'Under a coil of rope: a brass compass. It does not point north.',
    'opening.event.grotto.shut': 'It’s pitch black behind the water. You’d need a light.',
    'opening.event.grotto.chest': 'In the moss: a little charm that glows when you hold it.',
    'opening.event.hollow.shut': 'A paw-sized gap. Too small for you... for now.',
    'opening.event.hollow.chest': 'A small cushion, worn flat in the middle. It smells of cat.',
    'opening.event.cushion': 'Cushion',
    'opening.event.cushion.look': 'A cushion in the grass, flattened in the middle.',
    'opening.event.cushion.sit':
      'You sit on the cushion. The sun is warm. Kichi climbs into your lap, turns twice and falls asleep.',
    'opening.event.stone': 'Old stone',
    'opening.event.stone.look': 'A worn stone. If you hold your breath, it almost hums.',
    'opening.event.stone.1':
      'The stone hums. Under your hand, words come: "We lit the lamps along the shore, one for each ship that came home."',
    'opening.event.stone.2':
      'The stone hums. "A king came over the water. He said the light was his, and the lamps went out one by one."',
    'opening.event.stone.3':
      'The stone hums, low and long. "Where his shadow fell the grass went grey. We buried the last lamp under the altar."',
    'opening.event.reed': 'Reeds',
    'opening.event.reed.cut': 'You cut a long, hollow reed.',
    'opening.npc.tilly': 'Tilly Murk',
    'opening.npc.tilly.hi': 'I wasn’t lost! I was exploring. ...Is it this way out?',
    'opening.item.pebble_charm': 'Pebble Charm',
    'opening.item.pebble_charm.about':
      'A smooth pebble with a hole worn through it. Pim says it is lucky.',
    'opening.item.tillys_lantern': 'Tilly’s Lantern',
    'opening.item.tillys_lantern.about':
      'A small lantern on a cord. Enough light for a dark place.',
    'opening.item.smugglers_compass': 'Smuggler’s Compass',
    'opening.item.smugglers_compass.about':
      'A brass compass that points to something, but not north.',
    'opening.item.glowmoss_charm': 'Glowmoss Charm',
    'opening.item.glowmoss_charm.about':
      'A pinch of glowmoss sealed in glass. It glows in your palm.',
    'opening.item.farmhand_gloves': 'Farmhand Gloves',
    'opening.item.farmhand_gloves.about':
      'Odo’s spare gloves. They have caught a great many piglets.',
    'opening.item.bramble_hat': 'Bramble Hat',
    'opening.item.bramble_hat.about':
      'A straw hat woven with bramble. The Big Sow did not like it.',
    'opening.item.scholars_bookmark': 'Scholar’s Bookmark',
    'opening.item.scholars_bookmark.about':
      'A strip of old leather that kept Brother Aldo’s place for forty years.',
    'opening.item.grey_glass_ring': 'Grey-glass Ring',
    'opening.item.grey_glass_ring.about': 'A ring of smoky glass. The grey cannot see through it.',
    'opening.item.lighthouse_candles': 'Lighthouse Candles',
    'opening.item.lighthouse_candles.about':
      'A bundle of thick candles from Oona, for the lighthouse.',
    'opening.item.star_chart': 'Star Chart',
    'opening.item.star_chart.about': 'Ione’s chart of the night sky, for Oona.',
    'opening.item.cats_cushion': 'Cat’s Cushion',
    'opening.item.cats_cushion.about': 'A small cushion, worn flat in the middle. Kichi’s, once.',
  };
}

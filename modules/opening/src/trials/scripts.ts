import { BASE_JOBS, CL, MAPS, MOBS } from '../ids.js';
import { px } from '../tidewick/build.js';
import { CRATES, LAMPS, RACKS, regionId } from './maps.js';

/**
 * The scripts of the trials and of the Orchard Heart's ending (opening.md A4, A10, B15, gap 3).
 * Each trial is one hidden event that runs for its player again and again (a `parallel` page,
 * one pass a second): it counts the foes and what they do with the instance counters of
 * dungeons, moves the trial from one phase to the next, and at the end sets the job (the win)
 * or sends the player out (the loss). Phase 0 is the start; a trial never uses a switch or a
 * variable of the player, so every try starts clean. Foes never attack objects (A4): gates,
 * lamps, racks and the flame are regions, and the events count the foes standing in them.
 *
 * A message box waits for the player, so a script changes everything first and talks after.
 */

type Cmd = { command: string; params: Record<string, unknown>; indent: number };
const c = (command: string, params: Record<string, unknown> = {}): Cmd => ({
  command,
  params,
  indent: 0,
});
const shift = (list: Cmd[], by = 1): Cmd[] => list.map((x) => ({ ...x, indent: x.indent + by }));

/** A test of an instance counter: from `min` to `max` (or more). */
const counter = (key: string, min: number, max?: number) => ({
  kind: 'condition',
  when: {
    condition: 'dungeons.counter',
    params: { key, min, ...(max === undefined ? {} : { max }) },
  },
});

function iff(cond: unknown, then: Cmd[], otherwise: Cmd[] = []): Cmd[] {
  return [
    c('events.if', { condition: cond }),
    ...shift(then),
    ...(otherwise.length > 0 ? [c('events.else'), ...shift(otherwise)] : []),
    c('events.end'),
  ];
}

const setc = (key: string, value: number) => c('dungeons.counter-set', { key, value });
const addc = (key: string, amount = 1) => c('dungeons.counter-add', { key, amount });
const count = (key: string, region = 0, mob = 0) => c('dungeons.count-mobs', { key, region, mob });
const spawn = (mob: number, n: number, at: [number, number]) =>
  c('mobs.spawn', { mob, count: n, x: px(at[0]), y: px(at[1]) });
const say = (...pages: string[]) => c('events.show-text', { pages, speaker: 'none', name: '' });

/** The win: the job is set, the quest told, the run cleared, then the words. */
function win(job: number, quest: number, text: string): Cmd[] {
  return [
    c('classes.set-job', { job }),
    // A quest given up on the way in does not stop the win.
    ...iff(
      { kind: 'condition', when: { condition: 'quests.state', params: { quest, state: 'going' } } },
      [c('quests.advance', { quest, key: 'trial-passed', amount: 1 })],
    ),
    c('dungeons.clear'),
    setc('phase', 99),
    say(text),
  ];
}

/** The loss: everyone is sent out; the quest stays, so the next try is free. */
const lose = (): Cmd[] => [setc('phase', 98), c('dungeons.fail')];

export type Row = Record<string, unknown>;

interface Built {
  events: Row[];
  pages: Row[];
}

const ev = (id: number, map: number, at: [number, number]): Row => ({
  id,
  name: '',
  map,
  x: px(at[0]),
  y: px(at[1]),
  size: 32,
  self_scope: 'player',
});

const pg = (event: number, page: number, p: Row): Row => ({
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

/** The hidden event that runs a trial's pass for its player, over and over. */
function monitor(id: number, map: number, at: [number, number], pass: Cmd[]): Built {
  return {
    events: [ev(id, map, at)],
    pages: [pg(id, 1, { trigger: 'parallel', commands: [...pass, c('events.wait', { ms: 700 })] })],
  };
}

const OBJECT = (name: string) => `object:opening-objects/${name}`;

// ---------------------------------------------------------------- the defence trials

interface Wave {
  spawns: [mob: number, n: number, at: [number, number]][];
}

/**
 * The Pier Gate and the Shrine Yard: waves come, and every second a foe stands in the
 * region (the gate, the flame) costs a mark. The gate has 10 marks and the flame 5. The last
 * wave beaten with marks left is the win.
 */
function defend(
  map: number,
  at: [number, number],
  waves: Wave[],
  region: number,
  marks: number,
  job: number,
  quest: number,
  text: string,
  id: number,
): Built {
  // What follows wave `k` (counted from 1): the next wave, or the win after the last.
  const after = (k: number): Cmd[] =>
    k < waves.length
      ? [setc('phase', k + 1), ...waves[k]!.spawns.map(([m, n, p]) => spawn(m, n, p))]
      : win(job, quest, text);
  // The phases are tried one after another; a phase moves on once its foes are all gone.
  const dispatch = (k: number): Cmd[] =>
    k > waves.length
      ? []
      : iff(counter('phase', k, k), iff(counter('foes', 0, 0), after(k)), dispatch(k + 1));
  const pass: Cmd[] = [
    count('foes'),
    count('at_risk', region),
    ...iff(
      counter('phase', 0, 0),
      [setc('phase', 1), ...waves[0]!.spawns.map(([m, n, p]) => spawn(m, n, p))],
      [
        ...iff(counter('at_risk', 1), [addc('marks')]),
        ...iff(counter('at_risk', 3), [addc('marks')]),
        ...iff(counter('marks', marks), lose(), dispatch(1)),
      ],
    ),
  ];
  return monitor(id, map, at, pass);
}

export const PIER_WAVES: Wave[] = [
  { spawns: [[MOBS.trialSlime, 6, [13.5, 3.5]]] },
  { spawns: [[MOBS.trialCapling, 4, [13.5, 3.5]]] },
  {
    spawns: [
      [MOBS.pierBrute, 1, [13.5, 3.5]],
      [MOBS.trialSlime, 4, [12, 4.5]],
    ],
  },
];

export const YARD_WAVES: Wave[] = [
  { spawns: [[MOBS.trialAshSlime, 5, [14, 2.5]]] },
  {
    spawns: [
      [MOBS.trialAshSlime, 3, [4, 3]],
      [MOBS.trialAshSlime, 3, [24, 3]],
    ],
  },
  {
    spawns: [
      [MOBS.trialAshSlime, 3, [4, 3]],
      [MOBS.trialAshSlime, 3, [24, 3]],
      [MOBS.trialAshSlime, 2, [14, 2.5]],
    ],
  },
];

// ---------------------------------------------------------------- the lamps

/**
 * The Star Lamp Loft: bats fly at the lamps and snuff the ones they come near (a lamp's
 * counter goes to 0); a lamp relights with the action key, and only with no bat near. All
 * five lit once the last bat has fallen is the win.
 */
function lamps(): Built {
  const map = MAPS.trialSparkbound;
  const lampKey = (i: number) => `lamp${i}`;
  const near = (i: number) => `near${i}`;
  const batWave = (n: number, side: 'left' | 'right') =>
    spawn(MOBS.trialBat, n, side === 'left' ? [3, 14] : [24, 14]);
  const snuff: Cmd[] = LAMPS.flatMap((_, i) => [
    count(near(i + 1), regionId(map, i + 1), MOBS.trialBat),
    ...iff(counter(near(i + 1), 1), iff(counter(lampKey(i + 1), 1), [setc(lampKey(i + 1), 0)])),
  ]);
  const allLit = LAMPS.reduceRight<Cmd[]>(
    (rest, _, i) => iff(counter(lampKey(i + 1), 1), rest),
    win(BASE_JOBS.sparkbound, CL.sparkbound, 'opening.trial.sparkbound.win'),
  );
  const pass: Cmd[] = [
    count('foes', 0, MOBS.trialBat),
    ...iff(
      counter('phase', 0, 0),
      [
        ...LAMPS.map((_, i) => setc(lampKey(i + 1), 1)),
        setc('phase', 1),
        batWave(2, 'left'),
        batWave(2, 'right'),
      ],
      [
        ...snuff,
        ...iff(
          counter('phase', 1, 1),
          iff(counter('foes', 0, 0), [setc('phase', 2), batWave(2, 'left'), batWave(2, 'right')]),
          iff(counter('phase', 2, 2), iff(counter('foes', 0, 0), allLit)),
        ),
      ],
    ),
  ];
  const built = monitor(7311, map, [14, 12], pass);
  // The lamps: lit while the counter is 1; out (and answering the action key) while it is 0.
  LAMPS.forEach(([x, y], i) => {
    const id = 7312 + i;
    const n = i + 1;
    built.events.push({ ...ev(id, map, [x, y + 0.9]), name: 'opening.trial.relight' });
    built.pages.push(
      pg(id, 1, { look: OBJECT('lamp-post-twin'), solid: true, priority: 'same' }),
      pg(id, 2, {
        conditions: {
          when: { condition: 'dungeons.counter', params: { key: lampKey(n), min: 0, max: 0 } },
        },
        look: OBJECT('lamp-post'),
        solid: true,
        priority: 'same',
        trigger: 'action',
        range: 64,
        commands: [
          count(near(n), regionId(map, n), MOBS.trialBat),
          ...iff(counter(near(n), 0, 0), [setc(lampKey(n), 1)]),
        ],
      }),
    );
  });
  return built;
}

// ---------------------------------------------------------------- the racks

/**
 * The Fish Rack Dunes: gulls dive at the racks. Every second a gull stands at a rack is a
 * landing; the third landing spoils the rack. Three spoiled racks lose the trial; the last
 * gull beaten with three racks or more fresh wins it.
 */
function racks(): Built {
  const map = MAPS.trialTracer;
  const gulls = (n: number, at: [number, number]) => spawn(MOBS.harbourGull, n, at);
  const wave = (k: number): Cmd[] =>
    k === 1
      ? [gulls(3, [2, 3]), gulls(2, [25, 3])]
      : k === 2
        ? [gulls(3, [14, 2]), gulls(3, [25, 3])]
        : [gulls(3, [2, 3]), gulls(3, [14, 2]), gulls(2, [25, 3])];
  const landings: Cmd[] = RACKS.flatMap((_, i) => {
    const n = i + 1;
    return [
      count(`near${n}`, regionId(map, n), MOBS.harbourGull),
      ...iff(counter(`near${n}`, 1), [
        addc(`land${n}`),
        // The third landing spoils it, once.
        ...iff(counter(`land${n}`, 3, 3), [addc('spoiled')]),
      ]),
    ];
  });
  const pass: Cmd[] = [
    count('foes', 0, MOBS.harbourGull),
    ...iff(
      counter('phase', 0, 0),
      [setc('phase', 1), ...wave(1)],
      [
        ...landings,
        ...iff(
          counter('spoiled', 3),
          lose(),
          iff(
            counter('phase', 1, 1),
            iff(counter('foes', 0, 0), [setc('phase', 2), ...wave(2)]),
            iff(
              counter('phase', 2, 2),
              iff(counter('foes', 0, 0), [setc('phase', 3), ...wave(3)]),
              iff(
                counter('phase', 3, 3),
                iff(
                  counter('foes', 0, 0),
                  win(BASE_JOBS.tracer, CL.tracer, 'opening.trial.tracer.win'),
                ),
              ),
            ),
          ),
        ),
      ],
    ),
  ];
  return monitor(7321, map, [14, 12], pass);
}

// ---------------------------------------------------------------- the cellar

/**
 * The Rat Cellar: the bell is in one of six crates, chosen when the trial starts. Rats
 * patrol in threes (a rat that sees you calls the pack). Opening the right crate puts the
 * bell in the bag; the hatch only lets you out with it. The candle is the dungeon's clock.
 */
function cellar(): Built {
  const map = MAPS.trialWhetborn;
  const rats = (at: [number, number]) => spawn(MOBS.trialRat, 3, at);
  const pass: Cmd[] = iff(counter('phase', 0, 0), [
    setc('phase', 1),
    c('events.control-variable', { id: 2, op: 'set', from: 'random', min: 1, max: 6 }),
    c('events.script', {
      code: "command('dungeons.counter-set', { key: 'bell', value: $gameVariables.value(2) });",
    }),
    rats([5, 8]),
    rats([22, 9]),
    rats([14, 3]),
  ]);
  const built = monitor(7302, map, [14, 12], pass);
  CRATES.forEach(([x, y], i) => {
    const id = 7304 + i;
    const n = i + 1;
    built.events.push({ ...ev(id, map, [x, y + 0.9]), name: 'opening.trial.open_crate' });
    built.pages.push(
      pg(id, 1, {
        look: OBJECT('chest'),
        solid: true,
        priority: 'same',
        trigger: 'action',
        range: 56,
        commands: [
          setc(`crate${n}`, 1),
          ...iff(
            counter('bell', n, n),
            [setc('has_bell', 1), say('opening.trial.whetborn.found')],
            [say('opening.trial.whetborn.dust')],
          ),
        ],
      }),
      pg(id, 2, {
        conditions: {
          when: { condition: 'dungeons.counter', params: { key: `crate${n}`, min: 1 } },
        },
        look: OBJECT('chest-open'),
        solid: true,
        priority: 'same',
      }),
    );
  });
  // The hatch: touching it with the bell wins; without it, a word.
  built.events.push({ ...ev(7303, map, [14.5, 19.2]), name: 'opening.trial.hatch' });
  built.pages.push(
    pg(7303, 1, {
      look: OBJECT('door'),
      priority: 'same',
      trigger: 'touch',
      commands: [
        ...iff(
          counter('has_bell', 1),
          win(BASE_JOBS.whetborn, CL.whetborn, 'opening.trial.whetborn.win'),
          [say('opening.trial.whetborn.need_bell')],
        ),
      ],
    }),
  );
  return built;
}

// ---------------------------------------------------------------- the Orchard Heart

/** Where the trees of the clearing stand; they turn green when Hollowbough sleeps. */
export const HEART_TREES: [number, number][] = [
  [3, 4],
  [6, 2.5],
  [18, 2.5],
  [21, 4],
  [2.5, 9],
  [21.5, 9],
  [3, 15],
  [21, 15],
  [6, 19],
  [18, 19],
  [9, 4.5],
  [15, 4.5],
];

/**
 * The ending (A9, A10): once Hollowbough has been seen and is gone, the fog turns green and
 * every tree in the clearing becomes a fruit tree. Kichi sneezes at the ash (K8).
 */
function heart(): Built {
  const map = MAPS.orchardHeart;
  const alive = { condition: 'mobs.hp', params: { mob: MOBS.hollowbough } };
  const pass: Cmd[] = [
    ...iff(
      { kind: 'condition', when: alive },
      [setc('seen', 1)],
      [
        ...iff(
          counter('seen', 1),
          iff(counter('ended', 0, 0), [
            setc('ended', 1),
            c('dungeons.set-fog', { color: '#dff2d8', density: 0.02, ground: 0.1, fade_ms: 4000 }),
            say('opening.heart.green', 'opening.heart.sneeze'),
          ]),
        ),
      ],
    ),
  ];
  const built = monitor(7341, map, [12, 21], pass);
  HEART_TREES.forEach(([x, y], i) => {
    const id = 7342 + i;
    built.events.push(ev(id, map, [x, y + 0.9]));
    built.pages.push(
      pg(id, 1, { look: OBJECT('bare-tree'), solid: true, priority: 'same' }),
      pg(id, 2, {
        conditions: { when: { condition: 'dungeons.counter', params: { key: 'ended', min: 1 } } },
        look: OBJECT('fruit-tree'),
        solid: true,
        priority: 'same',
      }),
    );
  });
  return built;
}

/** Every event and page of the trials and the Orchard Heart. */
export function trialEvents(): Built {
  const parts = [
    defend(
      MAPS.trialTollbearer,
      [14, 12],
      PIER_WAVES,
      regionId(MAPS.trialTollbearer, 1),
      10,
      BASE_JOBS.tollbearer,
      CL.tollbearer,
      'opening.trial.tollbearer.win',
      7301,
    ),
    cellar(),
    lamps(),
    racks(),
    defend(
      MAPS.trialLonghand,
      [14, 10],
      YARD_WAVES,
      regionId(MAPS.trialLonghand, 1),
      5,
      BASE_JOBS.longhand,
      CL.longhand,
      'opening.trial.longhand.win',
      7331,
    ),
    heart(),
  ];
  return {
    events: parts.flatMap((p) => p.events),
    pages: parts.flatMap((p) => p.pages),
  };
}

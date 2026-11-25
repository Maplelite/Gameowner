import { EXP_TABLE } from '../exp.js';
import { MOBS, NPCS } from '../ids.js';
import { huntPoint } from '../story/quests.js';
import { FQ, GANGWAY_AT, LINE, WATCH_AT } from './ids.js';

/**
 * The faction questline FQ-01 to FQ-07 (opening.md B5, owner W4: "a questline that leads up to
 * you being able to talk to each recruiter, hear the backstory and decide. Skippable by being
 * level 10"). The first five lead to the two recruiters and their stories; FQ-06 is the choice
 * and FQ-07 the ride. A player at level 10 with a family can skip the chain: the gangway asks
 * for nothing but that.
 *
 * Stand-ins: the recruiters are run by their scripts (`line/events.ts`), not by the quests
 * window, because a script replaces a greeting; so FQ-02 to FQ-05 are started and handed in by
 * those scripts. FQ-03's lamps are four quest items and its deliveries are talks.
 */
const key = (n: number) => `opening.quest.fq${String(n).padStart(2, '0')}`;

type Objective =
  | { talk: number }
  | { kill: number; count: number }
  | { event: string; at?: { map: number; x: number; y: number } };

interface Spec {
  n: number;
  level: number;
  giver: number | null;
  turnIn: number | null;
  minLevel?: number;
  after?: number[];
  jobs?: number[];
  steps: Objective[][];
  /** EXP as a percent of the quest level's EXP. */
  exp: number;
  gold?: number;
  items?: [number, number][];
  startItems?: [number, number][];
  questItems?: number[];
}

const SPECS: Spec[] = [
  {
    n: 1,
    level: 6,
    giver: NPCS.saro,
    turnIn: NPCS.teague,
    minLevel: 6,
    steps: [[{ talk: NPCS.elsabet }, { talk: NPCS.idris }]],
    exp: 30,
    gold: 200,
  },
  {
    n: 2,
    level: 7,
    giver: NPCS.elsabet,
    turnIn: NPCS.elsabet,
    after: [1],
    steps: [[{ kill: MOBS.caveBat, count: 10 }], [{ event: 'watch', at: WATCH_AT }]],
    exp: 50,
    gold: 300,
    items: [[LINE.items.lanternPin, 1]],
  },
  {
    n: 3,
    level: 7,
    giver: NPCS.idris,
    turnIn: NPCS.idris,
    after: [1],
    steps: [[{ talk: NPCS.odo }, { talk: NPCS.abel }, { talk: NPCS.oona }, { talk: NPCS.liesl }]],
    exp: 50,
    gold: 300,
    items: [[LINE.items.lampwrightBadge, 1]],
    startItems: [[LINE.items.sunLamp, 4]],
    questItems: [LINE.items.sunLamp],
  },
  {
    n: 4,
    level: 8,
    giver: NPCS.elsabet,
    turnIn: NPCS.elsabet,
    after: [2],
    steps: [[{ event: 'story' }]],
    exp: 40,
    gold: 300,
  },
  {
    n: 5,
    level: 8,
    giver: NPCS.idris,
    turnIn: NPCS.idris,
    after: [3],
    steps: [[{ event: 'story' }]],
    exp: 40,
    gold: 300,
  },
  {
    // The choice. The Teague quest offers it; the gangway starts it for a player who skipped.
    // Level 7 and no job needed (owner, 19 November: Block 0 ends at 7 with the choice, and the
    // job is picked in the capital).
    n: 6,
    level: 7,
    giver: NPCS.teague,
    turnIn: null,
    minLevel: 7,
    steps: [[{ event: 'choose', at: GANGWAY_AT }]],
    exp: 0,
  },
  {
    // The ride; the ferry's script starts it and the arrival completes it.
    n: 7,
    level: 7,
    giver: null,
    turnIn: null,
    after: [6],
    steps: [[{ event: 'ride' }]],
    exp: 30,
  },
];

/** The quest rows (`quests.quest`) of FQ-01 to FQ-07. */
export function lineQuestRows(): Record<string, unknown>[] {
  return SPECS.map((s) => {
    const objective = (o: Objective) => {
      if ('talk' in o) return { kind: 'talk', npc: o.talk };
      if ('kill' in o) {
        return { kind: 'kill', mob: o.kill, count: o.count, point: huntPoint(o.kill) };
      }
      return { kind: 'event', key: o.event, point: o.at ?? null };
    };
    return {
      id: FQ(s.n),
      name: `${key(s.n)}.name`,
      summary: `${key(s.n)}.summary`,
      level: s.level,
      heading: 'main',
      giver: s.giver,
      turn_in: s.turnIn,
      prerequisites: {
        min_level: s.minLevel ?? 0,
        quests: (s.after ?? []).map(FQ),
        jobs: s.jobs ?? [],
      },
      steps: s.steps.map((objectives, i) => ({
        text: `${key(s.n)}.s${i + 1}`,
        objectives: objectives.map(objective),
      })),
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
      // The choice can be put off: only a character who left is finished with it.
      abandonable: s.n !== 7,
    };
  });
}

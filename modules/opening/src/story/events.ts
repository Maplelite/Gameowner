import { PLAN } from '../tidewick/plan.js';
import { sideGate } from './side.js';
import { KICHI } from '../tidewick/people.js';
import { ITEMS, MAPS, NPCS } from '../ids.js';
import { px } from '../tidewick/build.js';
import { SHORE_SPAWN } from '../parts/shore.js';
import { FAMILY_JOBS } from './npcs.js';
import { MS, STORY } from './ids.js';

/**
 * The island's scripts (opening.md B15, B16): the waking scene E1, the teacher tips E2, Kichi
 * speaks E5, the touch steps of Kichi's walk, the postcard mail, and the switches and variables
 * they use. Text is a string key (`opening.event.*`) in `strings.ts`.
 *
 * A script or condition names a module's command or state, so the publish check needs that
 * module on. Each builder takes `has` (is a module loaded?) and leaves out what it cannot use,
 * so the seed still publishes with a module off (as every other part does).
 */

/** Whether a module is loaded. */
export type Has = (module: string) => boolean;
const ALL: Has = () => true;

type Cmd = { command: string; params?: Record<string, unknown>; indent?: number };
const cmd = (command: string, params: Record<string, unknown> = {}, indent = 0): Cmd => ({
  command,
  params,
  indent,
});

/** A message box of narration (no speaker) or of the speaker (the NPC or event). */
const say = (pages: string[], speaker: 'self' | 'none' = 'self', name = '', indent = 0) =>
  cmd('events.show-text', { pages, speaker, name }, indent);
/** A scene's words: large over the whole screen, no box. */
const tell = (pages: string[]) =>
  cmd('events.show-text', { pages, speaker: 'none', name: '', style: 'narration' });

export const SWITCH_ROWS = [
  { id: STORY.switches.kichiSpoke, name: 'kichi_spoke', scope: 'player' },
];

export const VARIABLE_ROWS = [
  { id: STORY.variables.kichiStep, name: 'kichi_step', scope: 'player', initial: 0 },
];

/** The walk of Kichi: her step is a variable (0 to 4) that the touch steps move on. */
const kichiStep = (value: number, op: '=' | '<=' = '=') => ({
  kind: 'variable',
  id: STORY.variables.kichiStep,
  op,
  value,
});

/** A touch step: when Kichi is at `from`, she moves on to `to`, with a line of narration. */
function touchStep(from: number, to: number, line: string): Cmd[] {
  return [
    // The first spot also takes step 0: a player who closed the waking scene early.
    cmd('events.if', { condition: from === 1 ? kichiStep(1, '<=') : kichiStep(from) }),
    say([line], 'none', '', 1),
    cmd('events.control-variable', { id: STORY.variables.kichiStep, op: 'set', value: to }, 1),
    cmd('events.end'),
  ];
}

/** E1: the waking scene, once, when the first quest starts (MS-01). */
const WAKE: Cmd[] = [
  // The quest starts first: a player who closes the scene early has still woken, and the scene
  // (which runs while MS-01 is not started) never comes back. Kichi starts her walk at the end,
  // so a new player wakes beside her; closed early, she waits there, and the first road spot
  // starts her walk all the same (touch 1 takes step 0 or 1).
  cmd('quests.start', { quest: MS(1) }),
  // The fixed death scene (main-story-questline.md, Block 0): rain, a city street, a black and
  // white cat on the crosswalk, headlights, white. Then the beach at dawn.
  // Night and rain: the screen all dark blue, nothing of the game behind the words (owner,
  // 20 November: the scene's words large and the focus, no character or map showing).
  cmd('events.screen', { effect: 'tint', color: '#141c2a', strength: 100, ms: 0, wait: false }),
  cmd('events.screen', { effect: 'weather', weather: 'rain', strength: 80, ms: 0, wait: false }),
  tell(['opening.event.e0.1', 'opening.event.e0.2', 'opening.event.e0.3']),
  cmd('events.screen', { effect: 'weather', weather: 'map', ms: 0, wait: false }),
  // Headlights: everything goes white.
  cmd('events.screen', { effect: 'fade-out', color: '#ffffff', ms: 1200 }),
  tell(['opening.event.e0.4']),
  // Waking: still white until the words are read, then dawn on the beach.
  tell(['opening.event.e1.1', 'opening.event.e1.2', 'opening.event.e1.3']),
  cmd('events.screen', { effect: 'fade-in', ms: 2000 }),
  say(['opening.event.e1.4'], 'none'),
  cmd('events.control-variable', { id: STORY.variables.kichiStep, op: 'set', value: 1 }),
];

/** E2: a teacher's tip, then a choice to hear more or to go. One list per teacher. */
function teacher(tip: string, more: string, gate: Cmd[] = []): Cmd[] {
  return [
    // At level 10 with no job, the class pick (G6) takes the talk.
    ...gate,
    say([tip]),
    cmd('events.choices', {
      choices: ['opening.event.choice.more', 'opening.event.choice.thanks'],
      cancel: 1,
      text: '',
      speaker: 'self',
      name: '',
    }),
    cmd('events.when', { index: 0 }),
    say([more], 'self', '', 1),
    cmd('events.when', { index: 1 }),
    say(['opening.event.teacher.bye'], 'self', '', 1),
    cmd('events.end'),
  ];
}

/** E5: Kichi speaks for the first time, once the family is picked (K9 at the well). */
const KICHI_SPEAKS: Cmd[] = [
  say(['opening.event.e5.1'], 'none'),
  say(['opening.event.e5.2']),
  cmd('events.wait', { ms: 1000 }),
  say(['opening.event.e5.3']),
  cmd('events.control-switch', { id: STORY.switches.kichiSpoke, state: 'on' }),
  cmd('quests.start', { quest: MS(14) }),
  cmd('quests.advance', { quest: MS(14), key: 'kichi-speaks', amount: 1 }),
  say(['opening.event.e5.4'], 'none', 'opening.event.teacher.name'),
];

/** The common events (`events.common`): the teacher tips, and E5 with quests. */
export function commonEventRows(has: Has = ALL): Record<string, unknown>[] {
  const tips: [number, string, string, string][] = [
    [
      STORY.common.corwin,
      'corwin',
      'opening.event.teacher.corwin',
      'opening.event.teacher.corwin.more',
    ],
    [STORY.common.ione, 'ione', 'opening.event.teacher.ione', 'opening.event.teacher.ione.more'],
    [STORY.common.rusk, 'rusk', 'opening.event.teacher.rusk', 'opening.event.teacher.rusk.more'],
    [STORY.common.mags, 'mags', 'opening.event.teacher.mags', 'opening.event.teacher.mags.more'],
    [STORY.common.aldo, 'aldo', 'opening.event.teacher.aldo', 'opening.event.teacher.aldo.more'],
  ];
  return [
    ...tips.map(([id, key, tip, more]) => ({
      id,
      name: `Tip: ${key}`,
      commands: teacher(tip, more, [
        ...(has('quests') && has('inventory') ? sideGate(NPCS[key as keyof typeof NPCS]) : []),
      ]),
    })),
    // E5 starts and completes a quest, so it is written only with quests.
    ...(has('quests')
      ? [
          { id: STORY.common.kichiSpeaks, name: 'E5 Kichi speaks', commands: KICHI_SPEAKS },
          {
            id: STORY.common.kichiCapital,
            name: 'Kichi in the capital',
            commands: [
              // With a job and before she has spoken: E5. Otherwise she is a cat.
              cmd('events.if', {
                condition: {
                  kind: 'condition',
                  when: {
                    all: [
                      {
                        condition: 'classes.job',
                        params: { jobs: [...FAMILY_JOBS], descendants: true },
                      },
                      {
                        condition: 'events.switch',
                        params: { id: STORY.switches.kichiSpoke, on: false },
                      },
                    ],
                  },
                },
              }),
              cmd('events.call-common', { id: STORY.common.kichiSpeaks }, 1),
              cmd('events.else'),
              say(['opening.event.kichi.mrrp'], 'self', '', 1),
              cmd('events.end'),
            ],
          },
        ]
      : []),
  ];
}

/** The map events and their pages (`events.event`, `events.page`). */
export function mapEventRows(has: Has = ALL): {
  events: Record<string, unknown>[];
  pages: Record<string, unknown>[];
} {
  const ev = (id: number, map: number, x: number, y: number) => ({
    id,
    name: '',
    map,
    x,
    y,
    size: 32,
    self_scope: 'player',
  });
  const page = (id: number, event: number, p: Record<string, unknown>) => ({
    id,
    event,
    page: 1,
    conditions: {},
    look: '',
    solid: false,
    priority: 'below',
    trigger: 'touch',
    runs_for: 'player',
    range: 0,
    commands: [],
    ...p,
  });
  // E1 needs quests; the postcard needs quests (its state) and mail (its command); the touch
  // steps need only events. An event with no page left is not written.
  const wakePages = has('quests')
    ? [
        // E1: runs once for each player who has not started the island story.
        page(7001, STORY.events.wake, {
          conditions: {
            when: { condition: 'quests.state', params: { quest: MS(1), state: 'not_started' } },
          },
          trigger: 'autorun',
          priority: 'same',
          commands: WAKE,
        }),
      ]
    : [];
  const postPages =
    has('quests') && has('mail')
      ? [
          // The postcard: once MS-08 is done, the post office mails it, then the page waits.
          page(7005, STORY.events.postcard, {
            conditions: {
              when: { condition: 'quests.state', params: { quest: MS(8), state: 'complete' } },
            },
            trigger: 'autorun',
            priority: 'same',
            commands: [
              cmd('mail.send', { template: STORY.postcard }),
              cmd('events.self-switch', { letter: 'A', on: true }),
            ],
          }),
          page(7006, STORY.events.postcard, {
            page: 2,
            conditions: { self_switch: 'A' },
            trigger: 'none',
            commands: [],
          }),
        ]
      : [];
  // The road spots go quiet once her walk is over (MS-01 done).
  const walking = has('quests')
    ? {
        conditions: {
          when: { not: { condition: 'quests.state', params: { quest: MS(1), state: 'complete' } } },
        },
      }
    : {};
  const touchPages = [
    // Kichi's walk: each touch moves her one step on (from 1 to 2, 2 to 3, 3 to 4).
    page(7002, STORY.events.touch1, {
      ...walking,
      commands: touchStep(1, 2, 'opening.event.touch.1'),
    }),
    page(7003, STORY.events.touch2, {
      ...walking,
      commands: touchStep(2, 3, 'opening.event.touch.2'),
    }),
    page(7004, STORY.events.touch3, {
      ...walking,
      commands: touchStep(3, 4, 'opening.event.touch.3'),
    }),
  ];
  const events = [
    ...(wakePages.length ? [ev(STORY.events.wake, MAPS.shore, SHORE_SPAWN.x, SHORE_SPAWN.y)] : []),
    ev(STORY.events.touch1, MAPS.tidewick, px(PLAN.touches[0]![0]), px(PLAN.touches[0]![1])),
    ev(STORY.events.touch2, MAPS.tidewick, px(PLAN.touches[1]![0]), px(PLAN.touches[1]![1])),
    ev(STORY.events.touch3, MAPS.tidewick, px(PLAN.touches[2]![0]), px(PLAN.touches[2]![1])),
    ...(postPages.length ? [ev(STORY.events.postcard, MAPS.post, px(6), px(4))] : []),
  ];
  return { events, pages: [...wakePages, ...touchPages, ...postPages] };
}

/** Kichi's placements (K1 to K5, K7 and K9; K6 is Tidewick's). They need events. */
export function kichiPlacements(has: Has = ALL): Record<string, unknown>[] {
  const at = (
    id: number,
    map: number,
    x: number,
    y: number,
    show: Record<string, unknown>,
    extra = {},
  ) => ({
    id,
    npc: KICHI.id,
    map,
    x: px(x),
    y: px(y),
    facing: 'down',
    show_if: show,
    ...extra,
  });
  const onStep = (n: number) => ({
    condition: 'events.variable',
    params: { id: STORY.variables.kichiStep, min: n, max: n },
  });
  // Her first walk ends with MS-01: after it, a step not walked leaves no Kichi behind on the
  // road (owner, 15 November: several Kichis at once). One Kichi at a time.
  const step = (n: number) =>
    has('quests')
      ? {
          all: [
            onStep(n),
            { not: { condition: 'quests.state', params: { quest: MS(1), state: 'complete' } } },
          ],
        }
      : onStep(n);
  const list = [
    // K1: on the crate by the start point; watches the player wake.
    at(1171, MAPS.tidewick, ...PLAN.kichi.k1, step(0)),
    // K2 to K4: up the path, each step waiting for the touch that moves her on.
    at(1172, MAPS.tidewick, ...PLAN.kichi.k2, step(1)),
    at(1173, MAPS.tidewick, ...PLAN.kichi.k3, step(2)),
    at(1174, MAPS.tidewick, ...PLAN.kichi.k4, step(3)),
  ];
  // K5 and K7 read quest state.
  if (has('quests')) {
    // K5: the Tidewick gate, waiting for Nell until MS-01 is done.
    list.push(
      at(1175, MAPS.tidewick, ...PLAN.kichi.k5, {
        all: [
          step(4),
          { not: { condition: 'quests.state', params: { quest: MS(1), state: 'complete' } } },
        ],
      }),
    );
    // K7: the far end of Mossy Cave, by the crack, while Kichi's Errand (Block 0, 9) is going or done.
    list.push(
      at(1177, MAPS.cave, 22, 30, {
        any: [
          { condition: 'quests.state', params: { quest: MS(9), state: 'going' } },
          { condition: 'quests.state', params: { quest: MS(9), state: 'complete' } },
        ],
      }),
    );
  }
  // K9: the teacher's house, once a family is picked and Kichi has not spoken yet (E5).
  if (has('classes') && has('quests')) {
    list.push(
      at(
        1179,
        MAPS.tidewick,
        ...PLAN.kichi.k9,
        {
          all: [
            { condition: 'classes.job', params: { jobs: [...FAMILY_JOBS], descendants: true } },
            { condition: 'events.switch', params: { id: STORY.switches.kichiSpoke, on: false } },
          ],
        },
        { common_event: STORY.common.kichiSpeaks },
      ),
    );
  }
  return list;
}

/** The paw-print postcard, mailed by the post office (MS-09). */
export function postcardTemplate(): Record<string, unknown> {
  return {
    key: STORY.postcard,
    sender: 'opening.mail.postcard.sender',
    subject: 'opening.mail.postcard.subject',
    body: 'opening.mail.postcard.body',
    gold: 0,
    items: [{ item: ITEMS.paperPostcard, quantity: 1 }],
    expire_days: 0,
    on_expire: 'delete',
  };
}

/** The Kichi placement that shows at the harbour crates until MS-01 is done (K6, Tidewick's). */
export const K6_SHOW_IF = {
  condition: 'quests.state',
  params: { quest: MS(1), state: 'complete' },
};

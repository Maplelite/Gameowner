import { CL } from '../ids.js';
import { mainMinimum, PICKS, questKey, type PickSpec } from './quests.js';

/**
 * The class pick at the teacher's (opening.md B6, E5): once the player is level 10 and still a
 * Beginner, a talk to the teacher runs this in place of the tip. A quest going: the hint. Stats
 * too low: "come back when". Otherwise the question, "I'm sure." or "Not yet.", and the quest
 * starts on a yes. The pick is permanent; it is made in the trial.
 */

/** A common event for each pick: 7201 on, in the order of `PICKS`. */
export const offerEventId = (p: PickSpec): number => 7201 + PICKS.indexOf(p);

/** The teacher's tip hands over to the offer when this holds: level 10, no job yet. */
export const OFFER_WHEN = {
  all: [
    { condition: 'characters.level', params: { min: 10 } },
    { condition: 'classes.job', params: { jobs: [0], descendants: false } },
  ],
};

type Cmd = { command: string; params: Record<string, unknown>; indent: number };
const cmd = (command: string, params: Record<string, unknown> = {}, indent = 0): Cmd => ({
  command,
  params,
  indent,
});
const say = (pages: string[], indent = 0) =>
  cmd('events.show-text', { pages, speaker: 'self', name: '' }, indent);
const when = (condition: unknown, indent = 0) =>
  cmd('events.if', { condition: { kind: 'condition', when: condition } }, indent);

function offer(p: PickSpec): Cmd[] {
  const k = questKey(p);
  return [
    // Not level 10, or a job already: the trainer only greets (the pick is at the capital's
    // trainers now, so the offer checks for itself what the island teacher's tip used to).
    when({ not: OFFER_WHEN }),
    say([`opening.npc.trainer.${p.key}.hi`], 1),
    cmd('events.exit', {}, 1),
    cmd('events.end'),
    // A quest going: the hint.
    when({ condition: 'quests.state', params: { quest: p.quest, state: 'going' } }),
    say([`${k}.hint`], 1),
    cmd('events.exit', {}, 1),
    cmd('events.end'),
    // The stats are short: come back.
    when({ not: { condition: 'opening.job-ready', params: { job: p.job } } }),
    say([`${k}.need`], 1),
    cmd('events.exit', {}, 1),
    cmd('events.end'),
    // The question.
    say([p.line, `${k}.ask`]),
    cmd('events.choices', {
      choices: ['opening.event.choice.sure', 'opening.event.choice.not_yet'],
      cancel: 1,
      text: '',
      speaker: 'self',
      name: '',
    }),
    cmd('events.when', { index: 0 }),
    cmd('quests.start', { quest: p.quest }, 1),
    say([`${k}.go`], 1),
    cmd('events.when', { index: 1 }),
    say(['opening.event.cl.later'], 1),
    cmd('events.end'),
  ];
}

/** The offers, one common event each; they start and read quests, so they need quests. */
export function offerEventRows(): Record<string, unknown>[] {
  return PICKS.map((p) => ({
    id: offerEventId(p),
    name: `Class pick: ${p.key}`,
    commands: offer(p),
  }));
}

/** The commands a teacher's tip starts with: hand over to the offer while the pick is open. */
export function offerGate(teacher: number): Cmd[] {
  const p = PICKS.find((x) => x.teacher === teacher);
  if (!p) return [];
  return [
    when(OFFER_WHEN),
    cmd('events.call-common', { id: offerEventId(p) }, 1),
    cmd('events.exit', {}, 1),
    cmd('events.end'),
  ];
}

export function offerStrings(): Record<string, string> {
  const s: Record<string, string> = {
    'opening.event.choice.sure': "I'm sure.",
    'opening.event.choice.not_yet': 'Not yet.',
    'opening.event.cl.later': 'Come back when you are ready. The pick is for good.',
  };
  for (const p of PICKS) {
    // The trainer beside the trial door in each capital.
    s[`opening.npc.trainer.${p.key}`] = TRAINERS[p.key] ?? p.title;
    s[`opening.npc.trainer.${p.key}.hi`] =
      `${p.title} is through this door. Come back at level 10, and the path is yours to try.`;
    const k = questKey(p);
    const { stat, min } = mainMinimum(p.base);
    s[`${k}.name`] = p.title;
    s[`${k}.need`] = `Come back when your ${stat[0]!.toUpperCase()}${stat.slice(1)} is ${min}.`;
    s[`${k}.ask`] = 'The path is for good. Are you sure?';
    s[`${k}.go`] = 'Then take the trial door beside me. Win, and the path is yours.';
    s[`${k}.hint`] = HINTS[p.quest]!;
    s[`${k}.summary`] = SUMMARIES[p.quest]!;
    s[`${k}.s1`] = STEPS[p.quest]!;
  }
  return s;
}

/** The trainers' names (owner, 19 November: the class pick is in the capitals). */
const TRAINERS: Record<string, string> = {
  tollbearer: 'Shield Master',
  sparkbound: 'Lamp Keeper',
  tracer: 'Bow Warden',
  whetborn: 'Blade Tutor',
  longhand: 'Reach Master',
};

const HINTS: Record<number, string> = {
  [CL.tollbearer]:
    'Go through the trial door beside your trainer. Fight at the front of the pier. Foes that reach the gate wear it down.',
  [CL.sparkbound]:
    'Go through the trial door beside your trainer. Bats put out the lamps. Use the action key at a lamp to light it, once no bat is near.',
  [CL.tracer]:
    'Go through the trial door beside your trainer. Gulls spoil a rack after three landings. Shoot them first.',
  [CL.whetborn]:
    'Go through the trial door beside your trainer. The bell is in one crate. Take it to the hatch before the candle ends.',
  [CL.longhand]:
    'Go through the trial door beside your trainer. Slimes that reach the flame put it out. Keep them off it.',
};

const SUMMARIES: Record<number, string> = {
  [CL.tollbearer]: 'Corwin will teach you to hold the line, if you can hold his gate.',
  [CL.sparkbound]: 'Ione will teach you to hold a spark, if you can keep her lamps lit.',
  [CL.tracer]: 'Rusk will teach you the bow, if you can keep the gulls off his fish.',
  [CL.whetborn]: 'Mags will teach you a quick hand, if you can find her bell.',
  [CL.longhand]: 'Brother Aldo will teach you the long reach, if you can keep the flame lit.',
};

const STEPS: Record<number, string> = {
  [CL.tollbearer]: 'Hold the Pier Gate for three waves.',
  [CL.sparkbound]: 'Keep all five star lamps lit.',
  [CL.tracer]: 'Keep three racks of fish fresh.',
  [CL.whetborn]: 'Bring the bell back to the cellar hatch.',
  [CL.longhand]: 'Keep the shrine flame lit through three waves.',
};

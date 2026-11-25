import { z } from '@mmorpg/sdk';
import { variableDefs } from './content.js';
import type { CommandDeps } from './deps.js';
import { CommandFailure, type EventCommandDef, type RunContext } from './interpreter.js';
import { DIALOG_KINDS, SCREEN_EFFECTS, SCENE_WEATHER, type EventDialog } from './messages.js';
import { KNOWN_PLACE, placesIn } from './text.js';

type Def<P> = EventCommandDef<P>;

const text = z.string().min(1).max(600);
const speaker = z.enum(['self', 'none']).default('self');
const name = z.string().max(200).default('');

/** What a message command sends, before the text places are filled. */
interface Shown {
  kind: (typeof DIALOG_KINDS)[number];
  pages?: string[];
  choices?: string[];
  cancel?: number;
  digits?: number;
  initial?: number;
  speaker: 'self' | 'none';
  name: string;
}

/**
 * Message commands (design 2.11.4, owner dialogue-portraits): show text page by page, show
 * choices that branch, input a number. Each sends the player's client what to show
 * (`events.dialog`: the speaker's own sprite is drawn beside the text) and waits for the
 * answer (`events.answer`), which comes back to the command's `resume`. Closing the box
 * answers -1: it ends the talk, or takes a choice's cancel branch.
 */
export function messageCommands(d: CommandDeps): Def<unknown>[] {
  /** The text of a place the server fills. */
  async function placeValue(ctx: RunContext, place: string): Promise<string> {
    const id = ctx.characterId;
    if (place.startsWith('v')) {
      try {
        return String(d.service.values.variable(ctx.run, Number(place.slice(1))));
      } catch {
        return '0';
      }
    }
    if (id === null) return '';
    const chars = d.characters();
    if (place === 'player') return (await chars.service.get(id))?.name ?? '';
    if (place === 'gold') return String(await chars.gold.balance(id).catch(() => 0));
    return String(chars.stats.ifLoaded(id)?.block.getLevel() ?? 0);
  }

  async function show(ctx: RunContext, s: Shown): Promise<void> {
    const { run } = ctx;
    const pages = s.pages ?? [];
    const choices = s.choices ?? [];
    const shown = [...pages, ...choices, s.name].filter((t) => t !== '');
    // The places are those of the text the player will read: its string table text.
    const read = shown.map((t) => d.ctx.strings.t(t));
    const values: EventDialog['values'] = [];
    for (const place of placesIn(read)) {
      if (KNOWN_PLACE.test(place))
        values.push({ name: place, value: await placeValue(ctx, place) });
    }
    d.service.dialog(run, {
      kind: DIALOG_KINDS.indexOf(s.kind),
      entity: s.speaker === 'none' ? 0 : (run.npc ?? run.eventEntity ?? 0),
      name: s.name,
      pages,
      choices,
      cancel: s.cancel ?? -1,
      digits: s.digits ?? 0,
      initial: s.initial ?? 0,
      values,
    });
    ctx.setDialog(true);
  }

  const showText: Def<{
    pages: string[];
    speaker: 'self' | 'none';
    name: string;
    style: 'box' | 'narration';
  }> = {
    name: 'events.show-text',
    module: 'events',
    description:
      'Show text in the dialogue box, page by page, with the speaker (the NPC or event) beside it; or, with style narration, large over the whole screen with no box (a scene). Text is a string key or plain text; {player}, {gold}, {level} and {v12} are filled in',
    params: z.object({
      pages: z.array(text).min(1).max(10),
      speaker,
      name,
      style: z.enum(['box', 'narration']).default('box'),
    }),
    run: async (ctx, p) => {
      const { style, ...rest } = p;
      await show(ctx, { kind: style === 'narration' ? 'narration' : 'text', ...rest });
      return { prompt: true };
    },
    accepts: (_p, answer) => answer === 0 || answer === -1,
    resume: (_ctx, _p, answer) => (answer === -1 ? { end: true } : undefined),
  };

  const screen: Def<{
    effect: (typeof SCREEN_EFFECTS)[number];
    color: string;
    ms: number;
    strength: number;
    wait: boolean;
    weather: (typeof SCENE_WEATHER)[number];
  }> = {
    name: 'events.screen',
    module: 'events',
    description:
      'A screen effect for the player: fade out to a colour, fade back in, flash, tint, shake, or clear a tint, over a time; or weather (rain, snow, fog, leaves) over a scene, `map` for the map’s own again; with wait, the run waits for it to end',
    params: z.object({
      effect: z.enum(SCREEN_EFFECTS),
      color: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .default('#ffffff'),
      ms: z.number().int().min(0).max(10_000).default(800),
      strength: z.number().int().min(0).max(100).default(50),
      wait: z.boolean().default(true),
      weather: z.enum(SCENE_WEATHER).default('map'),
    }),
    run: (ctx, p) => {
      d.service.screen(ctx.run, {
        effect: SCREEN_EFFECTS.indexOf(p.effect),
        color: p.effect === 'weather' ? p.weather : p.color,
        ms: p.ms,
        strength: p.strength,
      });
      return p.wait ? { wait: p.ms } : undefined;
    },
  };

  const choices: Def<{
    choices: string[];
    cancel: number;
    text: string;
    speaker: 'self' | 'none';
    name: string;
  }> = {
    name: 'events.choices',
    module: 'events',
    description:
      'Ask a question with 2 to 6 choices. Each choice is followed by an events.when branch, all closed by events.end. Cancel is the choice taken when the box is closed (-1: closing ends the talk)',
    params: z.object({
      choices: z.array(text).min(2).max(6),
      cancel: z.number().int().min(-1).max(5).default(-1),
      text: z.string().max(600).default(''),
      speaker,
      name,
    }),
    run: async (ctx, p) => {
      await show(ctx, {
        kind: 'choices',
        pages: p.text ? [p.text] : [],
        choices: p.choices,
        cancel: p.cancel,
        speaker: p.speaker,
        name: p.name,
      });
      return { prompt: true };
    },
    accepts: (p, answer) => answer === -1 || (answer >= 0 && answer < p.choices.length),
    resume: (ctx, p, answer) => {
      const pick = answer === -1 ? p.cancel : answer;
      if (pick < 0) return { end: true };
      const list = ctx.frame.commands;
      const at = ctx.frame.pc - 1;
      const indent = list[at]!.indent ?? 0;
      for (let i = at + 1; i < list.length; i++) {
        const c = list[i]!;
        if ((c.indent ?? 0) !== indent) continue;
        if (c.command === 'events.when' && c.params.index === pick) return { goto: i + 1 };
        if (c.command === 'events.end') break;
      }
      throw new CommandFailure(`the choices have no branch for choice ${pick + 1}`);
    },
    check: (p, v, where) => {
      if (p.cancel >= p.choices.length) {
        v.error(`${where}: the cancel choice ${p.cancel + 1} is not one of the choices`);
      }
    },
  };

  const inputNumber: Def<{
    variable: number;
    digits: number;
    text: string;
    speaker: 'self' | 'none';
    name: string;
  }> = {
    name: 'events.input-number',
    module: 'events',
    description: 'Ask the player for a number of up to 8 digits and keep it in a variable',
    params: z.object({
      variable: z.number().int().positive(),
      digits: z.number().int().min(1).max(8).default(4),
      text: z.string().max(600).default(''),
      speaker,
      name,
    }),
    run: async (ctx, p) => {
      const now = d.service.values.variable(ctx.run, p.variable);
      await show(ctx, {
        kind: 'number',
        pages: p.text ? [p.text] : [],
        digits: p.digits,
        initial: Math.max(0, Math.min(10 ** p.digits - 1, now)),
        speaker: p.speaker,
        name: p.name,
      });
      return { prompt: true };
    },
    accepts: (p, answer) => answer === -1 || (answer >= 0 && answer < 10 ** p.digits),
    resume: async (ctx, p, answer) => {
      if (answer === -1) return { end: true };
      await d.service.values.setVariable(ctx.run, p.variable, answer);
      return undefined;
    },
    check: (p, v, where) => {
      if (!v.rows(variableDefs).some((r) => r.id === p.variable)) {
        v.error(`${where}: variable ${p.variable} does not exist`);
      }
    },
  };

  return [showText, choices, inputNumber, screen] as Def<unknown>[];
}

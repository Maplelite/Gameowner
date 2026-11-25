import { conditionNodeSchema, z, type ConditionNode } from '@mmorpg/sdk';
import { commonEvents, mapEvents, SELF_SWITCHES, switchDefs, variableDefs } from './content.js';
import type { CommandDeps } from './deps.js';
import { enclosingLoop, findForward, findLabel, indentOf, loopStart } from './flow.js';
import { CommandFailure, type EventCommandDef, type RunContext } from './interpreter.js';

type Def<P> = EventCommandDef<P>;

export const OPS = ['=', '!=', '>', '>=', '<', '<='] as const;

/** Compares two numbers the way a condition or a variable test says. */
export function compare(op: (typeof OPS)[number], a: number, b: number): boolean {
  switch (op) {
    case '=':
      return a === b;
    case '!=':
      return a !== b;
    case '>':
      return a > b;
    case '>=':
      return a >= b;
    case '<':
      return a < b;
    default:
      return a <= b;
  }
}

const id = z.number().int().positive();

/**
 * One test of a conditional branch (RPG Maker's Conditional Branch). `kind` picks what is
 * tested; only the fields of that kind are read:
 * - `switch` (`id`, `on`), `self-switch` (`letter`, `on`, and `event` for another event's),
 * - `variable` (`id`, `op`, and `value` or `value_variable`),
 * - `gold` and `level` (`op`, `value`),
 * - `item` (`item`, `quantity`: carried, through inventory),
 * - `condition` (`when`): any condition a module registers, such as `classes.job` for the
 *   player's class.
 */
export const conditionParams = z.object({
  kind: z.enum(['switch', 'self-switch', 'variable', 'gold', 'level', 'item', 'condition']),
  id: id.nullable().default(null),
  on: z.boolean().default(true),
  letter: z.enum(SELF_SWITCHES).default('A'),
  event: id.nullable().default(null),
  op: z.enum(OPS).default('>='),
  value: z.number().int().default(0),
  value_variable: id.nullable().default(null),
  item: id.nullable().default(null),
  quantity: z.number().int().positive().default(1),
  when: conditionNodeSchema.nullable().default(null),
});

export type Cond = z.output<typeof conditionParams>;

/**
 * Flow commands (design 2.11.4): conditional branch, loop and break, label and jump, exit,
 * comment, call common event. The commands of a branch stand one `indent` deeper than the
 * command that opens it; the opener moves the program counter (`goto`) over what is not
 * run, and the closers (`else`, `when`, `repeat`) move it on or back.
 */
export function flowCommands(d: CommandDeps): Def<unknown>[] {
  const { service } = d;

  async function holds(ctx: RunContext, c: Cond): Promise<boolean> {
    const { run } = ctx;
    const values = service.values;
    switch (c.kind) {
      case 'switch':
        return values.switchOn(run, need(c.id, 'switch')) === c.on;
      case 'self-switch':
        return values.selfOn(run, c.letter, c.event) === c.on;
      case 'variable': {
        const a = values.variable(run, need(c.id, 'variable'));
        const b = c.value_variable === null ? c.value : values.variable(run, c.value_variable);
        return compare(c.op, a, b);
      }
      case 'gold': {
        if (ctx.characterId === null) throw new CommandFailure('only a player has gold');
        return compare(c.op, await d.characters().gold.balance(ctx.characterId), c.value);
      }
      case 'level': {
        if (ctx.characterId === null) throw new CommandFailure('only a player has a level');
        const level = d.characters().stats.ifLoaded(ctx.characterId)?.block.getLevel() ?? 0;
        return compare(c.op, level, c.value);
      }
      case 'item':
        return registered(ctx, {
          condition: 'inventory.has',
          params: { item: need(c.item, 'item'), quantity: c.quantity },
        });
      default:
        if (!c.when) throw new CommandFailure('name the condition');
        return registered(ctx, c.when);
    }
  }

  function need(value: number | null, what: string): number {
    if (value === null) throw new CommandFailure(`name the ${what}`);
    return value;
  }

  function registered(ctx: RunContext, node: ConditionNode): boolean {
    if (ctx.entity === null) throw new CommandFailure('only a player can be tested');
    try {
      return d.ctx.conditions.evaluate(node, ctx.entity, {
        spaceId: ctx.spaceId,
        data: { characterId: ctx.characterId, event: ctx.run.eventId },
      });
    } catch (err) {
      throw new CommandFailure(`the condition failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** The index of the command being run, and its indent. */
  const here = (ctx: RunContext) => {
    const at = ctx.frame.pc - 1;
    return { at, list: ctx.frame.commands, indent: indentOf(ctx.frame.commands[at]!) };
  };

  const ifCommand: Def<{ condition: Cond }> = {
    name: 'events.if',
    module: 'events',
    description:
      'Run the commands below only if the test holds (a switch, variable, self switch, item, gold, level or a registered condition); events.else is for when it does not; events.end closes it',
    params: z.object({ condition: conditionParams }),
    run: async (ctx, p) => {
      if (await holds(ctx, p.condition)) return undefined;
      const { at, list, indent } = here(ctx);
      const next = findForward(list, at, indent, ['events.else', 'events.end']);
      if (next < 0) throw new CommandFailure('the branch is never closed');
      // Past the else (its commands run), or onto the end (nothing more).
      return { goto: next + 1 };
    },
    check: (p, v, where) => {
      const c = p.condition;
      const bad = (m: string) => v.error(`${where}: ${m}`);
      if (c.kind === 'switch' || c.kind === 'variable') {
        if (c.id === null) return bad(`name the ${c.kind}`);
      }
      if (c.kind === 'switch' && !v.rows(switchDefs).some((r) => r.id === c.id)) {
        bad(`switch ${c.id} does not exist`);
      }
      if (c.kind === 'variable') {
        const all = v.rows(variableDefs).map((r) => r.id);
        if (!all.includes(c.id!)) bad(`variable ${c.id} does not exist`);
        if (c.value_variable !== null && !all.includes(c.value_variable)) {
          bad(`variable ${c.value_variable} does not exist`);
        }
      }
      if (c.kind === 'self-switch' && c.event !== null) {
        if (!v.rows(mapEvents).some((e) => e.id === c.event))
          bad(`event ${c.event} does not exist`);
      }
      if (c.kind === 'item') {
        if (c.item === null) bad('name the item');
        else if (!d.ctx.conditions.has('inventory.has'))
          bad('an item test needs inventory, which is off');
      }
      if (c.kind === 'condition') {
        if (!c.when) bad('name the condition');
        else for (const issue of d.ctx.conditions.validate(c.when)) bad(issue.message);
      }
    },
  };

  const elseCommand: Def<Record<string, never>> = {
    name: 'events.else',
    module: 'events',
    description: 'Starts the commands run when the test above did not hold',
    params: z.object({}),
    run: (ctx) => {
      // Reached by running on from the commands above: they are done, so skip to the end.
      const { at, list, indent } = here(ctx);
      const end = findForward(list, at, indent, ['events.end']);
      if (end < 0) throw new CommandFailure('the branch is never closed');
      return { goto: end + 1 };
    },
  };

  const when: Def<{ index: number }> = {
    name: 'events.when',
    module: 'events',
    description: 'The commands run when this choice (0 is the first) was picked',
    params: z.object({ index: z.number().int().min(0).max(5) }),
    run: (ctx) => {
      // Reached by running on from the branch above: skip to the end of the choices.
      const { at, list, indent } = here(ctx);
      const end = findForward(list, at, indent, ['events.end']);
      if (end < 0) throw new CommandFailure('the choices are never closed');
      return { goto: end + 1 };
    },
  };

  const end: Def<Record<string, never>> = {
    name: 'events.end',
    module: 'events',
    description: 'Closes a branch or choices',
    params: z.object({}),
    run: () => undefined,
  };

  const loop: Def<Record<string, never>> = {
    name: 'events.loop',
    module: 'events',
    description: 'Repeat the commands below until events.break (events.repeat closes it)',
    params: z.object({}),
    run: () => undefined,
  };

  const repeat: Def<Record<string, never>> = {
    name: 'events.repeat',
    module: 'events',
    description: 'Closes a loop: back to its start',
    params: z.object({}),
    run: (ctx) => {
      const { at, list } = here(ctx);
      const start = loopStart(list, at);
      if (start < 0) throw new CommandFailure('the loop has no start');
      return { goto: start + 1 };
    },
  };

  const breakCommand: Def<Record<string, never>> = {
    name: 'events.break',
    module: 'events',
    description: 'Leave the loop it is in',
    params: z.object({}),
    run: (ctx) => {
      const { at, list } = here(ctx);
      const start = enclosingLoop(list, at);
      if (start < 0) throw new CommandFailure('this is not inside a loop');
      const repeatAt = findForward(list, start, indentOf(list[start]!), ['events.repeat']);
      if (repeatAt < 0) throw new CommandFailure('the loop is never closed');
      return { goto: repeatAt + 1 };
    },
  };

  const label: Def<{ name: string }> = {
    name: 'events.label',
    module: 'events',
    description: 'A place events.jump can go to',
    params: z.object({ name: z.string().min(1).max(60) }),
    run: () => undefined,
  };

  const jump: Def<{ label: string }> = {
    name: 'events.jump',
    module: 'events',
    description: 'Go on at a label of this list',
    params: z.object({ label: z.string().min(1).max(60) }),
    run: (ctx, p) => {
      const to = findLabel(ctx.frame.commands, p.label);
      if (to < 0) throw new CommandFailure(`no label ${p.label}`);
      return { goto: to };
    },
  };

  const exit: Def<Record<string, never>> = {
    name: 'events.exit',
    module: 'events',
    description: 'Stop this event here (everything it called stops too)',
    params: z.object({}),
    run: () => ({ end: true }),
  };

  const comment: Def<{ text: string }> = {
    name: 'events.comment',
    module: 'events',
    description: 'A note for the maker; does nothing',
    params: z.object({ text: z.string().max(1000).default('') }),
    run: () => undefined,
  };

  const callCommon: Def<{ id: number }> = {
    name: 'events.call-common',
    module: 'events',
    description: 'Run a common event, then carry on here',
    params: z.object({ id }),
    run: (ctx, p) => {
      const row = service.values.snapshot(ctx.run).get(commonEvents, p.id);
      if (!row) throw new CommandFailure(`common event ${p.id} does not exist`);
      return { call: row.commands, source: `common event ${p.id}` };
    },
    check: (p, v, where) => {
      if (!v.rows(commonEvents).some((r) => r.id === p.id)) {
        v.error(`${where}: common event ${p.id} does not exist`);
      }
    },
  };

  return [
    ifCommand,
    elseCommand,
    when,
    end,
    loop,
    repeat,
    breakCommand,
    label,
    jump,
    exit,
    comment,
    callCommon,
  ] as Def<unknown>[];
}

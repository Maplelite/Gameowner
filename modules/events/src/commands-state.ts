import { z } from '@mmorpg/sdk';
import { switchDefs, variableDefs } from './content.js';
import type { CommandDeps } from './deps.js';
import { CommandFailure, type EventCommandDef, type RunContext } from './interpreter.js';

type Def<P> = EventCommandDef<P>;

const id = z.number().int().positive();

const SOURCES = ['constant', 'variable', 'random', 'game'] as const;
const GAME = ['level', 'gold', 'map', 'x', 'y'] as const;
const OPERATIONS = ['set', 'add', 'sub', 'mul', 'div', 'mod'] as const;

/**
 * State commands (design 2.11.4): control switches and variables (self switches are `events.self-switch`), and give or
 * take gold. They write through the same values the API does, in the scope each definition
 * says and the run's realm (a test play's whole-server values stay in its copy).
 */
export function stateCommands(d: CommandDeps): Def<unknown>[] {
  const { service } = d;

  const controlSwitch: Def<{ id: number; state: 'on' | 'off' | 'toggle' }> = {
    name: 'events.control-switch',
    module: 'events',
    description: 'Turn a switch on or off, or flip it',
    params: z.object({ id, state: z.enum(['on', 'off', 'toggle']).default('on') }),
    run: async (ctx, p) => {
      const on = p.state === 'toggle' ? !service.values.switchOn(ctx.run, p.id) : p.state === 'on';
      await service.values.setSwitch(ctx.run, p.id, on);
    },
    check: (p, v, where) => {
      if (!v.rows(switchDefs).some((r) => r.id === p.id)) {
        v.error(`${where}: switch ${p.id} does not exist`);
      }
    },
  };

  /** A number the "from game data" source reads. */
  function game(ctx: RunContext, what: (typeof GAME)[number]): Promise<number> | number {
    const { characterId, entity } = ctx;
    if (what === 'map') {
      const inst = d.world().instance(ctx.spaceId);
      if (!inst) throw new CommandFailure('the event is not on a map');
      return inst.mapId;
    }
    if (what === 'x' || what === 'y') {
      const at = entity === null ? undefined : d.world().position(entity);
      if (!at) throw new CommandFailure('only a player has a place');
      return Math.floor(at[what]);
    }
    if (characterId === null) throw new CommandFailure(`only a player has ${what}`);
    if (what === 'gold') return d.characters().gold.balance(characterId);
    return d.characters().stats.ifLoaded(characterId)?.block.getLevel() ?? 0;
  }

  const controlVariable: Def<{
    id: number;
    op: (typeof OPERATIONS)[number];
    from: (typeof SOURCES)[number];
    value: number;
    variable: number | null;
    min: number;
    max: number;
    game: (typeof GAME)[number];
  }> = {
    name: 'events.control-variable',
    module: 'events',
    description:
      'Change a variable: set it, add, subtract, multiply, divide or take the remainder, with a number, another variable, a random number from min to max, or game data (level, gold, map, x, y)',
    params: z.object({
      id,
      op: z.enum(OPERATIONS).default('set'),
      from: z.enum(SOURCES).default('constant'),
      value: z.number().int().default(0),
      variable: id.nullable().default(null),
      min: z.number().int().default(0),
      max: z.number().int().default(0),
      game: z.enum(GAME).default('level'),
    }),
    run: async (ctx, p) => {
      const values = service.values;
      let operand: number;
      if (p.from === 'constant') operand = p.value;
      else if (p.from === 'variable') {
        if (p.variable === null) throw new CommandFailure('name the variable to read');
        operand = values.variable(ctx.run, p.variable);
      } else if (p.from === 'random') {
        if (p.max < p.min) throw new CommandFailure('the random range is backwards');
        operand = p.min + Math.floor(Math.random() * (p.max - p.min + 1));
      } else operand = await game(ctx, p.game);
      const now = values.variable(ctx.run, p.id);
      let next: number;
      switch (p.op) {
        case 'set':
          next = operand;
          break;
        case 'add':
          next = now + operand;
          break;
        case 'sub':
          next = now - operand;
          break;
        case 'mul':
          next = now * operand;
          break;
        default:
          if (operand === 0) throw new CommandFailure('a variable cannot be divided by zero');
          next = p.op === 'div' ? Math.trunc(now / operand) : now % operand;
      }
      if (!Number.isSafeInteger(next)) throw new CommandFailure('the variable would be too big');
      await values.setVariable(ctx.run, p.id, next);
    },
    check: (p, v, where) => {
      const all = v.rows(variableDefs).map((r) => r.id);
      if (!all.includes(p.id)) v.error(`${where}: variable ${p.id} does not exist`);
      if (p.from === 'variable') {
        if (p.variable === null) v.error(`${where}: name the variable to read`);
        else if (!all.includes(p.variable))
          v.error(`${where}: variable ${p.variable} does not exist`);
      }
      if (p.from === 'random' && p.max < p.min) v.error(`${where}: the random range is backwards`);
    },
  };

  const gold: Def<{ amount: number }> = {
    name: 'events.change-gold',
    module: 'events',
    description: 'Give the player gold, or take it with a negative amount (too little fails)',
    params: z.object({
      amount: z
        .number()
        .int()
        .min(-1_000_000_000)
        .max(1_000_000_000)
        .refine((n) => n !== 0, {
          message: 'the amount cannot be 0',
        }),
    }),
    run: async (ctx, p) => {
      if (ctx.characterId === null) throw new CommandFailure('only a player has gold');
      try {
        await d.characters().gold.change(ctx.characterId, p.amount, `event:${ctx.frame.source}`);
      } catch (err) {
        if ((err as { code?: string }).code === 'not_enough_gold') {
          throw new CommandFailure('You do not have enough gold.');
        }
        throw err;
      }
    },
  };

  return [controlSwitch, controlVariable, gold] as Def<unknown>[];
}

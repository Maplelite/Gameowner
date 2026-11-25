import type { CommandRegistry, ConditionRegistry, ValidationContext } from '@mmorpg/sdk';
import { maps, objectSets } from '@mmorpg/module-core-world';
import {
  commonEvents,
  eventPages,
  mapEvents,
  parseLook,
  switchDefs,
  variableDefs,
  type Command,
} from './content.js';
import { checkStructure } from './flow.js';
import type { EventCommands } from './interpreter.js';

/**
 * Publish checks (design 2.11.7): every event stands inside a map that exists; every page
 * names an event that exists, has a number of its own, a look that reads (an object of an
 * object set that exists), switches and variables that exist, conditions that are known;
 * every command of every list is one a module that is on offers, with good parameters
 * (design 2.11.5: a command of a disabled module fails here).
 */
export function checkEvents(
  v: ValidationContext,
  commands: EventCommands,
  kernel: CommandRegistry,
  conditions: ConditionRegistry,
): void {
  const mapRows = new Map(v.rows(maps).map((m) => [m.id, m]));
  const events = new Map(v.rows(mapEvents).map((e) => [e.id, e]));
  for (const e of events.values()) {
    const key = String(e.id);
    const map = mapRows.get(e.map);
    if (!map) v.error(`map ${e.map} does not exist`, key, mapEvents.id);
    else if (e.x >= map.width * map.tile_size || e.y >= map.height * map.tile_size) {
      v.error('the event stands outside its map', key, mapEvents.id);
    }
  }
  const switches = new Set(v.rows(switchDefs).map((s) => s.id));
  const variables = new Set(v.rows(variableDefs).map((s) => s.id));
  const sets = new Map(v.rows(objectSets).map((s) => [s.key, s]));
  const numbers = new Map<number, Set<number>>();
  const paged = new Set<number>();
  for (const p of v.rows(eventPages)) {
    const key = String(p.id);
    const error = (message: string) => v.error(message, key, eventPages.id);
    if (!events.has(p.event)) error(`event ${p.event} does not exist`);
    paged.add(p.event);
    const taken = numbers.get(p.event) ?? new Set<number>();
    if (taken.has(p.page)) error(`event ${p.event} has two pages numbered ${p.page}`);
    taken.add(p.page);
    numbers.set(p.event, taken);
    const look = parseLook(p.look);
    if ('error' in look) error(`look: ${look.error}`);
    else if (look.look.kind === 'object') {
      const set = sets.get(look.look.set);
      if (!set) error(`look: object set ${look.look.set} does not exist`);
      else if (!set.objects.some((o) => o.id === (look.look as { object: string }).object)) {
        error(`look: ${look.look.set} has no object ${look.look.object}`);
      }
    }
    const c = p.conditions;
    for (const id of [c.switch, c.switch2]) {
      if (id !== null && !switches.has(id)) error(`conditions: switch ${id} does not exist`);
    }
    if (c.variable !== null && !variables.has(c.variable)) {
      error(`conditions: variable ${c.variable} does not exist`);
    }
    if (c.item !== null && !conditions.has('inventory.has')) {
      error('conditions: an item needs inventory, which is off');
    }
    if (c.when !== null) {
      for (const issue of conditions.validate(c.when)) error(`conditions: ${issue.message}`);
    }
    if (p.runs_for === 'map' && (p.trigger === 'autorun' || p.trigger === 'parallel')) {
      if (c.self_switch !== null && events.get(p.event)?.self_scope === 'player') {
        v.warning(
          "conditions: a map run never sees a player's self switch: this page never runs for the map",
          key,
          eventPages.id,
        );
      }
    }
    checkCommands(p.commands, `page ${p.id}`, commands, kernel, v, (m) => error(m));
  }
  for (const e of events.values()) {
    if (!paged.has(e.id))
      v.warning('the event has no pages: it is never seen', String(e.id), mapEvents.id);
  }
  for (const c of v.rows(commonEvents)) {
    checkCommands(c.commands, `common event ${c.id}`, commands, kernel, v, (m) =>
      v.error(m, String(c.id), commonEvents.id),
    );
  }
}

/** Every command is one a module that is on offers, with good parameters. */
function checkCommands(
  list: readonly Command[],
  where: string,
  commands: EventCommands,
  kernel: CommandRegistry,
  v: ValidationContext,
  error: (message: string) => void,
): void {
  for (const problem of checkStructure(list)) error(`${where}: ${problem}`);
  list.forEach((command, i) => {
    const at = `command ${i + 1} (${command.command})`;
    const own = commands.get(command.command);
    if (own) {
      const parsed = own.params.safeParse(command.params);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const path = issue?.path.length ? `${issue.path.join('.')}: ` : '';
        error(`${at}: ${path}${issue?.message ?? 'bad parameters'}`);
        return;
      }
      own.check?.(parsed.data, scoped(v, error), `${where}, ${at}`);
      return;
    }
    const scripted = kernel.list('script').some((c) => c.name === command.command);
    const schema = scripted ? kernel.params(command.command) : undefined;
    if (!schema) {
      error(`${at}: no module that is on offers this command`);
      return;
    }
    const parsed = schema.safeParse(command.params);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.length ? `${issue.path.join('.')}: ` : '';
      error(`${at}: ${path}${issue?.message ?? 'bad parameters'}`);
    }
  });
}

/** The validation context with its errors on the row being checked. */
function scoped(v: ValidationContext, error: (message: string) => void): ValidationContext {
  return { ...v, rows: v.rows.bind(v), error: (message) => error(message) };
}

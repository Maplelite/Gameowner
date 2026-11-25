import {
  describeSchema,
  type CommandRegistry,
  type ConditionRegistry,
  type FieldSpec,
} from '@mmorpg/sdk';
import type { EventCommands } from './interpreter.js';

/** One command or condition as the event editor's picker and forms see it (B6.9b). */
export interface RegistryEntry {
  name: string;
  module: string;
  description: string;
  /** The group the picker puts it under. */
  category: string;
  /** Its parameters as form fields. */
  params: FieldSpec;
  /** The editor adds these itself, with the command that opens them (else, when, end, repeat). */
  closer?: boolean;
  /** `event`: runs on the interpreter; `script`: a kernel command marked for scripts. */
  kind?: 'event' | 'script';
}

const CATEGORIES: Record<string, string> = {
  'events.show-text': 'Message',
  'events.screen': 'Message',
  'events.choices': 'Message',
  'events.input-number': 'Message',
  'events.control-switch': 'State',
  'events.control-variable': 'State',
  'events.self-switch': 'State',
  'events.change-gold': 'State',
  'events.script': 'Script',
  'events.transfer': 'Movement',
  'events.look': 'Movement',
  'events.wait': 'Flow',
};

/** Commands the editor inserts together with the command that opens them. */
const CLOSERS = new Set(['events.else', 'events.when', 'events.end', 'events.repeat']);

const ITEM_MODULES = new Set(['inventory', 'items']);

const title = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

/** The picker's group: events' own by name, items by module, any other module under its own name. */
function categoryOf(name: string, module: string): string {
  const own = CATEGORIES[name];
  if (own) return own;
  if (module === 'events') return 'Flow';
  return ITEM_MODULES.has(module) ? 'Items' : title(module);
}

/**
 * Every command a designer can put in a list (the interpreter's, and the kernel commands
 * marked for scripts) and every registered condition, with parameters as form fields. A
 * module that registers a command or condition shows up here with no change in the editor.
 */
export function describeRegistry(
  commands: EventCommands,
  kernel: CommandRegistry,
  conditions: ConditionRegistry,
): { commands: RegistryEntry[]; conditions: RegistryEntry[] } {
  const out: RegistryEntry[] = [];
  for (const info of commands.list()) {
    const def = commands.get(info.name)!;
    out.push({
      name: info.name,
      module: info.module,
      description: info.description,
      category: categoryOf(info.name, info.module),
      params: describeSchema(def.params),
      kind: 'event',
      ...(CLOSERS.has(info.name) && { closer: true }),
    });
  }
  for (const info of kernel.list('script')) {
    const schema = kernel.params(info.name);
    if (!schema || commands.has(info.name)) continue;
    out.push({
      name: info.name,
      module: info.module,
      description: info.description,
      category: categoryOf(info.name, info.module),
      params: describeSchema(schema),
      kind: 'script',
    });
  }
  const conds = conditions.list().flatMap((c) => {
    const schema = conditions.params(c.name);
    return schema
      ? [
          {
            name: c.name,
            module: c.module,
            description: c.description ?? '',
            category: title(c.module),
            params: describeSchema(schema),
          },
        ]
      : [];
  });
  return {
    commands: out.sort((a, b) => a.name.localeCompare(b.name)),
    conditions: conds.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

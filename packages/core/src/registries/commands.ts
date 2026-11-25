import type {
  Caller,
  CommandContext,
  CommandDef,
  CommandInfo,
  CommandRegistry,
  CommandResult,
} from '@mmorpg/sdk';
import type { z } from 'zod';
import type { Ownership } from '../owner.js';
import type { CorePermissions } from '../platform/permissions.js';

/** Named commands (console, GM, scripted) with permission requirements (2.9.1). */
const DEFAULT_CONTEXTS: CommandContext[] = ['console', 'gm'];

function contextsOf(def: CommandDef<unknown>): CommandContext[] {
  return def.contexts ?? DEFAULT_CONTEXTS;
}

export class CoreCommands {
  private readonly commands = new Map<string, { def: CommandDef<unknown>; owner: string }>();

  constructor(
    private readonly ownership: Ownership,
    private readonly permissions: CorePermissions,
    private readonly audit: (caller: Caller, name: string, params: unknown) => Promise<void>,
  ) {}

  forOwner(owner: string): CommandRegistry {
    return {
      register: (def) => this.register(owner, def as CommandDef<unknown>),
      execute: (name, params, caller) => this.execute(name, params, caller),
      list: (context) => this.list(context),
      params: (name) => this.commands.get(name)?.def.params as z.ZodTypeAny | undefined,
    };
  }

  register<P>(owner: string, def: CommandDef<P>): void {
    if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/.test(def.name)) {
      throw new Error(`invalid command name '${def.name}'`);
    }
    if (this.commands.has(def.name)) throw new Error(`command '${def.name}' is already registered`);
    if (def.contexts?.length === 0) throw new Error(`command '${def.name}' has no contexts`);
    this.commands.set(def.name, { def: def as CommandDef<unknown>, owner });
    this.ownership.add(owner, () => this.commands.delete(def.name));
  }

  list(context?: CommandContext): CommandInfo[] {
    return [...this.commands.values()]
      .map((c) => ({
        name: c.def.name,
        description: c.def.description,
        contexts: contextsOf(c.def),
        permission: c.def.permission,
        module: c.owner,
      }))
      .filter((c) => context === undefined || c.contexts.includes(context))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async execute(name: string, params: unknown, caller: Caller): Promise<CommandResult> {
    const entry = this.commands.get(name);
    if (!entry) return { ok: false, error: `unknown command '${name}'` };
    const { def } = entry;
    if (caller.kind !== 'system' && !contextsOf(def).includes(caller.kind)) {
      return { ok: false, error: `command '${name}' cannot be run from ${caller.kind}` };
    }
    if (caller.kind === 'script' && !caller.script) {
      return { ok: false, error: 'script callers need a script context' };
    }
    if (
      def.permission &&
      caller.kind === 'gm' &&
      !this.permissions.can(caller.roles, def.permission)
    ) {
      return { ok: false, error: `permission '${def.permission}' required` };
    }
    const parsed = def.params.safeParse(params ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues
          .map((i) => `${i.path.join('.') || 'params'}: ${i.message}`)
          .join('; '),
      };
    }
    try {
      const output = await def.run(parsed.data, caller);
      if (caller.kind === 'gm') await this.audit(caller, name, parsed.data);
      return { ok: true, output: output ?? '' };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }
}

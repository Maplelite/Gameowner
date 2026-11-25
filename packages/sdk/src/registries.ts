import type { z } from 'zod';
import type { EntityId } from './ecs.js';
import type { ValidationIssue } from './content.js';
import type { Transaction } from './services.js';

// ---------------------------------------------------------------- conditions (2.19.2)

export interface ConditionContext {
  spaceId?: string;
  /** Free-form data from the caller, for example the shop or quest being checked. */
  data?: Record<string, unknown>;
}

export interface ConditionDef<P = unknown> {
  name: string;
  description?: string;
  params: z.ZodType<P>;
  check(entity: EntityId | null, params: P, context: ConditionContext): boolean;
}

/** Condition trees are stored as rows by the owning module; the core only evaluates them. */
export type ConditionNode =
  | { all: ConditionNode[] }
  | { any: ConditionNode[] }
  | { not: ConditionNode }
  | { condition: string; params?: unknown };

export interface ConditionRegistry {
  register<P>(def: ConditionDef<P>): void;
  has(name: string): boolean;
  list(): { name: string; module: string; description?: string }[];
  /** The parameter schema of a condition, for the event editor's forms (B6.9b). */
  params(name: string): z.ZodTypeAny | undefined;
  /** An unknown condition fails validation at publish (design 2.9.5). */
  validate(node: ConditionNode): ValidationIssue[];
  evaluate(node: ConditionNode, entity: EntityId | null, context?: ConditionContext): boolean;
}

// ---------------------------------------------------------------- effects (2.19.3)

export interface StatBonus {
  stat: string;
  stage: 'flat' | 'percent' | 'multiplier';
  value: number;
}

/**
 * The caller's open transaction, when effects run inside it (an item use, B6.3: design
 * 2.20.4 has the effects and the item used up commit together). An effect that writes the
 * database writes through `tx`, never through a connection of its own, and leaves what
 * follows a commit (memory, events, messages) to `afterCommit`: it runs once the caller
 * commits, in order, and never after a rollback. A refusal thrown rolls the whole use back.
 */
export interface EffectTransaction {
  tx: Transaction;
  afterCommit(fn: () => void | Promise<void>): void;
}

export interface EffectContext {
  source: EntityId | null;
  target: EntityId | null;
  spaceId?: string;
  data?: Record<string, unknown>;
  /** Set when the caller runs the effects in its own transaction (an item use). */
  transaction?: EffectTransaction;
}

export interface EffectDef<P = unknown> {
  type: string;
  description?: string;
  params: z.ZodType<P>;
  apply(ctx: EffectContext, params: P): void | Promise<void>;
}

/** A cost handler, for example ammo (design 2.16). */
export interface CostDef<P = unknown> {
  type: string;
  description?: string;
  params: z.ZodType<P>;
  /** Checks without spending. */
  check(ctx: EffectContext, params: P): { ok: true } | { ok: false; reason: string };
  /** Spends when the action is released. May return bonuses for that one action. */
  commit(ctx: EffectContext, params: P): StatBonus[] | void;
  /** Gives back what commit took, when the action is cancelled before release. */
  refund(ctx: EffectContext, params: P): void;
}

export interface EffectEntry {
  type: string;
  params?: unknown;
}

export interface EffectRunResult {
  applied: string[];
  /** Entries with no handler at runtime are skipped and logged (design 2.19.3). */
  skipped: string[];
}

export type CostCheckResult = { ok: true } | { ok: false; type: string; reason: string };

export interface EffectRegistry {
  registerEffect<P>(def: EffectDef<P>): void;
  registerCost<P>(def: CostDef<P>): void;
  hasEffect(type: string): boolean;
  hasCost(type: string): boolean;
  list(): { kind: 'effect' | 'cost'; type: string; module: string }[];
  validateEffects(entries: EffectEntry[]): ValidationIssue[];
  validateCosts(entries: EffectEntry[]): ValidationIssue[];
  run(entries: EffectEntry[], ctx: EffectContext): Promise<EffectRunResult>;
  checkCosts(entries: EffectEntry[], ctx: EffectContext): CostCheckResult;
  commitCosts(entries: EffectEntry[], ctx: EffectContext): StatBonus[];
  refundCosts(entries: EffectEntry[], ctx: EffectContext): void;
}

// ---------------------------------------------------------------- commands (2.9.1)

/** Where a command may be run from. */
export type CommandContext = 'console' | 'gm' | 'script';

/** Set when an event command list runs a command (design 2.11, review D10). */
export interface ScriptContext {
  /** One interpreter run. */
  runId: string;
  /** The event or common event running the command, for logs. */
  source: string;
  characterId: number | null;
  entity: EntityId | null;
  spaceId: string | null;
}

export interface Caller {
  kind: 'console' | 'gm' | 'script' | 'system';
  id?: string;
  roles: readonly string[];
  /** Present when kind is 'script'. */
  script?: ScriptContext;
}

export interface CommandDef<P = unknown> {
  /** Lowercase, may contain dots, for example `warp` or `trigger.fire`. */
  name: string;
  description: string;
  /**
   * Where the command may run. Defaults to console and GM. Add 'script' to make it an
   * event command: the editor lists it in the event command picker and builds its form
   * from `params`. System callers may run any command.
   */
  contexts?: CommandContext[];
  /**
   * Permission a GM caller needs. Console and system callers hold every permission;
   * script callers run published content, so the context check is their gate.
   */
  permission?: string;
  params: z.ZodType<P>;
  run(params: P, caller: Caller): string | void | Promise<string | void>;
}

export type CommandResult = { ok: true; output: string } | { ok: false; error: string };

export interface CommandInfo {
  name: string;
  description: string;
  contexts: CommandContext[];
  permission?: string;
  module: string;
}

export interface CommandRegistry {
  register<P>(def: CommandDef<P>): void;
  execute(name: string, params: unknown, caller: Caller): Promise<CommandResult>;
  /** Every command, or those usable from one context (the event editor asks for 'script'). */
  list(context?: CommandContext): CommandInfo[];
  /** The parameter schema of a command, for forms and publish validation. */
  params(name: string): z.ZodTypeAny | undefined;
}

// ---------------------------------------------------------------- schedule trigger (2.19.5)

export interface ScheduleTriggers {
  /** Handlers are registered by trigger name. A handler with no scheduler never fires. */
  on(name: string, handler: (payload: Record<string, unknown>) => void | Promise<void>): () => void;
  /** Fired by live-events, calendar, or a GM command. Returns the number of handlers run. */
  fire(name: string, payload?: Record<string, unknown>): Promise<number>;
  names(): string[];
}

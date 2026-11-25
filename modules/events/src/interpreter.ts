import type { Caller, EntityId, ModuleContext, ValidationContext, z } from '@mmorpg/sdk';
import type { Command, Scope, Trigger } from './content.js';
import type { EventsSettings } from './settings.js';
import type { Realm } from './state.js';

/**
 * What a command tells the interpreter to do next (design 2.11.5). Nothing: the next command.
 * B6.9's flow commands use `goto` (branches, loops, labels) and `call` (common events); its
 * messages and choices use `prompt`.
 */
export type Step =
  | void
  | undefined
  /** Pause the run this many milliseconds. */
  | { wait: number }
  /**
   * Pause until the run's player answers (`events.answer`), or `promptMs` passes and the run
   * ends; the answer is `answer` for the next command.
   */
  | { prompt: true }
  /** Carry on at this command of the current list. */
  | { goto: number }
  /** Run this list on the same interpreter, then come back after this command. */
  | { call: readonly Command[]; source?: string }
  /** End the run here (exit event). */
  | { end: true };

/** One list being run: the commands and the next one to carry out. */
export interface Frame {
  commands: readonly Command[];
  pc: number;
  source: string;
}

/** Why a run ended. */
export type EndReason =
  | 'done'
  /** The player left the world or the map, or the connection closed. */
  | 'left'
  | 'dead'
  /** A command was refused or threw: the rest is not run. */
  | 'failed'
  /** It used its whole budget too many ticks in a row (an endless loop). */
  | 'runaway'
  /** Its player did not answer in time. */
  | 'timeout'
  /** Its event or map space went. */
  | 'gone';

/**
 * One run of a command list (design 2.11.5: one interpreter per run, with a call stack and a
 * program counter): for one player, or for the map (`characterId` null).
 */
export interface Run {
  id: number;
  /** One run per key at a time: `<player or map>:<event>`. */
  key: string;
  characterId: number | null;
  /** The player's entity; null for a map run. */
  entity: EntityId | null;
  spaceId: string;
  realm: Realm;
  /** The event it belongs to (its self switches, its look), or null for a common event. */
  eventId: number | null;
  eventEntity: EntityId | null;
  /** The page it runs (`events.page` id): a look it sets lasts while that page is active. */
  pageId: number | null;
  selfScope: Scope;
  /** What started it: a page's trigger, or `npc` (an NPC that names the event). */
  trigger: Trigger | 'npc';
  /** It holds its player's other events until it ends (action, touch, autorun, an NPC talk). */
  foreground: boolean;
  /** The NPC spoken to, when an NPC started it (B6.9's messages show its portrait). */
  npc: EntityId | null;
  frames: Frame[];
  /** Waiting until then (server ms); 0 when not waiting. */
  waitUntil: number;
  /** Waiting for the player's answer until then (server ms); 0 when not. */
  promptUntil: number;
  /** The player's last answer. */
  answer: number | undefined;
  /** The command waiting for an answer, which takes it with its own `resume`. */
  pending: { def: EventCommandDef<unknown>; params: unknown; frame: Frame } | null;
  /** A dialogue box of this run is open on its player's screen (closed when the run ends). */
  dialog: boolean;
  /** A slice is carrying out commands now (one may be awaiting the database). */
  busy: boolean;
  ended: EndReason | null;
  /** Ticks in a row it used its whole budget without waiting. */
  fullTicks: number;
}

/** What a command sees of the run carrying it out. */
export interface RunContext {
  readonly run: Readonly<Run>;
  /** The list being run, whose `pc` is the command after this one (flow commands move it). */
  readonly frame: Frame;
  /** The run's player, or null for the map. */
  readonly characterId: number | null;
  readonly entity: EntityId | null;
  readonly spaceId: string;
  /** The player's answer after a `prompt`. */
  readonly answer: number | undefined;
  /** Moves the run to another map space (a transfer): it goes on there. */
  moved(spaceId: string): void;
  /** Notes that this run's dialogue box is open (or closed) on its player's screen. */
  setDialog(open: boolean): void;
  /**
   * Counts time a command spent working on its own (a script) against the run's tick: once
   * the run's scripts took `scriptMs` in one tick, it goes on next tick, as if its budget
   * were used.
   */
  spend(ms: number): void;
}

/**
 * A command the interpreter carries out itself (design 2.11.4): events' own (`events.*`)
 * and those other modules register here because they wait or prompt (B6.9's messages). A
 * command that only does something once is a kernel command with the `script` context
 * instead (Review D10), so its module needs no dependency on events.
 */
export interface EventCommandDef<P = unknown> {
  /** Lowercase with dots, starting with the module's id: `events.wait`. */
  name: string;
  description: string;
  /** The module that registered it. */
  module: string;
  /** Checks the parameters at publish and before each run of it; the editor builds forms from it. */
  params: z.ZodType<P, unknown>;
  run(ctx: RunContext, params: P): Step | Promise<Step>;
  /**
   * For a command that returns `prompt`: whether an answer is one it takes. An answer it
   * does not take is ignored and the run keeps waiting.
   */
  accepts?(params: P, answer: number): boolean;
  /**
   * For a command that returns `prompt`: takes the answer and says what happens next (a
   * choice goes to its branch). Without it the next command reads `ctx.answer`.
   */
  resume?(ctx: RunContext, params: P, answer: number): Step | Promise<Step>;
  /**
   * More publish checks of good parameters (a map that exists, a label that is there);
   * `where` names the list and line for the message.
   */
  check?(params: P, v: ValidationContext, where: string): void;
}

/** Removes what was registered; call it from the registering module's stop(). */
export type Unregister = () => void;

/** The interpreter's commands by name (design 2.9.5: a module-registered registry). */
export class EventCommands {
  private readonly entries = new Map<string, EventCommandDef<unknown>>();

  register<P>(def: EventCommandDef<P>): Unregister {
    if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(def.name)) {
      throw new Error(`invalid event command name '${def.name}'`);
    }
    if (this.entries.has(def.name))
      throw new Error(`event command ${def.name} is already registered`);
    const entry = def as EventCommandDef<unknown>;
    this.entries.set(def.name, entry);
    return () => {
      if (this.entries.get(def.name) === entry) this.entries.delete(def.name);
    };
  }

  get(name: string): EventCommandDef<unknown> | undefined {
    return this.entries.get(name);
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  list(): { name: string; module: string; description: string }[] {
    return [...this.entries.values()]
      .map((d) => ({ name: d.name, module: d.module, description: d.description }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}

/** A command was refused: the run ends and its player is told `text`. */
export class CommandFailure extends Error {}

/** What the interpreter asks of the module running it. */
export interface InterpreterHooks {
  /** Why a run cannot go on now (its player left, died; its event went), or null. */
  check(run: Run): EndReason | null;
  /** A run ended; `text` says why a command failed. */
  ended(run: Run, reason: EndReason, text: string): void;
}

export type RunSpec = Omit<
  Run,
  | 'id'
  | 'frames'
  | 'waitUntil'
  | 'promptUntil'
  | 'answer'
  | 'pending'
  | 'dialog'
  | 'busy'
  | 'ended'
  | 'fullTicks'
> & { commands: readonly Command[]; source: string };

/**
 * Carries out runs (design 2.11.5). Each tick every run that is not waiting gets a slice: at
 * most `budget` commands, and scripts that took `scriptMs` in all (one script's cap, so a
 * loop of short scripts cannot hold the server for `budget` scripts a tick). A run with more
 * to do goes on next tick; one that used its whole budget `runawayTicks` ticks in a row
 * without waiting is stopped and logged. Before each slice the module checks the run may go
 * on (its player still there, alive); within a slice the commands run one after another, so
 * what one command does and the next saves (an item given, a self switch set) are never
 * split by a player leaving.
 */
export class Interpreter {
  /** Runs by id. */
  runs = new Map<number, Run>();
  /** Runs by key, one at a time. */
  private keyed = new Map<string, Run>();
  private nextId = 0;
  /** Commands carried out since the start (tests, metrics). */
  executed = 0;

  constructor(
    private readonly ctx: ModuleContext,
    readonly commands: () => EventCommands,
    private readonly settings: () => EventsSettings,
    private readonly hooks: InterpreterHooks,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  /** Takes over the runs of the version before (hot reload). */
  takeOver(old: Interpreter): void {
    this.runs = old.runs;
    this.keyed = old.keyed;
    this.nextId = old.nextId;
  }

  /** The run with this key, if one is going. */
  byKey(key: string): Run | undefined {
    return this.keyed.get(key);
  }

  /** Every run going. */
  list(): Run[] {
    return [...this.runs.values()];
  }

  /** Starts a run; it carries out its first commands on the next tick. */
  start(spec: RunSpec): Run {
    const { commands, source, ...rest } = spec;
    const run: Run = {
      ...rest,
      id: (this.nextId = (this.nextId % 0xffff_fff0) + 1),
      frames: [{ commands, pc: 0, source }],
      waitUntil: 0,
      promptUntil: 0,
      answer: undefined,
      pending: null,
      dialog: false,
      busy: false,
      ended: null,
      fullTicks: 0,
    };
    this.runs.set(run.id, run);
    this.keyed.set(run.key, run);
    return run;
  }

  /** Ends a run now (a slice under way stops after its command). */
  end(run: Run, reason: EndReason, text = ''): void {
    if (run.ended) return;
    run.ended = reason;
    this.runs.delete(run.id);
    if (this.keyed.get(run.key) === run) this.keyed.delete(run.key);
    if (reason === 'runaway') {
      this.ctx.log.warn('an event ran without waiting and was stopped', {
        source: run.frames.at(-1)?.source,
        characterId: run.characterId,
      });
    }
    this.hooks.ended(run, reason, text);
  }

  /**
   * The player's answer to a run waiting for one: true when it was that player's run and it
   * was waiting; the run goes on next tick.
   */
  answer(characterId: number, runId: number, answer: number): boolean {
    const run = this.runs.get(runId);
    if (!run || run.characterId !== characterId || run.promptUntil === 0) return false;
    const { pending } = run;
    if (pending?.def.accepts && !pending.def.accepts(pending.params, answer)) return false;
    run.promptUntil = 0;
    run.answer = answer;
    return true;
  }

  /** Gives every run that may go on a slice (a tick system). */
  tick(): void {
    const now = this.clock();
    for (const run of this.runs.values()) {
      if (run.busy) continue;
      const stop = this.hooks.check(run);
      if (stop) {
        this.end(run, stop);
        continue;
      }
      if (run.promptUntil > 0) {
        if (now >= run.promptUntil) this.end(run, 'timeout');
        continue;
      }
      if (run.waitUntil > now) continue;
      run.waitUntil = 0;
      run.busy = true;
      void this.slice(run)
        .catch((err: unknown) => {
          this.ctx.log.error('an event run failed', { err: String(err) });
          this.end(run, 'failed');
        })
        .finally(() => {
          run.busy = false;
        });
    }
  }

  /** Carries out up to `budget` commands of a run, and scripts of `scriptMs` in all. */
  private async slice(run: Run): Promise<void> {
    const { budget, scriptMs } = this.settings();
    let done = 0;
    const spent = { ms: 0 };
    while (!run.ended) {
      let frame: Frame;
      let step: Step;
      let name: string;
      const pending = run.pending;
      if (pending) {
        // The answer to a prompt goes to the command that asked, which says what is next.
        run.pending = null;
        frame = pending.frame;
        name = pending.def.name;
        done++;
        this.executed++;
        // The command as it is now: a hot reload may have brought a new version of it.
        const def = this.commands().get(name) ?? pending.def;
        try {
          step = await def.resume!(this.contextOf(run, frame, spent), pending.params, run.answer!);
        } catch (err) {
          this.failed(run, frame, name, err);
          return;
        }
      } else {
        const top = run.frames.at(-1);
        if (!top) {
          this.end(run, 'done');
          return;
        }
        if (top.pc >= top.commands.length) {
          run.frames.pop();
          continue;
        }
        if (done >= budget || spent.ms >= scriptMs) {
          run.fullTicks++;
          if (run.fullTicks >= this.settings().runawayTicks) this.end(run, 'runaway');
          return;
        }
        frame = top;
        const command = frame.commands[frame.pc++]!;
        name = command.command;
        done++;
        try {
          step = await this.execute(run, frame, command, spent);
        } catch (err) {
          this.failed(run, frame, name, err);
          return;
        }
      }
      if (run.ended) return;
      if (!step) continue;
      if ('wait' in step) {
        run.fullTicks = 0;
        run.waitUntil = this.clock() + Math.max(0, step.wait);
        return;
      }
      if ('prompt' in step) {
        run.fullTicks = 0;
        run.answer = undefined;
        run.promptUntil = this.clock() + this.settings().promptMs;
        return;
      }
      if ('goto' in step) frame.pc = Math.max(0, step.goto);
      else if ('call' in step) {
        const depth = this.settings().callDepth;
        if (run.frames.length >= depth) {
          this.end(run, 'failed', `calls nest deeper than ${depth}`);
          return;
        }
        run.frames.push({ commands: step.call, pc: 0, source: step.source ?? frame.source });
      } else if ('end' in step) {
        this.end(run, 'done');
        return;
      }
    }
  }

  private failed(run: Run, frame: Frame, command: string, err: unknown): void {
    const text = err instanceof CommandFailure ? err.message : '';
    if (!(err instanceof CommandFailure)) {
      this.ctx.log.error('an event command failed', {
        command,
        source: frame.source,
        err: String(err),
      });
    }
    this.end(run, 'failed', text);
  }

  private contextOf(run: Run, frame: Frame, spent: { ms: number }): RunContext {
    return {
      run,
      frame,
      characterId: run.characterId,
      entity: run.entity,
      spaceId: run.spaceId,
      answer: run.answer,
      moved: (spaceId) => {
        run.spaceId = spaceId;
      },
      setDialog: (open) => {
        run.dialog = open;
      },
      spend: (ms) => {
        spent.ms += Math.max(0, ms);
      },
    };
  }

  /**
   * One command: the interpreter's own (events' and those modules register here), else a
   * kernel command marked for scripts, run as the script caller of this run (Review D10).
   */
  private async execute(
    run: Run,
    frame: Frame,
    command: Command,
    spent: { ms: number },
  ): Promise<Step> {
    this.executed++;
    const own = this.commands().get(command.command);
    if (own) {
      const parsed = own.params.safeParse(command.params ?? {});
      if (!parsed.success) {
        throw new CommandFailure(
          `${command.command}: ${parsed.error.issues[0]?.message ?? 'bad parameters'}`,
        );
      }
      const step = await own.run(this.contextOf(run, frame, spent), parsed.data);
      if (step && 'prompt' in step && own.resume) {
        run.pending = { def: own, params: parsed.data, frame };
      }
      return step;
    }
    const caller: Caller = {
      kind: 'script',
      roles: [],
      script: {
        runId: String(run.id),
        source: frame.source,
        characterId: run.characterId,
        entity: run.entity,
        spaceId: run.spaceId,
      },
    };
    const result = await this.ctx.commands.execute(command.command, command.params ?? {}, caller);
    if (!result.ok) throw new CommandFailure(result.error);
    return undefined;
  }
}

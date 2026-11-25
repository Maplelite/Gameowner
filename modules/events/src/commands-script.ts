import { z } from '@mmorpg/sdk';
import { SELF_SWITCHES, type Command } from './content.js';
import type { CommandDeps } from './deps.js';
import { CommandFailure, type EventCommandDef } from './interpreter.js';
import { runScript, ScriptError, type ScriptHost } from './script.js';

type Def<P> = EventCommandDef<P>;

/** A script is short: longer logic belongs in commands, or in a module. */
const MAX_CODE = 8000;
/** A script may log this many lines, of this length. */
const MAX_LOG = 50;
const LOG_LENGTH = 500;
/** The pages one `$gameMessage.add` run may build up. */
const MAX_PAGES = 10;

/**
 * The script command (design 2.11.4, Review D25): JavaScript in a QuickJS sandbox with a
 * time cap and a memory cap, and MZ-style names: `$gameSwitches`, `$gameVariables`,
 * `$gameSelfSwitches` (this event's), `$gamePlayer` (read only: name, level, classId, x, y,
 * gold, mapId), `$gameMessage.add(text)`, `command(name, params)` and `log(...)`. A script
 * that runs over a cap is cut off and logged, and the run fails. Values it sets are set at
 * once and saved once each, with the last value; the commands and messages it queues run,
 * in order, after it. Its time counts against the run's tick (`RunContext.spend`).
 */
export function scriptCommand(d: CommandDeps): Def<unknown> {
  const { service } = d;
  const script: Def<{ code: string }> = {
    name: 'events.script',
    module: 'events',
    description:
      'Run a short script (JavaScript, sandboxed, with a time and memory cap). It has $gameSwitches, $gameVariables, $gameSelfSwitches, $gamePlayer (read only), $gameMessage.add(text), command(name, params) and log(...)',
    params: z.object({ code: z.string().min(1).max(MAX_CODE) }),
    run: async (ctx, p) => {
      const { run } = ctx;
      const values = service.values;
      const settings = service.settings();
      const queued: Command[] = [];
      const logs: string[] = [];
      // One save to wait for per value, however often the script set it (state keeps the
      // last value of a save that has not started); the first that failed fails the run.
      const writes = new Map<string, Promise<void>>();
      const unsaved: unknown[] = [];
      const saving = (key: string, write: Promise<void>) => {
        writes.set(
          key,
          write.catch((err: unknown) => void unsaved.push(err)),
        );
      };
      const queue = (command: string, params: Record<string, unknown>) => {
        if (queued.length >= settings.scriptCommands) {
          throw new Error(`a script may queue ${settings.scriptCommands} commands at most`);
        }
        queued.push({ command, params });
      };
      const known = (name: string) =>
        service.commands.has(name) || d.ctx.commands.list('script').some((c) => c.name === name);

      const host: ScriptHost = {
        player: await playerFacts(d, ctx.characterId, ctx.entity, ctx.spaceId, p.code),
        switchValue: (id) => values.switchOn(run, id),
        setSwitch: (id, on) => {
          values.switchOn(run, id);
          saving(`s:${id}`, values.setSwitch(run, id, on));
        },
        variableValue: (id) => values.variable(run, id),
        setVariable: (id, value) => {
          values.variable(run, id);
          saving(`v:${id}`, values.setVariable(run, id, value));
        },
        selfValue: (letter) => {
          if (!(SELF_SWITCHES as readonly string[]).includes(letter)) {
            throw new Error('a self switch is A, B, C or D');
          }
          return values.selfOn(run, letter);
        },
        setSelf: (letter, on) => {
          if (!(SELF_SWITCHES as readonly string[]).includes(letter)) {
            throw new Error('a self switch is A, B, C or D');
          }
          values.selfOn(run, letter);
          saving(`e:${letter}`, values.setSelf(run, letter, on));
        },
        command: (name, params) => {
          if (!known(name)) throw new Error(`there is no command ${name}`);
          queue(name, params);
        },
        message: (text) => {
          const last = queued.at(-1);
          const pages = last?.command === 'events.show-text' ? (last.params.pages as string[]) : [];
          if (last && pages.length > 0 && pages.length < MAX_PAGES) pages.push(text.slice(0, 600));
          else queue('events.show-text', { pages: [text.slice(0, 600)] });
        },
        log: (text) => {
          if (logs.length < MAX_LOG) logs.push(text.slice(0, LOG_LENGTH));
        },
      };

      let thrown: unknown;
      const started = performance.now();
      try {
        await runScript(p.code, host, {
          ms: settings.scriptMs,
          memoryBytes: settings.scriptMemoryMb * 1024 * 1024,
        });
      } catch (err) {
        thrown = err;
      }
      ctx.spend(performance.now() - started);
      // What the script set is already set; wait for it to be saved, then log what it said.
      await Promise.all(writes.values());
      for (const line of logs) d.ctx.log.info('script', { source: ctx.frame.source, line });
      if (thrown instanceof ScriptError) {
        if (thrown.cut) {
          d.ctx.log.warn('a script was cut off', {
            reason: thrown.cut,
            source: ctx.frame.source,
            characterId: ctx.characterId,
          });
        }
        throw new CommandFailure(thrown.message);
      }
      if (thrown) throw thrown;
      if (unsaved.length > 0) throw unsaved[0];
      if (queued.length === 0) return undefined;
      return { call: queued, source: `${ctx.frame.source} script` };
    },
    check: (p, v, where) => {
      // Not run here: only a parse would tell more, and the sandbox is the place for that.
      if (p.code.trim() === '') v.error(`${where}: the script is empty`);
    },
  };
  return script as Def<unknown>;
}

/** The facts `$gamePlayer` holds, read only if the script names it. */
async function playerFacts(
  d: CommandDeps,
  characterId: number | null,
  entity: number | null,
  spaceId: string,
  code: string,
): Promise<string> {
  const empty = { name: '', level: 0, classId: 0, x: 0, y: 0, gold: 0, mapId: 0 };
  if (!code.includes('$gamePlayer') || characterId === null) {
    return JSON.stringify({ ...empty, mapId: d.world().instance(spaceId)?.mapId ?? 0 });
  }
  const chars = d.characters();
  const loaded = chars.stats.ifLoaded(characterId);
  const at = entity === null ? undefined : d.world().position(entity);
  return JSON.stringify({
    name: (await chars.service.get(characterId))?.name ?? '',
    level: loaded?.block.getLevel() ?? 0,
    classId: loaded?.jobId ?? 0,
    x: Math.floor(at?.x ?? 0),
    y: Math.floor(at?.y ?? 0),
    gold: await chars.gold.balance(characterId).catch(() => 0),
    mapId: d.world().instance(spaceId)?.mapId ?? 0,
  });
}

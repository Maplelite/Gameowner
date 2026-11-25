import { getQuickJS, type QuickJSContext, type QuickJSHandle } from 'quickjs-emscripten';

/** Why a script stopped before its end. */
export type CutReason = 'time' | 'memory';

/** A script threw, or was cut off (`cut`). `message` is short English for the player's log. */
export class ScriptError extends Error {
  constructor(
    message: string,
    readonly cut?: CutReason,
  ) {
    super(message);
  }
}

/** What a script may do to the game: the whole of its reach (design 2.11.4, Review D25). */
export interface ScriptHost {
  /** Read-only facts about the player, as JSON text; read once if the script names them. */
  player: string;
  switchValue(id: number): boolean;
  setSwitch(id: number, on: boolean): void;
  variableValue(id: number): number;
  setVariable(id: number, value: number): void;
  selfValue(letter: string): boolean;
  setSelf(letter: string, on: boolean): void;
  /** Queues a command to run after the script. */
  command(name: string, params: Record<string, unknown>): void;
  /** Queues a message to show after the script. */
  message(text: string): void;
  log(text: string): void;
}

export interface ScriptLimits {
  /** CPU time (the script runs on one thread, so time on the clock). */
  ms: number;
  memoryBytes: number;
}

/** The stack a script may use: deep enough for real code, small enough for no host trouble. */
const STACK_BYTES = 256 * 1024;

/**
 * The names a script sees, MZ style, built in the script's own world from the few host
 * functions below. The host object is reached only from inside this wrapper, which removes
 * it from the global scope before the script runs. Nothing else is there: no network, no
 * files, no timers, no module loading.
 */
const PRELUDE = `(function (h) {
  var num = function (n, what) {
    if (typeof n !== 'number' || !isFinite(n) || Math.floor(n) !== n) {
      throw new TypeError(what + ' must be a whole number');
    }
    return n;
  };
  globalThis.$gameSwitches = Object.freeze({
    value: function (id) { return h.sv(num(id, 'the switch number')); },
    setValue: function (id, on) { h.ssv(num(id, 'the switch number'), !!on); },
  });
  globalThis.$gameVariables = Object.freeze({
    value: function (id) { return h.vv(num(id, 'the variable number')); },
    setValue: function (id, value) {
      h.svv(num(id, 'the variable number'), num(value, 'the value'));
    },
  });
  globalThis.$gameSelfSwitches = Object.freeze({
    value: function (letter) { return h.sf(String(letter)); },
    setValue: function (letter, on) { h.ssf(String(letter), !!on); },
  });
  globalThis.$gameMessage = Object.freeze({
    add: function (text) { h.msg(String(text)); },
  });
  globalThis.$gamePlayer = Object.freeze(JSON.parse(h.player()));
  globalThis.command = function (name, params) {
    h.cmd(String(name), JSON.stringify(params === undefined ? {} : params));
  };
  globalThis.log = function () {
    var out = [];
    for (var i = 0; i < arguments.length; i++) out.push(String(arguments[i]));
    h.log(out.join(' '));
  };
})`;

let module_: ReturnType<typeof getQuickJS> | undefined;

/**
 * Runs a script in a fresh QuickJS world with a time cap and a memory cap (design 2.11.4,
 * Review D25). The script is cut off when it runs over either (an endless loop, a memory
 * bomb): `ScriptError` with `cut` says which. Any other error it throws comes back as
 * `ScriptError` too. Everything it asked of the game went through `host`.
 */
export async function runScript(
  code: string,
  host: ScriptHost,
  limits: ScriptLimits,
): Promise<void> {
  const quick = await (module_ ??= getQuickJS());
  const runtime = quick.newRuntime();
  let cut: CutReason | undefined;
  try {
    runtime.setMemoryLimit(limits.memoryBytes);
    runtime.setMaxStackSize(STACK_BYTES);
    let deadline = Infinity;
    runtime.setInterruptHandler(() => {
      if (performance.now() <= deadline) return false;
      cut = 'time';
      return true;
    });
    const vm = runtime.newContext();
    try {
      setup(vm, host);
      // The cap counts from here: building the world is not the script's time.
      deadline = performance.now() + limits.ms;
      const result = vm.evalCode(code, 'script.js');
      if (!result.error) {
        result.value.dispose();
        // Promises the script made get their turn, within the same cap.
        const jobs = runtime.executePendingJobs();
        if (jobs.error) {
          const err = vm.dump(jobs.error);
          jobs.error.dispose();
          throw failure(err, cut);
        }
        return;
      }
      const err = vm.dump(result.error);
      result.error.dispose();
      throw failure(err, cut);
    } finally {
      vm.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

function failure(err: unknown, cut: CutReason | undefined): ScriptError {
  const message =
    typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message: unknown }).message)
      : String(err);
  if (cut === 'time') return new ScriptError('The script took too long.', 'time');
  if (/out of memory/i.test(message))
    return new ScriptError('The script used too much memory.', 'memory');
  return new ScriptError(`The script failed: ${message.slice(0, 200)}`);
}

/** Puts the host functions in the world, builds the MZ names from them and removes the host. */
function setup(vm: QuickJSContext, host: ScriptHost): void {
  const object = vm.newObject();
  const handles: QuickJSHandle[] = [object];
  const add = (name: string, fn: (...args: unknown[]) => unknown) => {
    const handle = vm.newFunction(name, (...args) => {
      const out = fn(...args.map((a) => vm.dump(a)));
      if (out === undefined) return vm.undefined;
      if (typeof out === 'boolean') return out ? vm.true : vm.false;
      if (typeof out === 'number') return vm.newNumber(out);
      return vm.newString(String(out));
    });
    vm.setProp(object, name, handle);
    handles.push(handle);
  };
  const id = (v: unknown) => v as number;
  add('sv', (n) => host.switchValue(id(n)));
  add('ssv', (n, on) => host.setSwitch(id(n), on === true));
  add('vv', (n) => host.variableValue(id(n)));
  add('svv', (n, value) => host.setVariable(id(n), id(value)));
  add('sf', (letter) => host.selfValue(String(letter)));
  add('ssf', (letter, on) => host.setSelf(String(letter), on === true));
  add('msg', (text) => host.message(String(text)));
  add('cmd', (name, params) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(params));
    } catch {
      throw new TypeError('the parameters must be plain data');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new TypeError('the parameters must be an object');
    }
    host.command(String(name), parsed as Record<string, unknown>);
  });
  add('log', (text) => host.log(String(text)));
  add('player', () => host.player);
  const wrap = vm.evalCode(PRELUDE, 'prelude.js');
  if (wrap.error) {
    const err = vm.dump(wrap.error);
    wrap.error.dispose();
    throw new Error(`the script prelude failed: ${JSON.stringify(err)}`);
  }
  const called = vm.callFunction(wrap.value, vm.undefined, object);
  wrap.value.dispose();
  if (called.error) {
    const err = vm.dump(called.error);
    called.error.dispose();
    throw new Error(`the script prelude failed: ${JSON.stringify(err)}`);
  }
  called.value.dispose();
  for (const h of handles) h.dispose();
}

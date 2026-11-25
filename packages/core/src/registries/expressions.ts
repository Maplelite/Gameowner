import type {
  CompiledExpression,
  ExprContextDef,
  ExpressionEngine,
  ExpressionError,
  ExprEnv,
  ExprContextInfo,
  ExprFunctionDef,
  ExprType,
  ExprValue,
} from '@mmorpg/sdk';
import type { Ownership } from '../owner.js';

/** Instruction budget per evaluation. Formulas have no loops, so this is a backstop. */
export const STEP_BUDGET = 10_000;
const MAX_SOURCE_LENGTH = 4_000;

// ------------------------------------------------------------------ lexer

type Tok =
  | { t: 'num'; v: number; pos: number }
  | { t: 'id'; v: string; pos: number }
  | { t: 'op'; v: string; pos: number }
  | { t: 'eof'; pos: number };

const KEYWORD_OPS = new Set(['and', 'or', 'not']);

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw err(`bad number`, i);
      out.push({ t: 'num', v: Number(m[0]), pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(src.slice(i))!;
      const word = m[0];
      out.push(KEYWORD_OPS.has(word) ? { t: 'op', v: word, pos: i } : { t: 'id', v: word, pos: i });
      i += word.length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) {
      out.push({ t: 'op', v: two === '&&' ? 'and' : two === '||' ? 'or' : two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/%()<>,!'.includes(ch)) {
      out.push({ t: 'op', v: ch === '!' ? 'not' : ch, pos: i });
      i++;
      continue;
    }
    throw err(`unexpected character '${ch}'`, i);
  }
  out.push({ t: 'eof', pos: src.length });
  return out;
}

// ------------------------------------------------------------------ parser

type Node =
  | { k: 'num'; v: number; pos: number }
  | { k: 'bool'; v: boolean; pos: number }
  | { k: 'var'; name: string; pos: number }
  | { k: 'call'; name: string; args: Node[]; pos: number }
  | { k: 'un'; op: '-' | 'not'; arg: Node; pos: number }
  | { k: 'bin'; op: string; l: Node; r: Node; pos: number };

class CompileError extends Error {
  constructor(
    message: string,
    readonly position: number,
  ) {
    super(message);
  }
}

function err(message: string, position: number): CompileError {
  return new CompileError(message, position);
}

class Parser {
  private i = 0;
  constructor(private readonly toks: Tok[]) {}

  private peek(): Tok {
    return this.toks[this.i]!;
  }

  private isOp(v: string): boolean {
    const t = this.peek();
    return t.t === 'op' && t.v === v;
  }

  private expectOp(v: string): void {
    const t = this.peek();
    if (!(t.t === 'op' && t.v === v)) throw err(`expected '${v}'`, t.pos);
    this.i++;
  }

  parse(): Node {
    const n = this.or();
    const t = this.peek();
    if (t.t !== 'eof') throw err('unexpected token', t.pos);
    return n;
  }

  private binLevel(next: () => Node, ops: string[]): Node {
    let l = next();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && ops.includes(t.v)) {
        this.i++;
        l = { k: 'bin', op: t.v, l, r: next(), pos: t.pos };
      } else return l;
    }
  }

  private or = (): Node => this.binLevel(this.and, ['or']);
  private and = (): Node => this.binLevel(this.not, ['and']);

  private not = (): Node => {
    const t = this.peek();
    if (t.t === 'op' && t.v === 'not') {
      this.i++;
      return { k: 'un', op: 'not', arg: this.not(), pos: t.pos };
    }
    return this.cmp();
  };

  private cmp = (): Node => {
    const l = this.add();
    const t = this.peek();
    if (t.t === 'op' && ['<', '<=', '>', '>=', '==', '!='].includes(t.v)) {
      this.i++;
      const r = this.add();
      const n2 = this.peek();
      if (n2.t === 'op' && ['<', '<=', '>', '>=', '==', '!='].includes(n2.v)) {
        throw err('comparisons cannot be chained; use and', n2.pos);
      }
      return { k: 'bin', op: t.v, l, r, pos: t.pos };
    }
    return l;
  };

  private add = (): Node => this.binLevel(this.mul, ['+', '-']);
  private mul = (): Node => this.binLevel(this.unary, ['*', '/', '%']);

  private unary = (): Node => {
    const t = this.peek();
    if (t.t === 'op' && t.v === '-') {
      this.i++;
      return { k: 'un', op: '-', arg: this.unary(), pos: t.pos };
    }
    if (t.t === 'op' && t.v === '+') {
      this.i++;
      return this.unary();
    }
    return this.primary();
  };

  private primary = (): Node => {
    const t = this.peek();
    if (t.t === 'num') {
      this.i++;
      return { k: 'num', v: t.v, pos: t.pos };
    }
    if (t.t === 'id') {
      this.i++;
      if (t.v === 'true' || t.v === 'false') return { k: 'bool', v: t.v === 'true', pos: t.pos };
      if (this.isOp('(')) {
        this.i++;
        const args: Node[] = [];
        if (!this.isOp(')')) {
          do {
            args.push(this.or());
          } while (this.isOp(',') && (this.i++, true));
        }
        this.expectOp(')');
        return { k: 'call', name: t.v, args, pos: t.pos };
      }
      return { k: 'var', name: t.v, pos: t.pos };
    }
    if (t.t === 'op' && t.v === '(') {
      this.i++;
      const n = this.or();
      this.expectOp(')');
      return n;
    }
    throw err(t.t === 'eof' ? 'unexpected end of formula' : 'unexpected token', t.pos);
  };
}

// ------------------------------------------------------------------ compiler

type Instr =
  | { op: 'push'; v: ExprValue | string }
  | { op: 'load'; name: string }
  | { op: 'call'; fn: ExprFunctionDef; argc: number; context: boolean }
  | { op: 'neg' }
  | { op: 'not' }
  | { op: 'bin'; o: string }
  | { op: 'jf'; to: number }
  | { op: 'jmp'; to: number }
  | { op: 'pop' };

interface Resolved {
  def: ExprFunctionDef;
  context: boolean;
}

class Compiler {
  readonly code: Instr[] = [];
  readonly variables = new Set<string>();
  readonly functions = new Set<string>();
  readonly keys = new Map<string, Set<string>>();

  constructor(
    private readonly ctx: ExprContextDef,
    private readonly resolve: (name: string) => Resolved | undefined,
  ) {}

  private emit(i: Instr): number {
    this.code.push(i);
    return this.code.length - 1;
  }

  compile(n: Node): ExprType {
    switch (n.k) {
      case 'num':
        this.emit({ op: 'push', v: n.v });
        return 'number';
      case 'bool':
        this.emit({ op: 'push', v: n.v });
        return 'boolean';
      case 'var': {
        const type = this.ctx.variables[n.name];
        if (!type) throw err(`unknown name '${n.name}' in context ${this.ctx.name}`, n.pos);
        this.variables.add(n.name);
        this.emit({ op: 'load', name: n.name });
        return type;
      }
      case 'un': {
        const t = this.compile(n.arg);
        const want: ExprType = n.op === '-' ? 'number' : 'boolean';
        if (t !== want) throw err(`'${n.op}' needs a ${want}`, n.pos);
        this.emit({ op: n.op === '-' ? 'neg' : 'not' });
        return want;
      }
      case 'bin':
        return this.binary(n);
      case 'call':
        return this.call(n);
    }
  }

  private binary(n: Extract<Node, { k: 'bin' }>): ExprType {
    if (n.op === 'and' || n.op === 'or') {
      // Short-circuit: a and b => a ? b : false ; a or b => a ? true : b
      this.expect(this.compile(n.l), 'boolean', n.l.pos, n.op);
      const jf = this.emit({ op: 'jf', to: -1 });
      if (n.op === 'and') {
        this.expect(this.compile(n.r), 'boolean', n.r.pos, n.op);
        const jmp = this.emit({ op: 'jmp', to: -1 });
        (this.code[jf] as { to: number }).to = this.code.length;
        this.emit({ op: 'push', v: false });
        (this.code[jmp] as { to: number }).to = this.code.length;
      } else {
        this.emit({ op: 'push', v: true });
        const jmp = this.emit({ op: 'jmp', to: -1 });
        (this.code[jf] as { to: number }).to = this.code.length;
        this.expect(this.compile(n.r), 'boolean', n.r.pos, n.op);
        (this.code[jmp] as { to: number }).to = this.code.length;
      }
      return 'boolean';
    }
    const lt = this.compile(n.l);
    const rt = this.compile(n.r);
    this.emit({ op: 'bin', o: n.op });
    if (n.op === '==' || n.op === '!=') {
      if (lt !== rt) throw err(`cannot compare ${lt} with ${rt}`, n.pos);
      return 'boolean';
    }
    this.expect(lt, 'number', n.l.pos, n.op);
    this.expect(rt, 'number', n.r.pos, n.op);
    return ['<', '<=', '>', '>='].includes(n.op) ? 'boolean' : 'number';
  }

  private call(n: Extract<Node, { k: 'call' }>): ExprType {
    if (n.name === 'if') {
      if (n.args.length !== 3) throw err('if takes (condition, then, else)', n.pos);
      this.functions.add('if');
      this.expect(this.compile(n.args[0]!), 'boolean', n.args[0]!.pos, 'if');
      const jf = this.emit({ op: 'jf', to: -1 });
      const a = this.compile(n.args[1]!);
      const jmp = this.emit({ op: 'jmp', to: -1 });
      (this.code[jf] as { to: number }).to = this.code.length;
      const b = this.compile(n.args[2]!);
      (this.code[jmp] as { to: number }).to = this.code.length;
      if (a !== b) throw err(`if branches have different types (${a}, ${b})`, n.pos);
      return a;
    }
    const resolved = this.resolve(n.name);
    if (!resolved) throw err(`unknown function '${n.name}' in context ${this.ctx.name}`, n.pos);
    const { def } = resolved;
    const fixed = def.params.length;
    const okCount = def.variadic ? n.args.length >= fixed : n.args.length === fixed;
    if (!okCount) {
      throw err(`${n.name} takes ${def.variadic ? 'at least ' : ''}${fixed} argument(s)`, n.pos);
    }
    this.functions.add(n.name);
    n.args.forEach((arg, idx) => {
      const want = def.params[Math.min(idx, fixed - 1)]!;
      if (want === 'key') {
        if (arg.k !== 'var') throw err(`argument ${idx + 1} of ${n.name} must be a name`, arg.pos);
        const problem = def.validateKey?.(idx, arg.name);
        if (problem) throw err(problem, arg.pos);
        const set = this.keys.get(n.name) ?? new Set();
        set.add(arg.name);
        this.keys.set(n.name, set);
        this.emit({ op: 'push', v: arg.name });
      } else {
        this.expect(this.compile(arg), want, arg.pos, n.name);
      }
    });
    this.emit({ op: 'call', fn: def, argc: n.args.length, context: resolved.context });
    return def.returns;
  }

  private expect(got: ExprType, want: ExprType, pos: number, where: string): void {
    if (got !== want) throw err(`${where} needs a ${want}, got a ${got}`, pos);
  }
}

// ------------------------------------------------------------------ runtime

/** mulberry32: small, fast, seedable. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class ExpressionRuntimeError extends Error {}

function execute(
  code: Instr[],
  env: ExprEnv,
  defaultRandom: () => number,
  warn: (msg: string) => void,
): ExprValue {
  const stack: (ExprValue | string)[] = [];
  let pc = 0;
  let steps = 0;
  const envWithRandom: ExprEnv = env.random ? env : { ...env, random: defaultRandom };
  while (pc < code.length) {
    if (++steps > STEP_BUDGET) throw new ExpressionRuntimeError('formula exceeded its step budget');
    const ins = code[pc++]!;
    switch (ins.op) {
      case 'push':
        stack.push(ins.v);
        break;
      case 'load': {
        const v = env.variables?.[ins.name];
        if (v === undefined)
          throw new ExpressionRuntimeError(`variable '${ins.name}' not provided`);
        stack.push(v);
        break;
      }
      case 'neg':
        stack.push(-(stack.pop() as number));
        break;
      case 'not':
        stack.push(!(stack.pop() as boolean));
        break;
      case 'jf':
        if (!(stack.pop() as boolean)) pc = ins.to;
        break;
      case 'jmp':
        pc = ins.to;
        break;
      case 'pop':
        stack.pop();
        break;
      case 'bin': {
        const r = stack.pop() as number;
        const l = stack.pop() as number;
        stack.push(binop(ins.o, l, r, warn));
        break;
      }
      case 'call': {
        const args = stack.splice(stack.length - ins.argc, ins.argc);
        let result: ExprValue;
        if (ins.context) {
          const impl = env.functions?.[ins.fn.name];
          if (!impl) throw new ExpressionRuntimeError(`function '${ins.fn.name}' not provided`);
          result = impl(...args);
        } else {
          result = ins.fn.impl!(args, envWithRandom);
        }
        stack.push(result);
        break;
      }
    }
  }
  const out = stack.pop()!;
  if (typeof out === 'number' && !Number.isFinite(out)) {
    warn('formula produced a non-finite number; using 0');
    return 0;
  }
  return out as ExprValue;
}

function binop(o: string, l: number, r: number, warn: (msg: string) => void): ExprValue {
  switch (o) {
    case '+':
      return l + r;
    case '-':
      return l - r;
    case '*':
      return l * r;
    case '/':
      if (r === 0) {
        warn('division by zero; using 0');
        return 0;
      }
      return l / r;
    case '%':
      if (r === 0) {
        warn('modulo by zero; using 0');
        return 0;
      }
      return l % r;
    case '<':
      return l < r;
    case '<=':
      return l <= r;
    case '>':
      return l > r;
    case '>=':
      return l >= r;
    case '==':
      return l === r;
    case '!=':
      return l !== r;
  }
  throw new ExpressionRuntimeError(`unknown operator ${o}`);
}

const num = (args: (ExprValue | string)[], i: number) => args[i] as number;

const BUILTINS: ExprFunctionDef[] = [
  {
    name: 'min',
    params: ['number'],
    variadic: true,
    returns: 'number',
    impl: (a) => Math.min(...(a as number[])),
  },
  {
    name: 'max',
    params: ['number'],
    variadic: true,
    returns: 'number',
    impl: (a) => Math.max(...(a as number[])),
  },
  {
    name: 'clamp',
    params: ['number', 'number', 'number'],
    returns: 'number',
    impl: (a) => Math.min(Math.max(num(a, 0), num(a, 1)), num(a, 2)),
  },
  { name: 'floor', params: ['number'], returns: 'number', impl: (a) => Math.floor(num(a, 0)) },
  { name: 'ceil', params: ['number'], returns: 'number', impl: (a) => Math.ceil(num(a, 0)) },
  { name: 'round', params: ['number'], returns: 'number', impl: (a) => Math.round(num(a, 0)) },
  { name: 'abs', params: ['number'], returns: 'number', impl: (a) => Math.abs(num(a, 0)) },
  {
    name: 'pow',
    params: ['number', 'number'],
    returns: 'number',
    impl: (a) => num(a, 0) ** num(a, 1),
  },
  {
    name: 'sqrt',
    params: ['number'],
    returns: 'number',
    impl: (a) => Math.sqrt(Math.max(0, num(a, 0))),
  },
  {
    name: 'lerp',
    params: ['number', 'number', 'number'],
    returns: 'number',
    impl: (a) => num(a, 0) + (num(a, 1) - num(a, 0)) * num(a, 2),
  },
  {
    name: 'rand',
    params: ['number', 'number'],
    returns: 'number',
    impl: (a, env) => num(a, 0) + (num(a, 1) - num(a, 0)) * env.random!(),
  },
  {
    name: 'table',
    params: ['key', 'number'],
    returns: 'number',
    impl: (a, env) => {
      if (!env.table) throw new ExpressionRuntimeError('table() is not available here');
      return env.table(a[0] as string, num(a, 1));
    },
  },
];

const NAME = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/** Formula names cannot contain '-', which reads as minus: module 'weather-plus' uses 'weather_plus.'. */
function assertFormulaName(name: string, what: string): void {
  if (!NAME.test(name)) {
    throw new Error(
      `${what} '${name}' is not a valid formula name (letters, digits, '_' and '.' only)`,
    );
  }
}

interface OwnedFunction {
  def: ExprFunctionDef;
  owner: string;
}

export class CoreExpressionEngine {
  private readonly functions = new Map<string, OwnedFunction>();
  private readonly contexts = new Map<string, { def: ExprContextDef; owner: string }>();
  private readonly random: () => number;

  constructor(
    private readonly ownership: Ownership,
    private readonly warn: (msg: string, data: Record<string, unknown>) => void,
    seed = Date.now(),
  ) {
    this.random = seededRandom(seed);
    for (const def of BUILTINS) this.functions.set(def.name, { def, owner: 'core' });
  }

  forOwner(owner: string): ExpressionEngine {
    return {
      registerFunction: (def) => this.registerFunction(owner, def),
      defineContext: (def) => this.defineContext(owner, def),
      hasContext: (name) => this.contexts.has(name),
      compile: (source, context) => this.compile(source, context),
      check: (source, context) => this.check(source, context),
      contexts: () => [...this.contexts.keys()].sort(),
      describe: (context) => this.describe(context),
      suggestKeys: (context, fn) => this.suggestKeys(context, fn),
    };
  }

  describe(context: string): ExprContextInfo | undefined {
    const entry = this.contexts.get(context);
    if (!entry) return undefined;
    const info = (def: ExprFunctionDef, scope: 'context' | 'global') => ({
      name: def.name,
      params: [...def.params],
      variadic: Boolean(def.variadic),
      returns: def.returns,
      scope,
      ...(def.keyType !== undefined && { keyType: def.keyType }),
    });
    const own = entry.def.functions ?? [];
    const ownNames = new Set(own.map((f) => f.name));
    return {
      name: entry.def.name,
      returns: entry.def.returns,
      variables: { ...entry.def.variables },
      functions: [
        ...own.map((f) => info(f, 'context')),
        ...[...this.functions.values()]
          .filter((f) => !ownNames.has(f.def.name))
          .map((f) => info(f.def, 'global')),
      ].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async suggestKeys(context: string, fn: string): Promise<string[]> {
    const own = this.contexts.get(context)?.def.functions?.find((f) => f.name === fn);
    const def = own ?? this.functions.get(fn)?.def;
    return [...((await def?.suggestKeys?.()) ?? [])].sort();
  }

  registerFunction(owner: string, def: ExprFunctionDef): void {
    if (def.name === 'if' || this.functions.has(def.name)) {
      throw new Error(`formula function '${def.name}' is already registered`);
    }
    if (!def.impl) throw new Error(`formula function '${def.name}' needs an implementation`);
    assertFormulaName(def.name, 'formula function');
    this.functions.set(def.name, { def, owner });
    this.ownership.add(owner, () => this.functions.delete(def.name));
  }

  defineContext(owner: string, def: ExprContextDef): void {
    if (this.contexts.has(def.name))
      throw new Error(`formula context '${def.name}' already exists`);
    if (owner !== 'core' && !def.name.startsWith(`${owner}.`)) {
      throw new Error(`formula context "${def.name}" must be in the "${owner}." namespace`);
    }
    for (const v of Object.keys(def.variables)) assertFormulaName(v, 'formula variable');
    for (const f of def.functions ?? []) assertFormulaName(f.name, 'formula function');
    this.contexts.set(def.name, { def, owner });
    this.ownership.add(owner, () => this.contexts.delete(def.name));
  }

  check(source: string, context: string): ExpressionError[] {
    try {
      this.compile(source, context);
      return [];
    } catch (e) {
      if (e instanceof CompileError) return [{ message: e.message, position: e.position }];
      throw e;
    }
  }

  compile(source: string, contextName: string): CompiledExpression {
    const entry = this.contexts.get(contextName);
    if (!entry) throw new Error(`unknown formula context '${contextName}'`);
    const ctx = entry.def;
    if (source.length > MAX_SOURCE_LENGTH) throw err('formula is too long', MAX_SOURCE_LENGTH);
    const ast = new Parser(lex(source)).parse();
    const local = new Map((ctx.functions ?? []).map((f) => [f.name, f]));
    const compiler = new Compiler(ctx, (name) => {
      const l = local.get(name);
      if (l) return { def: l, context: true };
      const g = this.functions.get(name);
      return g ? { def: g.def, context: false } : undefined;
    });
    const type = compiler.compile(ast);
    if (type !== ctx.returns) throw err(`formula must produce a ${ctx.returns}, not a ${type}`, 0);
    const code = compiler.code;
    const warn = (msg: string) => this.warn(msg, { formula: source, context: contextName });
    const random = this.random;
    const keys: Record<string, string[]> = {};
    for (const [fn, set] of compiler.keys) keys[fn] = [...set];
    return {
      source,
      context: contextName,
      returns: type,
      variables: [...compiler.variables],
      functions: [...compiler.functions],
      keys,
      evaluate: (env = {}) => execute(code, env, random, warn),
      evaluateNumber(env = {}) {
        const v = this.evaluate(env);
        if (typeof v !== 'number')
          throw new ExpressionRuntimeError('formula did not produce a number');
        return v;
      },
    };
  }
}

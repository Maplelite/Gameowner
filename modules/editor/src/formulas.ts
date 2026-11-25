import {
  formulaContextOf,
  type ExprContextInfo,
  type ExprEnv,
  type ExprValue,
  type ModuleContext,
  type z,
} from '@mmorpg/sdk';
import { EditorFailure } from './service.js';
import { zodDef } from '@mmorpg/sdk';

/** Values the test panel runs a formula with; anything left out is 0 or false. */
export interface FormulaTest {
  variables?: Record<string, ExprValue>;
  /** Results of key functions by key, for example { stat: { str: 10 } }. */
  keys?: Record<string, Record<string, number>>;
  /** Results of the context's other functions. */
  results?: Record<string, ExprValue>;
}

export interface FormulaReport {
  /** Compile errors with their offset into the source. */
  errors: { message: string; position: number }[];
  /** What the formula reads: the dependency view. Null while it does not compile. */
  dependencies: {
    variables: string[];
    functions: string[];
    keys: Record<string, string[]>;
  } | null;
  value?: ExprValue;
  /** The test run failed, for example a division by zero. */
  runtimeError?: string;
}

/**
 * The formula field's server half (design 2.19.1, 21): a context's names for autocomplete,
 * and a check that returns errors at their position, the dependencies, and a test value.
 */
export class Formulas {
  constructor(private readonly ctx: ModuleContext) {}

  private info(context: string): ExprContextInfo {
    const info = this.ctx.expressions.describe(context);
    if (!info) throw new EditorFailure(404, 'unknown_context');
    return info;
  }

  /** Everything a formula of this context may use, with key suggestions per function. */
  async context(context: string): Promise<ExprContextInfo & { keys: Record<string, string[]> }> {
    const info = this.info(context);
    const keys: Record<string, string[]> = {};
    for (const f of info.functions) {
      if (f.params.includes('key')) {
        keys[f.name] = await this.ctx.expressions.suggestKeys(context, f.name);
      }
    }
    return { ...info, keys };
  }

  check(context: string, source: string, test?: FormulaTest): FormulaReport {
    const info = this.info(context);
    // An empty formula means "none" in content (a base stat has no formula).
    if (source.trim() === '') return { errors: [], dependencies: null };
    const errors = this.ctx.expressions.check(source, context);
    if (errors.length > 0) return { errors, dependencies: null };
    const compiled = this.ctx.expressions.compile(source, context);
    const report: FormulaReport = {
      errors: [],
      dependencies: {
        variables: [...compiled.variables].sort(),
        functions: [...compiled.functions].sort(),
        keys: Object.fromEntries(
          Object.entries(compiled.keys).map(([fn, keys]) => [fn, [...keys].sort()]),
        ),
      },
    };
    if (!test) return report;
    const zero = (type: string): ExprValue => (type === 'boolean' ? false : 0);
    const env: ExprEnv = {
      variables: Object.fromEntries(
        Object.entries(info.variables).map(([name, type]) => [
          name,
          test.variables?.[name] ?? zero(type),
        ]),
      ),
      functions: Object.fromEntries(
        info.functions
          .filter((f) => f.scope === 'context')
          .map((f) => [
            f.name,
            f.params[0] === 'key'
              ? (key: ExprValue | string) => test.keys?.[f.name]?.[String(key)] ?? 0
              : () => test.results?.[f.name] ?? zero(f.returns),
          ]),
      ),
      table: () => 0,
      random: Math.random,
    };
    try {
      report.value = compiled.evaluate(env);
    } catch (err) {
      report.runtimeError = err instanceof Error ? err.message : String(err);
    }
    return report;
  }
}

type Row = Record<string, unknown>;
type Def = { typeName?: string; [k: string]: unknown };
const defOf = (t: z.ZodTypeAny): Def => zodDef(t) as Def;

/** The formula fields a row holds: path, context and source. */
export function formulasOf(schema: z.ZodTypeAny, value: unknown) {
  const out: { path: string; context: string; source: string }[] = [];
  const join = (path: string, part: string | number) => (path ? `${path}.${part}` : String(part));
  const walk = (s: z.ZodTypeAny, v: unknown, path: string): void => {
    if (v === undefined || v === null) return;
    const def = defOf(s);
    switch (def.typeName) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
        return walk(def.innerType as z.ZodTypeAny, v, path);
      case 'ZodEffects':
        return walk(def.schema as z.ZodTypeAny, v, path);
      case 'ZodString': {
        const context = formulaContextOf(s);
        if (context && typeof v === 'string' && v.trim() !== '') {
          out.push({ path, context, source: v });
        }
        return;
      }
      case 'ZodArray':
        if (Array.isArray(v))
          v.forEach((item, i) => walk(def.type as z.ZodTypeAny, item, join(path, i)));
        return;
      case 'ZodRecord':
        if (typeof v === 'object') {
          for (const [k, item] of Object.entries(v)) {
            walk(def.valueType as z.ZodTypeAny, item, join(path, k));
          }
        }
        return;
      case 'ZodObject': {
        if (typeof v !== 'object') return;
        const shape = (def.shape as () => Record<string, z.ZodTypeAny>)();
        for (const [k, field] of Object.entries(shape)) {
          walk(field, (v as Row)[k], join(path, k));
        }
        return;
      }
      default:
    }
  };
  walk(schema, value, '');
  return out;
}

/** The formula contexts a schema's formula fields use. */
export function formulaContextsIn(schema: z.ZodTypeAny): Set<string> {
  const out = new Set<string>();
  const walk = (s: z.ZodTypeAny): void => {
    const def = defOf(s);
    switch (def.typeName) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
        return walk(def.innerType as z.ZodTypeAny);
      case 'ZodEffects':
        return walk(def.schema as z.ZodTypeAny);
      case 'ZodString': {
        const context = formulaContextOf(s);
        if (context) out.add(context);
        return;
      }
      case 'ZodArray':
        return walk(def.type as z.ZodTypeAny);
      case 'ZodRecord':
        return walk(def.valueType as z.ZodTypeAny);
      case 'ZodObject':
        for (const field of Object.values((def.shape as () => Record<string, z.ZodTypeAny>)())) {
          walk(field);
        }
        return;
      default:
    }
  };
  walk(schema);
  return out;
}

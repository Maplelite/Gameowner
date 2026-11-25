import { z } from 'zod';

/**
 * A schema's definition in the shape zod 3 gave it (`typeName`, `innerType`, `schema`, `shape()`,
 * `type`, `valueType`, `values`, `value`, `checks` with `kind`, `defaultValue()`,
 * `description`), read from zod 4's own definition. The walkers that build forms, find
 * references and mark text keys, secrets and formulas read schemas through this one place, so
 * zod's internals are read here only.
 */
export interface ZodDef {
  typeName?: string;
  description?: string;
  [k: string]: unknown;
}

type Internal = { _zod: { def: Record<string, unknown> } };
type Check = { _zod: { def: Record<string, unknown> } };

const anySchema = z.any();

function checksOf(def: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const c of (def.checks as Check[] | undefined) ?? []) {
    const d = c._zod.def;
    switch (d.check) {
      case 'min_length':
        out.push({ kind: 'min', value: d.minimum });
        break;
      case 'max_length':
        out.push({ kind: 'max', value: d.maximum });
        break;
      case 'length_equals':
        out.push({ kind: 'length', value: d.length });
        break;
      case 'string_format':
        if (d.format === 'regex' && d.pattern instanceof RegExp)
          out.push({ kind: 'regex', regex: d.pattern });
        else out.push({ kind: d.format });
        break;
      case 'greater_than':
        out.push({ kind: 'min', value: d.value, inclusive: d.inclusive });
        break;
      case 'less_than':
        out.push({ kind: 'max', value: d.value, inclusive: d.inclusive });
        break;
      case 'number_format':
        if (String(d.format).includes('int')) out.push({ kind: 'int' });
        break;
      case 'multiple_of':
        out.push({ kind: 'multipleOf', value: d.value });
        break;
      default:
    }
  }
  return out;
}

/**
 * A schema's description. Zod 3 carried a description out through `.default()`, `.optional()`
 * and the other wrappers made after it; zod 4 keeps it on the schema it was given to, so a
 * wrapper with none of its own reads its inner schema's.
 */
function describedAs(t: z.ZodTypeAny): string | undefined {
  let at: z.ZodTypeAny | undefined = t;
  for (let hops = 0; at && hops < 10; hops++) {
    const own = (at as { description?: string }).description;
    if (own !== undefined) return own;
    const def = (at as unknown as Internal)._zod?.def;
    if (!def) return undefined;
    const next =
      def.innerType ??
      (def.type === 'pipe'
        ? (def.out as Internal)._zod.def.type === 'transform'
          ? def.in
          : def.out
        : undefined);
    at = next as z.ZodTypeAny | undefined;
  }
  return undefined;
}

/** The zod 3 shaped definition of a schema. */
export function zodDef(t: z.ZodTypeAny): ZodDef {
  const def = (t as unknown as Internal)._zod?.def;
  const description = describedAs(t);
  const base: ZodDef = description === undefined ? {} : { description };
  if (!def) return base;
  switch (def.type) {
    case 'optional':
      return { ...base, typeName: 'ZodOptional', innerType: def.innerType };
    case 'nullable':
      return { ...base, typeName: 'ZodNullable', innerType: def.innerType };
    case 'default':
    case 'prefault': {
      const value = def.defaultValue;
      return {
        ...base,
        typeName: 'ZodDefault',
        innerType: def.innerType,
        defaultValue: () => (typeof value === 'function' ? (value as () => unknown)() : value),
      };
    }
    case 'readonly':
    case 'catch':
    case 'nonoptional':
      return { ...base, typeName: 'ZodEffects', schema: def.innerType };
    case 'pipe': {
      const out = def.out as Internal;
      // `.transform()` is a pipe into a transform: the schema is the input; a preprocess is a
      // transform piped into the schema: the schema is the output.
      const inner = out._zod.def.type === 'transform' ? def.in : def.out;
      return { ...base, typeName: 'ZodEffects', schema: inner };
    }
    case 'custom':
      return { ...base, typeName: 'ZodEffects', schema: anySchema };
    case 'string':
      return { ...base, typeName: 'ZodString', checks: checksOf(def) };
    case 'number':
      return { ...base, typeName: 'ZodNumber', checks: checksOf(def) };
    case 'boolean':
      return { ...base, typeName: 'ZodBoolean' };
    case 'enum':
      return {
        ...base,
        typeName: 'ZodEnum',
        values: Object.values(def.entries as Record<string, string>),
      };
    case 'literal':
      return { ...base, typeName: 'ZodLiteral', value: (def.values as unknown[])[0] };
    case 'array':
      return { ...base, typeName: 'ZodArray', type: def.element };
    case 'object':
      return { ...base, typeName: 'ZodObject', shape: () => def.shape };
    case 'record':
      return { ...base, typeName: 'ZodRecord', keyType: def.keyType, valueType: def.valueType };
    case 'union':
      return { ...base, typeName: 'ZodUnion', options: def.options };
    case 'lazy':
      return { ...base, typeName: 'ZodLazy', getter: def.getter };
    default:
      return { ...base, typeName: `Zod${String(def.type).replace(/^./, (c) => c.toUpperCase())}` };
  }
}

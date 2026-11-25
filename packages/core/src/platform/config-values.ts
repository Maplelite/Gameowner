import type { z } from 'zod';
import { zodDef } from '@mmorpg/sdk';

/**
 * Settings values field by field (B4.2c). The settings screen stores only what differs
 * from the defaults, so a default changed in code still reaches every field nobody set.
 * Objects are walked field by field; lists and records are one value each. An optional
 * field cleared over a default that has a value is stored as null: null on a field that
 * cannot hold null means "unset" (for a field with a default, its default).
 */

type Def = { typeName?: string; [k: string]: unknown };
const defOf = (t: z.ZodTypeAny): Def => zodDef(t) as Def;

type Values = Record<string, unknown>;

/** The fields of an object schema under its defaults and optionals, or undefined. */
export function shapeOf(schema: z.ZodTypeAny): Record<string, z.ZodTypeAny> | undefined {
  const def = defOf(schema);
  switch (def.typeName) {
    case 'ZodOptional':
    case 'ZodNullable':
    case 'ZodDefault':
      return shapeOf(def.innerType as z.ZodTypeAny);
    case 'ZodEffects':
      return shapeOf(def.schema as z.ZodTypeAny);
    case 'ZodObject':
      return (def.shape as () => Record<string, z.ZodTypeAny>)();
    default:
      return undefined;
  }
}

export const isPlainObject = (v: unknown): v is Values =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON with sorted keys, so two records with the same entries compare equal. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (isPlainObject(v)) {
    const keys = Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  }
  return v === undefined ? 'undefined' : JSON.stringify(v);
}

/** What of `value` differs from `base`. */
export function sparse(schema: z.ZodTypeAny, value: Values, base: Values): Values {
  const shape = shapeOf(schema) ?? {};
  const out: Values = {};
  for (const [k, field] of Object.entries(shape)) {
    const v = value[k];
    const b = base[k];
    if (shapeOf(field) && isPlainObject(v) && isPlainObject(b)) {
      const inner = sparse(field, v, b);
      if (Object.keys(inner).length > 0) out[k] = inner;
    } else if (v === undefined) {
      if (b !== undefined) out[k] = null;
    } else if (stable(v) !== stable(b)) {
      out[k] = structuredClone(v);
    }
  }
  return out;
}

/**
 * `base` with `over` laid on it; fields the schema does not have are dropped. Fields `over`
 * leaves out keep their value; null unsets a field that cannot hold null.
 */
export function merge(schema: z.ZodTypeAny, base: Values, over: Values): Values {
  const shape = shapeOf(schema) ?? {};
  const out: Values = structuredClone(base);
  for (const [k, field] of Object.entries(shape)) {
    if (!(k in over) || over[k] === undefined) continue;
    const v = over[k];
    if (v === null && !field.safeParse(null).success) {
      delete out[k];
      continue;
    }
    out[k] =
      shapeOf(field) && isPlainObject(v) && isPlainObject(base[k])
        ? merge(field, base[k], v)
        : structuredClone(v);
  }
  return out;
}

/** Every field whose value differs, by dotted path, with both values. */
export function changes(
  schema: z.ZodTypeAny,
  before: Values,
  after: Values,
  prefix = '',
): { path: string; from: unknown; to: unknown }[] {
  const shape = shapeOf(schema) ?? {};
  const out: { path: string; from: unknown; to: unknown }[] = [];
  for (const [k, field] of Object.entries(shape)) {
    const a = before[k];
    const b = after[k];
    const path = `${prefix}${k}`;
    if (shapeOf(field) && isPlainObject(a) && isPlainObject(b)) {
      out.push(...changes(field, a, b, `${path}.`));
    } else if (stable(a) !== stable(b)) {
      out.push({ path, from: a ?? null, to: b ?? null });
    }
  }
  return out;
}

/** A copy of `value` without the fields at `paths` (dotted). */
export function without(value: unknown, paths: readonly string[]): Values {
  const out: Values = isPlainObject(value) ? structuredClone(value) : {};
  for (const path of paths) {
    const parts = path.split('.');
    let at: unknown = out;
    for (const part of parts.slice(0, -1)) {
      at = isPlainObject(at) ? at[part] : undefined;
    }
    if (isPlainObject(at)) delete at[parts.at(-1)!];
  }
  return out;
}

/** The value at a dotted path. */
export function valueAt(value: unknown, path: string): unknown {
  let at = value;
  for (const part of path.split('.')) at = isPlainObject(at) ? at[part] : undefined;
  return at;
}

/** A copy of `value` with the field at a dotted path set (or removed, for undefined). */
export function withValueAt(value: Values, path: string, v: unknown): Values {
  const out = structuredClone(value);
  const parts = path.split('.');
  let at: Values = out;
  for (const part of parts.slice(0, -1)) {
    if (!isPlainObject(at[part])) {
      if (v === undefined) return out;
      at[part] = {};
    }
    at = at[part] as Values;
  }
  const last = parts.at(-1)!;
  if (v === undefined) delete at[last];
  else at[last] = structuredClone(v);
  return out;
}

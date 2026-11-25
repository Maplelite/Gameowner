import { z } from 'zod';
import { zodDef } from './zod-def.js';

const TEXT_KEYS = new WeakSet<object>();

/**
 * A content field that holds the string key of player-visible text (design 2.26.6), for
 * example `name: textKey().default('')`. The text is a row per locale in the string table,
 * translated in the editor's Text panel, and publish checks every key used has text in the
 * default locale. Chain `.default()` or `.optional()` after it.
 */
export function textKey(): z.ZodString {
  const schema = z.string();
  TEXT_KEYS.add(schema);
  return schema;
}

export function isTextKey(schema: z.ZodTypeAny): boolean {
  return TEXT_KEYS.has(schema);
}

type Def = { typeName?: string; [k: string]: unknown };
const defOf = (t: z.ZodTypeAny): Def => zodDef(t) as Def;

/** Whether a schema has a text-key field anywhere, so rows of it can hold string keys. */
export function hasTextKeys(schema: z.ZodTypeAny): boolean {
  const def = defOf(schema);
  switch (def.typeName) {
    case 'ZodOptional':
    case 'ZodNullable':
    case 'ZodDefault':
      return hasTextKeys(def.innerType as z.ZodTypeAny);
    case 'ZodEffects':
      return hasTextKeys(def.schema as z.ZodTypeAny);
    case 'ZodString':
      return TEXT_KEYS.has(schema);
    case 'ZodArray':
      return hasTextKeys(def.type as z.ZodTypeAny);
    case 'ZodRecord':
      return hasTextKeys(def.valueType as z.ZodTypeAny);
    case 'ZodObject':
      return Object.values((def.shape as () => Record<string, z.ZodTypeAny>)()).some(hasTextKeys);
    default:
      return false;
  }
}

/** The string keys a value holds in its schema's text-key fields (empty ones skipped). */
export function textKeysOf(schema: z.ZodTypeAny, value: unknown): string[] {
  const out: string[] = [];
  const walk = (s: z.ZodTypeAny, v: unknown): void => {
    if (v === undefined || v === null) return;
    const def = defOf(s);
    switch (def.typeName) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
        return walk(def.innerType as z.ZodTypeAny, v);
      case 'ZodEffects':
        return walk(def.schema as z.ZodTypeAny, v);
      case 'ZodString':
        if (TEXT_KEYS.has(s) && typeof v === 'string' && v !== '') out.push(v);
        return;
      case 'ZodArray':
        if (Array.isArray(v)) for (const item of v) walk(def.type as z.ZodTypeAny, item);
        return;
      case 'ZodRecord':
        if (typeof v === 'object') {
          for (const item of Object.values(v)) walk(def.valueType as z.ZodTypeAny, item);
        }
        return;
      case 'ZodObject': {
        if (typeof v !== 'object') return;
        const shape = (def.shape as () => Record<string, z.ZodTypeAny>)();
        for (const [k, field] of Object.entries(shape))
          walk(field, (v as Record<string, unknown>)[k]);
        return;
      }
      default:
    }
  };
  walk(schema, value);
  return out;
}

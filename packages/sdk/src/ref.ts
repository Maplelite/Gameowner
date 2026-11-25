import type { z } from 'zod';
import { zodDef } from './zod-def.js';

const REFS = new WeakMap<object, string>();

/**
 * A content field that names a row of a content type by its key (B4.2b), for example
 * `map: ref('core-world.map', z.number().int().positive())`. The editor's "where is this
 * used" finds every row that names a given row through these marks, in any module, with no
 * code of its own (review D3). Mark the finished field: checks such as `.int()` or `.min()`
 * make a new, unmarked schema, so call them inside; chain `.default()`, `.nullable()` or
 * `.optional()` after it. Null and empty text name nothing.
 */
export function ref<T extends z.ZodTypeAny>(contentType: string, schema: T): T {
  REFS.set(schema, contentType);
  return schema;
}

/** The content type a field was marked with, if any. */
export function refTypeOf(schema: z.ZodTypeAny): string | undefined {
  return REFS.get(schema);
}

/** One reference a row holds: the type and key it names, and the field path that holds it. */
export interface ContentRef {
  contentType: string;
  key: string;
  /** Dotted, with list positions: `prerequisites.0.skill`. */
  path: string;
}

type Def = { typeName?: string; [k: string]: unknown };
const defOf = (t: z.ZodTypeAny): Def => zodDef(t) as Def;

/** The content types a schema's reference fields can name. */
export function refTargets(schema: z.ZodTypeAny): Set<string> {
  const out = new Set<string>();
  const walk = (s: z.ZodTypeAny): void => {
    const target = REFS.get(s);
    if (target !== undefined) {
      out.add(target);
      return;
    }
    const def = defOf(s);
    switch (def.typeName) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
        return walk(def.innerType as z.ZodTypeAny);
      case 'ZodEffects':
        return walk(def.schema as z.ZodTypeAny);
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

/** The references a value holds in its schema's reference fields (null and '' skipped). */
export function refsOf(schema: z.ZodTypeAny, value: unknown): ContentRef[] {
  const out: ContentRef[] = [];
  const join = (path: string, part: string | number) => (path ? `${path}.${part}` : String(part));
  const walk = (s: z.ZodTypeAny, v: unknown, path: string): void => {
    if (v === undefined || v === null) return;
    const target = REFS.get(s);
    if (target !== undefined && (typeof v === 'string' || typeof v === 'number')) {
      if (v !== '') out.push({ contentType: target, key: String(v), path });
      return;
    }
    const def = defOf(s);
    switch (def.typeName) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
        return walk(def.innerType as z.ZodTypeAny, v, path);
      case 'ZodEffects':
        return walk(def.schema as z.ZodTypeAny, v, path);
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
          walk(field, (v as Record<string, unknown>)[k], join(path, k));
        }
        return;
      }
      default:
    }
  };
  walk(schema, value, '');
  return out;
}

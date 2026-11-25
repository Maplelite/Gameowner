import type { z } from 'zod';
import { zodDef } from './zod-def.js';

const LOCAL = new WeakSet<object>();

/**
 * A settings field that belongs to one server, not to the game (B4.8b): an address, a
 * sign-in provider, a security switch that is set one way on a test server and another on
 * the live one. When a game moves to another server as a file, these fields stay as they
 * are there. Wrap the whole field, after its default and description:
 * `publicUrl: serverLocal(z.string().default('').describe('…'))`. Fields bound to a secret
 * (`boundSecrets`) and the server's own config always stay too.
 */
export function serverLocal<S extends z.ZodTypeAny>(schema: S): S {
  LOCAL.add(schema);
  return schema;
}

export function isServerLocal(schema: z.ZodTypeAny): boolean {
  return LOCAL.has(schema);
}

type Def = { typeName?: string; [k: string]: unknown };
const defOf = (t: z.ZodTypeAny): Def => zodDef(t) as Def;

/**
 * The dotted paths of a settings schema's server-local fields, for example
 * `['publicUrl', 'legal.siteUrl']`. A marked object counts as one field.
 */
export function serverLocalPathsOf(schema: z.ZodTypeAny): string[] {
  const out: string[] = [];
  const walk = (s: z.ZodTypeAny, path: string): void => {
    if (path && LOCAL.has(s)) {
      out.push(path);
      return;
    }
    const def = defOf(s);
    switch (def.typeName) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
        return walk(def.innerType as z.ZodTypeAny, path);
      case 'ZodEffects':
        return walk(def.schema as z.ZodTypeAny, path);
      case 'ZodObject': {
        const shape = (def.shape as () => Record<string, z.ZodTypeAny>)();
        for (const [k, field] of Object.entries(shape)) walk(field, path ? `${path}.${k}` : k);
        return;
      }
      default:
    }
  };
  walk(schema, '');
  return out;
}

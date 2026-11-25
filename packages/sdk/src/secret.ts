import { z } from 'zod';
import { zodDef } from './zod-def.js';

const SECRETS = new WeakSet<object>();

/**
 * A settings field that holds a secret (B4.2c), such as a sign-in provider's client secret
 * or a payment or mail key: `clientSecret: secret('From the provider console').optional()`.
 * It is entered in the editor's settings screen, stored encrypted apart from the settings,
 * and never shown again: the settings object never holds it. The module reads it on the
 * server with `ctx.secrets.get('<path>')`. Chain `.optional()` after it; string checks
 * such as `.max()` make a new, unmarked schema. Secrets sit in objects, not lists.
 */
export function secret(description?: string): z.ZodString {
  const schema = description === undefined ? z.string() : z.string().describe(description);
  SECRETS.add(schema);
  return schema;
}

export function isSecret(schema: z.ZodTypeAny): boolean {
  return SECRETS.has(schema);
}

type Def = { typeName?: string; [k: string]: unknown };
const defOf = (t: z.ZodTypeAny): Def => zodDef(t) as Def;

/**
 * The dotted paths of a settings schema's secret fields, for example
 * `['providers.google.clientSecret']`. Throws for a secret inside a list or a record,
 * whose path would not stay the same.
 */
export function secretPathsOf(schema: z.ZodTypeAny): string[] {
  const out: string[] = [];
  const walk = (s: z.ZodTypeAny, path: string, listed: boolean): void => {
    const def = defOf(s);
    switch (def.typeName) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
        return walk(def.innerType as z.ZodTypeAny, path, listed);
      case 'ZodEffects':
        return walk(def.schema as z.ZodTypeAny, path, listed);
      case 'ZodString':
        if (!SECRETS.has(s)) return;
        if (listed) throw new Error(`secret field ${path} must not sit in a list or a record`);
        out.push(path);
        return;
      case 'ZodArray':
        return walk(def.type as z.ZodTypeAny, `${path}[]`, true);
      case 'ZodRecord':
        return walk(def.valueType as z.ZodTypeAny, `${path}.*`, true);
      case 'ZodObject': {
        const shape = (def.shape as () => Record<string, z.ZodTypeAny>)();
        for (const [k, field] of Object.entries(shape))
          walk(field, path ? `${path}.${k}` : k, listed);
        return;
      }
      default:
    }
  };
  walk(schema, '', false);
  return out;
}

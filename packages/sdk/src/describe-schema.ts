import type { z } from 'zod';
import { formulaContextOf } from './formula.js';
import { refTypeOf } from './ref.js';
import { isSecret } from './secret.js';
import { isTextKey } from './text-key.js';
import { zodDef } from './zod-def.js';

/**
 * A content schema as the editor's generated forms see it (design 21: database editors
 * generated from content schemas). Plain JSON, so the web app needs no zod.
 */
export type FieldSpec = (
  | {
      kind: 'string';
      min?: number;
      max?: number;
      pattern?: string;
      /** A formula of this context (design 2.19.1): checked and completed as it is typed. */
      formula?: string;
      /** The string key of player-visible text, translated in the Text panel (2.26.6). */
      text?: boolean;
      /** A secret (B4.2c): entered, replaced or cleared, never shown. */
      secret?: boolean;
    }
  | { kind: 'number'; int: boolean; min?: number; max?: number; step?: number }
  | { kind: 'boolean' }
  | { kind: 'enum'; values: string[] }
  | { kind: 'literal'; value: string | number | boolean | null }
  | { kind: 'array'; item: FieldSpec }
  | { kind: 'object'; fields: Record<string, FieldSpec> }
  | { kind: 'record'; value: FieldSpec }
  /** Binary data, such as map layers: edited by its own tool, shown as a size. */
  | { kind: 'bytes' }
  /** Anything else (condition trees, unions): edited as JSON text. */
  | { kind: 'json' }
) & {
  optional?: boolean;
  nullable?: boolean;
  default?: unknown;
  description?: string;
  /** The content type whose row this names by key (`ref()`, B4.2b). */
  ref?: string;
};

type Def = { typeName?: string; description?: string; [k: string]: unknown };
type Check = { kind: string; value?: number; regex?: RegExp; inclusive?: boolean };

const defOf = (t: z.ZodTypeAny): Def => zodDef(t) as Def;

/** Describes a zod schema for a form. Unknown shapes become JSON fields, never errors. */
export function describeSchema(schema: z.ZodTypeAny): FieldSpec {
  const def = defOf(schema);
  const base = describeInner(schema);
  const target = refTypeOf(schema);
  const spec = target ? { ...base, ref: target } : base;
  return def.description && !spec.description ? { ...spec, description: def.description } : spec;
}

function describeInner(schema: z.ZodTypeAny): FieldSpec {
  const def = defOf(schema);
  switch (def.typeName) {
    case 'ZodOptional':
      return { ...describeSchema(def.innerType as z.ZodTypeAny), optional: true };
    case 'ZodNullable':
      return { ...describeSchema(def.innerType as z.ZodTypeAny), nullable: true };
    case 'ZodDefault': {
      const inner = describeSchema(def.innerType as z.ZodTypeAny);
      const value = (def.defaultValue as () => unknown)();
      return { ...inner, default: value instanceof Uint8Array ? undefined : value };
    }
    case 'ZodString': {
      const spec: FieldSpec = { kind: 'string' };
      const context = formulaContextOf(schema);
      if (context) spec.formula = context;
      if (isTextKey(schema)) spec.text = true;
      if (isSecret(schema)) spec.secret = true;
      for (const c of (def.checks as Check[]) ?? []) {
        if (c.kind === 'min') spec.min = c.value;
        else if (c.kind === 'max') spec.max = c.value;
        else if (c.kind === 'length') spec.min = spec.max = c.value;
        else if (c.kind === 'regex' && c.regex) spec.pattern = c.regex.source;
      }
      return spec;
    }
    case 'ZodNumber': {
      const spec: FieldSpec = { kind: 'number', int: false };
      for (const c of (def.checks as Check[]) ?? []) {
        if (c.kind === 'int') spec.int = true;
        else if (c.kind === 'min') spec.min = c.value;
        else if (c.kind === 'max') spec.max = c.value;
        else if (c.kind === 'multipleOf') spec.step = c.value;
      }
      return spec;
    }
    case 'ZodBoolean':
      return { kind: 'boolean' };
    case 'ZodEnum':
      return { kind: 'enum', values: [...(def.values as string[])] };
    case 'ZodNativeEnum':
      return {
        kind: 'enum',
        values: Object.values(def.values as Record<string, string>).filter(
          (v) => typeof v === 'string',
        ),
      };
    case 'ZodLiteral':
      return { kind: 'literal', value: def.value as string | number | boolean | null };
    case 'ZodArray':
      return { kind: 'array', item: describeSchema(def.type as z.ZodTypeAny) };
    case 'ZodObject': {
      const shape = (def.shape as () => Record<string, z.ZodTypeAny>)();
      return {
        kind: 'object',
        fields: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, describeSchema(v)])),
      };
    }
    case 'ZodRecord':
      return { kind: 'record', value: describeSchema(def.valueType as z.ZodTypeAny) };
    case 'ZodEffects':
      // Refinements and preprocessing keep the inner shape, except a bytes column
      // (z.custom<Uint8Array>, or base64 text preprocessed into bytes).
      return isBytes(schema) ? { kind: 'bytes' } : describeSchema(def.schema as z.ZodTypeAny);
    default:
      // Unions, lazy condition trees, unknown and any.
      return { kind: 'json' };
  }
}

/** Accepts bytes and refuses a plain object: how content schemas spell a bytes column. */
function isBytes(schema: z.ZodTypeAny): boolean {
  return schema.safeParse(new Uint8Array(1)).success && !schema.safeParse({}).success;
}

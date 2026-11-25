import { z } from 'zod';

const FORMULAS = new WeakMap<object, string>();

/**
 * A content field that holds a formula of a context (design 2.19.1), for example
 * `formula: formula('characters.stat').default('')`. The editor checks it as it is typed,
 * completes names from the context and offers a test panel. Chain `.default()` or
 * `.optional()` after it; string checks such as `.max()` make a new, unmarked schema.
 */
export function formula(context: string): z.ZodString {
  const schema = z.string();
  FORMULAS.set(schema, context);
  return schema;
}

/** The formula context a schema was marked with, if any. */
export function formulaContextOf(schema: z.ZodTypeAny): string | undefined {
  return FORMULAS.get(schema);
}

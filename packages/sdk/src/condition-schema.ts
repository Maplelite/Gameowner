import { z } from 'zod';
import type { ConditionNode } from './registries.js';

/**
 * A condition tree as content stores it (design 2.19.2): all, any, not, or one named
 * condition with its parameters. Publish checks the names with `conditions.validate`.
 */
export const conditionNodeSchema: z.ZodType<ConditionNode> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionNodeSchema) }),
    z.object({ any: z.array(conditionNodeSchema) }),
    z.object({ not: conditionNodeSchema }),
    z.object({ condition: z.string().min(1), params: z.unknown().optional() }),
  ]),
);

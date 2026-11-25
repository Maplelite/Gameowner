/**
 * Formula language (design 2.19.1): pure expressions over numbers and booleans with
 * arithmetic, comparison, and/or/not, parentheses and function calls. No loops,
 * assignment, strings or user-defined functions.
 */
export type ExprType = 'number' | 'boolean';

/** A `key` parameter takes a bare name such as a stat key: `a.stat(str)`. */
export type ExprParam = ExprType | 'key';

export type ExprValue = number | boolean;

export interface ExprFunctionDef {
  /** May contain dots, for example `a.stat`. */
  name: string;
  params: ExprParam[];
  /** The last parameter may repeat, as in min(a, b, c). */
  variadic?: boolean;
  returns: ExprType;
  /**
   * Implementation for functions registered globally. Context functions (declared on a
   * context) get their implementation from the evaluation environment instead.
   */
  impl?: (args: (ExprValue | string)[], env: ExprEnv) => ExprValue;
  /** Optional check of `key` arguments at compile time, for example against stat keys. */
  validateKey?: (index: number, key: string) => string | undefined;
  /** Keys the editor offers while a formula is typed, for example the stat keys. */
  suggestKeys?: () => string[] | Promise<string[]>;
  /**
   * The content type whose rows the `key` arguments name by key, for example
   * `characters.stat-def`, so the editor's "where is this used" finds the formulas that
   * use a row (B4.2b).
   */
  keyType?: string;
}

/** A context as the editor's formula field sees it: what it may read and call. */
export interface ExprContextInfo {
  name: string;
  returns: ExprType;
  variables: Record<string, ExprType>;
  functions: {
    name: string;
    params: ExprParam[];
    variadic: boolean;
    returns: ExprType;
    /** `context` functions belong to this context; `global` ones work in every formula. */
    scope: 'context' | 'global';
    /** The content type its `key` arguments name, if any. */
    keyType?: string;
  }[];
}

export interface ExprContextDef {
  /** `<module>.<name>`, for example `combat.damage`. */
  name: string;
  /** What the formula must produce. */
  returns: ExprType;
  variables: Record<string, ExprType>;
  functions?: ExprFunctionDef[];
}

export interface ExprEnv {
  variables?: Record<string, ExprValue>;
  /** Implementations of the context's functions, bound for this evaluation. */
  functions?: Record<string, (...args: (ExprValue | string)[]) => ExprValue>;
  /** Reads a content table for table(name, key). */
  table?: (name: string, key: number) => number;
  /** Seeded server random source in [0, 1). The client never evaluates authoritative formulas. */
  random?: () => number;
}

export interface CompiledExpression {
  readonly source: string;
  readonly context: string;
  readonly returns: ExprType;
  /** Names read by the formula, for dependency views and cycle checks. */
  readonly variables: readonly string[];
  readonly functions: readonly string[];
  /** Key arguments per function, for example { 'a.stat': ['str', 'dex'] }. */
  readonly keys: Readonly<Record<string, readonly string[]>>;
  evaluate(env?: ExprEnv): ExprValue;
  evaluateNumber(env?: ExprEnv): number;
}

export interface ExpressionError {
  message: string;
  /** Offset into the source. */
  position: number;
}

export interface ExpressionEngine {
  registerFunction(def: ExprFunctionDef): void;
  defineContext(def: ExprContextDef): void;
  hasContext(name: string): boolean;
  /** Throws an error with `issues` on failure. */
  compile(source: string, context: string): CompiledExpression;
  check(source: string, context: string): ExpressionError[];
  /** Every defined context. */
  contexts(): string[];
  describe(context: string): ExprContextInfo | undefined;
  /** Suggestions for a function's key arguments in a context (empty when it has none). */
  suggestKeys(context: string, fn: string): Promise<string[]>;
}

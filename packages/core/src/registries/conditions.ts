import type {
  ConditionContext,
  ConditionDef,
  ConditionNode,
  ConditionRegistry,
  EntityId,
  ValidationIssue,
} from '@mmorpg/sdk';
import type { Ownership } from '../owner.js';

interface Entry {
  def: ConditionDef<unknown>;
  owner: string;
}

const MAX_DEPTH = 32;

/** Named true or false checks that modules register and any module evaluates (2.19.2). */
export class CoreConditions {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly ownership: Ownership) {}

  forOwner(owner: string): ConditionRegistry {
    return {
      register: (def) => this.register(owner, def as ConditionDef<unknown>),
      has: (name) => this.entries.has(name),
      list: () => this.list(),
      params: (name) => this.entries.get(name)?.def.params,
      validate: (node) => this.validate(node),
      evaluate: (node, entity, context) => this.evaluate(node, entity, context ?? {}),
    };
  }

  register<P>(owner: string, def: ConditionDef<P>): void {
    if (this.entries.has(def.name))
      throw new Error(`condition '${def.name}' is already registered`);
    this.entries.set(def.name, { def: def as ConditionDef<unknown>, owner });
    this.ownership.add(owner, () => this.entries.delete(def.name));
  }

  list(): { name: string; module: string; description?: string }[] {
    return [...this.entries.values()].map((e) => ({
      name: e.def.name,
      module: e.owner,
      description: e.def.description,
    }));
  }

  validate(node: ConditionNode, depth = 0): ValidationIssue[] {
    if (depth > MAX_DEPTH) return [{ severity: 'error', message: 'condition tree is too deep' }];
    if ('all' in node) return node.all.flatMap((n) => this.validate(n, depth + 1));
    if ('any' in node) return node.any.flatMap((n) => this.validate(n, depth + 1));
    if ('not' in node) return this.validate(node.not, depth + 1);
    const entry = this.entries.get(node.condition);
    if (!entry) {
      return [
        {
          severity: 'error',
          message: `unknown condition '${node.condition}' (is its module enabled?)`,
        },
      ];
    }
    const parsed = entry.def.params.safeParse(node.params ?? {});
    if (!parsed.success) {
      return [
        {
          severity: 'error',
          message: `condition '${node.condition}' has invalid parameters: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        },
      ];
    }
    return [];
  }

  /** Unknown conditions evaluate to false: content that slipped past validation never grants access. */
  evaluate(
    node: ConditionNode,
    entity: EntityId | null,
    context: ConditionContext,
    depth = 0,
  ): boolean {
    if (depth > MAX_DEPTH) return false;
    if ('all' in node) return node.all.every((n) => this.evaluate(n, entity, context, depth + 1));
    if ('any' in node) return node.any.some((n) => this.evaluate(n, entity, context, depth + 1));
    if ('not' in node) return !this.evaluate(node.not, entity, context, depth + 1);
    const entry = this.entries.get(node.condition);
    if (!entry) return false;
    const parsed = entry.def.params.safeParse(node.params ?? {});
    if (!parsed.success) return false;
    return entry.def.check(entity, parsed.data, context);
  }
}

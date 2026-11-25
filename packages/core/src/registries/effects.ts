import type {
  CostCheckResult,
  CostDef,
  EffectContext,
  EffectDef,
  EffectEntry,
  EffectRegistry,
  EffectRunResult,
  StatBonus,
  ValidationIssue,
} from '@mmorpg/sdk';
import type { CoreLogger } from '../logger.js';
import type { Ownership } from '../owner.js';

/**
 * Typed effect and cost handlers shared by skills, items, events and mobs (2.19.3).
 * Missing handlers are caught at publish; at runtime they are skipped and logged.
 */
export class CoreEffects {
  private readonly effects = new Map<string, { def: EffectDef<unknown>; owner: string }>();
  private readonly costs = new Map<string, { def: CostDef<unknown>; owner: string }>();

  constructor(
    private readonly ownership: Ownership,
    private readonly log: CoreLogger,
  ) {}

  forOwner(owner: string): EffectRegistry {
    return {
      registerEffect: (def) => this.registerEffect(owner, def as EffectDef<unknown>),
      registerCost: (def) => this.registerCost(owner, def as CostDef<unknown>),
      hasEffect: (t) => this.effects.has(t),
      hasCost: (t) => this.costs.has(t),
      list: () => [
        ...[...this.effects.values()].map((e) => ({
          kind: 'effect' as const,
          type: e.def.type,
          module: e.owner,
        })),
        ...[...this.costs.values()].map((e) => ({
          kind: 'cost' as const,
          type: e.def.type,
          module: e.owner,
        })),
      ],
      validateEffects: (entries) => this.validate(entries, 'effect'),
      validateCosts: (entries) => this.validate(entries, 'cost'),
      run: (entries, ctx) => this.run(entries, ctx),
      checkCosts: (entries, ctx) => this.checkCosts(entries, ctx),
      commitCosts: (entries, ctx) => this.commitCosts(entries, ctx),
      refundCosts: (entries, ctx) => this.refundCosts(entries, ctx),
    };
  }

  registerEffect<P>(owner: string, def: EffectDef<P>): void {
    if (this.effects.has(def.type))
      throw new Error(`effect type '${def.type}' is already registered`);
    this.effects.set(def.type, { def: def as EffectDef<unknown>, owner });
    this.ownership.add(owner, () => this.effects.delete(def.type));
  }

  registerCost<P>(owner: string, def: CostDef<P>): void {
    if (this.costs.has(def.type)) throw new Error(`cost kind '${def.type}' is already registered`);
    this.costs.set(def.type, { def: def as CostDef<unknown>, owner });
    this.ownership.add(owner, () => this.costs.delete(def.type));
  }

  validate(entries: EffectEntry[], kind: 'effect' | 'cost'): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (const [i, e] of entries.entries()) {
      const entry = kind === 'effect' ? this.effects.get(e.type) : this.costs.get(e.type);
      if (!entry) {
        issues.push({
          severity: 'error',
          message: `entry ${i + 1}: no handler for ${kind} '${e.type}' (is its module enabled?)`,
        });
        continue;
      }
      const parsed = entry.def.params.safeParse(e.params ?? {});
      if (!parsed.success) {
        issues.push({
          severity: 'error',
          message: `entry ${i + 1}: invalid parameters for ${kind} '${e.type}': ${parsed.error.issues.map((x) => x.message).join('; ')}`,
        });
      }
    }
    return issues;
  }

  async run(entries: EffectEntry[], ctx: EffectContext): Promise<EffectRunResult> {
    const applied: string[] = [];
    const skipped: string[] = [];
    for (const e of entries) {
      const entry = this.effects.get(e.type);
      const parsed = entry?.def.params.safeParse(e.params ?? {});
      if (!entry || !parsed?.success) {
        this.log.warn('effect skipped', {
          type: e.type,
          reason: entry ? 'invalid parameters' : 'no handler',
        });
        skipped.push(e.type);
        continue;
      }
      await entry.def.apply(ctx, parsed.data);
      applied.push(e.type);
    }
    return { applied, skipped };
  }

  private parsedCosts(entries: EffectEntry[]): { def: CostDef<unknown>; params: unknown }[] {
    return entries.flatMap((e) => {
      const entry = this.costs.get(e.type);
      const parsed = entry?.def.params.safeParse(e.params ?? {});
      if (!entry || !parsed?.success) {
        this.log.warn('cost skipped', {
          type: e.type,
          reason: entry ? 'invalid parameters' : 'no handler',
        });
        return [];
      }
      return [{ def: entry.def, params: parsed.data }];
    });
  }

  checkCosts(entries: EffectEntry[], ctx: EffectContext): CostCheckResult {
    for (const { def, params } of this.parsedCosts(entries)) {
      const r = def.check(ctx, params);
      if (!r.ok) return { ok: false, type: def.type, reason: r.reason };
    }
    return { ok: true };
  }

  commitCosts(entries: EffectEntry[], ctx: EffectContext): StatBonus[] {
    return this.parsedCosts(entries).flatMap(({ def, params }) => def.commit(ctx, params) ?? []);
  }

  refundCosts(entries: EffectEntry[], ctx: EffectContext): void {
    for (const { def, params } of this.parsedCosts(entries)) def.refund(ctx, params);
  }
}

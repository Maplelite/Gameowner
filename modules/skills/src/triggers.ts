import type {
  ContentSnapshot,
  EntityDamaged,
  EntityEvaded,
  EntityId,
  EntityKilled,
  ModuleContext,
} from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { Casting } from './casting.js';
import { bindEffects, castValues, skillDefs, type TRIGGERS, type SkillDef } from './content.js';

type Trigger = (typeof TRIGGERS)[number];

/**
 * How deep triggers may set each other off within one moment. Hits a trigger makes are
 * marked and set off nothing, so this only bounds kills and low HP that follow a trigger
 * (its effects and its skill).
 */
const MAX_DEPTH = 4;
/** How often internal cooldowns that ran out are forgotten, in ms of tick time. */
const SWEEP_MS = 10_000;

/**
 * Triggers (design 9.1, 9.4; B5.4c): procs on hit, a critical or a kill, saves at low HP and
 * counters when hit, on a block or on a dodge, for the skills characters in the world have
 * learned. Each fires when its `when` condition holds on the holder, with its chance, and
 * then waits its internal cooldown (tick time, per character and skill). It runs its
 * effects through the registry and casts its skill through the cast pipeline's
 * `strikeNow`; skills never writes HP. Hits a trigger makes are marked (`triggered`) and
 * set off no trigger, and damage that is not a hit (damage over time, a damage effect, a
 * reflect) sets off no hit, critical, hurt or counter trigger, so nothing loops. Low HP
 * fires once each time HP falls past the line.
 */
export class Triggers {
  /** Character and skill -> tick time it may fire again. */
  private readonly cooldowns = new Map<string, number>();
  private cache: { snapshot: ContentSnapshot; byKind: Map<Trigger, SkillDef[]> } | undefined;
  private depth = 0;
  private nextSweepAt = 0;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly casting: Casting,
    /** A character's learned levels, when it is in the world. */
    private readonly levels: (characterId: number) => ReadonlyMap<number, number> | undefined,
    private readonly random: () => number,
  ) {}

  private combat(): CombatApi {
    return this.ctx.modules.api<CombatApi>('combat')!;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  /** Skills with a trigger, by what sets them off; read again when the content changes. */
  private skills(kind: Trigger): SkillDef[] {
    const snapshot = this.ctx.content.snapshot();
    if (this.cache?.snapshot !== snapshot) {
      const byKind = new Map<Trigger, SkillDef[]>();
      for (const s of snapshot.all(skillDefs).values()) {
        if (s.trigger.on === 'none') continue;
        byKind.set(s.trigger.on, [...(byKind.get(s.trigger.on) ?? []), s]);
      }
      this.cache = { snapshot, byKind };
    }
    return this.cache.byKind.get(kind) ?? [];
  }

  private characterOf(entity: EntityId): number | undefined {
    const world = this.world();
    return world.spaceOf(entity)?.world.get(entity, world.characters);
  }

  /** A hit or damage: on hit and on a critical for the attacker, hurt and low HP for the target. */
  onDamaged(e: EntityDamaged): void {
    if (e.hit && !e.triggered && e.source !== null && e.source !== e.target) {
      this.fire(e.source, 'hit', e.target);
      if (e.critical) this.fire(e.source, 'critical', e.target);
      this.fire(e.target, 'hurt', e.source);
    }
    this.lowHp(e.target, e.amount, e.source);
  }

  /** A hit on the holder missed or was blocked: counters. */
  onEvaded(e: EntityEvaded): void {
    if (e.triggered) return;
    this.fire(e.target, e.outcome === 'blocked' ? 'block' : 'dodge', e.source);
  }

  onKilled(e: EntityKilled): void {
    if (e.killer !== null && e.killer !== e.target) this.fire(e.killer, 'kill', e.target);
  }

  /** HP fell past a low-HP trigger's line with this damage, and the holder lives. */
  private lowHp(holder: EntityId, amount: number, source: EntityId | null): void {
    if (!(amount > 0) || this.skills('low_hp').length === 0) return;
    const h = this.combat().health(holder);
    if (!h || h.dead || !(h.max > 0)) return;
    const now = (h.hp / h.max) * 100;
    const before = ((h.hp + amount) / h.max) * 100;
    this.fire(holder, 'low_hp', source, (line) => before >= line && now < line);
  }

  private fire(
    holder: EntityId,
    kind: Trigger,
    other: EntityId | null,
    crossed?: (line: number) => boolean,
  ): void {
    const skills = this.skills(kind);
    if (skills.length === 0) return;
    const characterId = this.characterOf(holder);
    const levels = characterId === undefined ? undefined : this.levels(characterId);
    if (characterId === undefined || !levels) return;
    for (const skill of skills) {
      const level = levels.get(skill.id) ?? 0;
      if (level <= 0) continue;
      if (crossed && !crossed(castValues(skill, level).hpBelow)) continue;
      this.tryFire(holder, characterId, skill, level, other);
    }
  }

  /** The checks, the roll and the internal cooldown, then the trigger's effects and skill. */
  private tryFire(
    holder: EntityId,
    characterId: number,
    skill: SkillDef,
    level: number,
    other: EntityId | null,
  ): void {
    if (this.depth >= MAX_DEPTH) return;
    const combat = this.combat();
    const health = combat.health(holder);
    const space = this.world().spaceOf(holder);
    if (!health || health.dead || !space) return;
    const key = `${characterId}:${skill.id}`;
    const now = this.casting.now();
    if ((this.cooldowns.get(key) ?? -Infinity) > now) return;
    const t = skill.trigger;
    const data = { characterId, triggered: true };
    if (t.when && !this.ctx.conditions.evaluate(t.when, holder, { spaceId: space.id, data })) {
      return;
    }
    const weapons = skill.casting.weapons;
    if (weapons.length > 0 && !weapons.includes(combat.weaponOf(holder).key)) return;
    const v = castValues(skill, level);
    if (!(this.random() * 100 < v.triggerChance)) return;
    if (v.triggerCooldownMs > 0) this.cooldowns.set(key, now + v.triggerCooldownMs);
    const target = t.target === 'self' ? holder : other;
    this.depth++;
    try {
      this.casting.announceTriggered(holder, skill.id, other);
      // Each effect runs on its own, so each starts now, inside this trigger's depth: what it
      // sets off (a kill, low HP) counts towards the limit. The registry would wait for each
      // before the next, and those would start after the depth is back.
      for (const effect of target === null ? [] : bindEffects(t.effects, v.row)) {
        void this.ctx.effects
          .run([effect], { source: holder, target, spaceId: space.id, data })
          .catch((err: unknown) =>
            this.ctx.log.error('trigger effect failed', { skill: skill.id, err: String(err) }),
          );
      }
      if (t.skill !== 0) {
        const cast = this.ctx.content.snapshot().get(skillDefs, t.skill);
        const at = Math.min(level, cast?.max_level ?? level);
        this.casting.strikeNow(holder, characterId, t.skill, at, other ?? undefined);
      }
    } finally {
      this.depth--;
    }
  }

  /** Each tick: now and then, internal cooldowns that ran out are forgotten. */
  step(now: number): void {
    if (now < this.nextSweepAt) return;
    this.nextSweepAt = now + SWEEP_MS;
    for (const [key, at] of this.cooldowns) if (at <= now) this.cooldowns.delete(key);
  }
}

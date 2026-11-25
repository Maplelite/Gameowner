import type { EntityDamaged, EntityId, ModuleContext } from '@mmorpg/sdk';
import type { Actor, CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import {
  HARMFUL,
  statusDefs,
  TICK_CONTEXT,
  type Action,
  type State,
  type StatusDef,
} from './content.js';
import { statusesMessage } from './messages.js';
import type { StatusSettings } from './settings.js';

/** One running status on an entity. */
interface Active {
  id: number;
  def: StatusDef;
  stacks: number;
  source: EntityId | null;
  expiresAt: number;
  nextTickAt: number;
  /** The duration it was applied with, for replace_stronger. */
  durationMs: number;
  /**
   * Percent of the status's stat modifiers this copy gives (E19): 100 is the status's own
   * numbers. The last application sets it, so a skill cast at a higher level replaces it.
   */
  potency: number;
  /** Damage and healing of one tick per stack, worked out when it was applied (B5.13). */
  tickDamage: number;
  tickHeal: number;
  /** What keeps it on (a toggle skill): only that renews or removes this copy. */
  holder?: string;
  /** Put on by a player or a player's summon (PvP, b82g): its damage asks the PvP rules. */
  fromPlayer?: boolean;
}

export interface ApplyOptions {
  source?: EntityId | null;
  /** Overrides the definition's duration. */
  durationMs?: number;
  stacks?: number;
  /**
   * Percent of the status's stat modifiers this application gives (E19), for example a
   * skill's level column: 150 makes +10 strength +15. Default 100. Ticks are not scaled.
   */
  potency?: number;
  /**
   * Something that keeps the status on while it lasts (a toggle skill). Its copy is its own:
   * applying again with the same holder only renews the time (no stacks, no diminishing
   * returns), other copies of the status do not merge into it, and `removeHeld` takes off
   * only this one.
   */
  holder?: string;
  /**
   * Where the status comes from (B5.13, Tick power): the level of the skill that applies it
   * and the stat its ticks grow with, for the status's tick formulas.
   */
  power?: { skillLevel?: number; tickStat?: string };
}

export type ApplyResult = 'applied' | 'refreshed' | 'stacked' | 'ignored' | 'immune' | 'unknown';

/**
 * One modifier's value on a copy of a status (E19): flat and percent bonuses times the
 * potency and the stacks; a multiplier's part above 1 times the potency, to the power of the
 * stacks (x1.2 at potency 150 is x1.3).
 */
export function modifierValue(
  stage: 'flat' | 'percent' | 'multiplier',
  value: number,
  potency: number,
  stacks: number,
): number {
  const scale = potency / 100;
  if (stage !== 'multiplier') return value * scale * stacks;
  // At 100 the status's own number as it is, with no rounding on the way.
  return (scale === 1 ? value : 1 + (value - 1) * scale) ** stacks;
}

/**
 * Statuses on entities (design 9.6): applied with their stacking rule and diminishing
 * returns, ticking damage and healing through combat, adding stat modifiers to players,
 * blocking actions, keeping auras on whoever is near, and removed by time, death,
 * cleanse, dispel or the player.
 */
export class StatusService {
  private readonly active = new Map<EntityId, Active[]>();
  /** Recent crowd control per target, for diminishing returns. */
  private readonly recentCc = new Map<EntityId, { at: number; count: number }>();
  /** Categories or status keys an entity ignores (monster immunities, B5.6). */
  private readonly immunities = new Map<EntityId, Set<string>>();
  /** Counts each entity's status changes, so clients that see it hear of each (B5.9b). */
  private readonly versions = new Map<EntityId, number>();
  private nextId = 1;
  private nextAuraAt = 0;
  private time = 0;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => StatusSettings,
  ) {}

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private combat(): CombatApi | undefined {
    return this.ctx.modules.api<CombatApi>('combat');
  }

  /** The server time statuses run on: the tick's, so tests can step it. */
  now(): number {
    return this.time;
  }

  /** A player, or a summon that acts for one (combat's owner, B5.8): PvP rules apply. */
  private actsForPlayer(entity: EntityId): boolean {
    if (this.characterOf(entity) !== undefined) return true;
    return this.combat()?.actorOf(entity)?.owner?.kind === 'player';
  }

  private characterOf(entity: EntityId): number | undefined {
    const world = this.world();
    return world.spaceOf(entity)?.world.get(entity, world.characters);
  }

  def(key: string): StatusDef | undefined {
    return this.ctx.content.snapshot().get(statusDefs, key);
  }

  /** Makes an entity ignore categories or status keys (monsters and bosses, design 9.6). */
  setImmune(entity: EntityId, keysOrCategories: string[]): void {
    this.immunities.set(entity, new Set(keysOrCategories));
  }

  /** Applies a status by key. */
  apply(target: EntityId, key: string, options: ApplyOptions = {}): ApplyResult {
    const def = this.def(key);
    if (!def) return 'unknown';
    const immune = this.immunities.get(target);
    if (immune?.has(def.key) || immune?.has(def.category)) return 'immune';
    const now = this.now();
    let durationMs = options.durationMs ?? def.duration_ms;
    const potency = Math.max(0, options.potency ?? 100);
    const list = this.active.get(target) ?? [];
    const ticks = this.ticksOf(def, options);
    if (options.holder !== undefined) {
      const held = list.find((a) => a.holder === options.holder && a.def.key === key);
      if (held) {
        held.expiresAt = now + durationMs;
        held.durationMs = durationMs;
        held.tickDamage = ticks.damage;
        held.tickHeal = ticks.heal;
        if (held.potency !== potency) {
          this.unmodify(target, held);
          held.potency = potency;
          this.modify(target, held);
        }
        this.changed(target);
        return 'refreshed';
      }
    }
    if (def.category === 'crowd_control') {
      durationMs = this.ccDuration(target, options.source ?? null, durationMs, now);
      if (durationMs <= 0) return 'immune';
    }
    this.active.set(target, list);
    const same =
      def.stacking === 'independent' || options.holder !== undefined
        ? undefined
        : list.find((a) => a.def.key === key && a.holder === undefined);
    const stacks = Math.max(1, options.stacks ?? 1);
    let result: ApplyResult = 'applied';
    if (same) {
      // Stronger is a higher potency (E19), then a longer time left.
      if (
        def.stacking === 'replace_stronger' &&
        (potency < same.potency || (potency === same.potency && durationMs <= same.expiresAt - now))
      ) {
        return 'ignored';
      }
      this.unmodify(target, same);
      same.def = def;
      same.source = options.source ?? null;
      same.fromPlayer = same.source !== null && this.actsForPlayer(same.source);
      same.expiresAt = now + durationMs;
      same.durationMs = durationMs;
      same.potency = potency;
      same.tickDamage = ticks.damage;
      same.tickHeal = ticks.heal;
      if (def.stacking === 'stack') {
        same.stacks = Math.min(def.max_stacks, same.stacks + stacks);
        result = 'stacked';
      } else result = 'refreshed';
      this.modify(target, same);
    } else {
      const a: Active = {
        id: this.nextId++,
        def,
        stacks: Math.min(def.max_stacks, stacks),
        source: options.source ?? null,
        expiresAt: now + durationMs,
        nextTickAt: def.tick_ms > 0 ? now + def.tick_ms : Infinity,
        durationMs,
        potency,
        tickDamage: ticks.damage,
        tickHeal: ticks.heal,
        ...(options.holder === undefined ? {} : { holder: options.holder }),
        fromPlayer: options.source != null && this.actsForPlayer(options.source),
      };
      list.push(a);
      this.modify(target, a);
    }
    this.changed(target);
    return result;
  }

  /**
   * One tick's damage and healing per stack (B5.13, Tick power): the status's fixed numbers
   * plus its formulas, read now with the source's stats and the skill's level, so what is
   * running keeps its numbers when the caster's stats change. A formula that does not
   * compile (a hand-made row) counts 0 and is logged.
   */
  private ticksOf(def: StatusDef, options: ApplyOptions): { damage: number; heal: number } {
    const extra = (source: string): number => {
      if (!source.trim()) return 0;
      const combat = this.combat();
      const caster = options.source ?? null;
      const stat = (key: string) => (caster === null ? 0 : (combat?.statOf(caster, key) ?? 0));
      try {
        const value = this.ctx.expressions.compile(source, TICK_CONTEXT).evaluateNumber({
          variables: {
            tick_power: stat(options.power?.tickStat || this.settings().tickPowerStat),
            skill_level: options.power?.skillLevel ?? 0,
            level: caster === null ? 1 : (combat?.levelOf(caster) ?? 1),
          },
          functions: { 'c.stat': (key) => stat(String(key)) },
        });
        return Number.isFinite(value) ? Math.max(0, value) : 0;
      } catch (err) {
        this.ctx.log.error('tick formula failed', { status: def.key, err: String(err) });
        return 0;
      }
    };
    return {
      damage: def.tick_damage + extra(def.tick_damage_formula),
      heal: def.tick_heal + extra(def.tick_heal_formula),
    };
  }

  /**
   * Crowd control duration after the target's resistance, PvP scaling and diminishing
   * returns: each one within the window lasts the next step's percent.
   */
  private ccDuration(target: EntityId, source: EntityId | null, ms: number, now: number): number {
    const s = this.settings();
    const recent = this.recentCc.get(target);
    const count = recent && now - recent.at < s.drWindowMs ? recent.count : 0;
    const step = s.drSteps[count];
    if (step === undefined) return 0;
    this.recentCc.set(target, { at: now, count: count + 1 });
    let out = (ms * step) / 100;
    const characterId = this.characterOf(target);
    let resist = 0;
    if (characterId !== undefined) {
      try {
        resist = this.characters().stats.value(characterId, s.resistStat);
      } catch {
        // Not loaded: no resistance.
      }
      if (source !== null && this.actsForPlayer(source)) {
        out = (out * s.pvpDurationPercent) / 100;
      }
    } else {
      // A monster's stat values (mobs, B5.6) are combat's (design 9.6: monsters resist too).
      resist = this.combat()?.statOf(target, s.resistStat) ?? 0;
    }
    out *= 1 - Math.min(90, Math.max(0, resist)) / 100;
    return Math.round(out);
  }

  /** Statuses on an entity, for the buff bar and tests. */
  list(entity: EntityId): { key: string; stacks: number; remainingMs: number }[] {
    const now = this.now();
    return (this.active.get(entity) ?? []).map((a) => ({
      key: a.def.key,
      stacks: a.stacks,
      remainingMs: Math.max(0, a.expiresAt - now),
    }));
  }

  /**
   * A number that changes whenever an entity's statuses do (B5.9b); undefined while it
   * never had any. Cheap: asked for everything each client sees, every tick.
   */
  lookVersion(entity: EntityId): number | undefined {
    return this.versions.get(entity);
  }

  /** How an entity's statuses look (B5.9b), one entry per key. */
  looks(entity: EntityId): {
    key: string;
    category: string;
    tint: string;
    effect: string;
    stealth: boolean;
    invincible: boolean;
  }[] {
    const seen = new Set<string>();
    const statuses = [];
    for (const a of this.active.get(entity) ?? []) {
      if (seen.has(a.def.key)) continue;
      seen.add(a.def.key);
      statuses.push({
        key: a.def.key,
        category: a.def.category,
        tint: a.def.look.tint,
        effect: a.def.look.effect,
        stealth: a.def.states.includes('stealth'),
        invincible: a.def.states.includes('invincible'),
      });
    }
    return statuses;
  }

  has(entity: EntityId, key: string): boolean {
    return (this.active.get(entity) ?? []).some((a) => a.def.key === key);
  }

  /** Whether a status stops the entity doing this (stun: move, cast, attack). */
  blocked(entity: EntityId, action: Action): boolean {
    return (this.active.get(entity) ?? []).some((a) => a.def.blocks.includes(action));
  }

  /**
   * Whether a status puts the entity in a special state (B5.4c): stealth, invincible or
   * taunted; with `source`, only a status that entity gave (who taunted it).
   */
  inState(entity: EntityId, state: State, source?: EntityId): boolean {
    return (this.active.get(entity) ?? []).some(
      (a) => a.def.states.includes(state) && (source === undefined || a.source === source),
    );
  }

  /**
   * A hit did damage (B5.4c): the attacker's statuses that end on hitting (stealth) and the
   * target's that end on being hit (sleep) end. Damage that is not a hit ends none.
   */
  onDamaged(e: EntityDamaged): void {
    if (!e.hit) return;
    if (e.source !== null && e.source !== e.target) {
      this.removeWhere(e.source, (a) => a.def.ends_on.includes('hitting'));
    }
    this.removeWhere(e.target, (a) => a.def.ends_on.includes('hit'));
  }

  /**
   * Removes harmful statuses (cleanse) or beneficial ones (dispel) of a dispel category,
   * or any category when none is given; statuses with no dispel category never go early.
   * Returns how many were removed.
   */
  remove(
    entity: EntityId,
    which: 'harmful' | 'beneficial',
    options: { category?: string; count?: number } = {},
  ): number {
    const list = this.active.get(entity) ?? [];
    let left = options.count ?? Infinity;
    const gone: Active[] = [];
    for (const a of list) {
      if (left <= 0) break;
      if (!a.def.dispel || (options.category && a.def.dispel !== options.category)) continue;
      if (HARMFUL.has(a.def.category) !== (which === 'harmful')) continue;
      gone.push(a);
      left--;
    }
    for (const a of gone) this.end(entity, a);
    if (gone.length) this.changed(entity);
    return gone.length;
  }

  /** The player cancels a cancellable status. */
  cancel(entity: EntityId, key: string): boolean {
    const a = (this.active.get(entity) ?? []).find((x) => x.def.key === key && x.def.cancellable);
    if (!a) return false;
    this.end(entity, a);
    this.changed(entity);
    return true;
  }

  /** Removes a status by key, whatever its rules and whoever applied it. */
  removeKey(entity: EntityId, key: string): boolean {
    return this.removeWhere(entity, (a) => a.def.key === key);
  }

  /**
   * Removes the copies of a status that `source` applied (the last to refresh one counts)
   * and no holder keeps (B5.4c): copies others gave stay.
   */
  removeFrom(entity: EntityId, key: string, source: EntityId | null): boolean {
    return this.removeWhere(
      entity,
      (a) => a.def.key === key && a.holder === undefined && a.source === source,
    );
  }

  /** Removes the copy a holder keeps on (a toggle skill turned off), and no other. */
  removeHeld(entity: EntityId, key: string, holder: string): boolean {
    return this.removeWhere(entity, (a) => a.def.key === key && a.holder === holder);
  }

  /**
   * Removes one status that puts the entity in a special state: the oldest (first applied)
   * of them, the others stay. Returns whether one went (`free_cast` uses one up per cast).
   */
  endState(entity: EntityId, state: State): boolean {
    const first = (this.active.get(entity) ?? []).find((a) => a.def.states.includes(state));
    if (!first) return false;
    return this.removeWhere(entity, (a) => a === first);
  }

  private removeWhere(entity: EntityId, which: (a: Active) => boolean): boolean {
    const gone = (this.active.get(entity) ?? []).filter(which);
    for (const a of gone) this.end(entity, a);
    if (gone.length) this.changed(entity);
    return gone.length > 0;
  }

  /** Drops everything on an entity (logout, despawn), or what expires on death. */
  clear(entity: EntityId, onlyOnDeath = false): void {
    const list = this.active.get(entity);
    if (!list) return;
    for (const a of [...list]) if (!onlyOnDeath || a.def.expire_on_death) this.end(entity, a);
    if (!onlyOnDeath) {
      this.active.delete(entity);
      this.recentCc.delete(entity);
      this.immunities.delete(entity);
    }
    this.changed(entity);
  }

  private end(entity: EntityId, a: Active): void {
    const list = this.active.get(entity);
    const i = list?.indexOf(a) ?? -1;
    if (i >= 0) list!.splice(i, 1);
    this.unmodify(entity, a);
  }

  private modSource(a: Active): string {
    return `status:${a.def.key}:${a.id}`;
  }

  /**
   * Stat modifiers per stack, on players, times the copy's potency (E19); a changed move
   * speed reaches movement.
   */
  private modify(entity: EntityId, a: Active): void {
    const characterId = this.characterOf(entity);
    if (characterId === undefined || a.def.modifiers.length === 0) return;
    const stats = this.characters().stats;
    try {
      for (const m of a.def.modifiers) {
        stats.addModifier(characterId, {
          source: this.modSource(a),
          stat: m.stat,
          stage: m.stage,
          value: modifierValue(m.stage, m.value, a.potency, a.stacks),
        });
      }
    } catch {
      return;
    }
    this.speedChanged(entity, characterId);
  }

  private unmodify(entity: EntityId, a: Active): void {
    const characterId = this.characterOf(entity);
    if (characterId === undefined || a.def.modifiers.length === 0) return;
    try {
      this.characters().stats.removeBySource(characterId, this.modSource(a));
    } catch {
      return;
    }
    this.speedChanged(entity, characterId);
  }

  private speedChanged(entity: EntityId, characterId: number): void {
    const movement = this.ctx.modules.api<MovementApi>('movement');
    if (!movement?.mover(entity)) return;
    const speed = this.characters().stats.value(characterId, 'move_speed');
    if (speed > 0) movement.setSpeed(entity, speed);
  }

  /** Tells a player their statuses; everyone who sees it hears of the change (B5.9b). */
  private changed(entity: EntityId): void {
    this.versions.set(entity, (this.versions.get(entity) ?? 0) + 1);
    const conn = this.ctx.connections.list().find((c) => c.view?.entity === entity);
    conn?.send(statusesMessage, { statuses: this.list(entity) });
  }

  /** Advances to `time`: ticks, expiries and auras (the simulate phase). */
  step(time: number): void {
    this.time = time;
    const world = this.world();
    for (const [entity, list] of this.active) {
      // Gone from every map (logout, despawn): its statuses go with it.
      if (!world.spaceOf(entity)) {
        this.active.delete(entity);
        this.recentCc.delete(entity);
        this.immunities.delete(entity);
        this.versions.delete(entity);
        continue;
      }
      let changed = false;
      for (const a of [...list]) {
        while (a.nextTickAt <= time && a.nextTickAt <= a.expiresAt) {
          this.tick(entity, a);
          a.nextTickAt += a.def.tick_ms;
        }
        if (a.expiresAt <= time) {
          this.end(entity, a);
          changed = true;
        }
      }
      if (changed) this.changed(entity);
      if (list.length === 0) this.active.delete(entity);
    }
    if (time >= this.nextAuraAt) {
      this.nextAuraAt = time + this.settings().auraIntervalMs;
      // Entities gone with no status left forget their look's count.
      for (const e of this.versions.keys()) {
        if (!this.active.has(e) && !world.spaceOf(e)) this.versions.delete(e);
      }
      this.auras();
    }
  }

  /** Damage or healing over time, through combat (status-effects never writes HP). */
  private tick(entity: EntityId, a: Active): void {
    const combat = this.combat();
    if (!combat) return;
    if (a.tickDamage > 0 && this.mayStillHurt(a, entity)) {
      combat.damage(entity, a.tickDamage * a.stacks, {
        source: a.source,
        kind: a.def.damage_kind,
        ...(a.def.damage_element ? { element: a.def.damage_element } : {}),
      });
    }
    if (a.tickHeal > 0) combat.heal(entity, a.tickHeal * a.stacks, a.source);
  }

  /**
   * Damage over time one player (or a player's summon) put on another stops hurting once the
   * two may no longer fight (b82g): the target went through a portal to safe land, the
   * caster left the map or the world, or the rule where they stand changed. The status runs
   * on (a slow still slows); only its damage is held. Monsters' damage over time is not
   * asked: it keeps ticking wherever its target goes.
   */
  private mayStillHurt(a: Active, target: EntityId): boolean {
    const source = a.source;
    if (source === null || source === target || !a.fromPlayer) return true;
    if (!this.actsForPlayer(target)) return true;
    const world = this.world();
    const combat = this.combat();
    const casterSpace = world.spaceOf(source);
    // The caster left the world, or is on another map: no fight between them now.
    if (!casterSpace || casterSpace !== world.spaceOf(target)) return false;
    const actor = (e: EntityId): Actor | undefined => {
      const id = this.characterOf(e);
      return combat?.actorOf(e) ?? (id === undefined ? undefined : { kind: 'player', id });
    };
    const from = actor(source);
    const to = actor(target);
    if (!from || !to) return true;
    return this.characters().relations.get(from, to) === 'enemy';
  }

  /** Keeps each aura's status on whoever is in its radius, for a little over an interval. */
  private auras(): void {
    const world = this.world();
    const keep = this.settings().auraIntervalMs * 2;
    for (const [holder, list] of [...this.active]) {
      for (const a of list) {
        if (a.def.aura_radius <= 0 || !a.def.aura_status) continue;
        const space = world.spaceOf(holder);
        const at = world.position(holder);
        if (!space || !at) continue;
        for (const other of [holder, ...this.ctx.interest.near(space.id, at, a.def.aura_radius)]) {
          if (other !== holder && !this.inAura(holder, other, a.def.aura_targets)) continue;
          if (world.spaceOf(other) !== space) continue;
          const p = world.position(other);
          if (!p || Math.hypot(p.x - at.x, p.y - at.y) > a.def.aura_radius) continue;
          this.apply(other, a.def.aura_status, { source: holder, durationMs: keep });
        }
      }
    }
  }

  private inAura(holder: EntityId, other: EntityId, targets: StatusDef['aura_targets']): boolean {
    const a = this.characterOf(holder);
    const b = this.characterOf(other);
    const chars = this.characters();
    if (targets === 'party') {
      return a !== undefined && b !== undefined && chars.groups.same(a, b, 'party');
    }
    // combat knows who a summon acts for (B5.8): an aura treats it as its owner's.
    const combat = this.combat();
    const actor = (e: EntityId, id: number | undefined): Actor =>
      combat?.actorOf(e) ??
      (id === undefined ? { kind: 'monster', id: e } : { kind: 'player', id });
    return chars.relations.get(actor(holder, a), actor(other, b)) === targets;
  }
}

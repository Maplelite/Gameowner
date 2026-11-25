import {
  circleBlocked,
  defineEvent,
  type ComponentType,
  type EntityId,
  type ModuleContext,
  type Space,
  type TickInfo,
} from '@mmorpg/sdk';
import { statDefs, type Actor, type CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi, CombatantOptions } from '@mmorpg/module-combat';
import type { MapInstance, WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import { castValues, type SkillsApi } from '@mmorpg/module-skills';
import type { StatusEffectsApi } from '@mmorpg/module-status-effects';
import { summonDefs, type PoolEntry, type SummonDef, type SummonKind } from './content.js';
import type { SummonsSettings } from './settings.js';

export interface Point {
  x: number;
  y: number;
}

/** What a summon means to do next on the main tick: a basic attack or a skill of its list. */
export type Intent = { kind: 'basic' } | { kind: 'skill'; entry: number };

/**
 * A live summon (runtime only): an ECS component, so it moves with the entity. HP, threat
 * and death are combat's; it is never saved.
 */
export interface Summon {
  /** The `summons.summon` id. */
  summon: number;
  /** Its definition from the content version of the map it appeared on. */
  def: SummonDef;
  /** Its combat level (level-gap rules): its owner's by default. */
  level: number;
  /** The level its skill entries with level 0 cast at: the summoning skill's level. */
  skillLevel: number;
  /**
   * Its owner's entity, until the owner is gone (logout, another map) and the summon is
   * set to stay: then null, and it fights alone until its lifespan ends.
   */
  owner: EntityId | null;
  /** Caps and cleanup count by this: the owner's actor, `player:<character id>`. */
  ownerKey: string;
  characterId: number | null;
  /** Order made, oldest first: past a cap the oldest goes. */
  seq: number;
  expiresAt: number;
  target: EntityId | null;
  /** Where a follower walks, and how near it stops. */
  goal: Point | null;
  stop: number;
  intent: Intent | null;
  /** When each skill entry may be used again (the summon's own cooldowns). */
  ready: number[];
  tauntAt: number;
  /** Server time it died; it goes on the next tick. */
  deadAt: number | null;
  /** The last time a follower got nearer its goal. */
  movedAt: number;
}

export interface SummonOptions {
  /** How many at once, at most what its caps allow (each one counts against them). */
  count?: number;
  /** Its combat level (level-gap rules). The owner's level by default. */
  level?: number;
  /**
   * The level its skill entries with level 0 cast at: the summoning skill's level (the
   * effect passes it). 1 by default.
   */
  skillLevel?: number;
  /** Pixels in front of the owner, along its facing, where it appears. */
  distance?: number;
  /**
   * A spot on the owner's map to put it (a turret placed where the player picked, brought
   * within the skill's range by skills); in front of the owner when that spot is not open.
   */
  at?: Point;
}

export type SummonRefusal =
  'not_on_map' | 'not_a_combatant' | 'dead' | 'unknown_summon' | 'map_full' | 'no_owner';

export type SummonResult =
  { ok: true; entities: EntityId[] } | { ok: false; reason: SummonRefusal };

/** Why a summon ended. */
export type EndReason =
  | 'dismissed'
  | 'replaced'
  | 'expired'
  | 'died'
  | 'logout'
  | 'map_change'
  | 'owner_death'
  | 'stale'
  | 'closed';

/** A summon ended (clients drop it, B5.9b; quests and tests see why). */
export interface SummonEnded {
  entity: EntityId;
  /** Its owner key, `player:<character id>` for a player's. */
  owner: string;
  reason: EndReason;
}

export const summonEnded = defineEvent<SummonEnded>('summons.ended');

/** Up to this many at once from one call. */
export const MAX_AT_ONCE = 10;

/**
 * Summons (design 2.10.3, 9.7): makes turrets, followers and decoys next to their owner,
 * keeps them within the caps, runs them (decisions on a 5 Hz AI tick, walking, attacks and
 * taunts on every tick) and ends them on logout, map change, owner death, lifespan end and
 * their own death. They cast through skills and attack through combat; HP, damage, threat
 * and relations are combat's and characters', for the owner.
 */
export class SummonsService {
  readonly summons: ComponentType<Summon>;
  /** Every live summon entity and its owner key, also after its space is gone. */
  private readonly owners = new Map<EntityId, string>();
  private readonly byOwner = new Map<string, Set<EntityId>>();
  private seq = 0;
  private readonly decisions: { inc(n?: number): void };

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => SummonsSettings,
    // Read at each call, so a test can move the clock (combat reads Date.now too).
    private readonly clock: () => number = () => Date.now(),
    readonly random: () => number = () => Math.random(),
  ) {
    this.summons = ctx.ecs.defineComponent<Summon>('summons.summon');
    this.decisions = ctx.metrics.counter('ai_decisions');
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private movement(): MovementApi {
    return this.ctx.modules.api<MovementApi>('movement')!;
  }

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private combat(): CombatApi {
    return this.ctx.modules.api<CombatApi>('combat')!;
  }

  private skills(): SkillsApi {
    return this.ctx.modules.api<SkillsApi>('skills')!;
  }

  private statuses(): StatusEffectsApi | undefined {
    return this.ctx.modules.api<StatusEffectsApi>('status-effects');
  }

  now(): number {
    return this.clock();
  }

  // ---------------------------------------------------------------- hot reload

  /**
   * Takes on every summon already on a map (start): after a hot reload the ECS still holds
   * them, so they are counted, run and cleaned up as any other.
   */
  adopt(): void {
    for (const inst of this.world().list()) {
      for (const e of inst.space.world.query(this.summons)) {
        const s = inst.space.world.get(e, this.summons)!;
        this.track(e, s.ownerKey);
        this.seq = Math.max(this.seq, s.seq);
      }
    }
  }

  // ---------------------------------------------------------------- reads

  /** How many summons live now, on every map. */
  get size(): number {
    return this.owners.size;
  }

  /** A live summon's runtime state; undefined for anything else. */
  summonOf(entity: EntityId): Summon | undefined {
    return this.world().spaceOf(entity)?.world.get(entity, this.summons);
  }

  /**
   * The entity a summon fights for, while that owner is still its owner (loot and EXP
   * credit, B5.7 and B5.7b, and PvP kill logs, B8.2, give a summon's kills to it).
   */
  ownerOf(entity: EntityId): EntityId | undefined {
    return this.summonOf(entity)?.owner ?? undefined;
  }

  /** An owner's living summons, oldest first. */
  summonsOf(owner: EntityId): EntityId[] {
    const actor = this.combat().actorOf(owner);
    return actor ? this.listed(keyOf(actor)).filter((e) => this.summonOf(e)?.deadAt === null) : [];
  }

  /** The summon entities on a map space, dead ones included until the next tick. */
  summonsIn(spaceId: string): EntityId[] {
    return this.world().instance(spaceId)?.space.world.query(this.summons) ?? [];
  }

  /** A summon definition on the published version, or on a map space's version. */
  def(summonId: number, spaceId?: string): SummonDef | undefined {
    const snapshot =
      (spaceId === undefined ? undefined : this.world().instance(spaceId)?.snapshot) ??
      this.ctx.content.snapshot();
    return snapshot.get(summonDefs, summonId);
  }

  /** The entities listed for an owner key, oldest first. */
  private listed(key: string): EntityId[] {
    const set = this.byOwner.get(key);
    if (!set) return [];
    const out: { e: EntityId; seq: number }[] = [];
    for (const e of set) {
      const s = this.summonOf(e);
      if (s) out.push({ e, seq: s.seq });
    }
    return out.sort((a, b) => a.seq - b.seq).map((x) => x.e);
  }

  // ---------------------------------------------------------------- summoning

  /**
   * Summons next to an owner (a skill's or an item's `summons.summon` effect, a GM, an
   * event). The owner must be a living combatant on a map. Past a cap (this summon's own,
   * its kind's or the owner's) the oldest of that group goes, so a cast is never wasted; a
   * map at `mapCap` makes no more, unless the new one only takes the place of one of the
   * owner's own there.
   */
  summon(owner: EntityId, summonId: number, options: SummonOptions = {}): SummonResult {
    // A summon's own summoning skill summons for its owner: relations go one owner deep.
    // One whose owner is gone (left alone) summons nothing.
    const caster = this.summonOf(owner);
    if (caster) {
      if (caster.owner === null) return { ok: false, reason: 'no_owner' };
      owner = caster.owner;
    }
    const world = this.world();
    const combat = this.combat();
    const space = world.spaceOf(owner);
    const at = world.position(owner);
    const inst = space && world.instance(space.id);
    if (!space || !at || !inst) return { ok: false, reason: 'not_on_map' };
    const actor = combat.actorOf(owner);
    const health = combat.health(owner);
    if (!actor || !health) return { ok: false, reason: 'not_a_combatant' };
    if (health.dead) return { ok: false, reason: 'dead' };
    const def = inst.snapshot.get(summonDefs, summonId);
    if (!def) return { ok: false, reason: 'unknown_summon' };
    // No more at once than its caps allow, so none made here replaces another made here.
    const count = Math.max(
      1,
      Math.min(MAX_AT_ONCE, Math.floor(options.count ?? 1), ...this.caps(def)),
    );
    const level = Math.max(1, Math.floor(options.level ?? combat.levelOf(owner)));
    const skillLevel = Math.max(1, Math.floor(options.skillLevel ?? 1));
    const key = keyOf(actor);
    const mapCap = this.settings().mapCap;
    const entities: EntityId[] = [];
    for (let i = 0; i < count; i++) {
      const going = this.crowded(key, def);
      // A full map makes no more; one that takes the place of the owner's own there may.
      const freed = going.filter((e) => world.spaceOf(e)?.id === inst.space.id).length;
      if (mapCap > 0 && this.living(inst.space) - freed >= mapCap) break;
      for (const e of going) this.dismiss(e, 'replaced');
      const spot = this.place(inst, owner, def, options, i, count);
      entities.push(this.spawn(inst, owner, actor, key, def, level, skillLevel, spot));
    }
    if (entities.length === 0) return { ok: false, reason: 'map_full' };
    return { ok: true, entities };
  }

  private living(space: Space): number {
    let n = 0;
    for (const e of space.world.query(this.summons)) {
      if (space.world.get(e, this.summons)!.deadAt === null) n++;
    }
    return n;
  }

  /** Its caps: its own, its kind's and the owner's (settings). */
  private caps(def: SummonDef): [number, number, number] {
    const s = this.settings();
    const kindCap: Record<SummonKind, number> = {
      turret: s.turretCap,
      follower: s.followerCap,
      decoy: s.decoyCap,
    };
    return [def.cap, kindCap[def.kind], s.ownerCap];
  }

  /**
   * What must go to make room for one more: past this summon's cap, its kind's cap or the
   * owner's cap, the oldest of that group (replaced). Dead ones do not count.
   */
  private crowded(key: string, def: SummonDef): EntityId[] {
    const [own, kind, all] = this.caps(def);
    const living = this.listed(key)
      .map((e) => ({ e, s: this.summonOf(e)! }))
      .filter((x) => x.s.deadAt === null);
    const going = new Set<EntityId>();
    const groups: [(x: Summon) => boolean, number][] = [
      [(x) => x.summon === def.id, own],
      [(x) => x.def.kind === def.kind, kind],
      [() => true, all],
    ];
    for (const [fits, cap] of groups) {
      const list = living.filter((x) => !going.has(x.e) && fits(x.s));
      for (let i = 0; i <= list.length - cap; i++) going.add(list[i]!.e);
    }
    return [...going];
  }

  /**
   * Where the next one appears: at the picked spot (several side by side), else in front of
   * the owner along its facing (several fan out), on open ground inside the map; the
   * owner's own spot when nothing else is open. A picked spot comes from skills, which
   * brings it within the skill's range: never a client's word alone.
   */
  private place(
    inst: MapInstance,
    owner: EntityId,
    def: SummonDef,
    options: SummonOptions,
    i: number,
    count: number,
  ): Point {
    const at = this.where(owner)!;
    const facing = this.combat().facingOf(owner);
    const obstacles = this.movement().obstaclesOf(inst.space.id);
    const offset = i - (count - 1) / 2;
    const tries: Point[] = [];
    const picked = options.at;
    if (picked && Number.isFinite(picked.x) && Number.isFinite(picked.y)) {
      const side = facing + Math.PI / 2;
      const d = offset * def.radius * 2.5;
      tries.push({ x: picked.x + Math.cos(side) * d, y: picked.y + Math.sin(side) * d });
    }
    const angle = facing + offset * 0.6;
    const distance = options.distance ?? 32;
    for (const d of [distance, distance / 2]) {
      tries.push({ x: at.x + Math.cos(angle) * d, y: at.y + Math.sin(angle) * d });
    }
    for (const p of tries) {
      if (p.x < 0 || p.y < 0 || p.x >= inst.grid.pixelWidth || p.y >= inst.grid.pixelHeight)
        continue;
      if (!circleBlocked(inst.grid, p.x, p.y, def.radius, obstacles)) return p;
    }
    return at;
  }

  private spawn(
    inst: MapInstance,
    owner: EntityId,
    actor: Actor,
    key: string,
    def: SummonDef,
    level: number,
    skillLevel: number,
    at: Point,
  ): EntityId {
    const now = this.now();
    const entity = this.world().spawn(inst.space.id, at);
    const summon: Summon = {
      summon: def.id,
      def,
      level,
      skillLevel,
      owner,
      ownerKey: key,
      characterId: actor.kind === 'player' ? actor.id : null,
      seq: ++this.seq,
      expiresAt: def.lifespan_ms > 0 ? now + def.lifespan_ms : Infinity,
      target: null,
      goal: null,
      stop: 0,
      intent: null,
      ready: def.skills.map(() => -Infinity),
      tauntAt: -Infinity,
      deadAt: null,
      movedAt: now,
    };
    inst.space.world.add(entity, this.summons, summon);
    this.movement().makeMover(entity, {
      speed: def.kind === 'follower' ? def.speed : 0,
      radius: def.radius,
    });
    this.movement().setFacing(entity, this.movement().mover(owner)?.facing ?? 2);
    this.combat().add(entity, this.combatant(inst, def, owner, actor, level));
    this.track(entity, key);
    return entity;
  }

  /**
   * What combat is told about a summon (design 9.7): its owner (relations are the owner's),
   * HP or invulnerability, its level, `inherit_percent` of the owner's stats at this moment
   * plus its own, and a weapon. `primary` and `secondary` carry the owner's class stats
   * (Review D16), so the owner's weapon formulas work for it unchanged. With no stats
   * named it takes every stat: a player's own, or every stat the game defines for a
   * monster's (a boss's adds).
   */
  private combatant(
    inst: MapInstance,
    def: SummonDef,
    owner: EntityId,
    actor: Actor,
    level: number,
  ): CombatantOptions {
    const combat = this.combat();
    const keys =
      def.inherit_stats.length > 0
        ? def.inherit_stats
        : actor.kind === 'player'
          ? Object.keys(this.characters().stats.ifLoaded(actor.id)?.block.all() ?? {})
          : [...inst.snapshot.all(statDefs).keys()];
    const share = def.inherit_percent / 100;
    const stats: Record<string, number> = {};
    for (const k of [...keys, 'primary', 'secondary']) stats[k] = combat.statOf(owner, k) * share;
    for (const s of def.stats) stats[s.stat] = (stats[s.stat] ?? 0) + s.value;
    const ownerMax = combat.health(owner)?.max ?? def.hp;
    const maxHp = def.hp_percent > 0 ? Math.max(1, (ownerMax * def.hp_percent) / 100) : def.hp;
    return {
      kind: 'monster',
      owner: actor,
      maxHp,
      level,
      stats,
      weapon: def.weapon || combat.weaponOf(owner).key,
      radius: def.radius,
      ...(def.invulnerable ? { invulnerable: true } : {}),
    };
  }

  private track(entity: EntityId, key: string): void {
    this.owners.set(entity, key);
    let set = this.byOwner.get(key);
    if (!set) this.byOwner.set(key, (set = new Set()));
    set.add(entity);
  }

  private untrack(entity: EntityId): void {
    const key = this.owners.get(entity);
    this.owners.delete(entity);
    if (key === undefined) return;
    const set = this.byOwner.get(key);
    set?.delete(entity);
    if (set?.size === 0) this.byOwner.delete(key);
  }

  // ---------------------------------------------------------------- ending

  /**
   * Ends a summon: off its map, out of combat (every threat table), statuses and casts.
   * Its damage shares go to its owner first.
   */
  dismiss(entity: EntityId, reason: EndReason = 'dismissed'): boolean {
    const key = this.owners.get(entity);
    if (key === undefined) return false;
    this.untrack(entity);
    this.forget(entity, key);
    this.world().remove(entity);
    this.ended(entity, key, reason);
    return true;
  }

  private ended(entity: EntityId, owner: string, reason: EndReason): void {
    this.ctx.log.debug('summon ended', { entity, reason });
    this.ctx.events.emit(summonEnded, { entity, owner, reason });
  }

  /** Ends every summon of an owner; returns how many. */
  dismissAll(owner: EntityId, reason: EndReason = 'dismissed'): number {
    const actor = this.combat().actorOf(owner);
    if (!actor) return 0;
    const list = this.listed(keyOf(actor));
    for (const e of list) this.dismiss(e, reason);
    return list.length;
  }

  /**
   * Takes it out of combat, statuses and casts. What it did to others (its damage shares)
   * goes to its owner, so loot and EXP (B5.7, B5.7b) credit the owner for a summon that
   * ended before the kill; with the owner gone the shares go with it.
   */
  private forget(entity: EntityId, key: string): void {
    const combat = this.combat();
    const owner = this.summonOf(entity)?.owner ?? this.entityOfKey(key);
    if (owner !== undefined && owner !== null) combat.handOver(entity, owner);
    combat.remove(entity);
    this.statuses()?.clear(entity);
    this.skills().casting.cancel(entity);
  }

  /** The entity an owner key names now: a player's current one, or a monster itself. */
  private entityOfKey(key: string): EntityId | undefined {
    const at = key.indexOf(':');
    const id = Number(key.slice(at + 1));
    const combat = this.combat();
    if (key.slice(0, at) === 'player') return combat.entityOf(id);
    return combat.health(id) ? id : undefined;
  }

  /**
   * A character left the world (design 2.26.2: after the combat-logout linger, so a
   * resumed session keeps its summons): those set to end on logout end; the others stay,
   * alone, until their lifespan ends.
   */
  ownerLeft(characterId: number): void {
    for (const e of this.listed(`player:${characterId}`)) {
      const s = this.summonOf(e);
      if (!s || s.def.cleanup_logout) this.dismiss(e, 'logout');
      else s.owner = null;
    }
  }

  /** An entity died: a summon goes on the next tick; an owner's summons may end now. */
  killed(target: EntityId): void {
    const own = this.summonOf(target);
    if (own && this.owners.has(target)) {
      if (own.deadAt === null) own.deadAt = this.now();
      return;
    }
    const actor = this.combat().actorOf(target);
    if (!actor) return;
    for (const e of this.listed(keyOf(actor))) {
      const s = this.summonOf(e);
      if (s?.owner === target && s.def.cleanup_owner_death) this.dismiss(e, 'owner_death');
    }
  }

  /** A space closed with summons inside (an instance, a test play): combat forgets them. */
  spaceClosed(): void {
    const world = this.world();
    for (const [e, key] of [...this.owners]) {
      if (world.spaceOf(e)) continue;
      this.untrack(e);
      this.forget(e, key);
      this.ended(e, key, 'closed');
    }
  }

  // ---------------------------------------------------------------- ticks

  private every(tickRate: number): number {
    return Math.max(1, Math.round(tickRate / this.settings().aiHz));
  }

  /**
   * The main tick, for one map space: first what ends summons (their death, their
   * lifespan, the owner gone, on another map or dead; a stale map nobody is on), then, if
   * a player is on the map, walking, attacks and taunts. A map with no summons costs one
   * look.
   */
  step(tick: TickInfo, space: Space): void {
    const list = space.world.query(this.summons);
    if (list.length === 0) return;
    const world = this.world();
    const players = space.world.query(world.characters).length;
    const inst = world.instance(space.id);
    const now = this.now();
    for (const entity of list) {
      const s = space.world.get(entity, this.summons);
      if (!s || !this.owners.has(entity)) continue;
      if (this.ends(entity, s, space, players, inst?.stale ?? false, now)) continue;
      if (players > 0) this.act(entity, s, tick.dt, now);
    }
  }

  private ends(
    entity: EntityId,
    s: Summon,
    space: Space,
    players: number,
    stale: boolean,
    now: number,
  ): boolean {
    const reason = this.endReason(s, space, players, stale, now);
    if (reason === null) return false;
    this.dismiss(entity, reason);
    return true;
  }

  private endReason(
    s: Summon,
    space: Space,
    players: number,
    stale: boolean,
    now: number,
  ): EndReason | null {
    if (s.deadAt !== null) return 'died';
    if (now >= s.expiresAt) return 'expired';
    const where = this.ownerWhere(s, space);
    if (where === 'gone') {
      if (s.def.cleanup_logout) return 'logout';
      s.owner = null;
    } else if (where === 'elsewhere') {
      if (s.def.cleanup_map_change) return 'map_change';
      s.owner = null;
    } else if (where === 'dead' && s.def.cleanup_owner_death) return 'owner_death';
    // A map with a newer content version switches only once it is empty (Review D18).
    if (players === 0 && stale) return 'stale';
    return null;
  }

  /**
   * Where the owner is: on this map (alive or dead), on another, or gone (left the world,
   * or its entity is no longer that character's). Alone summons have no owner.
   */
  private ownerWhere(s: Summon, space: Space): 'here' | 'dead' | 'elsewhere' | 'gone' | 'none' {
    if (s.owner === null) return 'none';
    const world = this.world();
    const there = world.spaceOf(s.owner);
    const health = this.combat().health(s.owner);
    if (!there || !health) return 'gone';
    if (s.characterId !== null && there.world.get(s.owner, world.characters) !== s.characterId) {
      return 'gone';
    }
    if (there.id !== space.id) return 'elsewhere';
    return health.dead ? 'dead' : 'here';
  }

  /**
   * The AI tick (design 2.24.2, as for monsters): each summon decides on one tick in
   * `every`, staggered by its entity id: its target, its attack and, for a follower, where
   * it walks. Shed first under overload: walking and attacks chosen go on in `step`.
   */
  think(tick: TickInfo, space: Space, tickRate: number): void {
    const list = space.world.query(this.summons);
    if (list.length === 0 || space.world.query(this.world().characters).length === 0) return;
    const every = this.every(tickRate);
    const now = this.now();
    for (const entity of list) {
      if ((tick.tick + entity) % every !== 0) continue;
      const s = space.world.get(entity, this.summons)!;
      if (s.deadAt !== null || this.combat().flinching(entity)) continue;
      this.decisions.inc();
      this.decide(entity, s, now);
    }
  }

  private decide(entity: EntityId, s: Summon, now: number): void {
    const target = this.pickTarget(entity, s);
    if (target !== s.target) s.intent = null;
    s.target = target;
    if (target !== null && s.intent === null) s.intent = this.chooseAttack(entity, s, target, now);
    if (s.def.kind === 'follower') this.aim(entity, s);
  }

  /** Where a follower walks: to its target until in reach, else back to its owner. */
  private aim(entity: EntityId, s: Summon): void {
    const at = this.where(entity);
    const owner = s.owner === null ? undefined : this.where(s.owner);
    if (!at || !owner) {
      s.goal = null;
      return;
    }
    const them = s.target === null ? undefined : this.where(s.target);
    if (s.target !== null && them) {
      s.goal = them;
      s.stop = Math.max(0, this.reachOf(entity, s.target) - 4);
    } else if (this.distance(at, owner) > s.def.follow_distance) {
      s.goal = owner;
      s.stop = s.def.follow_distance / 2;
    } else s.goal = null;
  }

  /**
   * Whom it attacks (its own AI's choice; targeting aims players only): the one it has
   * while it stays valid and in range, else a new one by its rule among enemies within
   * `range` of it (or of its owner, for `near_owner`). A turret or decoy, which never
   * walks, only takes one it can hit from where it stands.
   */
  private pickTarget(entity: EntityId, s: Summon): EntityId | null {
    const combat = this.combat();
    const anchor = s.def.target === 'near_owner' && s.owner !== null ? s.owner : entity;
    const origin = this.where(anchor);
    if (!origin) return null;
    const kept = s.target;
    if (
      kept !== null &&
      s.def.target !== 'lowest_hp' &&
      this.valid(entity, kept) &&
      this.canHit(entity, s, kept)
    ) {
      const them = this.where(kept)!;
      if (this.distance(origin, them) <= s.def.range + combat.radiusOf(kept)) return kept;
    }
    const found = combat
      .findTargets(entity, { kind: 'circle', radius: s.def.range }, { origin })
      .filter((f) => this.canHit(entity, s, f.entity));
    if (found.length === 0) return null;
    if (s.def.target !== 'lowest_hp') return found[0]!.entity;
    let best = found[0]!.entity;
    let least = Infinity;
    for (const f of found) {
      const h = combat.health(f.entity);
      const share = h ? h.hp / h.max : 1;
      if (share < least) {
        least = share;
        best = f.entity;
      }
    }
    return best;
  }

  /**
   * Whether it may fight `target`: a living enemy combatant on its map that is not hidden,
   * by `relations.get` for its owner (players and monsters are enemies by default).
   */
  valid(entity: EntityId, target: EntityId): boolean {
    const combat = this.combat();
    if (target === entity) return false;
    const world = this.world();
    const space = world.spaceOf(entity);
    if (!space || world.spaceOf(target)?.id !== space.id) return false;
    const h = combat.health(target);
    if (!h || h.dead || combat.hidden(target)) return false;
    const a = combat.actorOf(entity);
    const b = combat.actorOf(target);
    return !!a && !!b && this.characters().relations.get(a, b) === 'enemy';
  }

  /**
   * Whether it can hit `target` from where it stands: its basic attack in reach, or a
   * skill of its list whose range fits (ready or not). A follower walks to its target, so
   * it always can.
   */
  private canHit(entity: EntityId, s: Summon, target: EntityId): boolean {
    if (s.def.kind === 'follower') return true;
    if (s.def.basic_weight > 0 && this.inReach(entity, target)) return true;
    const d = this.gap(entity, target);
    return d !== undefined && s.def.skills.some((e) => this.fits(e, s, d, target));
  }

  /** Whether a skill entry reaches a target `d` pixels away (its band, else its range). */
  private fits(e: PoolEntry, s: Summon, d: number, target: EntityId): boolean {
    const skill = this.skills().skill(e.skill);
    if (!skill) return false;
    const max = e.max_range > 0 ? e.max_range : castValues(skill, e.level || s.skillLevel).range;
    return d >= e.min_range && d <= max + this.combat().radiusOf(target);
  }

  private gap(entity: EntityId, target: EntityId): number | undefined {
    const at = this.where(entity);
    const them = this.where(target);
    return at && them ? this.distance(at, them) : undefined;
  }

  /**
   * What it attacks with next (design 9.7, 9.8): the basic attack (`basic_weight`; a
   * turret or decoy only with the target in reach) or a ready skill of its list whose range
   * fits, by weight.
   */
  private chooseAttack(entity: EntityId, s: Summon, target: EntityId, now: number): Intent | null {
    const d = this.gap(entity, target);
    if (d === undefined) return null;
    const options: { weight: number; intent: Intent }[] = [];
    if (s.def.basic_weight > 0 && (s.def.kind === 'follower' || this.inReach(entity, target))) {
      options.push({ weight: s.def.basic_weight, intent: { kind: 'basic' } });
    }
    s.def.skills.forEach((e, i) => {
      if (now < (s.ready[i] ?? -Infinity) || !this.fits(e, s, d, target)) return;
      options.push({ weight: e.weight, intent: { kind: 'skill', entry: i } });
    });
    const total = options.reduce((sum, o) => sum + o.weight, 0);
    if (total <= 0) return null;
    let roll = this.random() * total;
    for (const o of options) if ((roll -= o.weight) < 0) return o.intent;
    return options.at(-1)!.intent;
  }

  /** On the main tick: taunts on its interval, the attack it chose, a follower's walk. */
  private act(entity: EntityId, s: Summon, dt: number, now: number): void {
    const combat = this.combat();
    if (s.def.taunt_radius > 0 && now - s.tauntAt >= s.def.taunt_ms) {
      s.tauntAt = now;
      this.taunt(entity, s);
    }
    // A flinch holds it still (B5.1c), and so does a cast it is making.
    if (combat.flinching(entity) || this.skills().casting.casting(entity)) {
      s.movedAt = now;
      return;
    }
    if (s.intent && s.target !== null) this.strike(entity, s, now);
    if (s.def.kind === 'follower') this.walk(entity, s, dt, now);
  }

  /**
   * A decoy's pull (design 9.4 "taunt or add threat"): every enemy within `taunt_radius`
   * puts it first on its threat table, `taunt_extra` above whoever was first. Monster AI
   * picks its target there (B5.6), so they go for it.
   */
  private taunt(entity: EntityId, s: Summon): void {
    const combat = this.combat();
    for (const f of combat.findTargets(entity, { kind: 'circle', radius: s.def.taunt_radius })) {
      combat.taunt(f.entity, entity, s.def.taunt_extra);
    }
  }

  private blocked(entity: EntityId, action: 'move' | 'attack'): boolean {
    return (
      this.ctx.conditions.has('status-effects.blocked') &&
      this.ctx.conditions.evaluate(
        { condition: 'status-effects.blocked', params: { action } },
        entity,
      )
    );
  }

  /**
   * Makes the attack it chose, facing its target. A follower's basic attack waits until it
   * walked into reach; one that stands still drops it, so its next decision can take a
   * skill whose range fits.
   */
  private strike(entity: EntityId, s: Summon, now: number): void {
    const target = s.target!;
    if (!this.valid(entity, target)) {
      s.intent = null;
      return;
    }
    if (this.blocked(entity, 'attack')) return;
    const intent = s.intent!;
    if (intent.kind === 'basic' && !this.inReach(entity, target)) {
      if (s.def.kind !== 'follower') s.intent = null;
      return;
    }
    const at = this.where(entity)!;
    const them = this.where(target)!;
    const facing = Math.atan2(them.y - at.y, them.x - at.x);
    this.movement().setFacing(entity, facingOf(facing));
    if (intent.kind === 'skill') {
      const e = s.def.skills[intent.entry];
      s.intent = null;
      if (!e) return;
      // Its list keeps its own cooldowns; the skill's are skipped, as for monsters.
      const r = this.skills().castAs(entity, e.skill, e.level || s.skillLevel, {
        facing,
        ignoreCooldown: true,
        target,
      });
      if (r.ok) s.ready[intent.entry] = now + e.cooldown_ms;
      return;
    }
    // Its own target is hit first, not whoever stands nearer in the swing.
    const r = this.combat().basicAttack(entity, { facing, focus: target });
    if (r.ok || r.reason !== 'cooldown') s.intent = null;
  }

  /**
   * A follower's step towards its goal with movement's collision (walls slide it along).
   * Too far from its owner, or no nearer for `stuckMs`, it is put next to the owner.
   */
  private walk(entity: EntityId, s: Summon, dt: number, now: number): void {
    const at = this.where(entity);
    const owner = s.owner === null ? undefined : this.where(s.owner);
    if (!at || !owner) return;
    if (this.distance(at, owner) > s.def.leash) {
      this.putNear(entity, s, owner);
      return;
    }
    const goal = s.goal;
    if (!goal || this.blocked(entity, 'move')) {
      s.movedAt = now;
      return;
    }
    const d = this.distance(at, goal);
    const step = Math.min(s.def.speed * dt, d - s.stop);
    if (step <= 0.01) {
      s.movedAt = now;
      return;
    }
    const angle = Math.atan2(goal.y - at.y, goal.x - at.x);
    const to = this.movement().tryMove(entity, Math.cos(angle) * step, Math.sin(angle) * step);
    this.movement().setFacing(entity, facingOf(angle));
    if (d - this.distance(to, goal) > step / 4) s.movedAt = now;
    else if (now - s.movedAt >= this.settings().stuckMs) this.putNear(entity, s, owner);
  }

  /** Puts it on open ground just behind its owner; what it chased is dropped. */
  private putNear(entity: EntityId, s: Summon, owner: Point): void {
    const space = this.world().spaceOf(entity);
    const inst = space && this.world().instance(space.id);
    s.movedAt = this.now();
    s.target = null;
    s.intent = null;
    s.goal = null;
    if (!inst || s.owner === null) return;
    const back = this.combat().facingOf(s.owner) + Math.PI;
    const obstacles = this.movement().obstaclesOf(inst.space.id);
    let spot = owner;
    for (const d of [s.def.follow_distance / 2, 0]) {
      const p = { x: owner.x + Math.cos(back) * d, y: owner.y + Math.sin(back) * d };
      if (p.x < 0 || p.y < 0 || p.x >= inst.grid.pixelWidth || p.y >= inst.grid.pixelHeight)
        continue;
      if (!circleBlocked(inst.grid, p.x, p.y, s.def.radius, obstacles)) {
        spot = p;
        break;
      }
    }
    this.movement().teleport(entity, spot.x, spot.y);
  }

  // ---------------------------------------------------------------- helpers

  private reachOf(entity: EntityId, target: EntityId): number {
    const combat = this.combat();
    return combat.basicReach(entity) + combat.radiusOf(target);
  }

  /** Whether its basic attack reaches the target (the weapon type's range and its size). */
  inReach(entity: EntityId, target: EntityId): boolean {
    const at = this.where(entity);
    const them = this.where(target);
    return !!at && !!them && this.distance(at, them) <= this.reachOf(entity, target) - 1;
  }

  /** Where an entity stands. */
  where(entity: EntityId): Point | undefined {
    const p = this.world().position(entity);
    return p && { x: p.x, y: p.y };
  }

  private distance(a: Point, b: Point): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
}

/** The key an owner's summons are counted by: its actor (a player by its character). */
export function keyOf(actor: Actor): string {
  return `${actor.kind}:${actor.id}`;
}

/** The facing an angle shows, as movement keeps it: 0 up, 1 left, 2 down, 3 right. */
export function facingOf(angle: number): number {
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  if (Math.abs(x) >= Math.abs(y)) return x >= 0 ? 3 : 1;
  return y >= 0 ? 2 : 0;
}

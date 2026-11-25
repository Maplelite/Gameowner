import type { EntityId, ModuleContext } from '@mmorpg/sdk';
import type { Actor, CharactersApi, Relation } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { MapInstance } from '@mmorpg/module-core-world';
import type { NpcDef } from './content.js';
import type { Npc, NpcsService } from './service.js';
import { gap, walkToward, type Point } from './walking.js';

/** What a fighting NPC is doing: standing at its post, going for a target, or walking back. */
export type FighterState = 'post' | 'chase' | 'return';

/** A fighting NPC's runtime state (a town guard, B7.1b). HP, threat and death are combat's. */
export interface FighterRun {
  state: FighterState;
  target: EntityId | null;
  /** When it looks around again (server ms). */
  thinkAt: number;
  /** Time a walk made little way, in ms: past `STUCK_MS` it gives up. */
  blockedMs: number;
  /** When it began to walk back (server ms). */
  returnAt: number;
  /** A target it could not reach, passed by until a time (server ms). */
  ignored: { entity: EntityId; until: number } | null;
  /** Server time it died; null while it lives. */
  deadAt: number | null;
  /**
   * Where it stands idle after a fight that ended where it stopped (`return_to_post` off); the
   * leash counts from here. Null: its post.
   */
  rest: Point | null;
}

/** Says whether a player is an outlaw (a red name); player killing registers one (B8.2b). */
export type OutlawCheck = (characterId: number) => boolean;

/** Removes what was registered; call it from the registering module's stop(). */
export type Unregister = () => void;

/**
 * Who the rules call an outlaw, by name (design 2.9.5: a registry modules fill). npcs knows no
 * module that makes outlaws: a guard that attacks outlaws asks here, and with nobody
 * registered, nobody is one.
 */
export class Outlaws {
  private readonly entries = new Map<string, OutlawCheck>();

  register(name: string, check: OutlawCheck): Unregister {
    if (this.entries.has(name)) throw new Error(`outlaw check ${name} is already registered`);
    this.entries.set(name, check);
    return () => {
      if (this.entries.get(name) === check) this.entries.delete(name);
    };
  }

  /** Whether any check calls the character an outlaw. */
  is(characterId: number): boolean {
    for (const check of this.entries.values()) if (check(characterId)) return true;
    return false;
  }

  names(): string[] {
    return [...this.entries.keys()];
  }
}

/** A chase or a walk back that makes no way for this long ends, in ms. */
const STUCK_MS = 1500;
/** A target it gave up on is passed by this long, in ms. */
const IGNORE_MS = 5000;
/** A walk back that takes longer than this puts it home, in ms. */
const RETURN_MS = 10_000;
/** Close enough to its post to be there, in pixels. */
const HOME = 6;

/**
 * Town guards (design 2.12.2, B7.1b; owner answers faction-separation and
 * player-killing-penalties): an NPC with a Fights section is a combatant. It attacks the
 * monsters that come near, the players the rules call outlaws and the members of the sides it
 * is set against, never anyone else; it chases no farther than its leash, then walks back to its
 * post, forgets the fight and heals there; and when it dies it lies still for its respawn time
 * and then stands up whole at its post. Who counts as an enemy is `characters.relations`: this
 * class registers the provider that says so for NPCs, and the guard only fights what that calls
 * an enemy.
 */
export class Fighting {
  outlaws = new Outlaws();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly svc: NpcsService,
  ) {}

  private combat(): CombatApi | undefined {
    return this.ctx.modules.api<CombatApi>('combat');
  }

  private characters(): CharactersApi | undefined {
    return this.ctx.modules.api<CharactersApi>('characters');
  }

  // ---------------------------------------------------------------- joining combat

  /**
   * Makes a fighting NPC a combatant (HP, defense, attack) as it spawns, and returns its
   * fighter state. An NPC with only an Escort section is no combatant until a player escorts
   * it (`enlist`): one that merely stands in a town is not a target. Null when it has no
   * Fights section, or when combat is off: the NPC stays peaceful.
   */
  attach(entity: EntityId, def: NpcDef): FighterRun | null {
    const combat = this.combat();
    const fight = def.fight;
    if (!combat || !fight) return null;
    combat.add(entity, {
      kind: 'npc',
      maxHp: fight.hp,
      level: fight.level,
      stats: { attack: fight.attack, defense: fight.defense },
      ...(fight.weapon ? { weapon: fight.weapon } : {}),
      radius: def.radius,
    });
    return {
      state: 'post',
      target: null,
      thinkAt: 0,
      blockedMs: 0,
      returnAt: 0,
      ignored: null,
      deadAt: null,
      rest: null,
    };
  }

  /**
   * Makes an NPC a player escorts a combatant that never fights back (its HP and defense are
   * the Escort section's); one with a Fights section already is one.
   */
  enlist(entity: EntityId, def: NpcDef): void {
    const combat = this.combat();
    if (!combat || def.fight || !def.escort || combat.health(entity)) return;
    combat.add(entity, {
      kind: 'npc',
      maxHp: def.escort.hp,
      level: 1,
      stats: { attack: 0, defense: def.escort.defense },
      radius: def.radius,
    });
  }

  /** Takes a despawned NPC out of combat. */
  detach(entity: EntityId): void {
    this.combat()?.remove(entity);
  }

  /** An NPC's HP now, undefined when it is no combatant. */
  healthOf(entity: EntityId): { hp: number; max: number; dead: boolean } | undefined {
    return this.combat()?.health(entity);
  }

  /** Takes HP off an NPC without a hit: it is hurt, not struck (a restored escort). */
  wound(entity: EntityId, amount: number): void {
    this.combat()?.damage(entity, amount, { kind: 'true' });
  }

  /** Whether a fighter or an escort is dead now. */
  dead(entity: EntityId): boolean {
    return this.combat()?.health(entity)?.dead === true;
  }

  // ---------------------------------------------------------------- who is an enemy

  /**
   * The relation provider for NPCs (`characters.relations`): a monster is an enemy of an
   * escort, and of a guard set to attack monsters; a player is an enemy of a guard that
   * attacks outlaws or their side, and only then. Everything else it leaves to the rules.
   */
  relation = (a: Actor, b: Actor): Relation | undefined => {
    const npc = a.kind === 'npc' ? a : b.kind === 'npc' ? b : null;
    if (!npc) return undefined;
    const other = npc === a ? b : a;
    if (other.kind === 'npc') return undefined;
    const n = this.svc.dataOf(npc.id);
    if (!n || (!n.def.fight && !n.escort)) return undefined;
    if (other.kind === 'monster') {
      return n.escort || n.def.fight?.attacks.monsters ? 'enemy' : undefined;
    }
    return n.def.fight && this.hostileToPlayer(n.def, other.id) ? 'enemy' : undefined;
  };

  /** Whether a guard's rules make this player its enemy: an outlaw, or of a side it is set against. */
  hostileToPlayer(def: NpcDef, characterId: number): boolean {
    const attacks = def.fight?.attacks;
    if (!attacks) return false;
    if (attacks.outlaws && this.outlaws.is(characterId)) return true;
    if (attacks.factions.length === 0 || !this.ctx.conditions.has('factions.side')) return false;
    const entity = this.combat()?.entityOf(characterId);
    if (entity === undefined) return false;
    return attacks.factions.some((faction) => {
      try {
        return this.ctx.conditions.evaluate(
          { condition: 'factions.side', params: { faction } },
          entity,
          { data: { characterId } },
        );
      } catch {
        return false;
      }
    });
  }

  /** Whether `entity` may fight `target`: alive, on its map, not hidden, and an enemy by the rules. */
  valid(inst: MapInstance, entity: EntityId, target: EntityId): boolean {
    const combat = this.combat();
    if (!combat || target === entity) return false;
    if (this.svc.world().spaceOf(target)?.id !== inst.space.id) return false;
    const h = combat.health(target);
    if (!h || h.dead || combat.hidden(target)) return false;
    const a = combat.actorOf(entity);
    const b = combat.actorOf(target);
    const relations = this.characters()?.relations;
    return !!a && !!b && !!relations && relations.get(a, b) === 'enemy';
  }

  // ---------------------------------------------------------------- the brain

  /**
   * One tick of a fighting NPC. True when it is busy (dead, held by a flinch, fighting or
   * walking back), so its idle walk waits; false at its post with nothing to do. An escort that
   * fights does not chase: it swings at what is in reach and goes on.
   */
  step(inst: MapInstance, entity: EntityId, n: Npc, now: number, dt: number): boolean {
    const f = n.fighter;
    const combat = this.combat();
    const health = combat?.health(entity);
    if (!f || !combat || !health || !n.def.fight) return false;
    const fight = n.def.fight;
    const escort = n.escort !== null;
    if (health.dead) {
      f.deadAt ??= now;
      f.target = null;
      f.state = 'post';
      if (!escort && now - f.deadAt >= fight.respawn_ms) this.rise(entity, n);
      return true;
    }
    f.deadAt = null;
    if (combat.flinching(entity)) return true;
    if (now >= f.thinkAt) {
      f.thinkAt = now + this.svc.config().thinkMs;
      this.think(inst, entity, n, f, now);
    }
    const at = this.svc.world().position(entity);
    if (!at) return true;
    // The leash (0: none), unless the guard has a fixed aggro area (then the area is the limit).
    if (
      !escort &&
      fight.aggro_area === 'around_self' &&
      fight.leash > 0 &&
      f.state !== 'return' &&
      gap(at, f.rest ?? n.home) > fight.leash
    ) {
      this.lose(entity, n, f, now);
    }
    if (f.state === 'return') {
      this.walkBack(inst, entity, n, f, at, now, dt);
      return true;
    }
    if (f.state === 'chase' && f.target !== null) {
      this.fightOn(inst, entity, n, f, at, now, dt);
      return true;
    }
    return false;
  }

  /** Whether a fixed aggro area (round the post, or a region) is the limit of this guard's fights. */
  private fixed(n: Npc): boolean {
    return !n.escort && n.def.fight!.aggro_area !== 'around_self';
  }

  /**
   * Whether a point is inside a fixed aggro area: within `aggro_radius` of the post, or in the
   * region. False for a region with none chosen. (A guard whose area is round itself has no
   * fixed area; nothing asks it.)
   */
  private inArea(inst: MapInstance, n: Npc, there: Point): boolean {
    const fight = n.def.fight!;
    if (fight.aggro_area === 'around_post') return gap(there, n.home) <= fight.aggro_radius;
    if (fight.aggro_area === 'region') {
      return (
        fight.aggro_region !== 0 &&
        this.svc.world().regionAt(inst.space.id, there.x, there.y)?.id === fight.aggro_region
      );
    }
    return true;
  }

  /** Drops a target that is no longer an enemy or in reach of the rules, and finds one if it has none. */
  private think(inst: MapInstance, entity: EntityId, n: Npc, f: FighterRun, now: number): void {
    if (f.state === 'return') return;
    if (f.target !== null && !this.valid(inst, entity, f.target)) f.target = null;
    // A fixed aggro area: a target that left it is let go.
    if (f.target !== null && this.fixed(n)) {
      const there = this.svc.world().position(f.target);
      if (!there || !this.inArea(inst, n, there)) f.target = null;
    }
    if (f.target === null) f.target = this.pick(inst, entity, n, f, now);
    if (f.target !== null) {
      if (f.state === 'post') f.blockedMs = 0;
      f.state = 'chase';
    } else if (f.state === 'chase') {
      // Nothing left to fight (it died, left the map, hid, left the area): back to the post.
      if (n.escort) f.state = 'post';
      else this.lose(entity, n, f, now);
    }
  }

  /**
   * Whom it goes for: the most threat among the enemies that hurt it (inside the area, with a
   * fixed one), else the nearest enemy inside its aggro area: round itself and within its
   * leash, round its post, or in its region. An escort only takes what is in its weapon's reach.
   */
  private pick(
    inst: MapInstance,
    entity: EntityId,
    n: Npc,
    f: FighterRun,
    now: number,
  ): EntityId | null {
    const combat = this.combat()!;
    const fight = n.def.fight!;
    const escort = n.escort !== null;
    const skip = (e: EntityId) =>
      f.ignored !== null && f.ignored.entity === e && now < f.ignored.until;
    const fixed = this.fixed(n);
    for (const { entity: e } of combat.threat(entity)) {
      if (skip(e) || !this.valid(inst, entity, e)) continue;
      const there = this.svc.world().position(e);
      if (fixed && (!there || !this.inArea(inst, n, there))) continue;
      return e;
    }
    // A fixed area is searched from the post (a region: the whole map), else round where it stands.
    const reach = Math.hypot(inst.grid.pixelWidth, inst.grid.pixelHeight);
    const radius = escort
      ? combat.basicReach(entity) + 16
      : fight.aggro_area === 'region'
        ? reach
        : fight.aggro_radius;
    const search = fixed ? { origin: { x: n.home.x, y: n.home.y } } : {};
    for (const found of combat.findTargets(entity, { kind: 'circle', radius }, search)) {
      if (skip(found.entity)) continue;
      if (
        fixed
          ? !this.inArea(inst, n, found.at)
          : !escort && fight.leash > 0 && gap(found.at, f.rest ?? n.home) > fight.leash
      )
        continue;
      if (this.valid(inst, entity, found.entity)) return found.entity;
    }
    return null;
  }

  /** In reach it faces the target and swings (the target first); else it runs at it. */
  private fightOn(
    inst: MapInstance,
    entity: EntityId,
    n: Npc,
    f: FighterRun,
    at: Point,
    now: number,
    dt: number,
  ): void {
    const combat = this.combat()!;
    const target = f.target!;
    const there = this.svc.world().position(target);
    if (!there) {
      f.target = null;
      return;
    }
    const reach = combat.basicReach(entity) + combat.radiusOf(target);
    const angle = Math.atan2(there.y - at.y, there.x - at.x);
    if (gap(at, there) <= reach - 1) {
      f.blockedMs = 0;
      this.svc.face(entity, there.x - at.x, there.y - at.y);
      combat.basicAttack(entity, { facing: angle, focus: target });
      return;
    }
    // An escort stays beside the one it walks with; only a guard runs after its target.
    if (n.escort || this.stopped(entity)) return;
    const fight = n.def.fight!;
    const r = walkToward(this.svc, inst, entity, n.def.radius, there, fight.speed, dt, reach - 4);
    this.track(f, r.moved, r.wanted, dt);
    if (f.blockedMs >= STUCK_MS) {
      f.ignored = { entity: target, until: now + IGNORE_MS };
      this.lose(entity, n, f, now);
    }
  }

  /** It walks back to its post, ignoring everyone; there it forgets the fight and heals. */
  private walkBack(
    inst: MapInstance,
    entity: EntityId,
    n: Npc,
    f: FighterRun,
    at: Point,
    now: number,
    dt: number,
  ): void {
    const fight = n.def.fight!;
    if (gap(at, n.home) <= HOME || now - f.returnAt >= RETURN_MS) {
      this.arrive(entity, n, f);
      return;
    }
    if (this.stopped(entity)) return;
    const r = walkToward(this.svc, inst, entity, n.def.radius, n.home, fight.speed, dt);
    this.track(f, r.moved, r.wanted, dt);
    if (f.blockedMs >= STUCK_MS) this.arrive(entity, n, f);
  }

  /** At the post: put there if it did not quite get there, no threat, full HP, and stand. */
  private arrive(entity: EntityId, n: Npc, f: FighterRun): void {
    const at = this.svc.world().position(entity);
    if (at && gap(at, n.home) > HOME) this.svc.movement().teleport(entity, n.home.x, n.home.y);
    f.rest = null;
    this.settle(entity, n, f);
  }

  /** No threat, full HP, and stand where it is. */
  private settle(entity: EntityId, n: Npc, f: FighterRun): void {
    const combat = this.combat();
    combat?.reset(entity);
    const h = combat?.health(entity);
    if (h && !h.dead && h.hp < h.max) combat!.heal(entity, h.max - h.hp);
    f.state = 'post';
    f.target = null;
    f.blockedMs = 0;
    n.goal = null;
    n.turned = true;
  }

  /**
   * The fight is over (nothing left to fight, the target left the area, the leash): it walks
   * back to its post, or with `return_to_post` off it stays, forgets the fight, heals and
   * stands idle where it is, and that spot is where its leash counts from.
   */
  lose(entity: EntityId, n: Npc, f: FighterRun, now: number): void {
    if (n.def.fight?.return_to_post === false) {
      f.rest = this.svc.world().position(entity) ?? f.rest;
      this.settle(entity, n, f);
      return;
    }
    this.goHome(entity, f, now);
  }

  /** It gives up the fight and walks back. */
  goHome(entity: EntityId, f: FighterRun, now: number): void {
    this.combat()?.reset(entity);
    f.state = 'return';
    f.target = null;
    f.blockedMs = 0;
    f.returnAt = now;
  }

  /** A stun or a root (status-effects) keeps it from walking. */
  private stopped(entity: EntityId): boolean {
    return (
      this.ctx.conditions.has('status-effects.blocked') &&
      this.ctx.conditions.evaluate(
        { condition: 'status-effects.blocked', params: { action: 'move' } },
        entity,
      )
    );
  }

  private track(f: FighterRun, moved: number, wanted: number, dt: number): void {
    if (wanted > 0 && moved < wanted * 0.25) f.blockedMs += dt * 1000;
    else f.blockedMs = 0;
  }

  /** After its time, a dead guard stands up whole at its post. */
  private rise(entity: EntityId, n: Npc): void {
    const f = n.fighter!;
    this.svc.movement().teleport(entity, n.home.x, n.home.y);
    this.combat()?.revive(entity, 100);
    f.state = 'post';
    f.target = null;
    f.deadAt = null;
    f.rest = null;
    f.blockedMs = 0;
    n.goal = null;
    n.turned = true;
  }
}

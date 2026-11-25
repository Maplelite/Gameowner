import type { Connection, EntityId, ModuleContext } from '@mmorpg/sdk';
import type { Actor, CharactersApi, Relation } from '@mmorpg/module-characters';
import {
  angleFrom,
  type Aim,
  type CombatApi,
  type Found,
  type Point,
  type TargetFilter,
} from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import { RELATIONS, targetMessage, type TargetView } from './messages.js';
import type { TargetingSettings } from './settings.js';

/** One player's chosen target (design 8.2), kept on the server while it stays valid. */
export interface Selection {
  target: EntityId;
  /** The map space both stood on when it was chosen. */
  spaceId: string;
  /** Its relation when chosen: a change clears it (design 8.3: "when PvP rules change"). */
  relation: Relation;
  /** The character keeps hitting it (owner, combat-targeting-input). */
  attacking: boolean;
  /** How far the player has walked away from it since the attack began. */
  walk: Walk;
}

/**
 * The player's own walking while it keeps hitting (owner: "until it dies or you walk
 * away"): where it stood at the last step, movement's walk count and combat's push count
 * then, and how many pixels its walking took it away from the target, less what it walked
 * back. A push, a teleport or the target moving is not the player walking away.
 */
interface Walk {
  from: Point;
  walks: number;
  pushes: number;
  away: number;
}

/** Pixels the player may walk away from a target it keeps hitting before the attack stops. */
const WALK_AWAY = 8;

/** Why a target is not valid now. */
type Problem = 'gone' | 'left' | 'dead' | 'hidden' | 'far';

/** What a refused selection says, by problem. */
const REFUSED: Record<Problem, string> = {
  gone: 'targeting.error.not_found',
  left: 'targeting.error.not_found',
  hidden: 'targeting.error.not_found',
  dead: 'targeting.error.dead',
  far: 'targeting.error.far',
};

/** Filters for helping someone: party first, then friendly players, then the caster. */
const SUPPORT = new Set<TargetFilter>(['ally', 'party', 'guild', 'faction']);
/** Group filters, by the group kind `characters.groups` names. */
const GROUPS: Partial<Record<TargetFilter, string>> = {
  party: 'party',
  guild: 'guild',
  faction: 'faction',
};

/** What `select` did. */
export type SelectResult = { ok: true } | { ok: false; messageKey: string };

/** Smallest angle between two directions, in radians. */
function turn(a: number, b: number): number {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
}

/**
 * Target selection (design 8.2, 8.3, 2.10.3): each player's chosen target on the server,
 * tap-select checks, cycling, the validity rules and the server's own check of the target
 * on every action. It answers combat's aims (Review D37), so attacks and skills go to the
 * chosen target, or to the nearest valid one, or along the facing; it never hits or heals
 * anything itself. A chosen enemy is hit on combat's attack time while in reach, until it
 * dies or the player walks away; the player does all the walking.
 */
export class TargetingService {
  private readonly selections = new Map<EntityId, Selection>();
  /** Entities with a skill cast running: their swings wait for it (`skill.cast.started`). */
  private readonly casting = new Set<EntityId>();
  /** Selection changes a deferred aim holds back until its cast is paid for (`settle`). */
  private readonly pending = new Map<EntityId, () => void>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => TargetingSettings,
  ) {}

  private combat(): CombatApi {
    return this.ctx.modules.api<CombatApi>('combat')!;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private movement(): MovementApi {
    return this.ctx.modules.api<MovementApi>('movement')!;
  }

  // ---------------------------------------------------------------- reading

  /** An entity's chosen target, while it is valid. */
  selected(entity: EntityId): EntityId | undefined {
    return this.selections.get(entity)?.target;
  }

  /** The whole selection (target panel, tests). */
  selection(entity: EntityId): Readonly<Selection> | undefined {
    return this.selections.get(entity);
  }

  /** Whether the server is swinging at the entity's chosen target (the condition). */
  attacking(entity: EntityId): boolean {
    return this.selections.get(entity)?.attacking ?? false;
  }

  private relation(a: Actor, b: Actor): Relation {
    return this.characters().relations.get(a, b);
  }

  /** Where an entity stands, or stood `rewindMs` ago (movement's history, as hits test). */
  private where(entity: EntityId, rewindMs = 0): Point | undefined {
    const p =
      (rewindMs > 0 ? this.movement().rewind(entity, rewindMs) : undefined) ??
      this.world().position(entity);
    return p ? { x: p.x, y: p.y } : undefined;
  }

  /**
   * What is wrong with `target` for `selector` now (design 8.3): gone, on another map,
   * dead, hidden from it (a stealthed enemy), or farther than `limit` pixels. Otherwise its
   * relation. A stale id never names another entity: ids are never reused.
   */
  private check(
    selector: EntityId,
    target: EntityId,
    limit: number,
  ): { problem: Problem } | { relation: Relation } {
    const combat = this.combat();
    const world = this.world();
    const space = world.spaceOf(selector);
    const there = world.spaceOf(target);
    if (!space || !there) return { problem: there ? 'left' : 'gone' };
    if (there.id !== space.id) return { problem: 'left' };
    const me = combat.actorOf(selector);
    const them = combat.actorOf(target);
    const health = combat.health(target);
    if (!me || !them || !health) return { problem: 'gone' };
    if (health.dead) return { problem: 'dead' };
    const relation = this.relation(me, them);
    if (relation === 'enemy' && combat.hidden(target)) return { problem: 'hidden' };
    const a = world.position(selector)!;
    const b = world.position(target)!;
    const reach = limit + combat.radiusOf(target);
    if (Math.hypot(b.x - a.x, b.y - a.y) > reach) return { problem: 'far' };
    return { relation };
  }

  // ---------------------------------------------------------------- choosing

  /**
   * Chooses `target` for `selector` (a tap or a click, design 8.2): it must be on the same
   * map, alive, not a stealthed enemy and within `range`. An enemy chosen with `attack`
   * (and `attackOnSelect`) is hit until it dies or the player walks away. Refused, the old
   * target stays.
   */
  select(
    selector: EntityId,
    target: EntityId,
    options: { attack?: boolean; conn?: Connection; limit?: number; silent?: boolean } = {},
  ): SelectResult {
    // `silent` (the server's own pick for an attack or a cast) never tells a refusal, and
    // `limit` widens the reach to the action's own, which already found the enemy in it.
    const refuse = (key: string): SelectResult =>
      options.silent ? { ok: false, messageKey: key } : this.refuse(selector, key, options.conn);
    if (!this.combat().actorOf(selector) || !this.world().spaceOf(selector)) {
      return refuse('targeting.error.cannot');
    }
    const s = this.settings();
    const checked = this.check(selector, target, Math.max(s.range, options.limit ?? 0));
    if ('problem' in checked) return refuse(REFUSED[checked.problem]);
    const attack = (options.attack ?? true) && s.attackOnSelect && checked.relation === 'enemy';
    this.selections.set(selector, {
      target,
      spaceId: this.world().spaceOf(selector)!.id,
      relation: checked.relation,
      attacking: attack,
      walk: this.walkFrom(selector),
    });
    this.tell(selector, '', options.conn);
    return { ok: true };
  }

  private refuse(selector: EntityId, messageKey: string, conn?: Connection): SelectResult {
    this.tell(selector, messageKey, conn);
    return { ok: false, messageKey };
  }

  /**
   * A tap from a client (its connection, which is answered): an entity is chosen; empty
   * ground (0) clears while `tapGroundClears` is set (the default), else the target stays. Either way
   * the client is told its target now.
   */
  tap(selector: EntityId, entity: EntityId, conn?: Connection): void {
    if (entity !== 0) {
      this.select(selector, entity, conn ? { conn } : {});
      return;
    }
    if (this.settings().tapGroundClears) this.clear(selector, conn);
    else this.tell(selector, '', conn);
  }

  /** Clears the target (the clear key). */
  clear(selector: EntityId, conn?: Connection): void {
    this.selections.delete(selector);
    this.tell(selector, '', conn);
  }

  /**
   * The cycle key (design 8.2): the next enemy nearby (within `range`), nearest first, or
   * the one before with `back`, at most `cycleCount` of them. It selects without starting
   * an attack (the attack key or a tap does that); landing on the target already chosen
   * changes nothing, so an attack on it goes on.
   */
  cycle(selector: EntityId, back = false, conn?: Connection): SelectResult {
    const s = this.settings();
    const near = this.combat()
      .findTargets(selector, { kind: 'circle', radius: s.range }, { targets: 'enemy' })
      .slice(0, s.cycleCount);
    if (near.length === 0) return this.refuse(selector, 'targeting.error.none_near', conn);
    const current = this.selections.get(selector);
    const i = near.findIndex((f) => f.entity === current?.target);
    const n = near.length;
    const next = near[back ? (i <= 0 ? n - 1 : i - 1) : i < 0 ? 0 : (i + 1) % n]!.entity;
    if (current && next === current.target && this.valid(selector, current)) {
      this.tell(selector, '', conn);
      return { ok: true };
    }
    return this.select(selector, next, { attack: false, ...(conn ? { conn } : {}) });
  }

  /** Where the player's walking is measured from: now. */
  private walkFrom(selector: EntityId): Walk {
    return {
      from: this.where(selector) ?? { x: 0, y: 0 },
      walks: this.movement().mover(selector)?.walks ?? 0,
      pushes: this.combat().knockbacks(selector).pushes,
      away: 0,
    };
  }

  /**
   * Whether the player walked away from the target it keeps hitting (owner: "until it dies
   * or you walk away"): its own walking since the last step, measured to where the target
   * is now, so a target moving off is not the player walking. Walking to it, or around it,
   * goes on; a push or a cast's own move is not walking.
   */
  private walkedAway(selector: EntityId, sel: Selection, at: Point, there: Point): boolean {
    const w = sel.walk;
    const walks = this.movement().mover(selector)?.walks ?? 0;
    const pushes = this.combat().knockbacks(selector).pushes;
    if (walks !== w.walks && pushes === w.pushes && !this.casting.has(selector)) {
      const before = Math.hypot(there.x - w.from.x, there.y - w.from.y);
      const after = Math.hypot(there.x - at.x, there.y - at.y);
      w.away = Math.max(0, w.away + after - before);
    }
    w.from = at;
    w.walks = walks;
    w.pushes = pushes;
    return w.away > WALK_AWAY;
  }

  // ---------------------------------------------------------------- aiming

  /**
   * Where an action of `entity` goes (design 8.3, 2.10.3, the aimer combat and skills ask):
   * its chosen target when it fits the filter and is within `range` (where it stood
   * `rewindMs` ago, as the hit will test it), else with `autoTarget` the nearest valid one:
   * enemies ahead first; helpers party members first, then friendly players, then the
   * caster. Undefined: nobody, and the action goes along its facing. `self` is the caster.
   * Only players are aimed: a monster's target is its AI's and its threat table's (design
   * 2.24.2), so monsters, NPCs and summons go along the facing they are given.
   */
  resolve(
    entity: EntityId,
    filter: TargetFilter,
    range: number,
    options: { facing?: number; rewindMs?: number; self?: boolean; defer?: boolean } = {},
  ): Aim | undefined {
    const combat = this.combat();
    const me = combat.actorOf(entity);
    const at = this.where(entity);
    if (!me || me.kind !== 'player' || !at || !this.world().spaceOf(entity)) return undefined;
    this.pending.delete(entity);
    if (filter === 'self') return { entity, at };
    const later = (change: () => void): void => {
      if (options.defer) this.pending.set(entity, change);
      else change();
    };
    const rewindMs = Math.max(0, options.rewindMs ?? 0);
    const sel = this.selections.get(entity);
    if (sel && this.valid(entity, sel)) {
      const p = this.where(sel.target, rewindMs);
      const them = combat.actorOf(sel.target)!;
      const near = p && Math.hypot(p.x - at.x, p.y - at.y) <= range + combat.radiusOf(sel.target);
      const fits = this.fits(entity, me, sel.target, them, filter);
      if (near && fits) return { entity: sel.target, at: p };
      // A friend chosen for a friendly skill but out of its reach is dropped as the target
      // (the ring goes); the skill goes to the caster or the nearest friend it can hit.
      if (fits && SUPPORT.has(filter)) later(() => this.clear(entity));
    }
    if (!this.settings().autoTarget) return undefined;
    const aim = this.pick(entity, me, at, filter, range, options.facing, rewindMs, options.self);
    // The enemy picked for the player is its target from now on, as if it had tapped it
    // (B5.5b): its ring shows. Nothing starts hitting it by itself.
    if (aim && aim.entity !== entity && (filter === 'enemy' || filter === 'monster')) {
      const picked = aim.entity;
      if (sel?.target !== picked) {
        later(() => this.select(entity, picked, { attack: false, limit: range, silent: true }));
      }
    }
    return aim;
  }

  /** Applies the selection change a deferred `resolve` held back, if any. */
  settle(entity: EntityId): void {
    const change = this.pending.get(entity);
    this.pending.delete(entity);
    change?.();
  }

  /**
   * Whether an attack or a skill at enemies that found nobody (`resolve` gave undefined)
   * must be refused, and why (B5.5b, setting `requireTarget`): `too_far` when the chosen
   * enemy is out of its reach, else `no_target`. Players only; helpers, `self` and the
   * rest go on along the facing, as do monsters, summons and guards.
   */
  missing(
    entity: EntityId,
    filter: TargetFilter,
    range: number,
    options: { rewindMs?: number; self?: boolean } = {},
  ): 'no_target' | 'too_far' | undefined {
    const combat = this.combat();
    const me = combat.actorOf(entity);
    const at = this.where(entity);
    if (!me || me.kind !== 'player' || !at || !this.world().spaceOf(entity)) return undefined;
    // A skill for friends that cannot hit its caster, with nobody to go to, never goes.
    // (Only with autoTarget on, the only time a nearest friend was searched for.)
    if (SUPPORT.has(filter) && options.self === false && this.settings().autoTarget) {
      return 'no_target';
    }
    if (!this.settings().requireTarget) return undefined;
    if (filter !== 'enemy' && filter !== 'monster') return undefined;
    const sel = this.selections.get(entity);
    if (
      sel &&
      this.valid(entity, sel) &&
      this.fits(entity, me, sel.target, combat.actorOf(sel.target)!, filter)
    ) {
      const p = this.where(sel.target, Math.max(0, options.rewindMs ?? 0));
      if (p && Math.hypot(p.x - at.x, p.y - at.y) > range + combat.radiusOf(sel.target)) {
        return 'too_far';
      }
    }
    return 'no_target';
  }

  /** Whether the selection is still valid (the rules the tick applies). */
  private valid(selector: EntityId, sel: Selection): boolean {
    return this.problemOf(selector, sel) === undefined;
  }

  /** Whether `target` is the kind of target `filter` asks for (design 9.9). */
  private fits(
    selfEntity: EntityId,
    me: Actor,
    target: EntityId,
    them: Actor,
    filter: TargetFilter,
  ): boolean {
    if (target === selfEntity) return filter === 'ally' || filter === 'any' || !!GROUPS[filter];
    const relation = this.relation(me, them);
    const group = GROUPS[filter];
    if (group) {
      return (
        relation === 'friendly' &&
        me.kind === 'player' &&
        them.kind === 'player' &&
        this.characters().groups.same(me.id, them.id, group)
      );
    }
    switch (filter) {
      case 'enemy':
        return relation === 'enemy';
      case 'ally':
        return relation === 'friendly';
      case 'neutral':
        return relation === 'neutral';
      case 'monster':
        return them.kind === 'monster' && relation !== 'friendly';
      case 'player':
        return them.kind === 'player';
      default:
        return true;
    }
  }

  /** The nearest valid target for a filter (design 8.3), as combat would find it. */
  private pick(
    entity: EntityId,
    me: Actor,
    at: Point,
    filter: TargetFilter,
    range: number,
    facing: number | undefined,
    rewindMs: number,
    self?: boolean,
  ): Aim | undefined {
    const combat = this.combat();
    const support = SUPPORT.has(filter);
    const targets = support
      ? 'friendly'
      : filter === 'enemy' || filter === 'monster'
        ? 'enemy'
        : 'any';
    const found = combat
      .findTargets(entity, { kind: 'circle', radius: range }, { origin: at, targets, rewindMs })
      .filter((f) => this.fits(entity, me, f.entity, combat.actorOf(f.entity)!, filter));
    const aim = (f: Found | undefined): Aim | undefined => f && { entity: f.entity, at: f.at };
    if (support) {
      // One friend (B5.5b): the caster, unless the skill cannot hit its caster; then the
      // nearest friend it can hit, party members and friendly players before anyone else.
      if (self !== false) return { entity, at };
      const rank = (f: Found): number => {
        const them = combat.actorOf(f.entity)!;
        if (them.kind !== 'player') return 2;
        return me.kind === 'player' && this.characters().groups.same(me.id, them.id, 'party')
          ? 0
          : 1;
      };
      const best = [...found]
        .filter((f) => f.entity !== entity)
        .sort((x, y) => rank(x) - rank(y) || x.distance - y.distance)[0];
      return aim(best);
    }
    // Enemies ahead first (within `facingArc`), else the nearest anywhere.
    const way = facing ?? combat.facingOf(entity);
    const half = ((this.settings().facingArc / 2) * Math.PI) / 180;
    const ahead = found.find(
      (f) => f.distance === 0 || turn(angleFrom(at, f.at, way), way) <= half,
    );
    return aim(ahead ?? found[0]);
  }

  // ---------------------------------------------------------------- the rules each tick

  /** Why a selection is not valid now, or undefined while it is (design 8.3). */
  private problemOf(selector: EntityId, sel: Selection): Problem | 'relation' | 'self' | undefined {
    const world = this.world();
    const space = world.spaceOf(selector);
    const health = this.combat().health(selector);
    if (!space || space.id !== sel.spaceId || !health || health.dead) return 'self';
    const s = this.settings();
    const checked = this.check(selector, sel.target, s.range * s.leashFactor);
    if ('problem' in checked) return checked.problem;
    return checked.relation === sel.relation ? undefined : 'relation';
  }

  /**
   * The rules on every selection (design 8.3), then the swings at chosen enemies: a target
   * that died, left the map, hid, went past the leash or changed sides is dropped and its
   * client told why; a selector that died or left loses its selection quietly. A chosen
   * enemy in reach is hit on combat's attack time; walking away stops that, a running cast
   * holds it, an enemy out of reach waits. Nothing ever walks for the player.
   */
  step(): void {
    for (const [selector, sel] of this.selections) {
      const problem = this.problemOf(selector, sel);
      if (problem === 'self') {
        this.selections.delete(selector);
        this.casting.delete(selector);
        this.tell(selector);
        continue;
      }
      if (problem !== undefined) {
        this.selections.delete(selector);
        this.tell(selector, `targeting.lost.${problem}`);
        continue;
      }
      if (!sel.attacking) continue;
      const combat = this.combat();
      const a = this.where(selector)!;
      const b = this.where(sel.target)!;
      if (this.walkedAway(selector, sel, a, b)) {
        sel.attacking = false;
        this.tell(selector);
        continue;
      }
      if (this.casting.has(selector)) continue;
      const reach = combat.basicReach(selector) + combat.radiusOf(sel.target);
      if (Math.hypot(b.x - a.x, b.y - a.y) > reach) continue;
      // Marked as the server's, so a client attack refused in its wait is not early (B3.1b).
      const swing = combat.basicAttack(selector, { server: true });
      if (!swing.ok && swing.reason === 'cost') {
        // Out of ammo: the attack stops; the target stays chosen.
        sel.attacking = false;
        this.tell(selector, 'targeting.error.no_ammo');
      }
    }
  }

  // ---------------------------------------------------------------- events

  /** An entity died: whoever chose it loses it, and its own selection goes. */
  onKilled(target: EntityId): void {
    this.casting.delete(target);
    if (this.selections.delete(target)) this.tell(target);
    for (const [selector, sel] of this.selections) {
      if (sel.target !== target) continue;
      this.selections.delete(selector);
      this.tell(selector, 'targeting.lost.dead');
    }
  }

  /** An entity changed maps: its own selection goes, and whoever chose it loses it. */
  onMoved(entity: EntityId): void {
    this.casting.delete(entity);
    if (this.selections.delete(entity)) this.tell(entity);
    for (const [selector, sel] of this.selections) {
      if (sel.target !== entity) continue;
      this.selections.delete(selector);
      this.tell(selector, 'targeting.lost.left');
    }
  }

  onCast(caster: EntityId, running: boolean): void {
    if (running) this.casting.add(caster);
    else this.casting.delete(caster);
  }

  // ---------------------------------------------------------------- the client

  /** The selector's connection, looked up when no request gave it (a lost target, rare). */
  private connectionOf(entity: EntityId): Connection | undefined {
    return this.ctx.connections.list().find((c) => c.view?.entity === entity);
  }

  /**
   * Tells the selector's client its target now (and why a request failed or it was lost):
   * on `conn`, the connection that asked, else the selector's own.
   */
  tell(selector: EntityId, messageKey = '', conn?: Connection): void {
    const to = conn ?? this.connectionOf(selector);
    to?.send(targetMessage, this.view(selector, messageKey));
  }

  /**
   * Tells every selector's client its target again: a setting the view carries (whether the
   * target panel shows) changed in the editor, so a player who holds a target sees the switch
   * now, not at their next target change.
   */
  retell(): void {
    for (const selector of this.selections.keys()) this.tell(selector);
  }

  /** `targeting.target` for an entity: its target now, the ring and the panel's numbers. */
  view(selector: EntityId, messageKey = ''): TargetView {
    const sel = this.selections.get(selector);
    const none: TargetView = {
      target: 0,
      relation: 0,
      color: 0,
      radius: 0,
      attacking: false,
      level: 0,
      hp: 0,
      maxHp: 0,
      panel: this.settings().targetPanel,
      messageKey,
    };
    if (!sel) return none;
    const combat = this.combat();
    const health = combat.health(sel.target);
    const color = this.settings().colors[sel.relation];
    return {
      target: sel.target,
      relation: RELATIONS.indexOf(sel.relation),
      color: Number.parseInt(color.slice(1), 16),
      radius: Math.min(0xffff, Math.round(combat.radiusOf(sel.target))),
      attacking: sel.attacking,
      level: Math.min(0xffff, Math.max(0, Math.round(combat.levelOf(sel.target)))),
      hp: Math.max(0, Math.round(health?.hp ?? 0)),
      maxHp: Math.max(0, Math.round(health?.max ?? 0)),
      panel: none.panel,
      messageKey,
    };
  }
}

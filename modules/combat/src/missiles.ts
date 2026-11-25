import type { EntityId, MessageDef, ModuleContext } from '@mmorpg/sdk';
import type {
  AttackSpec,
  CombatService,
  ProjectileSpec,
  Strike,
  Volley,
  ZoneSpec,
} from './combat.js';
import {
  projectileEndMessage,
  projectileMessage,
  TELEGRAPH_SHAPES,
  telegraphMessage,
} from './messages.js';
import { angleFrom, reach, type HitShape, type Point } from './shapes.js';

const DEG = Math.PI / 180;
/** A projectile re-announces its course when homing has turned it this much. */
const RESEND_TURN = 5 * DEG;

/** Times each target was hit, and when last: the hit rules (design 9.5). */
interface HitRules {
  repeatMs: number;
  hitLimit: number;
  hits: Map<EntityId, { count: number; at: number }>;
}

interface Projectile extends HitRules {
  id: number;
  strike: Strike;
  x: number;
  y: number;
  angle: number;
  sentAngle: number;
  speed: number;
  radius: number;
  travelled: number;
  range: number;
  age: number;
  lifetimeMs: number;
  pierce: number;
  bounces: number;
  homing: number;
  homingRange: number;
  wall: NonNullable<ProjectileSpec['wall']>;
  explosion?: ProjectileSpec['explosion'];
  /**
   * The attack's hits on each target, shared by the projectiles of one fan (B5.1c): a
   * projectile's first touch and its blast land with the others, through the blink the
   * first of them started.
   */
  volleys: Map<EntityId, Volley>;
}

interface Zone extends HitRules {
  id: number;
  strike: Strike;
  shape: HitShape;
  at: Point;
  facing: number;
  age: number;
  delayMs: number;
  endsAt: number;
  tickMs: number;
  nextHitAt: number;
  maxTargets: number;
}

/** Each telegraph shape's code, its place in `TELEGRAPH_SHAPES`. */
const SHAPE_CODES = Object.fromEntries(TELEGRAPH_SHAPES.map((s, i) => [s, i])) as Record<
  (typeof TELEGRAPH_SHAPES)[number],
  number
>;

/**
 * Projectiles and ground zones (design 9.5), stepped each tick per map space: projectiles
 * fly, turn when homing, stop, bounce or pass at walls, hit what they touch with pierce,
 * and may explode at the end; zones are telegraphed, wait their delay, then hit on a timer.
 */
export class Missiles {
  private readonly projectiles = new Map<string, Projectile[]>();
  private readonly zones = new Map<string, Zone[]>();
  private nextId = 1;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly combat: CombatService,
  ) {}

  private rules(spec: AttackSpec, repeatByDefault: number): HitRules {
    const repeatMs = Math.max(0, spec.repeatMs ?? repeatByDefault);
    return {
      repeatMs,
      hitLimit: spec.hitLimit ?? (repeatMs > 0 ? Infinity : 1),
      hits: new Map(),
    };
  }

  private canHit(r: HitRules, entity: EntityId, now: number): boolean {
    const seen = r.hits.get(entity);
    if (!seen) return true;
    return r.repeatMs > 0 && seen.count < r.hitLimit && now - seen.at >= r.repeatMs;
  }

  private record(r: HitRules, entity: EntityId, now: number): void {
    const seen = r.hits.get(entity);
    r.hits.set(entity, { count: (seen?.count ?? 0) + 1, at: now });
  }

  private broadcast<T>(spaceId: string, message: MessageDef<T>, payload: T): void {
    this.ctx.protocol.broadcast(message, payload, (conn) => conn.view?.spaceId === spaceId);
  }

  /** Sets off `count` projectiles fanned across `spread` degrees around the facing. */
  fire(
    strike: Strike,
    spec: ProjectileSpec,
    origin: Point,
    facing: number,
    attack: AttackSpec,
  ): number[] {
    const count = Math.max(1, Math.floor(spec.count ?? 1));
    const spread = (spec.spread ?? 0) * DEG;
    const offset = spec.offset ?? 0;
    const list = this.projectiles.get(strike.spaceId) ?? [];
    this.projectiles.set(strike.spaceId, list);
    const ids: number[] = [];
    const volleys = new Map<EntityId, Volley>();
    for (let i = 0; i < count; i++) {
      const angle = count === 1 ? facing : facing - spread / 2 + (spread * i) / (count - 1);
      const p: Projectile = {
        id: this.nextId++,
        strike,
        x: origin.x + Math.cos(angle) * offset,
        y: origin.y + Math.sin(angle) * offset,
        angle,
        sentAngle: angle,
        speed: spec.speed,
        radius: spec.radius ?? 4,
        travelled: 0,
        range: spec.range,
        age: 0,
        lifetimeMs: spec.lifetimeMs ?? Infinity,
        pierce: spec.pierce ?? 0,
        bounces: spec.bounces ?? 0,
        homing: (spec.homing ?? 0) * DEG,
        homingRange: spec.homingRange ?? 200,
        wall: spec.wall ?? 'stop',
        ...(spec.explosion ? { explosion: spec.explosion } : {}),
        volleys,
        ...this.rules(attack, 0),
      };
      list.push(p);
      ids.push(p.id);
      this.announce(p);
    }
    return ids;
  }

  private announce(p: Projectile): void {
    p.sentAngle = p.angle;
    this.broadcast(p.strike.spaceId, projectileMessage, {
      id: p.id,
      owner: p.strike.attacker,
      x: p.x,
      y: p.y,
      angle: p.angle,
      speed: p.speed,
      radius: p.radius,
    });
  }

  /** Places a ground zone and shows its telegraph; it first hits after its delay. */
  zone(
    strike: Strike,
    shape: HitShape,
    spec: ZoneSpec,
    origin: Point,
    facing: number,
    attack: AttackSpec,
  ): number {
    const offset = spec.offset ?? 0;
    const delayMs = Math.max(0, spec.delayMs ?? 0);
    const durationMs = Math.max(0, spec.durationMs ?? 0);
    const tickMs = Math.max(1, spec.tickMs ?? 500);
    const z: Zone = {
      id: this.nextId++,
      strike,
      shape,
      at: { x: origin.x + Math.cos(facing) * offset, y: origin.y + Math.sin(facing) * offset },
      facing,
      age: 0,
      delayMs,
      endsAt: delayMs + durationMs,
      tickMs,
      nextHitAt: delayMs,
      maxTargets: attack.maxTargets ?? Infinity,
      // Each tick may hit everyone in the zone again.
      ...this.rules(attack, tickMs),
    };
    const list = this.zones.get(strike.spaceId) ?? [];
    this.zones.set(strike.spaceId, list);
    list.push(z);
    const [code, a, b] =
      shape.kind === 'circle'
        ? [SHAPE_CODES.circle, shape.radius, 0]
        : shape.kind === 'arc'
          ? [SHAPE_CODES.arc, shape.radius, shape.angle]
          : shape.kind === 'rectangle' || shape.kind === 'line'
            ? [SHAPE_CODES[shape.kind], shape.length, shape.width]
            : shape.kind === 'box'
              ? [SHAPE_CODES.rectangle, shape.right - shape.left, shape.bottom - shape.top]
              : shape.kind === 'ring'
                ? [SHAPE_CODES.ring, shape.inner, shape.outer]
                : [SHAPE_CODES.circle, reach(shape), 0];
    // A box shows as the rectangle it is, starting from the middle of its back edge.
    const along = shape.kind === 'box' ? shape.left : 0;
    const across = shape.kind === 'box' ? (shape.top + shape.bottom) / 2 : 0;
    this.broadcast(strike.spaceId, telegraphMessage, {
      id: z.id,
      x: z.at.x + Math.cos(facing) * along - Math.sin(facing) * across,
      y: z.at.y + Math.sin(facing) * along + Math.cos(facing) * across,
      facing,
      shape: code,
      a,
      b,
      delayMs,
      durationMs,
    });
    return z.id;
  }

  /** Projectiles and zones in flight in a space, for tests and debugging. */
  inFlight(spaceId: string): {
    projectiles: { id: number; x: number; y: number; angle: number }[];
    zones: number[];
  } {
    return {
      projectiles: (this.projectiles.get(spaceId) ?? []).map(({ id, x, y, angle }) => ({
        id,
        x,
        y,
        angle,
      })),
      zones: (this.zones.get(spaceId) ?? []).map((z) => z.id),
    };
  }

  /** Advances one space by `dt` seconds (the simulate phase). */
  step(spaceId: string, dt: number): void {
    const projectiles = this.projectiles.get(spaceId);
    if (projectiles?.length) {
      this.projectiles.set(
        spaceId,
        projectiles.filter((p) => this.fly(p, dt)),
      );
    }
    const zones = this.zones.get(spaceId);
    if (zones?.length)
      this.zones.set(
        spaceId,
        zones.filter((z) => this.tickZone(z, dt)),
      );
  }

  /** Moves a projectile; false when it ended. */
  private fly(p: Projectile, dt: number): boolean {
    p.age += dt * 1000;
    if (p.homing > 0) this.home(p, dt);
    const grid = this.combat.gridOf(p.strike.spaceId);
    const distance = p.speed * dt;
    // Short steps, so nothing is skipped over between ticks.
    const steps = Math.max(1, Math.ceil(distance / Math.max(1, p.radius)));
    const step = distance / steps;
    for (let i = 0; i < steps; i++) {
      const nx = p.x + Math.cos(p.angle) * step;
      const ny = p.y + Math.sin(p.angle) * step;
      if (grid) {
        const ts = grid.size.tileSize;
        if (!grid.inBounds(Math.floor(nx / ts), Math.floor(ny / ts))) return this.end(p);
        if (grid.solidAt(nx, ny) && p.wall !== 'pass') {
          if (p.wall !== 'bounce' || p.bounces <= 0) return this.end(p);
          p.bounces--;
          // Reflect off the side it ran into; a corner sends it back.
          const xWall = grid.solidAt(nx, p.y);
          const yWall = grid.solidAt(p.x, ny);
          if (xWall) p.angle = Math.PI - p.angle;
          if (yWall) p.angle = -p.angle;
          if (!xWall && !yWall) p.angle += Math.PI;
          this.announce(p);
          continue;
        }
      }
      p.x = nx;
      p.y = ny;
      p.travelled += step;
      if (!this.touch(p)) return this.end(p);
      if (p.travelled >= p.range) return this.end(p);
    }
    if (p.age >= p.lifetimeMs) return this.end(p);
    if (Math.abs(p.angle - p.sentAngle) > RESEND_TURN) this.announce(p);
    return true;
  }

  /** Turns towards the nearest target it may still hit, at most `homing` radians a second. */
  private home(p: Projectile, dt: number): void {
    const target = this.combat
      .targetsIn(p.strike, { kind: 'circle', radius: p.homingRange }, p, 0)
      .find((t) => this.canHit(p, t.entity, p.age));
    if (!target) return;
    let diff = Math.atan2(target.at.y - p.y, target.at.x - p.x) - p.angle;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    p.angle += Math.max(-p.homing * dt, Math.min(p.homing * dt, diff));
  }

  /** The attack's volley on one target (B5.1c). */
  private volley(p: Projectile, entity: EntityId): Volley {
    let v = p.volleys.get(entity);
    if (!v) p.volleys.set(entity, (v = { landed: false }));
    return v;
  }

  /**
   * Hits what the projectile touches, pushing along its flight; false when its pierce is
   * used up. It passes through a blinking target as if it were not there (B5.1c), unless
   * another hit of its attack started that blink; touching a target again (`repeatMs`) is
   * a hit of its own.
   */
  private touch(p: Projectile): boolean {
    for (const t of this.combat.targetsIn(p.strike, { kind: 'circle', radius: p.radius }, p, 0)) {
      if (!this.canHit(p, t.entity, p.age)) continue;
      const volley = p.hits.has(t.entity) ? undefined : this.volley(p, t.entity);
      const hit = this.combat.strike(p.strike, t.entity, { angle: p.angle }, volley);
      if (!hit || hit.invincible) continue;
      this.record(p, t.entity, p.age);
      if (--p.pierce < 0) return false;
    }
    return true;
  }

  /** Ends a projectile, with its explosion if it has one; always false. */
  private end(p: Projectile): false {
    if (p.explosion) {
      const blast: HitShape = { kind: 'circle', radius: p.explosion.radius };
      for (const t of this.combat.targetsIn(p.strike, blast, p, 0)) {
        this.combat.strike(
          p.strike,
          t.entity,
          { percent: p.explosion.damagePercent, angle: angleFrom(p, t.at, p.angle) },
          this.volley(p, t.entity),
        );
      }
    }
    this.broadcast(p.strike.spaceId, projectileEndMessage, {
      id: p.id,
      x: p.x,
      y: p.y,
      exploded: !!p.explosion,
    });
    return false;
  }

  /**
   * Runs a zone's hits that are due, pushing away from its middle; false when it is over.
   * Each tick's hit is a hit of its own, which a blink stops.
   */
  private tickZone(z: Zone, dt: number): boolean {
    z.age += dt * 1000;
    while (z.age >= z.nextHitAt && z.nextHitAt <= z.endsAt) {
      const found = this.combat.targetsIn(z.strike, z.shape, z.at, z.facing, 0);
      let hit = 0;
      for (const t of found) {
        if (hit >= z.maxTargets) break;
        if (!this.canHit(z, t.entity, z.nextHitAt)) continue;
        // A blinking target is tried again on the next tick.
        const struck = this.combat.strike(z.strike, t.entity, {
          angle: angleFrom(z.at, t.at, z.facing),
        });
        if (!struck || struck.invincible) continue;
        this.record(z, t.entity, z.nextHitAt);
        hit++;
      }
      z.nextHitAt += z.tickMs;
    }
    return z.age < z.endsAt || z.nextHitAt <= z.endsAt;
  }
}

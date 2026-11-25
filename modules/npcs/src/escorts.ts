import { circleBlocked, standardEvents, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import type { MapInstance } from '@mmorpg/module-core-world';
import { npcDefs, placements } from './content.js';
import type { Npc, NpcsService } from './service.js';
import { gap, walkToward } from './walking.js';

/** Where an escort has to get to: a point on a map (any map when `map` is null) and how near. */
export interface EscortGoal {
  map: number | null;
  x: number;
  y: number;
  radius: number;
}

/** What a module asks for when it wants a player to escort an NPC (quests, B7.1). */
export interface EscortSpec {
  /** The asking module (`quests`): `sync` only ever touches its own escorts. */
  source: string;
  /** Names the escort for the asking module; it comes back in the events. */
  key: string;
  /** The `npcs.npc` to escort: it needs an Escort section. */
  npc: number;
  goal: EscortGoal;
}

export type EscortOutcome = 'arrived' | 'died' | 'left_behind';

/** A live escort's runtime state: who it walks with, where to, and how it ended. */
export interface EscortRun {
  owner: number;
  source: string;
  key: string;
  goal: EscortGoal;
  /** When it looks at the player again (server ms). */
  thinkAt: number;
  /** The player's entity as of the last look; null when they are not in the world. */
  ownerEntity: EntityId | null;
  /** The index of the path point it walks to (`path` mode). */
  pathIndex: number;
  /** Since when the player is out of reach (server ms); null while near. */
  farSince: number | null;
  outcome: EscortOutcome | null;
  endedAt: number | null;
}

export type EscortStart = 'started' | 'restored' | 'exists' | 'not_here' | 'not_escort' | 'failed';

/**
 * An escort whose player left the world, kept in npcs' memory while they are away (keyed by
 * character, source and key): where it stood, how hurt it was, how far along its path, and
 * when they left. Coming back soon, beside it, finds it as it was; coming back late or
 * elsewhere finds it left behind. Lost with a server restart (nobody is left in the world then).
 */
export interface ParkedEscort {
  mapId: number;
  x: number;
  y: number;
  hp: number;
  pathIndex: number;
  leftAt: number;
  goal: EscortGoal;
  npc: number;
}

/** Close enough to a path point to be there, in pixels. */
const ARRIVED = 8;
/** Pixels from the player an escort appears at. */
const SPAWN_AT = 48;

/**
 * Escorts (B7.1b): an NPC with an Escort section that a player brings to a place. A quest asks
 * for one when its step starts; it appears beside that player, only they see it, it follows
 * them or walks its path and waits for them, monsters attack it, and it ends one of three ways:
 * it arrives (`escort.arrived`), it dies (`escort.failed`, `died`), or it is left behind
 * (`escort.failed`, `left_behind`: farther than its leave distance, or on another map, for its
 * left-behind time). A player who leaves the world takes it away without a word; the asking
 * module asks again when they come back.
 */
export class Escorts {
  private serial = 0;
  /** Escorts of players who are out of the world, by `characterId|source|key`. */
  parked = new Map<string, ParkedEscort>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly svc: NpcsService,
  ) {}

  /** The live escorts of one character, with how each stands. */
  of(characterId: number): { entity: EntityId; run: EscortRun }[] {
    const out: { entity: EntityId; run: EscortRun }[] = [];
    for (const inst of this.svc.world().list()) {
      for (const entity of inst.space.world.query(this.svc.npcs)) {
        const run = inst.space.world.get(entity, this.svc.npcs)?.escort;
        if (run && run.owner === characterId) out.push({ entity, run });
      }
    }
    return out;
  }

  private parkKey(characterId: number, source: string, key: string): string {
    return `${characterId}|${source}|${key}`;
  }

  /**
   * Starts an escort for a character beside them: refused when they are not in the world, or
   * the NPC has no Escort section; 'exists' when one with this key is already there (it is not
   * started twice). One kept while they were away comes back as it was ('restored': where it
   * stood, as hurt, as far along its path), unless they were away for its left-behind time, or
   * are on another map or too far from it: then it was left behind ('failed', and the
   * asker is told).
   */
  start(characterId: number, spec: EscortSpec): EscortStart {
    if (this.of(characterId).some((e) => e.run.source === spec.source && e.run.key === spec.key)) {
      return 'exists';
    }
    const w = this.svc.who(characterId);
    const inst = w && this.svc.world().instance(w.spaceId);
    if (!w || !inst) return 'not_here';
    const def = inst.snapshot.get(npcDefs, spec.npc);
    const parkKey = this.parkKey(characterId, spec.source, spec.key);
    const parked = this.parked.get(parkKey);
    this.parked.delete(parkKey);
    if (!def?.escort) return 'not_escort';
    const me = this.svc.world().position(w.entity);
    if (parked && me) {
      const late =
        parked.mapId !== inst.mapId ||
        this.svc.now() - parked.leftAt >= def.escort.left_behind_ms ||
        gap(me, parked) > def.escort.leave_distance;
      if (late) {
        this.ctx.events.emit(standardEvents.escortFailed, {
          characterId,
          entity: w.entity,
          npcId: def.id,
          key: spec.key,
          reason: 'left_behind',
        });
        return 'failed';
      }
    }
    const at =
      parked && me ? { x: parked.x, y: parked.y } : this.spawnPoint(inst, w.entity, def.radius);
    const placement = placements.schema.parse({
      id: 1,
      npc: def.id,
      map: inst.mapId,
      x: at.x,
      y: at.y,
    });
    // A made-up placement with a negative id, so no map placement is ever taken for it.
    placement.id = -++this.serial;
    const entity = this.svc.spawn(inst, placement, def);
    const n = this.svc.dataOf(entity)!;
    this.svc.fighting.enlist(entity, def);
    n.escort = {
      owner: characterId,
      source: spec.source,
      key: spec.key,
      goal: { ...spec.goal },
      thinkAt: 0,
      ownerEntity: null,
      pathIndex: parked?.pathIndex ?? 0,
      farSince: null,
      outcome: null,
      endedAt: null,
    };
    if (parked) this.hurt(entity, parked.hp);
    // It looks at the player it walks with.
    const p = this.svc.world().position(w.entity);
    if (p) this.svc.face(entity, p.x - at.x, p.y - at.y);
    return parked ? 'restored' : 'started';
  }

  /** Takes it down to this much HP (it came back as hurt as it left). */
  private hurt(entity: EntityId, hp: number): void {
    const h = this.svc.fighting.healthOf(entity);
    if (h && !h.dead && hp < h.hp) this.svc.fighting.wound(entity, h.hp - Math.max(1, hp));
  }

  /** An open spot beside the player. */
  private spawnPoint(inst: MapInstance, player: EntityId, radius: number) {
    const p = this.svc.world().position(player) ?? { x: 0, y: 0 };
    const obstacles = this.svc.movement().obstaclesOf(inst.space.id);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const x = p.x + Math.cos(a) * SPAWN_AT;
      const y = p.y + Math.sin(a) * SPAWN_AT;
      if (x < 0 || y < 0 || x >= inst.grid.pixelWidth || y >= inst.grid.pixelHeight) continue;
      if (!circleBlocked(inst.grid, x, y, radius, obstacles)) return { x, y };
    }
    return { x: p.x, y: p.y };
  }

  /**
   * Makes a character's escorts from one source match what it wants now: the wanted ones that
   * are not there are started, the others that are still going are sent away. An escort that
   * has ended (arrived, fallen) is left to finish its stay.
   */
  sync(characterId: number, source: string, wanted: readonly EscortSpec[]): void {
    const keys = new Set(wanted.map((w) => w.key));
    for (const { entity, run } of this.of(characterId)) {
      if (run.source === source && run.outcome === null && !keys.has(run.key)) {
        this.svc.despawn(entity);
      }
    }
    for (const spec of wanted) this.start(characterId, spec);
  }

  /**
   * A character left the world: its escorts go with no event, but are kept as they stand
   * (see `ParkedEscort`), so leaving and coming back neither heals them nor carries the
   * player past the walk. One that already ended is not kept.
   */
  drop(characterId: number): void {
    const now = this.svc.now();
    for (const { entity, run } of this.of(characterId)) {
      const at = this.svc.world().position(entity);
      const space = this.svc.world().spaceOf(entity);
      const mapId = space && this.svc.world().instance(space.id)?.mapId;
      const n = this.svc.dataOf(entity);
      if (run.outcome === null && at && mapId !== undefined && n) {
        this.parked.set(this.parkKey(characterId, run.source, run.key), {
          mapId,
          x: at.x,
          y: at.y,
          hp: this.svc.fighting.healthOf(entity)?.hp ?? n.def.escort!.hp,
          pathIndex: run.pathIndex,
          leftAt: now,
          goal: { ...run.goal },
          npc: n.def.id,
        });
      }
      this.svc.despawn(entity);
    }
  }

  /**
   * An escort that can go on no more because its map is being replaced under it: it fails as
   * left behind (the asker is told), instead of vanishing.
   */
  forsake(entity: EntityId, n: Npc, now: number): void {
    if (n.escort && n.escort.outcome === null) this.finish(entity, n, n.escort, 'left_behind', now);
  }

  /** An escort died (combat's `entity.killed`). */
  died(entity: EntityId, n: Npc, now: number): void {
    if (n.escort && n.escort.outcome === null) this.finish(entity, n, n.escort, 'died', now);
  }

  /**
   * One tick of an escort. `busy` is true while it swings at a monster in reach: it stands, but
   * still watches the player and the goal.
   */
  step(inst: MapInstance, entity: EntityId, n: Npc, now: number, dt: number, busy: boolean): void {
    const run = n.escort!;
    const def = n.def.escort!;
    if (run.outcome !== null) {
      const stay =
        run.outcome === 'arrived'
          ? this.svc.config().escortLingerMs
          : this.svc.config().escortBodyMs;
      if (now - (run.endedAt ?? now) >= stay) this.svc.despawn(entity);
      return;
    }
    if (this.svc.fighting.dead(entity)) {
      this.finish(entity, n, run, 'died', now);
      return;
    }
    const me = this.svc.world().position(entity);
    if (!me) return;
    if (now >= run.thinkAt) {
      run.thinkAt = now + this.svc.config().thinkMs;
      if (this.watch(inst, entity, n, run, me, now)) return;
    }
    if (busy) return;
    const there = this.near(inst, run);
    if (def.mode === 'follow') {
      if (there && gap(me, there) > def.follow_distance) {
        walkToward(
          this.svc,
          inst,
          entity,
          n.def.radius,
          there,
          def.speed,
          dt,
          def.follow_distance - 8,
        );
      }
      return;
    }
    // A path walker waits for a player who lags, and for one who is not here.
    if (!there || gap(me, there) > def.wait_distance) return;
    const point = def.path[run.pathIndex];
    if (!point) return;
    if (gap(me, point) <= ARRIVED) {
      if (run.pathIndex < def.path.length - 1) run.pathIndex++;
      return;
    }
    walkToward(this.svc, inst, entity, n.def.radius, point, def.speed, dt);
  }

  /** Where the player is, when they are on the escort's map (as of the last look); else undefined. */
  private near(inst: MapInstance, run: EscortRun) {
    const e = run.ownerEntity;
    if (e === null || this.svc.world().spaceOf(e)?.id !== inst.space.id) return undefined;
    return this.svc.world().position(e);
  }

  /**
   * The looking round of an escort (arrival, then the player). True when it ended.
   */
  private watch(
    inst: MapInstance,
    entity: EntityId,
    n: Npc,
    run: EscortRun,
    me: { x: number; y: number },
    now: number,
  ): boolean {
    const def = n.def.escort!;
    run.ownerEntity = this.svc.who(run.owner)?.entity ?? null;
    const there = this.near(inst, run);
    // It arrives at the goal; a follower stops beside its player, so it also arrives when the
    // player stands at the goal and it is beside them.
    if (run.goal.map === null || run.goal.map === inst.mapId) {
      const nearGoal = gap(me, run.goal) <= run.goal.radius;
      const withPlayer =
        def.mode === 'follow' &&
        !!there &&
        gap(there, run.goal) <= run.goal.radius &&
        gap(me, there) <= def.follow_distance + ARRIVED;
      if (nearGoal || withPlayer) {
        this.finish(entity, n, run, 'arrived', now);
        return true;
      }
    }
    if (!there || gap(me, there) > def.leave_distance) {
      run.farSince ??= now;
      if (now - run.farSince >= def.left_behind_ms) {
        this.finish(entity, n, run, 'left_behind', now);
        return true;
      }
    } else run.farSince = null;
    return false;
  }

  /** It ends: the asker is told once. One left behind walks off; the fallen lie a while. */
  private finish(
    entity: EntityId,
    n: Npc,
    run: EscortRun,
    outcome: EscortOutcome,
    now: number,
  ): void {
    if (run.outcome !== null) return;
    run.outcome = outcome;
    run.endedAt = now;
    n.goal = null;
    const spaceId = this.svc.world().spaceOf(entity)?.id ?? '';
    const w = this.svc.who(run.owner);
    const who = { characterId: run.owner, ...(w ? { entity: w.entity } : {}) };
    if (outcome === 'arrived') {
      this.ctx.events.emit(standardEvents.escortArrived, {
        ...who,
        npcId: n.def.id,
        key: run.key,
        spaceId,
      });
    } else {
      this.ctx.events.emit(standardEvents.escortFailed, {
        ...who,
        npcId: n.def.id,
        key: run.key,
        reason: outcome,
      });
      if (outcome === 'left_behind') this.svc.despawn(entity);
    }
  }
}

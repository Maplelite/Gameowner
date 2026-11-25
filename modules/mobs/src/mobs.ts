import {
  circleBlocked,
  moveCircle,
  type ComponentType,
  type EntityId,
  type EntityKilled,
  type ModuleContext,
  type Space,
  type TickInfo,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi, CombatantOptions } from '@mmorpg/module-combat';
import type { MapInstance, WorldApi } from '@mmorpg/module-core-world';
import type { LootApi } from '@mmorpg/module-loot';
import type { MovementApi } from '@mmorpg/module-movement';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { castValues, type SkillsApi } from '@mmorpg/module-skills';
import type { StatusEffectsApi } from '@mmorpg/module-status-effects';
import { Behaviours, BUILT_IN, type Thinking } from './behaviours.js';
import {
  mapRules,
  mobDefs,
  spawners,
  type AggroArea,
  type MapRule,
  type MobDef,
  type SpawnerRow,
} from './content.js';
import { Bosses, type BossRun } from './boss.js';
import type { MobsSettings } from './settings.js';
import { facingOf, lineClear, steer, type Point } from './steer.js';

/** What a monster means to do next on the main tick: a basic attack or a pool skill. */
export type Intent = { kind: 'basic' } | { kind: 'skill'; entry: number };

/**
 * A live monster (runtime only, design 2.24.1): an ECS component, so it moves with the
 * entity when a map is refreshed. HP, threat and death are combat's.
 */
export interface Mob {
  /** The `mobs.mob` id. */
  mob: number;
  /** Its definition from the content version of the map it spawned on. */
  def: MobDef;
  level: number;
  /** The spawner that made it and that spawner's region, or null and 0. */
  spawner: number | null;
  region: number;
  /** Where it appeared: it walks back to it, and a fixed aggro area is measured from it. */
  home: Point;
  /**
   * Where it idles, wanders and measures its leash from: its home, until a fight ends with
   * `returnHome` off, when it is the spot it stopped at.
   */
  post: Point;
  /** Where its aggro area is and the region of `region` (def, spawner, map rule: B5.6c). */
  area: AggroArea;
  areaRegion: number;
  /** Whether it walks back home when a fight ends; off, it stays where it stopped. */
  returnHome: boolean;
  state: string;
  stateAt: number;
  target: EntityId | null;
  /** Where it walks on the main tick; null stands still. */
  goal: Point | null;
  /** The side it follows a wall on while the straight way is blocked (steer). */
  side: number;
  /** The straight line to the goal is open (checked on the AI tick). */
  clear: boolean;
  /**
   * Progress towards the goal: the nearest it got and when, and when it last moved on from
   * `anchor` (following a wall moves on without getting nearer).
   */
  best: number;
  bestAt: number;
  movedAt: number;
  anchor: Point;
  flipped: boolean;
  aggressive: boolean;
  /** Server time it last attacked or was hit; `reset_ms` counts from here. */
  fightAt: number;
  idleUntil: number;
  touchAt: number;
  fled: boolean;
  intent: Intent | null;
  /** When each skill pool entry may be used again (the pool's own cooldowns). */
  ready: number[];
  /** The boss phase (B8.4), counted from 1; the pool uses entries of phase 0 and this one. */
  phase: number;
  /** A boss's fight (B8.4): null for any other monster. */
  boss: BossRun | null;
  /** Server time it died; the body goes after `corpseMs`. */
  deadAt: number | null;
  /**
   * A target it gave up on because it could not reach it, and where that target stood: its
   * aggression passes it by while it stays there, for `unreachableMs`.
   */
  unreachable: { entity: EntityId; at: Point; until: number } | null;
}

export interface SpawnOptions {
  /** Sets its aggression; the spawner's, the map rule's or its own otherwise. */
  aggressive?: boolean;
  spawner?: SpawnerRow;
}

interface SpaceState {
  awake: boolean;
  /** Respawn times waiting, per spawner (server ms). */
  respawns: Map<number, number[]>;
}

/**
 * What a hot reload hands to the new version (design 2.26.5): respawn timers and the
 * behaviour registry other modules filled. Live monsters stay in the ECS.
 */
export interface MobsState {
  spaces: Map<string, SpaceState>;
  behaviours: Behaviours;
}

/** Close enough to home to be there, in pixels. */
const HOME = 4;
/** A goal that moved this far is a new goal: progress counts again from zero. */
const NEW_GOAL = 32;
/** Moving on this far from where it last got nearer counts as progress (following a wall). */
const MOVED_ON = 32;
/** A target it could not reach that walks this far from where it stood is looked for again. */
const UNREACHABLE_MOVED = 64;

/**
 * Monsters (design 2.24): spawns them from spawners, decides on a slower AI tick (5 Hz,
 * staggered), walks and attacks on the main tick, and sleeps maps nobody is on. It asks
 * combat for HP, damage, threat and death and never keeps HP itself.
 */
/** A monster killed and who had a share (by damage): for rewards other modules give (honor). */
export interface MobKill {
  mob: number;
  boss: boolean;
  miniBoss: boolean;
  honor: number | null;
  spaceId: string;
  characters: number[];
}

export class MobsService {
  /** Told of every monster kill once loot has shared it (pvp's boss honor). */
  readonly onKilled = new Set<(kill: MobKill) => void | Promise<void>>();

  readonly mobs: ComponentType<Mob>;
  /** Replaced only by a hot reload, with the registry the old version had. */
  behaviours = new Behaviours();
  private readonly spaces = new Map<string, SpaceState>();
  /** Every live monster entity, to clean up after a space closes with them inside. */
  private readonly all = new Set<EntityId>();
  private readonly work = new Map<string, number>();
  private readonly cache = new Map<string, unknown>();
  private readonly warned = new Set<string>();
  private readonly decisions: { inc(n?: number): void };
  readonly bosses: Bosses;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => MobsSettings,
    // Read at each call, so a test can fix the rolls.
    readonly random: () => number = () => Math.random(),
    // Also read at each call, so a test can move the clock (combat reads Date.now too).
    private readonly clock: () => number = () => Date.now(),
  ) {
    this.mobs = ctx.ecs.defineComponent<Mob>('mobs.mob');
    this.decisions = ctx.metrics.counter('ai_decisions');
    this.bosses = new Bosses(ctx, this);
    this.behaviours.builtIn(BUILT_IN);
  }

  // ---------------------------------------------------------------- hot reload

  serialize(): MobsState {
    return { spaces: this.spaces, behaviours: this.behaviours };
  }

  /**
   * Takes over from the version before (design 2.26.5): its respawn timers, and its
   * behaviour registry with this version's built-in behaviours in it, so what other modules
   * registered (and their unregister) stays.
   */
  takeOver(state: MobsState): void {
    for (const [id, s] of state.spaces) this.spaces.set(id, s);
    this.behaviours = state.behaviours;
    this.behaviours.builtIn(BUILT_IN);
  }

  /**
   * Takes on every monster already on a map (start): after a hot reload the ECS still holds
   * them, so they are despawned, cleaned up and put home as any other.
   */
  adopt(): void {
    for (const inst of this.world().list()) {
      for (const e of inst.space.world.query(this.mobs)) this.all.add(e);
    }
  }

  world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  movement(): MovementApi {
    return this.ctx.modules.api<MovementApi>('movement')!;
  }

  characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  /** npcs, when it is on: its guards and escorts are targets too (B7.1b). */
  npcs(): NpcsApi | undefined {
    return this.ctx.modules.api<NpcsApi>('npcs');
  }

  combat(): CombatApi | undefined {
    return this.ctx.modules.api<CombatApi>('combat');
  }

  skills(): SkillsApi | undefined {
    return this.ctx.modules.api<SkillsApi>('skills');
  }

  statuses(): StatusEffectsApi | undefined {
    return this.ctx.modules.api<StatusEffectsApi>('status-effects');
  }

  now(): number {
    return this.clock();
  }

  /** The module's settings now (bosses read their bar's pace here). */
  config(): MobsSettings {
    return this.settings();
  }

  fleeMs(): number {
    return this.settings().fleeMs;
  }

  returnMs(): number {
    return this.settings().returnMs;
  }

  // ---------------------------------------------------------------- reads

  /** A live monster's runtime state; undefined for anything else. */
  mobOf(entity: EntityId): Mob | undefined {
    return this.world().spaceOf(entity)?.world.get(entity, this.mobs);
  }

  /** The monster entities on a map space, dead ones included until their body goes. */
  mobsIn(spaceId: string): EntityId[] {
    return this.world().instance(spaceId)?.space.world.query(this.mobs) ?? [];
  }

  /** A monster definition on the published version, or on a map space's version. */
  def(mobId: number, spaceId?: string): MobDef | undefined {
    const snapshot =
      (spaceId === undefined ? undefined : this.world().instance(spaceId)?.snapshot) ??
      this.ctx.content.snapshot();
    return snapshot.get(mobDefs, mobId);
  }

  /** Whether a map space is awake: a player is on it. A sleeping map does no AI work. */
  awake(spaceId: string): boolean {
    return this.spaces.get(spaceId)?.awake ?? false;
  }

  /**
   * Monsters a map space has decided or moved for, counted since it opened (the done-when:
   * a map with no players does none). Also the metric `mobs_ai_decisions`.
   */
  aiWork(spaceId: string): number {
    return this.work.get(spaceId) ?? 0;
  }

  /**
   * Where the world map marks monsters (design 2.15.2, Review D12): each `marker` spawner
   * of the space's map with the monster it keeps, alive or not.
   */
  markers(spaceId: string): { spawner: number; mob: number; entity: EntityId | null; at: Point }[] {
    const inst = this.world().instance(spaceId);
    if (!inst) return [];
    const living = new Map<number, EntityId>();
    for (const e of inst.space.world.query(this.mobs)) {
      const m = inst.space.world.get(e, this.mobs)!;
      if (m.spawner !== null && m.deadAt === null) living.set(m.spawner, e);
    }
    return this.spawnersOf(inst)
      .filter((s) => s.marker)
      .map((s) => {
        const entity = living.get(s.id) ?? null;
        const p = entity === null ? undefined : this.world().position(entity);
        const middle =
          s.region > 0
            ? this.regionMiddle(inst, s.region)
            : { x: s.x + s.width / 2, y: s.y + s.height / 2 };
        return {
          spawner: s.id,
          mob: s.mob,
          entity,
          at: p ? { x: p.x, y: p.y } : (middle ?? { x: 0, y: 0 }),
        };
      });
  }

  /**
   * Monsters whose name has this text, in a locale's text (the world map's search, design
   * 2.15.2), each with the maps its spawners are on, on the published version.
   */
  search(text: string, locale?: string): { mob: MobDef; maps: number[] }[] {
    const query = text.trim().toLowerCase();
    if (!query) return [];
    const snapshot = this.ctx.content.snapshot();
    const maps = new Map<number, Set<number>>();
    for (const s of snapshot.all(spawners).values()) {
      if (!maps.has(s.mob)) maps.set(s.mob, new Set());
      maps.get(s.mob)!.add(s.map);
    }
    return [...snapshot.all(mobDefs).values()]
      .filter((m) => m.name && this.ctx.strings.t(m.name, {}, locale).toLowerCase().includes(query))
      .sort((a, b) => a.id - b.id)
      .map((mob) => ({ mob, maps: [...(maps.get(mob.id) ?? [])].sort((a, b) => a - b) }));
  }

  /** The monsters a map's spawners make, on the published version (world map info cards). */
  mobsOnMap(mapId: number): MobDef[] {
    const snapshot = this.ctx.content.snapshot();
    const ids = new Set(
      [...snapshot.all(spawners).values()].filter((s) => s.map === mapId).map((s) => s.mob),
    );
    return [...ids].flatMap((id) => snapshot.get(mobDefs, id) ?? []);
  }

  // ---------------------------------------------------------------- spawning

  /**
   * Puts a monster on a map space at a point (spawners, the GM command, effects, later
   * dungeons and bosses). Undefined when the monster or the space does not exist.
   */
  spawn(
    spaceId: string,
    mobId: number,
    at: Point,
    options: SpawnOptions = {},
  ): EntityId | undefined {
    const world = this.world();
    const inst = world.instance(spaceId);
    const def = inst?.snapshot.get(mobDefs, mobId);
    if (!inst || !def) return undefined;
    const now = this.now();
    const rule = inst.snapshot.get(mapRules, inst.mapId);
    const entity = world.spawn(spaceId, at);
    const mob: Mob = {
      mob: def.id,
      def,
      level: def.level,
      spawner: options.spawner?.id ?? null,
      region: options.spawner?.region ?? 0,
      home: { x: at.x, y: at.y },
      post: { x: at.x, y: at.y },
      ...this.areaOf(def, options.spawner, rule),
      state: 'idle',
      stateAt: now,
      target: null,
      goal: null,
      side: 0,
      clear: true,
      best: Infinity,
      bestAt: now,
      movedAt: now,
      anchor: { x: at.x, y: at.y },
      flipped: false,
      aggressive: options.aggressive ?? this.aggressive(def, options.spawner, rule),
      fightAt: -Infinity,
      idleUntil: now + this.random() * 3000,
      touchAt: -Infinity,
      fled: false,
      intent: null,
      ready: def.skills.map(() => -Infinity),
      phase: 0,
      boss: null,
      deadAt: null,
      unreachable: null,
    };
    const fight = this.bosses.attach(def, inst);
    if (fight) {
      mob.boss = fight;
      mob.phase = 1;
    }
    inst.space.world.add(entity, this.mobs, mob);
    this.movement().makeMover(entity, { speed: def.speed, radius: def.radius });
    this.combat()?.add(entity, this.combatant(def));
    if (def.immunities.length > 0) this.statuses()?.setImmune(entity, def.immunities);
    this.all.add(entity);
    return entity;
  }

  /** What combat is told about a monster: HP, level, stats with derived ones, weapon, size. */
  private combatant(def: MobDef): CombatantOptions {
    const base = Object.fromEntries(def.stats.map((s) => [s.stat, s.value]));
    let stats: Record<string, number> = base;
    try {
      // The same stat definitions as characters: derived stats follow the monster's level,
      // and a derived stat it writes keeps the value written (and stats reading it see it).
      const block = this.characters().stats.createBlock(base, def.level, Object.keys(base));
      stats = { ...base, ...block.all() };
    } catch {
      // Stat definitions that do not compile: the values as written.
    }
    return {
      kind: 'monster',
      maxHp: def.hp,
      level: def.level,
      stats,
      ...(def.weapon ? { weapon: def.weapon } : {}),
      mobId: def.id,
      radius: def.radius,
      boss: def.boss,
      resistances: Object.fromEntries(def.resistances.map((r) => [r.key, r.value])),
    };
  }

  /**
   * Its aggro area and whether it walks back home (B5.6c): the spawner's choice, else the
   * map rule's, else the monster's own.
   */
  private areaOf(
    def: MobDef,
    spawner: SpawnerRow | undefined,
    rule: MapRule | undefined,
  ): { area: AggroArea; areaRegion: number; returnHome: boolean } {
    let area: AggroArea = def.aggro_area;
    let areaRegion = def.aggro_region;
    if (spawner && spawner.aggro_area !== 'map') {
      area = spawner.aggro_area;
      areaRegion = spawner.aggro_region;
    } else if (rule && rule.aggro_area !== 'monster') {
      area = rule.aggro_area;
      areaRegion = rule.aggro_region;
    }
    let returnHome = def.return_home;
    if (spawner && spawner.return_home !== 'map') returnHome = spawner.return_home === 'yes';
    else if (rule && rule.return_home !== 'monster') returnHome = rule.return_home === 'yes';
    return { area, areaRegion, returnHome };
  }

  /** The spawner's aggression, else the map rule's, else the monster's own. */
  private aggressive(def: MobDef, spawner: SpawnerRow | undefined, rule: MapRule | undefined) {
    if (spawner && spawner.aggro !== 'map') return spawner.aggro === 'aggressive';
    if (rule && rule.aggro !== 'monster') return rule.aggro === 'aggressive';
    return def.aggro === 'aggressive';
  }

  /**
   * Spawns monsters round an entity, on open ground within `spread` pixels of it (the
   * `mobs.spawn` effect, a boss's adds). Returns the ones made.
   */
  spawnAround(
    who: EntityId,
    mob: number,
    count: number,
    spread: number,
    options: SpawnOptions = {},
  ): EntityId[] {
    const world = this.world();
    const space = world.spaceOf(who);
    const at = world.position(who);
    const inst = space && world.instance(space.id);
    const def = space && this.def(mob, space.id);
    if (!space || !at || !inst || !def) return [];
    const made: EntityId[] = [];
    for (let i = 0; i < count; i++) {
      let spot = { x: at.x, y: at.y };
      for (let t = 0; t < 8; t++) {
        const a = this.random() * Math.PI * 2;
        const r = this.random() * spread;
        const p = { x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r };
        if (p.x < 0 || p.y < 0 || p.x >= inst.grid.pixelWidth || p.y >= inst.grid.pixelHeight)
          continue;
        if (!circleBlocked(inst.grid, p.x, p.y, def.radius)) {
          spot = p;
          break;
        }
      }
      const e = this.spawn(space.id, mob, spot, options);
      if (e !== undefined) made.push(e);
    }
    return made;
  }

  /** Takes a monster off its map and out of combat, statuses and casts. */
  despawn(entity: EntityId): void {
    if (!this.all.has(entity)) return;
    this.all.delete(entity);
    this.forget(entity);
    this.world().remove(entity);
  }

  private forget(entity: EntityId): void {
    this.combat()?.remove(entity);
    this.statuses()?.clear(entity);
    this.skills()?.casting.cancel(entity);
  }

  /** A space closed with monsters inside (an instance, a test play): combat forgets them. */
  spaceClosed(spaceId: string): void {
    this.spaces.delete(spaceId);
    this.work.delete(spaceId);
    const world = this.world();
    for (const e of [...this.all]) {
      if (world.spaceOf(e)) continue;
      this.all.delete(e);
      this.forget(e);
    }
  }

  /**
   * A new content version is active: field maps nobody is on lose their monsters, so they
   * switch to it (core-world drops a stale field only once it is empty, Review D18).
   */
  contentActivated(): void {
    const world = this.world();
    for (const inst of world.list()) {
      if (!inst.stale || inst.space.world.query(world.characters).length > 0) continue;
      for (const e of inst.space.world.query(this.mobs)) this.despawn(e);
    }
  }

  private stateOf(spaceId: string): SpaceState {
    let s = this.spaces.get(spaceId);
    if (!s) this.spaces.set(spaceId, (s = { awake: false, respawns: new Map() }));
    return s;
  }

  /** Spawner rows of a space's map on its content version. */
  private spawnersOf(inst: MapInstance): SpawnerRow[] {
    return this.cached(`s:${inst.snapshot.versionId}:${inst.mapId}`, () =>
      [...inst.snapshot.all(spawners).values()]
        .filter((s) => s.map === inst.mapId)
        .sort((a, b) => a.id - b.id),
    );
  }

  /** The tiles of a region on a space's map, as `y * width + x`. */
  private regionTiles(inst: MapInstance, region: number): number[] {
    return this.cached(`r:${inst.snapshot.versionId}:${inst.mapId}:${region}`, () => {
      const { width, height } = inst.grid.size;
      const out: number[] = [];
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++)
          if (inst.grid.regionAt(x, y) === region) out.push(y * width + x);
      }
      return out;
    });
  }

  /** The tile of a region nearest its middle, at the tile's centre (a ring still marks a tile of it). */
  private regionMiddle(inst: MapInstance, region: number): Point | undefined {
    const tiles = this.regionTiles(inst, region);
    if (tiles.length === 0) return undefined;
    const { width, tileSize } = inst.grid.size;
    const col = (t: number) => (t % width) + 0.5;
    const row = (t: number) => Math.floor(t / width) + 0.5;
    const cx = tiles.reduce((sum, t) => sum + col(t), 0) / tiles.length;
    const cy = tiles.reduce((sum, t) => sum + row(t), 0) / tiles.length;
    let best = tiles[0]!;
    for (const t of tiles) {
      if (Math.hypot(col(t) - cx, row(t) - cy) < Math.hypot(col(best) - cx, row(best) - cy))
        best = t;
    }
    return { x: col(best) * tileSize, y: row(best) * tileSize };
  }

  private cached<T>(key: string, make: () => T): T {
    if (!this.cache.has(key)) {
      if (this.cache.size > 256) this.cache.clear();
      this.cache.set(key, make());
    }
    return this.cache.get(key) as T;
  }

  /** A random open point of a spawner's region or area for a monster of this size. */
  private placeFor(inst: MapInstance, s: SpawnerRow, radius: number): Point | undefined {
    const grid = inst.grid;
    const ts = grid.size.tileSize;
    const tiles = s.region > 0 ? this.regionTiles(inst, s.region) : [];
    if (s.region > 0 && tiles.length === 0) return undefined;
    for (let i = 0; i < this.settings().spawnTries; i++) {
      let x: number;
      let y: number;
      if (s.region > 0) {
        const t = tiles[Math.floor(this.random() * tiles.length)]!;
        x = ((t % grid.size.width) + this.random()) * ts;
        y = (Math.floor(t / grid.size.width) + this.random()) * ts;
      } else {
        x = s.x + this.random() * s.width;
        y = s.y + this.random() * s.height;
      }
      if (x < 0 || y < 0 || x >= grid.pixelWidth || y >= grid.pixelHeight) continue;
      if (!circleBlocked(grid, x, y, radius, this.obstacles(inst.space.id))) return { x, y };
    }
    return undefined;
  }

  /**
   * Fills a space's spawners (design 2.24.3): each up to its count, less the monsters it
   * has and the respawns still waiting; respawns that came due while the map slept are made
   * now, at once. Paused while its condition fails, its region is at `region_cap`, or the
   * map is at the map rule's cap.
   */
  private spawnAll(inst: MapInstance, now: number): void {
    const list = this.spawnersOf(inst);
    if (list.length === 0) return;
    const s = this.stateOf(inst.space.id);
    const rule = inst.snapshot.get(mapRules, inst.mapId);
    const bySpawner = new Map<number, number>();
    const byRegion = new Map<number, number>();
    let total = 0;
    const add = (map: Map<number, number>, k: number) => map.set(k, (map.get(k) ?? 0) + 1);
    for (const e of inst.space.world.query(this.mobs)) {
      const m = inst.space.world.get(e, this.mobs)!;
      if (m.deadAt !== null) continue;
      total++;
      if (m.spawner !== null) add(bySpawner, m.spawner);
      if (m.region > 0) add(byRegion, m.region);
    }
    for (const sp of list) {
      if (
        sp.spawn_if &&
        !this.ctx.conditions.evaluate(sp.spawn_if, null, { spaceId: inst.space.id })
      ) {
        continue;
      }
      const waiting = (s.respawns.get(sp.id) ?? []).filter((t) => t > now);
      s.respawns.set(sp.id, waiting);
      const def = inst.snapshot.get(mobDefs, sp.mob);
      if (!def) continue;
      for (
        let missing = sp.count - (bySpawner.get(sp.id) ?? 0) - waiting.length;
        missing > 0;
        missing--
      ) {
        if (rule && rule.cap > 0 && total >= rule.cap) return;
        if (sp.region > 0 && sp.region_cap > 0 && (byRegion.get(sp.region) ?? 0) >= sp.region_cap)
          break;
        const at = this.placeFor(inst, sp, def.radius);
        if (!at || this.spawn(inst.space.id, sp.mob, at, { spawner: sp }) === undefined) break;
        total++;
        add(bySpawner, sp.id);
        if (sp.region > 0) add(byRegion, sp.region);
      }
    }
  }

  /**
   * A monster died: its body stays a moment, and its spawner waits to make another. loot
   * (B5.7) gives the kill's EXP and drops around the body; without loot a monster with a
   * loot table or EXP gives nothing, with a warning.
   */
  died(entity: EntityId, spaceId: string, kill?: EntityKilled): void {
    const m = this.mobOf(entity);
    if (!m || m.deadAt !== null) return;
    const now = this.now();
    m.deadAt = now;
    m.state = 'dead';
    m.target = null;
    m.goal = null;
    m.intent = null;
    if (m.boss) this.bosses.died(entity, m, spaceId, kill);
    const loot = this.ctx.modules.api<LootApi>('loot');
    if (loot && kill) {
      const at = this.world().position(entity) ?? m.home;
      loot
        .killed({
          spaceId,
          at: { x: at.x, y: at.y },
          source: `mob:${m.mob}`,
          level: m.level,
          exp: m.def.exp,
          table: m.def.loot_table,
          family: m.def.pack,
          killer: kill.killer,
          contributors: kill.contributors,
          noDrops: this.guardsKilled(kill.contributors),
        })
        .then(async (result) => {
          if (this.onKilled.size === 0) return;
          const done: MobKill = {
            mob: m.mob,
            boss: m.def.boss,
            miniBoss: m.def.mini_boss,
            honor: m.def.honor,
            spaceId,
            characters: result.credit.shares.map((s) => s.characterId),
          };
          for (const fn of this.onKilled) await fn(done);
        })
        .catch((err: unknown) =>
          this.ctx.log.error('a kill was not rewarded', { mob: m.mob, err: String(err) }),
        );
    } else if (!loot && (m.def.loot_table || m.def.exp > 0) && !this.warned.has(`loot:${m.mob}`)) {
      this.warned.add(`loot:${m.mob}`);
      this.ctx.log.warn('loot is not enabled: monsters drop nothing and give no EXP', {
        mob: m.mob,
      });
    }
    const inst = this.world().instance(spaceId);
    const sp =
      m.spawner === null || !inst
        ? undefined
        : this.spawnersOf(inst).find((s) => s.id === m.spawner);
    if (!inst || !sp) return;
    const percent = inst.snapshot.get(mapRules, inst.mapId)?.respawn_percent ?? 100;
    const wait = ((sp.respawn_ms + this.random() * sp.respawn_window_ms) * percent) / 100;
    const s = this.stateOf(spaceId);
    s.respawns.set(sp.id, [...(s.respawns.get(sp.id) ?? []), now + wait]);
  }

  /**
   * Whether NPCs (town guards, escorts) did more than half of the damage that killed it:
   * then nothing drops, so a player who tags a monster and leads it to the guards gets no
   * free loot (B7.1b). The EXP is still split by damage.
   */
  private guardsKilled(contributors: readonly { entity: EntityId; damage: number }[]): boolean {
    const npcs = this.npcs();
    if (!npcs) return false;
    let total = 0;
    let theirs = 0;
    for (const c of contributors) {
      if (!(c.damage > 0)) continue;
      total += c.damage;
      if (npcs.dataOf(c.entity)) theirs += c.damage;
    }
    return total > 0 && theirs * 2 > total;
  }

  // ---------------------------------------------------------------- ticks

  private every(tickRate: number): number {
    return Math.max(1, Math.round(tickRate / this.settings().aiHz));
  }

  private count(spaceId: string): void {
    this.work.set(spaceId, (this.work.get(spaceId) ?? 0) + 1);
  }

  /**
   * The players on a space, or none: then the space sleeps (design 2.24.2). Only the
   * players are counted, so a map nobody is on costs one look and no AI work.
   */
  private playersOn(space: Space): EntityId[] {
    return space.world.query(this.world().characters);
  }

  /**
   * The AI tick (design 2.24.2): each monster decides on one tick in `every`, staggered by
   * its entity id, by running its state's behaviours. Shed first under overload (`ai`):
   * walking and attacks already chosen go on in `step`.
   */
  think(tick: TickInfo, space: Space, tickRate: number): void {
    const players = this.playersOn(space);
    if (players.length === 0) return;
    const every = this.every(tickRate);
    const now = this.now();
    for (const entity of space.world.query(this.mobs)) {
      if ((tick.tick + entity) % every !== 0) continue;
      const mob = space.world.get(entity, this.mobs)!;
      this.count(space.id);
      this.decisions.inc();
      if (mob.deadAt !== null || this.combat()?.flinching(entity)) continue;
      const t: Thinking = { entity, mob, now, players, ai: this };
      let known = false;
      for (const name of mob.def.behaviours[mob.state] ?? [mob.state]) {
        const b = this.behaviours.find(name);
        known ||= b !== undefined;
        if (b?.(t)) break;
      }
      if (!known) this.lost(mob, now);
      if (mob.goal) mob.clear = this.lineOpen(space.id, entity, mob.goal, mob.def.radius);
    }
  }

  /**
   * A state with no behaviour to run (a module that made it is gone, or a list names only
   * missing ones): the monster stands again instead of freezing, with a warning once.
   */
  private lost(m: Mob, now: number): void {
    const key = `state:${m.mob}:${m.state}`;
    if (!this.warned.has(key)) {
      this.warned.add(key);
      this.ctx.log.warn('no behaviour runs for this state: the monster stands', {
        mob: m.mob,
        state: m.state,
      });
    }
    m.goal = null;
    m.intent = null;
    this.enter(m, 'idle', now);
  }

  /**
   * The main tick: wakes and sleeps the space, runs its spawners on the AI cadence, then
   * each monster walks towards its goal, attacks what it chose and touches players.
   */
  step(tick: TickInfo, space: Space, tickRate: number): void {
    const players = this.playersOn(space);
    const known = this.spaces.get(space.id);
    if (players.length === 0) {
      if (known?.awake) this.sleep(space);
      return;
    }
    const s = known ?? this.stateOf(space.id);
    s.awake = true;
    const every = this.every(tickRate);
    const now = this.now();
    const inst = this.world().instance(space.id);
    if (!inst) return;
    if (tick.tick % every === 0) this.spawnAll(inst, now);
    for (const entity of space.world.query(this.mobs)) {
      const mob = space.world.get(entity, this.mobs);
      if (!mob) continue;
      if (mob.boss && mob.deadAt === null) this.bosses.tick(entity, mob, now);
      this.act(inst, entity, mob, players, tick, every, now);
    }
  }

  /**
   * The last player left (design 2.24.2): monsters go home whole (full HP, no statuses, no
   * cast, nothing remembered), bodies go, and on a map that has a newer content version
   * every monster goes, so the map can switch.
   */
  private sleep(space: Space): void {
    this.stateOf(space.id).awake = false;
    const stale = this.world().instance(space.id)?.stale ?? false;
    const statuses = this.statuses();
    for (const entity of space.world.query(this.mobs)) {
      const m = space.world.get(entity, this.mobs)!;
      if (stale || m.deadAt !== null) {
        this.despawn(entity);
        continue;
      }
      this.skills()?.casting.cancel(entity);
      // Statuses tick on every map, asleep or not: a poison would hurt it while nobody is there.
      if (statuses) {
        statuses.clear(entity);
        if (m.def.immunities.length > 0) statuses.setImmune(entity, m.def.immunities);
      }
      this.putHome(entity, m);
      this.restore(entity, m);
      m.unreachable = null;
      this.enter(m, 'idle', this.now());
    }
  }

  private act(
    inst: MapInstance,
    entity: EntityId,
    m: Mob,
    players: readonly EntityId[],
    tick: TickInfo,
    every: number,
    now: number,
  ): void {
    this.count(inst.space.id);
    if (m.deadAt !== null) {
      if (now - m.deadAt >= this.settings().corpseMs) this.despawn(entity);
      return;
    }
    if ((tick.tick + entity) % every === 0) this.touch(entity, m, players, now);
    // A flinch holds it still (B5.1c), and so does a cast it is making.
    if (this.combat()?.flinching(entity) || this.skills()?.casting.casting(entity)) {
      this.hold(m, tick.dt);
      return;
    }
    if (m.intent && m.state === 'attack' && m.target !== null) this.strike(entity, m, now);
    if (m.goal) this.move(inst, entity, m, tick.dt, now);
  }

  /** Held still (a flinch, a cast, a stun): that time does not count towards being stuck. */
  private hold(m: Mob, dt: number): void {
    m.movedAt += dt * 1000;
    m.bestAt += dt * 1000;
  }

  // ---------------------------------------------------------------- moving

  /** Sets where it walks; a goal that moved far counts as new for the stuck check. */
  walk(m: Mob, to: Point): void {
    if (!m.goal || this.distance(m.goal, to) > NEW_GOAL) {
      m.best = Infinity;
      m.bestAt = this.now();
      m.movedAt = m.bestAt;
      m.flipped = false;
      m.side = 0;
    }
    m.goal = { x: to.x, y: to.y };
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
   * One step towards the goal with movement's collision (walls, the map's edge and, with
   * p2d, cliffs), steering round what blocks the straight way. A chase stops in reach.
   */
  private move(inst: MapInstance, entity: EntityId, m: Mob, dt: number, now: number): void {
    const at = this.where(entity);
    const goal = m.goal!;
    if (!at) return;
    if (this.blocked(entity, 'move')) {
      this.hold(m, dt);
      return;
    }
    const stop =
      m.state === 'chase' && m.target !== null
        ? Math.max(0, this.reachOf(entity, m.target) - 4)
        : 0;
    const dist = this.distance(at, goal);
    const step = Math.min(m.def.speed * dt, dist - stop);
    if (step <= 0.01) {
      // There already (or in reach): standing is not being stuck.
      this.hold(m, dt);
      return;
    }
    const movement = this.movement();
    const cliffs = movement.cliffs();
    const obstacles = movement.obstaclesOf(inst.space.id);
    // How far a step along an angle really goes along it: sliding along a wall the other
    // way counts for little, so it turns until it can follow the wall.
    const free = (angle: number) => {
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const r = moveCircle(inst.grid, at, dx * step, dy * step, {
        radius: m.def.radius,
        cliffs,
        obstacles,
      });
      return (r.x - at.x) * dx + (r.y - at.y) * dy;
    };
    const way = steer(at, goal, step, m.side, m.clear, free);
    m.side = way.side;
    const to = movement.tryMove(entity, Math.cos(way.angle) * step, Math.sin(way.angle) * step);
    this.face(entity, way.angle);
    // Progress: nearer the goal than ever, or moved on from where it last was (following a
    // wall). Pushing against a wall at its nearest point is neither.
    const left = this.distance(to, goal);
    if (left < m.best - 2) {
      m.best = left;
      m.bestAt = now;
      m.movedAt = now;
      m.anchor = { x: to.x, y: to.y };
    } else if (this.distance(to, m.anchor) > MOVED_ON) {
      m.movedAt = now;
      m.anchor = { x: to.x, y: to.y };
    }
    // Stuck: standing still (or shuffling) for `stuckMs`, or going round for four times as
    // long without ever getting nearer (circling a target it cannot reach).
    const stuckMs = this.settings().stuckMs;
    if (now - m.movedAt >= stuckMs || now - m.bestAt >= stuckMs * 4) this.stuck(entity, m, now);
  }

  /**
   * It is stuck: the other way round once, then it gives up on that walk. A chase it cannot
   * finish ends at home, and that target is passed by while it stays where it stood; a
   * step back (keeping its distance) or a flight that is cornered fights on where it is.
   */
  private stuck(entity: EntityId, m: Mob, now: number): void {
    m.bestAt = now;
    m.movedAt = now;
    if (!m.flipped) {
      m.flipped = true;
      m.side = m.side === 0 ? -1 : -m.side;
      return;
    }
    if (m.state === 'return') {
      this.putHome(entity, m);
      this.enter(m, 'heal', now);
    } else if (m.state === 'wander') {
      m.goal = null;
      this.enter(m, 'idle', now);
    } else if (m.state === 'chase') {
      const at = m.target === null ? undefined : this.where(m.target);
      if (m.target !== null && at) {
        m.unreachable = { entity: m.target, at, until: now + this.settings().unreachableMs };
      }
      this.goHome(entity, m, now);
    } else if (m.state === 'flee') {
      m.goal = null;
      this.enter(m, 'chase', now);
    } else m.goal = null;
  }

  private face(entity: EntityId, angle: number): void {
    this.movement().setFacing(entity, facingOf(angle));
  }

  private obstacles(spaceId: string) {
    return this.movement().obstaclesOf(spaceId);
  }

  private lineOpen(spaceId: string, entity: EntityId, goal: Point, radius: number): boolean {
    const inst = this.world().instance(spaceId);
    const at = this.where(entity);
    if (!inst || !at) return false;
    const movement = this.movement();
    return lineClear(
      inst.grid,
      at,
      goal,
      Math.min(radius, 4),
      movement.cliffs(),
      movement.obstaclesOf(spaceId),
    );
  }

  /** Where an entity stands. */
  where(entity: EntityId): Point | undefined {
    const p = this.world().position(entity);
    return p && { x: p.x, y: p.y };
  }

  distance(a: Point, b: Point): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /** A random open point within the monster's wander radius of home. */
  wanderPoint(entity: EntityId, m: Mob): Point | undefined {
    const space = this.world().spaceOf(entity);
    const inst = space && this.world().instance(space.id);
    if (!inst) return undefined;
    const obstacles = this.obstacles(inst.space.id);
    for (let i = 0; i < 4; i++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * m.def.wander_radius;
      const p = { x: m.post.x + Math.cos(a) * r, y: m.post.y + Math.sin(a) * r };
      if (p.x < 0 || p.y < 0 || p.x >= inst.grid.pixelWidth || p.y >= inst.grid.pixelHeight)
        continue;
      if (!circleBlocked(inst.grid, p.x, p.y, m.def.radius, obstacles)) return p;
    }
    return undefined;
  }

  /** A point `distance` pixels farther from `from` than the entity stands now. */
  awayFrom(entity: EntityId, from: EntityId, distance: number): Point | undefined {
    const at = this.where(entity);
    const them = this.where(from);
    if (!at || !them) return undefined;
    const d = this.distance(at, them);
    const a = d > 0 ? Math.atan2(at.y - them.y, at.x - them.x) : this.random() * Math.PI * 2;
    return { x: at.x + Math.cos(a) * distance, y: at.y + Math.sin(a) * distance };
  }

  /**
   * How near it lets a target come before it steps back: `keep_distance`, else for a
   * `ranged` monster half its basic attack's reach (design 10.2: ranged keeps its distance).
   */
  keepDistance(entity: EntityId, m: Mob): number {
    if (m.def.keep_distance > 0) return m.def.keep_distance;
    return m.def.type === 'ranged' ? (this.combat()?.basicReach(entity) ?? 0) / 2 : 0;
  }

  /** Where a ranged monster steps to, away from a target nearer than its keep distance. */
  keepAway(entity: EntityId, m: Mob, target: EntityId): Point | undefined {
    const keep = this.keepDistance(entity, m);
    if (keep <= 0) return undefined;
    const at = this.where(entity);
    const them = this.where(target);
    if (!at || !them) return undefined;
    const d = this.distance(at, them);
    return d >= keep ? undefined : this.awayFrom(entity, target, keep - d + 8);
  }

  // ---------------------------------------------------------------- states

  enter(m: Mob, state: string, now: number): void {
    if (m.state === state) return;
    m.state = state;
    m.stateAt = now;
  }

  /** It gives up: forgets whom it fought (threat and shares, combat's `reset`) and walks home. */
  goHome(entity: EntityId, m: Mob, now: number): void {
    m.target = null;
    m.intent = null;
    if (!m.returnHome) {
      this.stay(entity, m, now);
      return;
    }
    this.combat()?.reset(entity);
    this.walk(m, m.home);
    this.enter(m, 'return', now);
  }

  /**
   * A fight that ends where it stopped (`return_home` off): it forgets the fight and heals
   * on the spot, stands idle there, and that spot is where it wanders and counts its leash from.
   */
  private stay(entity: EntityId, m: Mob, now: number): void {
    const at = this.where(entity);
    if (at) m.post = { x: at.x, y: at.y };
    this.restore(entity, m);
    m.idleUntil = now + this.random() * 3000;
    this.enter(m, 'idle', now);
  }

  /** Puts it at home at once when it is not there. */
  putHome(entity: EntityId, m: Mob): void {
    const at = this.where(entity);
    if (at && this.distance(at, m.home) > HOME)
      this.movement().teleport(entity, m.home.x, m.home.y);
    m.goal = null;
  }

  /** Full HP, no threat, nothing remembered of the fight. */
  restore(entity: EntityId, m: Mob): void {
    const combat = this.combat();
    combat?.reset(entity);
    const h = combat?.health(entity);
    if (h && !h.dead && h.hp < h.max) combat!.heal(entity, h.max - h.hp);
    m.target = null;
    m.goal = null;
    m.intent = null;
    m.side = 0;
    m.fled = false;
    m.fightAt = -Infinity;
    if (m.boss) this.bosses.reset(entity, m);
  }

  /**
   * Past its leash (not with a fixed aggro area: the area is the limit), or nobody fought it
   * for `reset_ms`.
   */
  leashed(entity: EntityId, m: Mob, now: number): boolean {
    const at = this.where(entity);
    if (
      m.area === 'around_self' &&
      m.def.leash > 0 &&
      at &&
      this.distance(at, m.post) > m.def.leash
    )
      return true;
    return m.def.reset_ms > 0 && now - m.fightAt >= m.def.reset_ms;
  }

  /**
   * Whether a fixed aggro area holds a target: within `aggro_radius` of home (from its
   * edge, counting the target's size) or standing in the region. A monster whose area is
   * round itself has no fixed area: true.
   */
  inArea(entity: EntityId, m: Mob, target: EntityId): boolean {
    if (m.area === 'around_self') return true;
    const there = this.where(target);
    if (!there) return false;
    if (m.area === 'around_home') {
      return (
        this.distance(m.home, there) - (this.combat()?.radiusOf(target) ?? 0) <= m.def.aggro_radius
      );
    }
    const space = this.world().spaceOf(entity);
    if (!space || m.areaRegion === 0) return false;
    return this.world().regionAt(space.id, there.x, there.y)?.id === m.areaRegion;
  }

  /**
   * Whether it may fight `target`: a living enemy combatant on its map that is not hidden
   * (stealth, B5.4c), by `relations.get` (players and monsters are enemies by default).
   */
  valid(entity: EntityId, target: EntityId): boolean {
    const combat = this.combat();
    if (!combat || target === entity) return false;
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
   * Whom it fights (design 2.24.2): the most threat among valid targets (a taunt puts its
   * giver first, combat's `threat`), else the one it has, else, when aggressive, the
   * nearest player it sees within `aggro_radius`.
   */
  pickTarget(
    entity: EntityId,
    m: Mob,
    players: readonly EntityId[],
    inAreaOnly = false,
  ): EntityId | null {
    const combat = this.combat();
    if (!combat) return null;
    // `inAreaOnly` (a fight on a fixed area): the most threat among those inside the area.
    const ok = (e: EntityId) => this.valid(entity, e) && (!inAreaOnly || this.inArea(entity, m, e));
    for (const { entity: e } of combat.threat(entity)) if (ok(e)) return e;
    if (m.target !== null && ok(m.target)) return m.target;
    if (!m.aggressive) return null;
    const at = this.where(entity);
    if (!at) return null;
    let best: EntityId | null = null;
    let nearest = Infinity;
    const u = m.unreachable && this.now() < m.unreachable.until ? m.unreachable : null;
    // Guards and escorts (npcs, B7.1b) are looked at like players; `valid` still asks relations.
    const spaceId = this.world().spaceOf(entity)?.id;
    const others = spaceId === undefined ? undefined : this.npcs()?.fightersIn(spaceId);
    for (const p of others && others.length > 0 ? [...players, ...others] : players) {
      const there = this.where(p);
      if (!there) continue;
      // One it could not reach is passed by while it stays where it stood.
      if (u?.entity === p && this.distance(there, u.at) <= UNREACHABLE_MOVED) continue;
      // Round itself the radius counts from where it stands; a fixed area is home's or a region.
      const d = this.distance(at, there) - combat.radiusOf(p);
      const within = m.area === 'around_self' ? d <= m.def.aggro_radius : this.inArea(entity, m, p);
      if (within && d < nearest && this.valid(entity, p)) {
        best = p;
        nearest = d;
      }
    }
    return best;
  }

  /** From standing or wandering: a target found starts a chase. */
  engage(t: Thinking): boolean {
    const target = this.pickTarget(t.entity, t.mob, t.players);
    if (target === null) return false;
    this.chase(t.mob, target, t.now);
    return true;
  }

  chase(m: Mob, target: EntityId, now: number): void {
    m.target = target;
    m.intent = null;
    m.fightAt = Math.max(m.fightAt, now);
    const at = this.where(target);
    if (at) this.walk(m, at);
    this.enter(m, 'chase', now);
  }

  /**
   * The checks of a fight on each AI tick: a target to fight, the leash and the reset time
   * (walks home), and low HP (flees once). Null when it is not fighting on.
   */
  fight(t: Thinking): EntityId | null {
    const { entity, mob: m, now } = t;
    // A fixed aggro area: a target that left it is let go, however it got in the fight, and
    // the next attacker still inside it is fought on.
    const target = this.pickTarget(entity, m, t.players, m.area !== 'around_self');
    if (target === null || this.leashed(entity, m, now)) {
      this.goHome(entity, m, now);
      return null;
    }
    if (m.target !== target) m.intent = null;
    m.target = target;
    const h = this.combat()?.health(entity);
    if (m.def.flee_hp_percent > 0 && !m.fled && h && (h.hp * 100) / h.max < m.def.flee_hp_percent) {
      m.fled = true;
      m.intent = null;
      this.enter(m, 'flee', now);
      return null;
    }
    return target;
  }

  private reachOf(entity: EntityId, target: EntityId): number {
    const combat = this.combat();
    return combat ? combat.basicReach(entity) + combat.radiusOf(target) : 0;
  }

  /** Whether its basic attack reaches the target (the weapon type's range and its size). */
  inReach(entity: EntityId, target: EntityId): boolean {
    const at = this.where(entity);
    const them = this.where(target);
    return !!at && !!them && this.distance(at, them) <= this.reachOf(entity, target) - 1;
  }

  /**
   * What it attacks with next (design 9.8): the basic attack (`basic_weight`) or a ready
   * pool skill whose range and HP bands fit, by weight; a caster's skills first. Without
   * skills, basic attacks only.
   */
  chooseAttack(entity: EntityId, m: Mob, target: EntityId, now: number): Intent | null {
    const options: { weight: number; intent: Intent }[] = [];
    if (m.def.basic_weight > 0)
      options.push({ weight: m.def.basic_weight, intent: { kind: 'basic' } });
    const skills = this.skills();
    const at = this.where(entity);
    const them = this.where(target);
    const h = this.combat()?.health(entity);
    if (skills && at && them && h) {
      const d = this.distance(at, them);
      const hp = (h.hp * 100) / h.max;
      m.def.skills.forEach((e, i) => {
        if ((e.phase !== 0 && e.phase !== m.phase) || now < (m.ready[i] ?? -Infinity)) return;
        if (hp > e.hp_below) return;
        const skill = skills.skill(e.skill);
        if (!skill) return;
        const max = e.max_range > 0 ? e.max_range : castValues(skill, e.level).range;
        if (d < e.min_range || d > max + this.combat()!.radiusOf(target)) return;
        options.push({ weight: e.weight, intent: { kind: 'skill', entry: i } });
      });
    }
    // A caster (design 10.2) uses its basic attack only while no pool skill fits.
    const casts = options.filter((o) => o.intent.kind === 'skill');
    const pick = m.def.type === 'caster' && casts.length > 0 ? casts : options;
    const total = pick.reduce((sum, o) => sum + o.weight, 0);
    if (total <= 0) return null;
    let roll = this.random() * total;
    for (const o of pick) if ((roll -= o.weight) < 0) return o.intent;
    return pick.at(-1)!.intent;
  }

  /** Makes the attack it chose, facing its target; a basic attack waits out its swing time. */
  private strike(entity: EntityId, m: Mob, now: number): void {
    const combat = this.combat();
    const target = m.target!;
    if (!combat || !this.valid(entity, target)) {
      m.intent = null;
      return;
    }
    if (this.blocked(entity, 'attack')) return;
    const at = this.where(entity)!;
    const them = this.where(target)!;
    const facing = Math.atan2(them.y - at.y, them.x - at.x);
    this.face(entity, facing);
    const intent = m.intent!;
    if (intent.kind === 'skill') {
      const e = m.def.skills[intent.entry];
      const skills = this.skills();
      m.intent = null;
      if (!e || !skills) return;
      // The pool keeps its own cooldowns (design 2.24.1); the skill's are skipped.
      const r = skills.castAs(entity, e.skill, e.level, {
        facing,
        ignoreCooldown: true,
        target,
      });
      if (r.ok) {
        m.ready[intent.entry] = now + e.cooldown_ms;
        m.fightAt = now;
      }
      return;
    }
    // Its own target is hit first, not whoever stands nearer in the swing.
    const r = combat.basicAttack(entity, { facing, focus: target });
    // Attacking is fighting, even a target nothing hurts (an invulnerable decoy, B5.8):
    // a monster that keeps swinging does not reset.
    if (r.ok) m.fightAt = now;
    if (r.ok || r.reason !== 'cooldown') m.intent = null;
  }

  /**
   * Touch damage (owner's pick): a player it touches takes `touch_damage` percent of its
   * weapon's damage as a hit, so combat's rules apply: the player blinks, is pushed and
   * flinches, and a touch inside the blink does nothing. At most one every `touch_ms`.
   */
  private touch(entity: EntityId, m: Mob, players: readonly EntityId[], now: number): void {
    const combat = this.combat();
    if (!combat || m.def.touch_damage <= 0 || now - m.touchAt < m.def.touch_ms) return;
    const at = this.where(entity);
    if (!at) return;
    let best: EntityId | undefined;
    let nearest = Infinity;
    for (const p of players) {
      const there = this.where(p);
      if (!there) continue;
      const d = this.distance(at, there);
      if (d > m.def.radius + combat.radiusOf(p) || d >= nearest) continue;
      if (combat.blinking(p) || !this.valid(entity, p)) continue;
      best = p;
      nearest = d;
    }
    if (best === undefined) return;
    m.touchAt = now;
    combat.attack(entity, {
      source: 'touch',
      shape: { kind: 'circle', radius: m.def.radius },
      origin: at,
      damagePercent: m.def.touch_damage,
      focus: best,
    });
  }

  // ---------------------------------------------------------------- fights

  /**
   * A hit landed (entity.damaged): both sides remember the fight for `reset_ms`, and
   * monsters of the victim's pack within its `assist_radius` join in (design 10.2).
   */
  damaged(target: EntityId, source: EntityId | null): void {
    const now = this.now();
    const attacker = source === null ? undefined : this.mobOf(source);
    if (attacker) attacker.fightAt = now;
    const victim = this.mobOf(target);
    if (!victim) return;
    victim.fightAt = now;
    if (source === null || victim.deadAt !== null || victim.def.assist_radius <= 0) return;
    const space = this.world().spaceOf(target);
    const at = this.where(target);
    if (!space || !at) return;
    const pack = victim.def.pack || String(victim.mob);
    for (const e of space.world.query(this.mobs)) {
      if (e === target) continue;
      const o = space.world.get(e, this.mobs)!;
      if (o.deadAt !== null || (o.state !== 'idle' && o.state !== 'wander')) continue;
      if ((o.def.pack || String(o.mob)) !== pack) continue;
      const there = this.where(e);
      if (!there || this.distance(at, there) > victim.def.assist_radius) continue;
      if (this.valid(e, source)) this.chase(o, source, now);
    }
  }
}

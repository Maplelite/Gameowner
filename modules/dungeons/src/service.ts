import {
  type Connection,
  type EntityId,
  type EntityKilled,
  type ModuleContext,
  type Transaction,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import {
  maps,
  type MapInstance,
  type PortalRow,
  type RouteResult,
  type WorldApi,
} from '@mmorpg/module-core-world';
import { InventoryFailure, type InventoryApi, type ItemStack } from '@mmorpg/module-inventory';
import type { MobsApi } from '@mmorpg/module-mobs';
import { dungeonDefs, type DungeonRow } from './content.js';
import { chestMessage, fogMessage, RUN_STATES, statusMessage, type RunState } from './messages.js';
import type { DungeonsSettings } from './settings.js';

/** Where one member of a run is: inside the copy, out of it for a while, or lost its place. */
export interface Member {
  characterId: number;
  status: 'in' | 'out' | 'removed';
  /** Server time it went out; null while inside. */
  outSince: number | null;
}

/** The fog an event set in a copy; new arrivals get it too. */
export interface Fog {
  color: string;
  density: number;
  ground: number;
  fadeMs: number;
}

/** One run: a copy of a dungeon map made for a party, or for one player alone. */
export interface Run {
  /** The `dungeons_runs` row. */
  id: number;
  def: DungeonRow;
  spaceId: string;
  /** Who shares this copy: `<dungeon>:party:<party>` or `<dungeon>:solo:<character>`. */
  key: string;
  members: Map<number, Member>;
  state: RunState;
  startedAt: number;
  /** When the time limit ends the run; null for no clock. */
  deadline: number | null;
  /** Since when nobody has been inside; null while someone is. */
  emptySince: number | null;
  /** After a clear: when everyone is sent out and the copy closes. */
  leaveAt: number | null;
  counters: Map<string, number>;
  fog: Fog | null;
  statusAt: number;
}

/** Why an entry is refused, with the string key the player reads. */
export type Refusal =
  | 'level'
  | 'condition'
  | 'party_required'
  | 'too_small'
  | 'too_big'
  | 'full'
  | 'limit'
  | 'removed'
  | 'closed'
  | 'failed';

const refuse = (reason: Refusal): RouteResult => ({
  ok: false,
  reason,
  messageKey: `dungeons.refused.${reason}`,
});

/** What a character's chest held, as it was paid. */
export interface Chest {
  gold: number;
  exp: number;
  items: ItemStack[];
}

/**
 * Dungeons (design 2.23, B7.2): runs in memory on core-world instance spaces, entries and
 * rewards in the database. Every entry runs one after another, so two party members at the
 * door together make one copy; the portal route and the entry route are core-world's hooks.
 */
export class DungeonsService {
  private readonly runs = new Map<number, Run>();
  private readonly bySpace = new Map<string, Run>();
  private readonly byKey = new Map<string, Run>();
  /** Entries and closings queue here, one at a time. */
  private queue: Promise<unknown> = Promise.resolve();
  private sweptAt = -Infinity;
  /** Closing writes queue here, in order. */
  private writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => DungeonsSettings,
    private clock: () => number = () => Date.now(),
  ) {}

  /** Replaces the clock (tests move time by hand; the reset clock stays the real one). */
  useClock(clock: () => number): void {
    this.clock = clock;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private inventory(): InventoryApi | undefined {
    return this.ctx.modules.api<InventoryApi>('inventory');
  }

  private mobs(): MobsApi | undefined {
    return this.ctx.modules.api<MobsApi>('mobs');
  }

  now(): number {
    return this.clock();
  }

  // ---------------------------------------------------------------- reads

  /** The published dungeon whose template map this is, if any. */
  defOfMap(mapId: number): DungeonRow | undefined {
    for (const d of this.ctx.content.snapshot().all(dungeonDefs).values()) {
      if (d.map === mapId) return d;
    }
    return undefined;
  }

  def(id: number): DungeonRow | undefined {
    return this.ctx.content.snapshot().get(dungeonDefs, id);
  }

  runOf(spaceId: string): Run | undefined {
    return this.bySpace.get(spaceId);
  }

  run(id: number): Run | undefined {
    return this.runs.get(id);
  }

  list(): Run[] {
    return [...this.runs.values()];
  }

  /** The run a character can go back into on a dungeon map: still open, place not lost. */
  runFor(characterId: number, dungeonId: number): Run | undefined {
    for (const r of this.runs.values()) {
      if (r.def.id !== dungeonId) continue;
      const m = r.members.get(characterId);
      if (m && m.status !== 'removed' && (r.state === 'running' || r.state === 'cleared')) return r;
    }
    return undefined;
  }

  /** Members that are inside the copy now. */
  inside(run: Run): number[] {
    const space = this.world().instance(run.spaceId)?.space;
    if (!space) return [];
    const world = this.world();
    return space.world
      .query(world.characters)
      .map((e) => space.world.get(e, world.characters)!)
      .filter((id) => run.members.has(id));
  }

  // ---------------------------------------------------------------- entering

  /** Runs `task` after every earlier one (entries, closes). */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * core-world's portal route: a portal into a dungeon map takes the player to the copy of
   * its party (made now when there is none), or of the player alone. Everything else
   * passes. A portal inside a copy that targets its own map stays in the copy.
   */
  route(call: {
    entity: EntityId;
    characterId: number | undefined;
    portal: PortalRow;
    from: MapInstance;
  }): Promise<RouteResult | undefined> | RouteResult | undefined {
    const { entity, characterId, portal, from } = call;
    const def = this.defOfMap(portal.target_map);
    if (!def || characterId === undefined) return undefined;
    const here = this.bySpace.get(from.space.id);
    if (here && here.def.id === def.id) return { ok: true, spaceId: here.spaceId };
    return this.serial(() => this.enter(def, characterId, entity, from.space.id));
  }

  /**
   * A character entering the world on a dungeon map goes back into its copy when it is
   * still open and its place not lost, else to the exit (the copy closed while it was away).
   */
  entryRoute(
    characterId: number,
    mapId: number,
    at: { x: number; y: number },
  ): Promise<RouteResult | undefined> | RouteResult | undefined {
    const def = this.defOfMap(mapId);
    if (!def) return undefined;
    // Queued behind entries and closes, so a copy being closed is not entered.
    return this.serial(async () => {
      const run = this.runFor(characterId, def.id);
      if (run) {
        this.mark(run, characterId, 'in');
        return at.x || at.y
          ? { ok: true as const, spaceId: run.spaceId, x: at.x, y: at.y }
          : { ok: true as const, spaceId: run.spaceId };
      }
      const exit = this.exitOf(def);
      return exit ? { ok: true as const, ...exit } : undefined;
    });
  }

  private async enter(
    def: DungeonRow,
    characterId: number,
    entity: EntityId,
    fromSpace: string,
  ): Promise<RouteResult> {
    const level = this.chars().stats.ifLoaded(characterId)?.block.getLevel() ?? 0;
    if (level < def.min_level || (def.max_level > 0 && level > def.max_level)) {
      return refuse('level');
    }
    if (
      def.entry_if &&
      !this.ctx.conditions.evaluate(def.entry_if, entity, {
        spaceId: fromSpace,
        data: { characterId },
      })
    ) {
      return refuse('condition');
    }
    const group = this.chars().groups.of(characterId, 'party');
    const size = group ? Math.max(1, group.members.length) : 1;
    if (def.party_required && !group) return refuse('party_required');
    if (size < def.min_party) return refuse('too_small');
    if (size > def.max_party) return refuse('too_big');
    const key = `${def.id}:${group ? `party:${group.id}` : `solo:${characterId}`}`;

    const open = this.byKey.get(key);
    const run = open && (open.state === 'running' || open.state === 'cleared') ? open : undefined;
    const member = run?.members.get(characterId);
    if (run && member) {
      // Coming back to a copy it belongs to costs no entry.
      if (member.status === 'removed') return refuse('removed');
      return { ok: true, spaceId: run.spaceId };
    }
    if (run) {
      // A new member of the party's copy: the copy must be running and have room.
      if (run.state !== 'running') return refuse('closed');
      const active = [...run.members.values()].filter((m) => m.status !== 'removed').length;
      if (active >= def.max_party) return refuse('full');
    }
    if (await this.limited(def, characterId)) return refuse('limit');
    // The player may have left while the checks waited (a dropped signal, another portal).
    if (this.world().spaceOf(entity)?.id !== fromSpace) {
      return { ok: false, reason: 'not_here', messageKey: 'core-world.portal.not_here' };
    }
    return run ? this.join(run, characterId) : this.start(def, key, characterId);
  }

  /** Whether the character has used up its entries in this period. */
  private async limited(def: DungeonRow, characterId: number): Promise<boolean> {
    const limit = def.entry_limit;
    if (limit.period === 'none') return false;
    const since =
      limit.period === 'day' ? this.ctx.resetClock.lastDaily() : this.ctx.resetClock.lastWeekly();
    const [row] = await this.ctx.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM dungeons_entries
       WHERE character_id = $1 AND dungeon_id = $2 AND entered_at >= $3
         AND ($4 = false OR cleared)`,
      [characterId, def.id, since, limit.counts === 'clears'],
    );
    return (row?.n ?? 0) >= limit.count;
  }

  private async join(run: Run, characterId: number): Promise<RouteResult> {
    try {
      await this.ctx.db.query(
        `INSERT INTO dungeons_entries (run_id, character_id, dungeon_id) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [run.id, characterId, run.def.id],
      );
    } catch (err) {
      this.ctx.log.error('a dungeon entry was not written', { run: run.id, err: String(err) });
      return refuse('failed');
    }
    run.members.set(characterId, { characterId, status: 'out', outSince: this.now() });
    return { ok: true, spaceId: run.spaceId };
  }

  /** Makes a copy of the dungeon map and a run for it; the daily entry is spent here. */
  private async start(def: DungeonRow, key: string, characterId: number): Promise<RouteResult> {
    const world = this.world();
    let spaceId: string;
    try {
      spaceId = world.createInstance(def.map).id;
    } catch (err) {
      this.ctx.log.error('a dungeon copy could not open', { dungeon: def.id, err: String(err) });
      return refuse('failed');
    }
    let id: number;
    try {
      id = await this.ctx.db.transaction(async (tx) => {
        const [made] = await tx.query<{ id: string }>(
          'INSERT INTO dungeons_runs (dungeon_id, group_key) VALUES ($1, $2) RETURNING id',
          [def.id, key],
        );
        await tx.query(
          'INSERT INTO dungeons_entries (run_id, character_id, dungeon_id) VALUES ($1, $2, $3)',
          [made!.id, characterId, def.id],
        );
        return Number(made!.id);
      });
    } catch (err) {
      this.ctx.log.error('a dungeon run was not written', { dungeon: def.id, err: String(err) });
      world.closeInstance(spaceId, { force: true });
      return refuse('failed');
    }
    const now = this.now();
    const run: Run = {
      id,
      def,
      spaceId,
      key,
      members: new Map([[characterId, { characterId, status: 'out', outSince: now }]]),
      state: 'running',
      startedAt: now,
      deadline: def.time_limit_s > 0 ? now + def.time_limit_s * 1000 : null,
      emptySince: now,
      leaveAt: null,
      counters: new Map(),
      fog: null,
      statusAt: -Infinity,
    };
    this.runs.set(id, run);
    this.bySpace.set(spaceId, run);
    this.byKey.set(key, run);
    this.ctx.log.info('a dungeon run started', { run: id, dungeon: def.id, key });
    return { ok: true, spaceId };
  }

  // ---------------------------------------------------------------- who is inside

  /** A member's presence changed. */
  private mark(run: Run, characterId: number, status: 'in' | 'out'): void {
    const m = run.members.get(characterId);
    if (!m || m.status === 'removed') return;
    if (status === 'in') {
      m.status = 'in';
      m.outSince = null;
      run.emptySince = null;
    } else if (m.status === 'in') {
      m.status = 'out';
      m.outSince = this.now();
    }
  }

  /** A character arrived in a map space or left one (`map.changed`). */
  moved(characterId: number, fromSpaceId: string | null, toSpaceId: string): void {
    const from = fromSpaceId === null ? undefined : this.bySpace.get(fromSpaceId);
    const to = this.bySpace.get(toSpaceId);
    if (from && from !== to) {
      this.mark(from, characterId, 'out');
      this.tellNone(characterId);
    }
    if (to) {
      this.mark(to, characterId, 'in');
      this.tell(to, characterId);
      if (to.fog) this.sendFog(characterId, to.fog);
    }
  }

  /** A character left the world: out of its copy, within the grace time it can come back. */
  left(characterId: number): void {
    for (const run of this.runs.values()) this.mark(run, characterId, 'out');
  }

  // ---------------------------------------------------------------- the clock

  /**
   * One look at every run (a tick system, at most every `sweepMs`): who is inside, members
   * away past the grace time lose their place, the time limit, a cleared run's leaving time,
   * and a copy nobody has been in for the grace time closes.
   */
  sweep(now = this.now()): void {
    if (now - this.sweptAt < this.settings().sweepMs) return;
    this.sweptAt = now;
    for (const run of [...this.runs.values()]) this.step(run, now);
  }

  private step(run: Run, now: number): void {
    const present = new Set(this.inside(run));
    for (const m of run.members.values()) {
      if (m.status === 'removed') continue;
      if (present.has(m.characterId)) {
        m.status = 'in';
        m.outSince = null;
      } else {
        if (m.status === 'in') {
          m.status = 'out';
          m.outSince = now;
        }
        if (m.outSince !== null && now - m.outSince >= run.def.grace_s * 1000) {
          m.status = 'removed';
          this.tellNone(m.characterId);
        }
      }
    }
    if (present.size > 0) run.emptySince = null;
    else run.emptySince ??= now;
    if (run.state === 'running') {
      if (run.deadline !== null && now >= run.deadline) {
        this.end(run, 'timed_out');
        return;
      }
      if (run.emptySince !== null && now - run.emptySince >= run.def.grace_s * 1000) {
        this.end(run, 'abandoned');
        return;
      }
    } else if (run.state === 'cleared') {
      if (run.leaveAt !== null && now >= run.leaveAt) {
        this.close(run, 'cleared');
        return;
      }
      if (present.size === 0 && run.emptySince !== null) {
        // Everyone took the way out: nothing to wait for.
        this.close(run, 'cleared');
        return;
      }
    }
    if (now - run.statusAt >= this.settings().statusSeconds * 1000) {
      for (const id of present) this.tell(run, id);
    }
  }

  // ---------------------------------------------------------------- ending

  /** A monster died: the dungeon's boss in a copy clears the run. */
  killed(kill: EntityKilled): void {
    const run = this.bySpace.get(kill.spaceId);
    if (!run || run.def.boss === 0 || kill.mobId !== run.def.boss) return;
    void this.clear(run);
  }

  /** Clears a run (its boss died, or an event says so): the chests are paid, once each. */
  clear(run: Run): Promise<void> {
    if (run.state !== 'running') return Promise.resolve();
    run.state = 'cleared';
    run.leaveAt = this.now() + run.def.linger_s * 1000;
    this.ctx.log.info('a dungeon run was cleared', { run: run.id, dungeon: run.def.id });
    for (const id of this.inside(run)) this.tell(run, id);
    return this.pay(run).catch((err: unknown) =>
      this.ctx.log.error('dungeon rewards failed', { run: run.id, err: String(err) }),
    );
  }

  /** Ends a run that did not succeed: its players go out and the copy closes. */
  end(run: Run, state: Exclude<RunState, 'cleared' | 'running'>): void {
    if (run.state !== 'running') return;
    run.state = state;
    this.ctx.log.info('a dungeon run ended', { run: run.id, dungeon: run.def.id, state });
    for (const id of this.inside(run)) this.tell(run, id);
    this.close(run, state);
  }

  /** Sends everyone out and closes the copy. */
  private close(run: Run, outcome: string): void {
    if (!this.runs.has(run.id)) return;
    const world = this.world();
    this.runs.delete(run.id);
    this.bySpace.delete(run.spaceId);
    if (this.byKey.get(run.key) === run) this.byKey.delete(run.key);
    const inst = world.instance(run.spaceId);
    if (inst) {
      const exit = this.exitOf(run.def);
      for (const e of [...inst.space.world.query(world.characters)]) {
        const characterId = inst.space.world.get(e, world.characters)!;
        if (exit) world.moveTo(e, exit.spaceId, { x: exit.x, y: exit.y });
        this.tellNone(characterId);
      }
      // Monsters and anything else still in the copy go with it.
      world.closeInstance(run.spaceId, { force: true });
    }
    this.writes = this.writes
      .then(() =>
        this.ctx.db.query('UPDATE dungeons_runs SET ended_at = now(), outcome = $2 WHERE id = $1', [
          run.id,
          outcome,
        ]),
      )
      .then(() => undefined)
      .catch((err: unknown) =>
        this.ctx.log.error('a dungeon run was not closed in the table', {
          run: run.id,
          err: String(err),
        }),
      );
  }

  /** Where players leave a dungeon: its exit point, else its template map's return map. */
  exitOf(def: DungeonRow): { spaceId: string; x: number; y: number } | undefined {
    const world = this.world();
    const town =
      def.exit_map > 0 ? def.exit_map : this.ctx.content.snapshot().get(maps, def.map)?.return_map;
    if (!town) return undefined;
    try {
      const spawn = world.spawnPoint(world.field(town).id);
      const custom = def.exit_map > 0 && (def.exit_x > 0 || def.exit_y > 0);
      return {
        spaceId: spawn.spaceId,
        x: custom ? def.exit_x : spawn.x,
        y: custom ? def.exit_y : spawn.y,
      };
    } catch {
      return undefined;
    }
  }

  /** Resolves when every closing write so far is in the table (tests, shutdown). */
  idle(): Promise<void> {
    return this.writes;
  }

  /** Closes every run (the server stops): players are sent out. */
  closeAll(): void {
    for (const run of [...this.runs.values()]) {
      try {
        this.close(run, 'stopped');
      } catch (err) {
        this.ctx.log.error('a dungeon copy did not close', { run: run.id, err: String(err) });
      }
    }
  }

  /** Runs that were open when the server stopped are lost. */
  async markLost(): Promise<void> {
    await this.ctx.db.query(
      `UPDATE dungeons_runs SET ended_at = now(), outcome = 'lost' WHERE ended_at IS NULL`,
    );
  }

  // ---------------------------------------------------------------- the chest

  /**
   * Pays the chest to every member of the run who kept their place, once each: the row in
   * `dungeons_rewards` is written in the same transaction as the gold and the items, so a
   * clear seen twice pays nothing the second time. Members inside also get the EXP and the
   * effects; the ones away get their items by mail (the bag may be unloaded).
   */
  private async pay(run: Run): Promise<void> {
    const members = [...run.members.values()].filter((m) => m.status !== 'removed');
    // The members who cleared it count for a limit that counts clears.
    await this.ctx.db.query(
      'UPDATE dungeons_entries SET cleared = true WHERE run_id = $1 AND character_id = ANY($2)',
      [run.id, members.map((m) => m.characterId)],
    );
    const present = new Set(this.inside(run));
    for (const m of members) {
      await this.chest(run, m.characterId, present.has(m.characterId)).catch((err: unknown) =>
        this.ctx.log.error('a dungeon chest failed', {
          run: run.id,
          characterId: m.characterId,
          err: String(err),
        }),
      );
    }
  }

  /** One character's chest. Returns what it held, or undefined when it was opened already. */
  async chest(run: Run, characterId: number, present: boolean): Promise<Chest | undefined> {
    const rewards = run.def.rewards;
    const stacks: ItemStack[] = rewards.items.map((i) => ({ item: i.item, quantity: i.quantity }));
    const inventory = this.inventory();
    let paid = false;
    try {
      await this.ctx.db.transaction(async (tx) => {
        const [row] = await tx.query<{ run_id: string }>(
          `INSERT INTO dungeons_rewards (run_id, character_id) VALUES ($1, $2)
           ON CONFLICT DO NOTHING RETURNING run_id`,
          [run.id, characterId],
        );
        if (!row) return;
        paid = true;
        if (rewards.gold > 0) {
          await this.chars().gold.change(characterId, rewards.gold, `dungeon:${run.def.id}`, tx);
        }
        if (stacks.length > 0) await this.give(tx, characterId, stacks, present);
      });
    } finally {
      if (paid && stacks.length > 0) await inventory?.changed(characterId).catch(() => undefined);
    }
    if (!paid) return undefined;
    if (present && rewards.exp > 0) {
      await this.chars()
        .progress.give(characterId, rewards.exp)
        .catch((err: unknown) =>
          this.ctx.log.error('dungeon EXP was not given', { characterId, err: String(err) }),
        );
    }
    if (present && rewards.effects.length > 0) {
      const entity = this.entityOf(run, characterId);
      await this.ctx.effects
        .run(rewards.effects, {
          source: null,
          target: entity ?? null,
          data: { characterId, source: `dungeon:${run.def.id}` },
        })
        .catch((err: unknown) =>
          this.ctx.log.error('a dungeon reward effect failed', { characterId, err: String(err) }),
        );
    }
    const chest = { gold: rewards.gold, exp: rewards.exp, items: stacks };
    this.conn(characterId)?.send(chestMessage, {
      name: run.def.name,
      gold: chest.gold,
      exp: chest.exp,
      items: stacks.map((s) => ({ item: s.item, quantity: s.quantity ?? 1 })),
    });
    this.ctx.log.info('a dungeon chest was opened', { run: run.id, characterId });
    return chest;
  }

  /** Items into the bag, or by mail when it is full or the player is away (Review D9, D48). */
  private async give(
    tx: Transaction,
    characterId: number,
    stacks: ItemStack[],
    online: boolean,
  ): Promise<void> {
    const inventory = this.inventory();
    if (!inventory) {
      this.ctx.log.warn('inventory is not enabled: the chest items were not given', {
        characterId,
      });
      return;
    }
    if (online) {
      try {
        await inventory.add(characterId, stacks, {
          reason: 'dungeon',
          other: 'dungeon',
          tx,
        });
        return;
      } catch (err) {
        // A full bag, a one-of-a-kind item already held, an item past its date: the chest
        // still pays, and those items go by mail (the player can claim what is claimable).
        if (
          !(err instanceof InventoryFailure) ||
          !['bag_full', 'unique_held', 'expired'].includes(err.code)
        ) {
          throw err;
        }
      }
    }
    const taken = await inventory.overflow.offer({
      characterId,
      stacks,
      reason: 'dungeon',
      tx,
    });
    if (!taken) throw new InventoryFailure('bag_full');
  }

  // ---------------------------------------------------------------- counters for events

  counter(run: Run, key: string): number {
    return run.counters.get(key) ?? 0;
  }

  setCounter(run: Run, key: string, value: number): number {
    run.counters.set(key, value);
    return value;
  }

  /** Living monsters of a kind (0: any) in a region (0: anywhere) of a copy. */
  countMobs(run: Run, region: number, mob: number): number {
    const mobs = this.mobs();
    const world = this.world();
    if (!mobs) return 0;
    let n = 0;
    for (const e of mobs.mobsIn(run.spaceId)) {
      const m = mobs.mobOf(e);
      if (!m || m.deadAt !== null || (mob > 0 && m.mob !== mob)) continue;
      if (region > 0) {
        const p = world.position(e);
        if (!p || world.regionAt(run.spaceId, p.x, p.y)?.id !== region) continue;
      }
      n++;
    }
    return n;
  }

  /** Changes the fog of a copy for everyone inside and for those who come in later. */
  setFog(run: Run, fog: Fog): void {
    run.fog = fog.color === '' ? null : fog;
    for (const id of this.inside(run)) this.sendFog(id, fog);
  }

  // ---------------------------------------------------------------- what players see

  private entityOf(run: Run, characterId: number): EntityId | undefined {
    const space = this.world().instance(run.spaceId)?.space;
    if (!space) return undefined;
    const world = this.world();
    return space.world
      .query(world.characters)
      .find((e) => space.world.get(e, world.characters) === characterId);
  }

  private conn(characterId: number): Connection | undefined {
    for (const c of this.ctx.connections.list()) {
      if (c.session.characterId === characterId) return c;
    }
    return undefined;
  }

  private sendFog(characterId: number, fog: Fog): void {
    this.conn(characterId)?.send(fogMessage, {
      color: fog.color,
      density: fog.density,
      ground: fog.ground,
      fadeMs: fog.fadeMs,
    });
  }

  /** The HUD status: the run's state and the time left (the time until leaving after a clear). */
  tell(run: Run, characterId: number): void {
    const now = this.now();
    run.statusAt = now;
    const until = run.state === 'cleared' ? run.leaveAt : run.deadline;
    this.conn(characterId)?.send(statusMessage, {
      name: run.def.name,
      state: RUN_STATES.indexOf(run.state),
      remainingMs: until === null ? -1 : Math.max(0, until - now),
      members: [...run.members.values()].filter((m) => m.status !== 'removed').length,
    });
  }

  private tellNone(characterId: number): void {
    this.conn(characterId)?.send(statusMessage, {
      name: '',
      state: 0,
      remainingMs: -1,
      members: 0,
    });
  }

  /** Forgets a purged character's rows. */
  async purge(characterId: number): Promise<void> {
    await this.ctx.db.query('DELETE FROM dungeons_entries WHERE character_id = $1', [characterId]);
    await this.ctx.db.query('DELETE FROM dungeons_rewards WHERE character_id = $1', [characterId]);
  }
}

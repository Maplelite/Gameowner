import type { EntityId, ModuleContext } from '@mmorpg/sdk';
import { maps } from '@mmorpg/module-core-world';
import { fieldBosses, type FieldBossRow } from './boss-content.js';
import { announce } from './messages.js';
import type { MobsService } from './mobs.js';

/** Where one field boss is in its cycle. */
interface Cycle {
  /** When it appears next (server ms). */
  next: number;
  /** The spot it used last (a rotation goes on from it). */
  spot: number;
  warned: boolean;
  entity: EntityId | null;
  appeared: number;
}

/** The trigger a schedule fires to bring a field boss now (live events, a GM): `{ id }`. */
export const FIELD_BOSS_TRIGGER = 'mobs.field-boss';

/** One sweep a second is plenty for windows counted in minutes. */
const SWEEP_MS = 1000;

/**
 * Field bosses on public windows (design 2.24.4, B8.4; owner: field-bosses). Each row comes
 * at set times of day, or after a wait that follows its death, at one of its spots in a
 * field map, with a server-wide shout before and when it comes. When it is due is kept in
 * `mobs_field_boss_state`, so a restart changes no window. A boss still standing when the
 * next window comes is left alone. Loot goes by damage through loot as for any monster.
 */
export class FieldBosses {
  private readonly cycles = new Map<number, Cycle>();
  private sweptAt = -Infinity;
  private writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly service: MobsService,
  ) {}

  async load(): Promise<void> {
    const rows = await this.ctx.db.query<{ boss: number; next_at: Date | null; spot: number }>(
      'SELECT boss, next_at, spot FROM mobs_field_boss_state',
    );
    const now = this.service.now();
    for (const r of rows) {
      this.cycles.set(r.boss, {
        next: r.next_at ? r.next_at.getTime() : now,
        spot: r.spot,
        warned: false,
        entity: null,
        appeared: 0,
      });
    }
  }

  /** The cycles, for tests and the info the world map may show. */
  cycleOf(id: number): Readonly<Cycle> | undefined {
    return this.cycles.get(id);
  }

  /** The next time of day in `times` after `now`, in UTC. */
  static nextWindow(times: readonly string[], now: number): number {
    const day = Math.floor(now / 86_400_000) * 86_400_000;
    let best = Infinity;
    for (const t of times) {
      const [h, m] = t.split(':').map(Number) as [number, number];
      for (const d of [0, 1]) {
        const at = day + d * 86_400_000 + (h * 60 + m) * 60_000;
        if (at > now && at < best) best = at;
      }
    }
    return best;
  }

  private wait(row: FieldBossRow, now: number): number {
    if (row.times.length > 0) return FieldBosses.nextWindow(row.times, now);
    return now + row.respawn_ms + this.service.random() * row.respawn_window_ms;
  }

  /** Works through every field boss row (a tick system). */
  sweep(now = this.service.now()): void {
    if (now - this.sweptAt < SWEEP_MS) return;
    this.sweptAt = now;
    const rows = [...this.ctx.content.snapshot().all(fieldBosses).values()];
    for (const row of rows) this.step(row, now);
  }

  private step(row: FieldBossRow, now: number): void {
    let c = this.cycles.get(row.id);
    if (!c) {
      c = { next: this.wait(row, now), spot: -1, warned: false, entity: null, appeared: 0 };
      this.cycles.set(row.id, c);
      this.save(row.id, c);
    }
    if (c.entity !== null) {
      const m = this.service.mobOf(c.entity);
      const alive = m !== undefined && m.deadAt === null;
      if (alive && row.stay_ms > 0 && now - c.appeared >= row.stay_ms) {
        // It stayed its time and goes; the next window is counted from now.
        this.service.despawn(c.entity);
        this.finish(row, c, now, false);
      } else if (!alive) {
        this.finish(row, c, now, true);
      }
      return;
    }
    if (!c.warned && row.warn_ms > 0 && row.warn_text && now >= c.next - row.warn_ms) {
      c.warned = true;
      this.tell(row.warn_text, row);
    }
    if (now >= c.next) this.appear(row, c, now);
  }

  /** Brings the boss now, whatever its window (the schedule trigger, a GM). */
  force(id: number): boolean {
    const row = this.ctx.content.snapshot().get(fieldBosses, id);
    if (!row) return false;
    const c = this.cycles.get(id);
    if (c?.entity != null && this.service.mobOf(c.entity)?.deadAt === null) return false;
    const now = this.service.now();
    const cycle = c ?? { next: now, spot: -1, warned: false, entity: null, appeared: 0 };
    this.cycles.set(id, cycle);
    return this.appear(row, cycle, now);
  }

  private appear(row: FieldBossRow, c: Cycle, now: number): boolean {
    const spot =
      row.spot_order === 'rotate'
        ? (c.spot + 1) % row.spots.length
        : Math.floor(this.service.random() * row.spots.length);
    const at = row.spots[spot]!;
    let entity: EntityId | undefined;
    try {
      const space = this.service.world().field(row.map);
      entity = this.service.spawn(space.id, row.mob, at, { aggressive: true });
    } catch (err) {
      this.ctx.log.error('a field boss could not appear', { boss: row.id, err: String(err) });
    }
    if (entity === undefined) {
      // Tried again in a minute rather than every second.
      c.next = now + 60_000;
      return false;
    }
    c.entity = entity;
    c.spot = spot;
    c.appeared = now;
    c.warned = false;
    c.next = this.wait(row, now);
    this.save(row.id, c);
    this.tell(row.spawn_text, row);
    return true;
  }

  private finish(row: FieldBossRow, c: Cycle, now: number, killed: boolean): void {
    c.entity = null;
    c.warned = false;
    c.next = this.wait(row, now);
    this.save(row.id, c);
    if (killed) this.tell(row.defeat_text, row);
  }

  private tell(text: string, row: FieldBossRow): void {
    if (!text) return;
    const def = this.service.def(row.mob);
    this.ctx.protocol.broadcast(announce, {
      text,
      name: def?.name ?? '',
      map: this.ctx.content.snapshot().get(maps, row.map)?.name ?? '',
    });
  }

  /** Writes are queued, so an older state never lands after a newer one. */
  private save(id: number, c: Cycle): void {
    const values = [id, new Date(c.next), Math.max(0, c.spot)];
    this.writes = this.writes
      .then(() =>
        this.ctx.db.query(
          `INSERT INTO mobs_field_boss_state (boss, next_at, spot) VALUES ($1, $2, $3)
           ON CONFLICT (boss) DO UPDATE SET next_at = EXCLUDED.next_at, spot = EXCLUDED.spot`,
          values,
        ),
      )
      .then(() => undefined)
      .catch((err: unknown) =>
        this.ctx.log.error('a field boss window was not saved', { boss: id, err: String(err) }),
      );
  }

  /** Resolves when every state written so far is in the database (tests, shutdown). */
  idle(): Promise<void> {
    return this.writes;
  }
}

import { and, eq, lt } from 'drizzle-orm';
import { coreEvents, type ResetClock, type ResetClockConfig } from '@mmorpg/sdk';
import type { CoreDb } from '../db/persistence.js';
import { coreResetClockState } from '../db/schema.js';
import type { CoreEventBus } from '../events.js';
import type { CoreLogger } from '../logger.js';
import { assertTimeZone, localParts, zonedTime } from './time-zone.js';

const MAX_SLEEP_MS = 3_600_000;

/**
 * Emits reset.daily and reset.weekly in a configured time zone (design 2.19.4). The
 * last fired boundary is stored, so a restart never fires one twice or skips the latest.
 * The update is conditional, so with several processes only one emits.
 */
export class CoreResetClock implements ResetClock {
  private timer: NodeJS.Timeout | undefined;
  private readonly hour: number;
  private readonly minute: number;

  constructor(
    readonly config: ResetClockConfig,
    private readonly db: CoreDb,
    private readonly gameId: number,
    private readonly events: CoreEventBus,
    private readonly log: CoreLogger,
    private readonly now: () => Date = () => new Date(),
  ) {
    assertTimeZone(config.timezone);
    const m = /^(\d{2}):(\d{2})$/.exec(config.dailyTime);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59)
      throw new Error(`invalid daily reset time ${config.dailyTime}`);
    if (!Number.isInteger(config.weeklyDay) || config.weeklyDay < 0 || config.weeklyDay > 6) {
      throw new Error(`invalid weekly reset day ${config.weeklyDay}`);
    }
    this.hour = Number(m[1]);
    this.minute = Number(m[2]);
  }

  private onDay(base: Date, dayOffset: number): Date {
    const p = localParts(base, this.config.timezone);
    return zonedTime(
      p.year,
      p.month,
      p.day + dayOffset,
      this.hour,
      this.minute,
      this.config.timezone,
    );
  }

  lastDaily(at = this.now()): Date {
    const today = this.onDay(at, 0);
    return today.getTime() <= at.getTime() ? today : this.onDay(at, -1);
  }

  nextDaily(after = this.now()): Date {
    const today = this.onDay(after, 0);
    return today.getTime() > after.getTime() ? today : this.onDay(after, 1);
  }

  lastWeekly(at = this.now()): Date {
    const p = localParts(at, this.config.timezone);
    const back = (p.weekday - this.config.weeklyDay + 7) % 7;
    const candidate = this.onDay(at, -back);
    return candidate.getTime() <= at.getTime() ? candidate : this.onDay(at, -back - 7);
  }

  nextWeekly(after = this.now()): Date {
    // The next weekly boundary is the last one plus a week, measured in local days.
    const last = this.lastWeekly(after);
    return this.onDay(last, 7);
  }

  /** Fires any boundary that has passed since the stored one. Returns what fired. */
  async check(): Promise<('daily' | 'weekly')[]> {
    const now = this.now();
    const fired: ('daily' | 'weekly')[] = [];
    for (const kind of ['daily', 'weekly'] as const) {
      const boundary = kind === 'daily' ? this.lastDaily(now) : this.lastWeekly(now);
      const existing = await this.db
        .select()
        .from(coreResetClockState)
        .where(
          and(eq(coreResetClockState.gameId, this.gameId), eq(coreResetClockState.kind, kind)),
        );
      if (existing.length === 0) {
        // First boot: record the current boundary without firing.
        await this.db
          .insert(coreResetClockState)
          .values({ gameId: this.gameId, kind, lastBoundary: boundary })
          .onConflictDoNothing();
        continue;
      }
      const won = await this.db
        .update(coreResetClockState)
        .set({ lastBoundary: boundary })
        .where(
          and(
            eq(coreResetClockState.gameId, this.gameId),
            eq(coreResetClockState.kind, kind),
            lt(coreResetClockState.lastBoundary, boundary),
          ),
        )
        .returning();
      if (won.length > 0) {
        this.log.info('reset', { kind, boundary: boundary.toISOString() });
        this.events.emit(
          kind === 'daily' ? coreEvents.resetDaily.name : coreEvents.resetWeekly.name,
          { boundary },
        );
        fired.push(kind);
      }
    }
    return fired;
  }

  async start(): Promise<void> {
    await this.check();
    const schedule = () => {
      const now = this.now().getTime();
      const next = Math.min(this.nextDaily().getTime(), this.nextWeekly().getTime());
      const wait = Math.min(Math.max(next - now + 50, 50), MAX_SLEEP_MS);
      this.timer = setTimeout(() => {
        this.check()
          .catch((err: unknown) => this.log.error('reset clock check failed', { err: String(err) }))
          .finally(schedule);
      }, wait);
      this.timer.unref();
    };
    schedule();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

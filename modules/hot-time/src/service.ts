import type { ModuleContext } from '@mmorpg/sdk';
import { BOOSTS, hotTimeSlots, WEEK, weekStart, type Boost, type HotTimeSlot } from './content.js';
import { stateMessage } from './messages.js';
import type { HotTimeSettings } from './settings.js';
import { HOT_TIME_STRINGS } from './strings.js';

const MINUTE = 60_000;
const WEEK_MS = WEEK * MINUTE;
/** Sunday 4 January 1970 00:00 UTC: weeks are counted from it. */
const SUNDAY = 3 * 24 * 60 * MINUTE;

/** A hot time on now or next, at a moment. */
export interface HotTimeRun {
  slot: HotTimeSlot;
  startsAt: number;
  endsAt: number;
}

/**
 * Hot time (owner, 18 November): the weekly calendar's boosts, on by themselves at their times.
 * EXP, drops and gold reach loot as a rate source; crafting EXP is asked of `percent('craft')`.
 */
export class HotTimeService {
  private on = new Set<number>();
  private readonly announcers = new Set<
    (key: string, params: Record<string, string | number>) => void
  >();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => HotTimeSettings,
    private clock: () => number = Date.now,
  ) {}

  /** The time now, by the clock. */
  now(): number {
    return this.clock();
  }

  /** Sets the clock (tests); `Date.now` again when left out. */
  setClock(clock: () => number = Date.now): void {
    this.clock = clock;
  }

  slots(): HotTimeSlot[] {
    return [...this.ctx.content.snapshot().all(hotTimeSlots).values()];
  }

  /** The run of a slot that is on at `at`, or the next one to start. */
  private runOf(slot: HotTimeSlot, at: number): HotTimeRun {
    const into = (((at - SUNDAY) % WEEK_MS) + WEEK_MS) % WEEK_MS;
    const start = weekStart(slot) * MINUTE;
    const since = (((into - start) % WEEK_MS) + WEEK_MS) % WEEK_MS;
    const length = slot.minutes * MINUTE;
    const startsAt = since < length ? at - since : at + (WEEK_MS - since);
    return { slot, startsAt, endsAt: startsAt + length };
  }

  /** The hot times on at `at` (none while the setting is off). */
  active(at = this.now()): HotTimeRun[] {
    if (!this.settings().enabled) return [];
    return this.slots()
      .map((s) => this.runOf(s, at))
      .filter((r) => r.startsAt <= at);
  }

  /** The hot times that start next (those sharing the soonest start), after `at`. */
  upcoming(at = this.now()): HotTimeRun[] {
    if (!this.settings().enabled) return [];
    const later = this.slots()
      .map((s) => this.runOf(s, at))
      .map((r) =>
        r.startsAt <= at ? { ...r, startsAt: r.startsAt + WEEK_MS, endsAt: r.endsAt + WEEK_MS } : r,
      );
    const soonest = Math.min(...later.map((r) => r.startsAt));
    return later.filter((r) => r.startsAt === soonest);
  }

  /** The extra percent of a boost now: the hot times on, added up. */
  percent(boost: Boost, at = this.now()): number {
    return this.active(at).reduce((n, r) => n + r.slot[boost], 0);
  }

  /** The multiplier loot asks for (its rate kinds: exp, drop, gold), undefined for none. */
  rate(kind: string): number | undefined {
    const boost: Boost | undefined =
      kind === 'exp' ? 'exp' : kind === 'drop' ? 'drops' : kind === 'gold' ? 'gold' : undefined;
    if (!boost) return undefined;
    const p = this.percent(boost);
    return p > 0 ? 1 + p / 100 : undefined;
  }

  /** The state message for clients. */
  view(change: '' | 'start' | 'end', at = this.now()) {
    const pick = (s: HotTimeSlot) => ({ exp: s.exp, drops: s.drops, craft: s.craft, gold: s.gold });
    return {
      change,
      now: at,
      active: this.active(at).map((r) => ({ id: r.slot.id, endsAt: r.endsAt, ...pick(r.slot) })),
      next: this.upcoming(at).map((r) => ({
        id: r.slot.id,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        ...pick(r.slot),
      })),
    };
  }

  /** One character entered the world: what is on, and what is next. */
  entered(connectionId: string): void {
    const conn = this.ctx.connections.list().find((c) => c.id === connectionId);
    conn?.send(stateMessage, this.view(''));
  }

  /** Sends a character the hot times now (its client asks again, a test). */
  sendTo(characterId: number): void {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId === characterId) conn.send(stateMessage, this.view(''));
    }
  }

  /**
   * Looks at the clock (every few seconds): when hot times start or end, every player is told,
   * with a banner and a chat line when the setting says so.
   */
  tick(): void {
    const at = this.now();
    const runs = this.active(at);
    const ids = new Set(runs.map((r) => r.slot.id));
    const started = runs.filter((r) => !this.on.has(r.slot.id));
    const ended = [...this.on].filter((id) => !ids.has(id));
    this.on = ids;
    if (started.length === 0 && ended.length === 0) return;
    const change = started.length > 0 ? 'start' : 'end';
    const view = this.view(this.settings().announce ? change : '', at);
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId !== null) conn.send(stateMessage, view);
    }
    if (!this.settings().announce) return;
    if (started.length > 0) {
      const minutes = Math.max(...started.map((r) => Math.round((r.endsAt - at) / MINUTE)));
      this.announce('hot-time.started', { boosts: boostsText(started), minutes });
    } else if (runs.length === 0) {
      this.announce('hot-time.ended', {});
    }
  }

  /** Tells the listeners (chat: a line to everyone) of a start or end. */
  private announce(key: string, params: Record<string, string | number>): void {
    for (const fn of this.announcers) fn(key, params);
  }

  /** Listens for hot time's start and end lines (chat, a higher layer, does). */
  onAnnounce(fn: (key: string, params: Record<string, string | number>) => void): () => void {
    this.announcers.add(fn);
    return () => this.announcers.delete(fn);
  }

  /** Forgets what was on, so the next tick announces afresh (tests, a setting change). */
  reset(): void {
    this.on = new Set();
  }

  /** The week for the website's Events page: each slot, and what is on and next. */
  schedule(at = this.now()) {
    const enabled = this.settings().enabled;
    return {
      enabled,
      slots: enabled
        ? this.slots()
            .sort((a, b) => weekStart(a) - weekStart(b) || a.id - b.id)
            .map((s) => ({
              id: s.id,
              day: s.day,
              start: s.start,
              minutes: s.minutes,
              exp: s.exp,
              drops: s.drops,
              craft: s.craft,
              gold: s.gold,
            }))
        : [],
      ...this.view('', at),
    };
  }
}

/** "+50% EXP, +50% gold": the boosts of some runs, in the default text. */
export function boostsText(runs: readonly HotTimeRun[]): string {
  const out: string[] = [];
  for (const b of BOOSTS) {
    const n = runs.reduce((sum, r) => sum + r.slot[b], 0);
    if (n > 0) out.push(HOT_TIME_STRINGS[`hot-time.boost.${b}`]!.replace('{n}', String(n)));
  }
  return out.join(', ');
}

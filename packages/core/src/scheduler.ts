import { TICK_PHASES, type Space, type SystemDef, type TickInfo } from '@mmorpg/sdk';
import type { CoreLogger } from './logger.js';
import type { MetricsRegistry } from './metrics.js';
import type { CoreSpaces } from './spaces.js';

interface Registered {
  def: SystemDef;
  seq: number;
}

/**
 * Fixed-rate tick with ordered phases: input, simulate, post-simulate, replicate
 * (design 2.1). A system that throws is logged and skipped for that tick only.
 */
export interface OverloadOptions {
  tickMs: number;
  seconds: number;
  shedOrder: string[];
}

export class TickScheduler {
  private readonly systems = new Map<string, Registered[]>(TICK_PHASES.map((p) => [p, []]));
  private seq = 0;
  private tick = 0;
  private timer: NodeJS.Timeout | undefined;
  private nextAt = 0;
  readonly stepMs: number;
  /** Categories skipped now, under overload. */
  private readonly shedding = new Set<string>();
  private slowSince: number | undefined;
  private fastSince: number | undefined;
  private isOverloaded = false;
  /** Called when the server enters or leaves overload, with the shed categories. */
  onOverload: (overloaded: boolean, shed: string[]) => void = () => {};
  /** Measures a tick's duration; tests replace it to simulate slow ticks. */
  measure: (started: number) => number = (started) => performance.now() - started;

  constructor(
    readonly tickRate: number,
    private readonly spaces: CoreSpaces,
    private readonly log: CoreLogger,
    private readonly metrics: MetricsRegistry,
    private readonly overload: OverloadOptions = {
      tickMs: 100,
      seconds: 10,
      shedOrder: ['fx', 'cosmetic', 'ai'],
    },
  ) {
    this.stepMs = 1000 / tickRate;
  }

  get overloaded(): boolean {
    return this.isOverloaded;
  }

  get shed(): string[] {
    return [...this.shedding];
  }

  /**
   * Sustained overload (design 2.26.3): after `seconds` of ticks over `tickMs` the server
   * is overloaded and sheds the first category, then one more each further period; after
   * `seconds` of ticks within budget everything runs again.
   */
  private watchLoad(elapsed: number, time: number): void {
    const window = this.overload.seconds * 1000;
    if (elapsed > this.overload.tickMs) {
      this.fastSince = undefined;
      this.slowSince ??= time;
      const periods = Math.floor((time - this.slowSince) / window);
      if (periods < 1) return;
      const level = Math.min(this.overload.shedOrder.length, periods);
      if (this.isOverloaded && level <= this.shedding.size) return;
      this.isOverloaded = true;
      for (const c of this.overload.shedOrder.slice(0, level)) this.shedding.add(c);
      this.log.warn('tick overload: shedding work', { shed: this.shed });
      this.metrics.inc('core_overload_sheds');
      this.onOverload(true, this.shed);
      return;
    }
    this.slowSince = undefined;
    if (!this.isOverloaded) return;
    this.fastSince ??= time;
    if (time - this.fastSince >= window) {
      this.isOverloaded = false;
      this.shedding.clear();
      this.fastSince = undefined;
      this.log.info('tick load recovered');
      this.onOverload(false, []);
    }
  }

  get currentTick(): number {
    return this.tick;
  }

  get running(): boolean {
    return this.timer !== undefined;
  }

  addSystem(def: SystemDef): () => void {
    const list = this.systems.get(def.phase);
    if (!list) throw new Error(`unknown tick phase ${def.phase}`);
    const entry = { def, seq: this.seq++ };
    list.push(entry);
    list.sort((a, b) => (a.def.order ?? 0) - (b.def.order ?? 0) || a.seq - b.seq);
    return () => {
      const i = list.indexOf(entry);
      if (i >= 0) list.splice(i, 1);
    };
  }

  /** Runs one tick synchronously. Tests drive time with this. */
  runTick(time = Date.now()): TickInfo {
    const info: TickInfo = { tick: ++this.tick, dt: this.stepMs / 1000, time };
    const started = performance.now();
    for (const phase of TICK_PHASES) {
      for (const { def } of this.systems.get(phase)!) {
        if (def.spaceKinds === undefined) {
          this.runSystem(def, info, undefined);
          continue;
        }
        for (const space of this.spaces.list()) {
          if (def.spaceKinds === 'all' || def.spaceKinds.includes(space.kind)) {
            this.runSystem(def, info, space);
          }
        }
      }
    }
    const elapsed = this.measure(started);
    this.metrics.observe('core_tick_ms', elapsed);
    if (elapsed > this.stepMs) this.metrics.inc('core_tick_slow');
    this.watchLoad(elapsed, time);
    return info;
  }

  private runSystem(def: SystemDef, info: TickInfo, space: Space | undefined): void {
    if (def.shed !== undefined && this.shedding.has(def.shed)) return;
    try {
      def.run(info, space);
    } catch (err) {
      this.metrics.inc('core_system_errors');
      this.log.error('system failed', { system: def.name, phase: def.phase, err: String(err) });
    }
  }

  start(): void {
    if (this.timer) return;
    this.nextAt = performance.now();
    const loop = () => {
      const now = performance.now();
      // Catch up at most a few ticks after a stall instead of spiralling.
      let steps = 0;
      while (now >= this.nextAt && steps < 5) {
        this.runTick();
        this.nextAt += this.stepMs;
        steps++;
      }
      if (now - this.nextAt > this.stepMs * 5) this.nextAt = now;
      this.timer = setTimeout(loop, Math.max(0, this.nextAt - performance.now()));
    };
    this.timer = setTimeout(loop, 0);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

import type { Metrics } from '@mmorpg/sdk';

interface Histogram {
  count: number;
  sum: number;
  max: number;
}

/** In-process metrics, exposed as text at /metrics. */
export class MetricsRegistry {
  private readonly counters = new Map<string, number>();
  private readonly gauges = new Map<string, number>();
  private readonly histograms = new Map<string, Histogram>();

  scoped(prefix: string): Metrics {
    const name = (n: string) => `${prefix}_${n}`.replace(/[^a-zA-Z0-9_]/g, '_');
    return {
      counter: (n) => ({ inc: (by = 1) => this.inc(name(n), by) }),
      gauge: (n) => ({ set: (v) => this.gauges.set(name(n), v) }),
      histogram: (n) => ({ observe: (v) => this.observe(name(n), v) }),
    };
  }

  inc(name: string, by = 1): void {
    this.counters.set(name, (this.counters.get(name) ?? 0) + by);
  }

  observe(name: string, v: number): void {
    const h = this.histograms.get(name) ?? { count: 0, sum: 0, max: 0 };
    h.count += 1;
    h.sum += v;
    h.max = Math.max(h.max, v);
    this.histograms.set(name, h);
  }

  value(name: string): number | undefined {
    return this.counters.get(name) ?? this.gauges.get(name);
  }

  render(): string {
    const lines: string[] = [];
    for (const [k, v] of this.counters) lines.push(`${k}_total ${v}`);
    for (const [k, v] of this.gauges) lines.push(`${k} ${v}`);
    for (const [k, h] of this.histograms) {
      lines.push(`${k}_count ${h.count}`, `${k}_sum ${h.sum}`, `${k}_max ${h.max}`);
    }
    return lines.sort().join('\n') + '\n';
  }
}

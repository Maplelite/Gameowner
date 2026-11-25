import { describe, expect, it } from 'vitest';
import { FrameProbe, type FrameSummary } from '../src/render/probe.js';

const summary = (): FrameSummary => ({
  fps: 0,
  low: 0,
  worstMs: 0,
  cpuMs: 0,
  cpuP95Ms: 0,
  frames: 0,
});

describe('frame probe (B2.19)', () => {
  it('reports fps, the 1% low and the worst frame, not only the average', () => {
    const probe = new FrameProbe();
    // Ten seconds at 60 fps, with six frames that took two refreshes (a dropped frame).
    let t = 0;
    for (let i = 0; i < 600; i++) {
      const frame = i % 100 === 50 ? 2000 / 60 : 1000 / 60;
      t += frame;
      probe.record(t, frame, 3 + (i % 10) * 0.1, 1);
    }
    const s = probe.summary(t, summary());
    // 59 or 60 frames in the last second; the average hides the drops, the 1% low does not.
    expect(s.fps).toBeGreaterThanOrEqual(58);
    expect(s.fps).toBeLessThanOrEqual(60);
    // Ten seconds of frames (the window), all but the first few.
    expect(s.frames).toBeGreaterThan(590);
    expect(s.worstMs).toBeCloseTo(2000 / 60, 3);
    // The slowest 1% (6 frames) are all the dropped ones: 30 fps.
    expect(s.low).toBeCloseTo(30, 1);
    expect(s.cpuMs).toBeCloseTo(3.5, 1);
    expect(s.cpuP95Ms).toBeCloseTo(3.9, 1);
  });

  it('keeps a steady 60 at a 1% low of 60, and forgets frames older than its window', () => {
    const probe = new FrameProbe(1200, 10_000);
    let t = 0;
    // A hitch long ago...
    probe.record((t += 100), 100, 50, 10);
    for (let i = 0; i < 900; i++) probe.record((t += 1000 / 60), 1000 / 60, 2, 1);
    const s = probe.summary(t, summary());
    // ...is out of the 10-second window.
    expect(s.low).toBeCloseTo(60, 3);
    expect(s.worstMs).toBeCloseTo(1000 / 60, 3);
    expect(s.cpuP95Ms).toBe(2);
    // The whole record since the reset still has it.
    expect(probe.times('frame').worst).toBe(100);
    expect(probe.times('all').worst).toBe(50);
    expect(probe.times('draw').median).toBe(1);
  });

  it('skips the frame after a pause, and starts over on reset', () => {
    const probe = new FrameProbe();
    probe.record(10, Number.NaN, 4, 2);
    probe.record(27, 17, 5, 2);
    expect(probe.times('frame')).toEqual({
      frames: 1,
      median: 17,
      p90: 17,
      p95: 17,
      p99: 17,
      worst: 17,
    });
    expect(probe.times('all').frames).toBe(2);
    probe.reset();
    expect(probe.times('all')).toEqual({
      frames: 0,
      median: 0,
      p90: 0,
      p95: 0,
      p99: 0,
      worst: 0,
    });
    expect(probe.summary(100, summary())).toMatchObject({ fps: 0, low: 0, worstMs: 0 });
  });

  it('keeps only its capacity, overwriting the oldest frames', () => {
    const probe = new FrameProbe(10, 1e9);
    for (let i = 1; i <= 25; i++) probe.record(i, i, i, i);
    const all = probe.times('all');
    expect(all.frames).toBe(10);
    expect(all.worst).toBe(25);
    expect(all.median).toBe(21);
  });

  it('gives the 99th percentile, where the slowest 1% of frames starts', () => {
    const probe = new FrameProbe();
    // 1,000 frames: 20 hitches of 40 ms, the rest 2 ms.
    for (let i = 0; i < 1000; i++) probe.record(i * 16, 16, i % 50 === 0 ? 40 : 2, 1);
    const all = probe.times('all');
    // The p90 and p95 cannot see 2% of hitches; the p99 and the worst do.
    expect([all.median, all.p90, all.p95, all.p99, all.worst]).toEqual([2, 2, 2, 40, 40]);
  });
});

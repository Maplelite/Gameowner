import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain JavaScript module with no types.
import { BUILDER_NAME, badSettings, entries, pick } from './pick-next.mjs';

const blocks = { e20: {}, drop1: {}, w0t: {} };
const queue = (q: unknown[], more: Record<string, unknown> = {}) => ({ queue: q, ...more });

describe('the builder queue (tools/builder/pick-next.mjs)', () => {
  it('takes the first block that is ready, with the default settings for a plain id', () => {
    const r = pick({ queue: queue(['e20', 'drop1']), blocks });
    expect(r.block).toBe('e20');
    expect(r).toMatchObject({ model: 'claude-sonnet-5-5', budget: 15, turns: 250, task: '' });
  });

  it('nothing while the queue is paused', () => {
    expect(pick({ queue: queue(['e20'], { paused: true }), blocks }).block).toBeNull();
  });

  it('skips a block the builder built and the admin has not answered', () => {
    const r = pick({
      queue: queue(['e20', 'drop1']),
      blocks,
      branches: { e20: { author: BUILDER_NAME, date: '2026-11-13T20:00:00Z' } },
    });
    expect(r.block).toBe('drop1');
    expect(r.skipped[0]).toContain('waiting for the admin');
  });

  it("takes a branch someone else left (the partner's step 0) and builds on it", () => {
    const r = pick({
      queue: queue(['drop1']),
      blocks,
      branches: { drop1: { author: 'Claude', date: '2026-11-12T23:18:00Z' } },
    });
    expect(r.block).toBe('drop1');
  });

  it('skips a block the builder tried without pushing anything since', () => {
    const r = pick({
      queue: queue(['e20', 'w0t']),
      blocks,
      attempts: { e20: '2026-11-13T21:00:00Z' },
    });
    expect(r.block).toBe('w0t');
    expect(r.skipped[0]).toContain('tried without a pushed result');
  });

  it('a newer since from the admin takes a built or tried block again (a fix round, a retry)', () => {
    const built = pick({
      queue: queue([{ block: 'e20', since: '2026-11-13T22:00:00Z', task: 'the review fixes' }]),
      blocks,
      branches: { e20: { author: BUILDER_NAME, date: '2026-11-13T21:00:00Z' } },
    });
    expect(built).toMatchObject({ block: 'e20', task: 'the review fixes' });
    const tried = pick({
      queue: queue([{ block: 'w0t', since: '2026-11-13T22:00:00Z' }]),
      blocks,
      attempts: { w0t: '2026-11-13T21:00:00Z' },
    });
    expect(tried.block).toBe('w0t');
  });

  it("a later attempt after the admin's since is skipped again, so a failing block never loops", () => {
    const r = pick({
      queue: queue([{ block: 'w0t', since: '2026-11-13T22:00:00Z' }]),
      blocks,
      attempts: { w0t: '2026-11-13T23:00:00Z' },
    });
    expect(r.block).toBeNull();
  });

  it('skips ids that are not listed blocks and settings the builder refuses', () => {
    const r = pick({
      queue: queue([
        'missing',
        { block: 'e20', model: 'gpt' },
        { block: 'drop1', budget: 400 },
        { block: '../x' },
        'w0t',
      ]),
      blocks,
    });
    expect(r.block).toBe('w0t');
    expect(r.skipped).toHaveLength(4);
  });

  it('nothing ready: no block and a plain reason', () => {
    const r = pick({
      queue: queue(['e20']),
      blocks,
      branches: { e20: { author: BUILDER_NAME, date: '2026-11-13T20:00:00Z' } },
    });
    expect(r.block).toBeNull();
    expect(r.reason).toContain('Nothing');
  });

  it('entry settings and their checks', () => {
    expect(
      entries({ queue: [{ block: 'e20', model: 'claude-opus-5-5', budget: 25 }] })[0],
    ).toMatchObject({
      model: 'claude-opus-5-5',
      budget: 25,
    });
    expect(
      badSettings({ block: 'e20', model: 'claude-sonnet-5-5', budget: 41, turns: 10 }),
    ).toContain('budget');
    expect(
      badSettings({ block: 'e20', model: 'claude-sonnet-5-5', budget: 5, turns: 0 }),
    ).toContain('turns');
  });
});

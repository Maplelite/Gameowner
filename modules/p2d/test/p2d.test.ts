import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineModule, MapGrid } from '@mmorpg/sdk';
import p2dModule, { type P2dApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

let ts: TestServer;
let api: P2dApi;

/** movement and core-world reach p2d as an optional dependency. */
const mover = defineModule({
  manifest: { id: 'mover', version: '1.0.0', layer: 'foundation', optional: { p2d: '^0.1.0' } },
  start(ctx) {
    api = ctx.modules.api<P2dApi>('p2d')!;
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([p2dModule, mover]);
  await ts.server.start();
});

afterEach(async () => {
  await ts.server.stop();
});

describe('p2d module', () => {
  it('gives its dependents the shared height rules', () => {
    const g = new MapGrid({ width: 4, height: 4, tileSize: 32 });
    g.setHeight(2, 0, 64);
    expect(api.cliffStep).toBe(8);
    expect(api.surfaceZ(g, 2.5 * 32, 10)).toBe(64);
    expect(api.crossesCliff(g, { x: 10, y: 10 }, { x: 80, y: 10 })).toBe(true);
    expect(api.crossesCliff(g, { x: 10, y: 50 }, { x: 80, y: 50 })).toBe(false);
  });
});
